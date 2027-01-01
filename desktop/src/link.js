// Connection to the PhoneDesk phone app (no USB debugging needed).
// - Answers the phone's Wi-Fi search (UDP port 47823).
// - Accepts the phone's WebSocket at /link, pairs it once with a 4-digit number shown on both screens,
//   then trusts it by token.
// - Relays screen video, sound, notifications and files.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const dgram = require('dgram');
const EventEmitter = require('events');
const { WebSocketServer } = require('ws');

const DISCOVERY_PORT = 47823;
const FEATURES = new Set(['mirror', 'audio', 'camera', 'keys']);

class LinkHub extends EventEmitter {
  constructor({ dataDir, downloadsDir, version }) {
    super();
    this.version = version || '';
    this.file = path.join(dataDir, 'link.json');
    this.downloadsDir = downloadsDir;
    this.data = { pcId: crypto.randomUUID(), phones: {} };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch (e) { this.save(); }
    this.online = new Map();   // phoneId -> { ws, hello, status }
    this.pending = new Map();  // phoneId -> { ws, hello, code }
    this.fsPending = new Map(); // request id -> { resolve, reject, timer, dest? } for the phone-storage browser
    this.fsSeq = 0;
    this.incoming = new Map(); // `${phoneId}:${transferId}` -> { stream, name, file }
    this.nextTransfer = 1;
    this.port = 0;
    this.udp = null;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
  }

  save() { try { fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2)); } catch (e) {} }
  pcName() { return os.hostname(); }

  // ---------- Wi-Fi search ----------
  startDiscovery(port) {
    this.port = port;
    if (this.udp) return;
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', (e) => { console.warn('[link] discovery', e.message); try { s.close(); } catch (x) {} this.udp = null; });
    s.on('message', (msg, r) => {
      if (String(msg).trim() !== 'PHONEDESK_DISCOVER') return;
      const reply = Buffer.from(JSON.stringify({ t: 'phonedesk', pc: this.pcName(), pcId: this.data.pcId, port: this.port }));
      s.send(reply, r.port, r.address);
    });
    s.bind(DISCOVERY_PORT, () => { try { s.setBroadcast(true); } catch (e) {} });
    this.udp = s;
  }

  stop() {
    try { this.udp && this.udp.close(); } catch (e) {}
    this.udp = null;
    for (const p of this.online.values()) try { p.ws.close(); } catch (e) {}
    for (const p of this.pending.values()) try { p.ws.close(); } catch (e) {}
  }

  /**
   * Answer for a phone that reached this PC through adb instead of the Wi-Fi (see Devices.openBridges).
   * For a paired phone it includes a proof that this really is its PC, so another app on the phone
   * that listens on the same port never gets the phone's token.
   */
  bridgeReply(id, nonce) {
    const o = { t: 'phonedesk', pc: this.pcName(), pcId: this.data.pcId };
    const known = this.knownPhone(String(id || ''));
    if (known && typeof known.token === 'string' && known.token && /^[0-9a-f]{32}$/.test(nonce || '')) {
      o.proof = crypto.createHmac('sha256', known.token).update('bridge:' + nonce).digest('hex');
    }
    return o;
  }

  // ---------- Connections ----------
  handleUpgrade(req, socket, head) {
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, req));
  }

  onConnection(ws, req) {
    const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    let phoneId = null;
    const timer = setTimeout(() => { if (!phoneId) ws.close(); }, 10000);
    ws.on('message', (raw, isBinary) => {
      if (!phoneId) {
        // First message must be hello.
        if (isBinary) return ws.close();
        let hello; try { hello = JSON.parse(raw); } catch (e) { return ws.close(); }
        if (hello.t !== 'hello' || !validId(hello.id)) return ws.close();
        phoneId = String(hello.id);
        clearTimeout(timer);
        hello.ip = ip;
        const known = this.knownPhone(phoneId);
        if (known && typeof hello.token === 'string' && hello.token && typeof known.token === 'string' && known.token && safeEqual(known.token, hello.token)) {
          this.json(ws, { t: 'welcome', pc: this.pcName(), pcId: this.data.pcId, ver: this.version });
          this.accept(phoneId, ws, hello);
        } else {
          const code = String(crypto.randomInt(0, 10000)).padStart(4, '0');
          const old = this.pending.get(phoneId); if (old && old.ws !== ws) try { old.ws.close(); } catch (e) {}
          this.pending.set(phoneId, { ws, hello, code });
          this.json(ws, { t: 'pair', code, ver: this.version });
          this.emit('pair-request', { id: phoneId, name: hello.name || hello.model || 'Phone', model: hello.model, maker: hello.maker, code, ip });
        }
        return;
      }
      if (this.online.get(phoneId)?.ws !== ws) return;
      if (isBinary) this.onBinary(phoneId, raw);
      else {
        let o; try { o = JSON.parse(raw); } catch (e) { return; }
        // A bad message from the phone must never take the whole app down.
        try { this.onJson(phoneId, o); } catch (e) { console.warn('[link] message', e.message); }
      }
    });
    ws.on('close', () => {
      clearTimeout(timer);
      if (!phoneId) return;
      const p = this.pending.get(phoneId);
      if (p && p.ws === ws) { this.pending.delete(phoneId); this.emit('pair-cancel', phoneId); }
      const o = this.online.get(phoneId);
      if (o && o.ws === ws) { this.online.delete(phoneId); this.closeIncoming(phoneId); this.emit('phones'); this.emit('offline', phoneId); }
    });
    ws.on('error', () => {});
  }

  approve(phoneId, ok) {
    const p = this.pending.get(phoneId);
    if (!p) return false;
    this.pending.delete(phoneId);
    if (!ok) { this.json(p.ws, { t: 'denied' }); setTimeout(() => { try { p.ws.close(); } catch (e) {} }, 300); return true; }
    const token = crypto.randomBytes(24).toString('hex');
    this.data.phones[phoneId] = { name: p.hello.name, maker: p.hello.maker, model: p.hello.model, token, pairedAt: Date.now() };
    this.save();
    this.json(p.ws, { t: 'paired', token, pc: this.pcName(), pcId: this.data.pcId, ver: this.version });
    this.accept(phoneId, p.ws, p.hello);
    return true;
  }

  // Only phones that really are in the paired list (never inherited keys like "__proto__").
  knownPhone(id) {
    return Object.prototype.hasOwnProperty.call(this.data.phones, id) ? this.data.phones[id] : null;
  }

  accept(phoneId, ws, hello) {
    const old = this.online.get(phoneId);
    if (old && old.ws !== ws) try { old.ws.close(); } catch (e) {}
    this.online.set(phoneId, { ws, hello, status: {} });
    const rec = this.knownPhone(phoneId);
    if (rec && typeof hello.name === 'string' && hello.name && rec.name !== hello.name) { rec.name = hello.name; this.save(); }
    this.emit('phones');
    this.emit('online', phoneId);
  }

  forget(phoneId) {
    this.json(this.online.get(phoneId)?.ws, { t: 'forget' });
    delete this.data.phones[phoneId];
    this.save();
    const o = this.online.get(phoneId);
    if (o) { this.online.delete(phoneId); setTimeout(() => { try { o.ws.close(); } catch (e) {} }, 300); }
    this.emit('phones');
  }

  // ---------- Messages ----------
  onJson(phoneId, o) {
    const p = this.online.get(phoneId);
    switch (o.t) {
      case 'status': Object.assign(p.status, o); this.emit('phones'); break;
      case 'notif': this.emit('notif', phoneId, o); break;
      case 'mirror': this.emit('mirror-state', phoneId, o); break;
      case 'mirror-request': this.emit('mirror-request', phoneId); break;
      // The phone asks the PC to start or stop a feature (mirror, sound, camera, keyboard).
      case 'start': if (FEATURES.has(o.what)) this.emit('start-request', phoneId, o); break;
      case 'stop': if (FEATURES.has(o.what)) this.emit('stop-request', phoneId, o); break;
      case 'camera': this.emit('camera-state', phoneId, o); break;
      case 'remote-open': this.emit('remote-open', phoneId, o); break;
      case 'need': this.emit('need', phoneId, o.what); break;
      case 'file-begin': this.fileBegin(phoneId, o); break;
      case 'file-end': this.fileEnd(phoneId, o); break;
      case 'file-saved': this.emit('file-saved', phoneId, o); break;
      case 'fs-list': this.fsDone(o.id, o.error ? new Error(o.error) : null, o); break;
      case 'fs-error': this.fsDone(o.req, new Error(String(o.error || 'Failed')), null); break;
      case 'unpair': delete this.data.phones[phoneId]; this.save(); break;
      case 'pong': break;
    }
  }

  onBinary(phoneId, buf) {
    if (!buf.length) return;
    const kind = buf[0];
    if (kind === 1) this.emit('video', phoneId, buf.subarray(1));
    else if (kind === 2) this.emit('audio', phoneId, buf.subarray(1));
    else if (kind === 4) this.emit('camera-video', phoneId, buf.subarray(1));
    else if (kind === 3 && buf.length >= 5) {
      const t = this.incoming.get(`${phoneId}:${buf.readUInt32BE(1)}`);
      if (t) t.stream.write(Buffer.from(buf.subarray(5)));
    }
  }

  json(ws, obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
  send(phoneId, obj) { this.json(this.online.get(phoneId)?.ws, obj); }

  // ---------- Files: phone → PC (Downloads\PhoneDesk) ----------
  fileBegin(phoneId, o) {
    // A file we asked for from the phone's storage goes where the person chose; anything else goes to Downloads\PhoneDesk.
    const asked = Number.isInteger(o.req) ? this.fsPending.get(o.req) : null;
    let file;
    if (asked && asked.dest) {
      file = asked.dest;
      fs.mkdirSync(path.dirname(file), { recursive: true });
    } else {
      fs.mkdirSync(this.downloadsDir, { recursive: true });
      const name = safeName(o.name || 'file');
      file = path.join(this.downloadsDir, name);
      const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
      for (let i = 2; fs.existsSync(file); i++) file = path.join(this.downloadsDir, `${base} (${i})${ext}`);
    }
    const key = `${phoneId}:${o.id}`;
    const stream = fs.createWriteStream(file);
    // Disk full, file locked, access denied: drop this transfer instead of crashing the app.
    stream.on('error', (e) => {
      console.warn('[link] file', e.message);
      this.incoming.delete(key);
      if (asked) this.fsDone(o.req, e, null); else this.emit('file-failed', phoneId, { name: path.basename(file), error: e.message });
    });
    this.incoming.set(key, { stream, name: path.basename(file), file, req: asked ? o.req : null });
  }

  fileEnd(phoneId, o) {
    const key = `${phoneId}:${o.id}`;
    const t = this.incoming.get(key);
    if (!t) return;
    this.incoming.delete(key);
    t.stream.end(() => { if (t.req != null) this.fsDone(t.req, null, { file: t.file }); else this.emit('file-received', phoneId, { name: t.name, file: t.file }); });
  }

  closeIncoming(phoneId) {
    for (const [k, t] of this.incoming) if (k.startsWith(phoneId + ':')) { try { t.stream.end(); } catch (e) {} this.incoming.delete(k); }
  }

  // ---------- Browsing the phone's storage ----------
  firstOnline() { for (const id of this.online.keys()) return id; return null; }

  fsAsk(phoneId, msg, ms, dest) {
    return new Promise((resolve, reject) => {
      if (!this.online.has(phoneId)) return reject(new Error('Phone not connected'));
      const id = ++this.fsSeq;
      const timer = setTimeout(() => this.fsDone(id, new Error('The phone did not answer'), null), ms);
      this.fsPending.set(id, { resolve, reject, timer, dest });
      this.send(phoneId, Object.assign({ id }, msg));
    });
  }

  fsDone(id, err, data) {
    const p = this.fsPending.get(id);
    if (!p) return;
    this.fsPending.delete(id);
    clearTimeout(p.timer);
    if (err) { err.code = data && data.error; p.reject(err); } else p.resolve(data);
  }

  fsList(phoneId, rel) { return this.fsAsk(phoneId, { t: 'fs-list', path: String(rel || '') }, 15000); }

  fsGet(phoneId, rel, dest) { return this.fsAsk(phoneId, { t: 'fs-get', path: String(rel) }, 30 * 60 * 1000, dest).then(r => r.file); }

  // ---------- Files: PC → phone (Download/PhoneDesk on the phone) ----------
  async sendFiles(phoneId, files, onProgress = () => {}) {
    const names = [];
    for (const f of files) {
      const p = this.online.get(phoneId);
      if (!p) throw new Error('The phone disconnected.');
      const id = this.nextTransfer++;
      const size = fs.statSync(f).size;
      this.json(p.ws, { t: 'file-begin', id, name: path.basename(f), size });
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(f, { highWaterMark: 64 * 1024 });
        rs.on('data', (chunk) => {
          const head = Buffer.alloc(5); head[0] = 3; head.writeUInt32BE(id, 1);
          p.ws.send(Buffer.concat([head, chunk]));
          if (p.ws.bufferedAmount > 4 * 1024 * 1024) {
            rs.pause();
            const wait = () => { if (p.ws.readyState !== 1) return rs.destroy(new Error('The phone disconnected.')); if (p.ws.bufferedAmount < 1024 * 1024) rs.resume(); else setTimeout(wait, 20); };
            setTimeout(wait, 20);
          }
        });
        rs.on('end', resolve);
        rs.on('error', reject);
      });
      this.json(p.ws, { t: 'file-end', id });
      names.push(path.basename(f));
      onProgress(names.length, files.length);
    }
    return names;
  }

  // ---------- For the device list ----------
  list() {
    return [...this.online.entries()].map(([id, p]) => ({
      id, name: p.hello.name, maker: p.hello.maker, model: p.hello.model, android: p.hello.android, sdk: p.hello.sdk,
      battery: p.status.battery ?? null, charging: !!p.status.charging,
      app: p.hello.app, control: !!p.status.control, audio: !!p.status.audio, notif: !!p.status.notif, camera: !!p.status.camera, ip: p.hello.ip
    }));
  }

  isOnline(id) { return this.online.has(id); }
}

// Phone ids are UUIDs made by the app; accept only that shape so they can never be object keys like "__proto__".
function validId(id) { return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id); }

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function safeName(n) { return String(n).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 180) || 'file'; }

module.exports = { LinkHub, DISCOVERY_PORT };
