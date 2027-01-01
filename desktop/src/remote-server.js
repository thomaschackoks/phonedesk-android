// Local web server the phone opens to use it as a trackpad / keyboard / PC-screen viewer.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');
const { WebSocketServer } = require('ws');

class RemoteServer extends EventEmitter {
  constructor({ port = 7777, pageDir } = {}) {
    super();
    this.port = port;
    this.pageDir = pageDir || path.join(__dirname, 'remote');
    this.token = crypto.randomBytes(6).toString('hex');
    this.server = null;
    this.wss = null;
    this.clients = new Map(); // id -> { ws, role, name }
    this.nextId = 1;
    this.castOn = false;
    this.apkPath = null;
    this.enabled = false;
  }

  urls() {
    return lanAddresses().map(ip => `http://${ip}:${this.port}/?k=${this.token}`);
  }

  // Listen on the network (used by the phone app all the time).
  listen() {
    if (this.server) return Promise.resolve(this.info());
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this.serve(req, res));
      this.wss = new WebSocketServer({ noServer: true });
      this.server.on('upgrade', (req, socket, head) => {
        const u = new URL(req.url, 'http://x');
        // The phone app connects here; it has its own pairing, so no link token is needed.
        if (u.pathname === '/link' && this.listenerCount('link-upgrade')) { this.emit('link-upgrade', req, socket, head); return; }
        if (!this.enabled || u.pathname !== '/ws' || u.searchParams.get('k') !== this.token) { socket.destroy(); return; }
        this.wss.handleUpgrade(req, socket, head, ws => this.onConnection(ws, u.searchParams.get('role') || 'pad', req));
      });
      this.server.once('error', (e) => {
        this.server = null;
        if (e.code === 'EADDRINUSE' && this.port < 7790) { this.port++; this.listen().then(resolve, reject); }
        else reject(e);
      });
      this.server.listen(this.port, '0.0.0.0', () => resolve(this.info()));
    });
  }

  // Turn on the trackpad / PC-screen page.
  async start() {
    await this.listen();
    this.enabled = true;
    return this.info();
  }

  // Turn the trackpad page off: disconnect those phones and make the old QR code useless.
  stop() {
    this.enabled = false;
    for (const c of this.clients.values()) try { c.ws.close(); } catch (e) {}
    this.clients.clear();
    this.token = crypto.randomBytes(6).toString('hex');
    this.castOn = false;
    this.emit('clients', this.counts(), this.clientList());
  }

  shutdown() {
    this.stop();
    if (this.wss) this.wss.close();
    if (this.server) this.server.close();
    this.server = null; this.wss = null;
  }

  info() { return { running: !!this.server && this.enabled, port: this.port, token: this.token, urls: this.urls(), clients: this.counts(), castOn: this.castOn }; }

  hosts() { return lanAddresses(); }

  counts() {
    let pads = 0, viewers = 0;
    for (const c of this.clients.values()) c.role === 'viewer' ? viewers++ : pads++;
    return { pads, viewers };
  }

  serve(req, res) {
    const u = new URL(req.url, 'http://x');
    // Phone-app download, so the phone can install it by scanning a QR code.
    if (u.pathname === '/phonedesk.apk' && this.apkPath && fs.existsSync(this.apkPath)) {
      const st = fs.statSync(this.apkPath);
      res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': st.size,
        'Content-Disposition': 'attachment; filename="PhoneDesk.apk"' });
      fs.createReadStream(this.apkPath).pipe(res);
      return;
    }
    // The phone app asks who is on the other end of its adb route. adb connects from this PC itself.
    if (u.pathname === '/bridge' && this.bridgeReply && /^(::ffff:)?127\./.test(req.socket.remoteAddress || '')) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(this.bridgeReply(u.searchParams.get('id'), u.searchParams.get('n'))));
      return;
    }
    const files = { '/': 'index.html', '/index.html': 'index.html', '/remote.js': 'remote.js', '/remote.css': 'remote.css', '/manifest.json': 'manifest.json' };
    const name = files[u.pathname];
    if (!name) { res.writeHead(404); res.end('Not found'); return; }
    if (name === 'index.html' && (!this.enabled || u.searchParams.get('k') !== this.token)) {
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<meta name=viewport content="width=device-width"><body style="font:16px system-ui;padding:24px;background:#0b0d12;color:#eee">Scan the QR code shown in PhoneDesk on your PC to connect.</body>');
      return;
    }
    const type = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json' }[name.split('.').pop()];
    fs.readFile(path.join(this.pageDir, name), (err, buf) => {
      if (err) { res.writeHead(500); res.end(); return; }
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  }

  onConnection(ws, role, req) {
    const id = this.nextId++;
    const ua = String(req.headers['user-agent'] || '');
    const name = (ua.match(/\(Linux; Android [^;]+; ([^;)]+)/) || ua.match(/(iPhone|iPad)/) || [])[1] || 'Phone';
    const c = { ws, role: role === 'viewer' ? 'viewer' : 'pad', name: name.replace(/ Build.*/, '').trim() };
    this.clients.set(id, c);
    ws.on('message', (raw) => {
      let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
      if (msg.t === 'signal') this.emit('signal', id, msg.data);
      else if (msg.t === 'role') { c.role = msg.role === 'viewer' ? 'viewer' : 'pad'; this.afterRole(id, c); }
      else if (msg.t === 'ping') this.send(id, { t: 'pong', at: msg.at });
      else this.emit('input', msg, id);
    });
    ws.on('close', () => {
      const wasViewer = c.role === 'viewer';
      this.clients.delete(id);
      if (wasViewer) this.emit('viewer-leave', id);
      this.emit('clients', this.counts(), this.clientList());
    });
    this.send(id, { t: 'hello', id, castOn: this.castOn, pc: os.hostname() });
    this.afterRole(id, c);
  }

  afterRole(id, c) {
    if (c.role === 'viewer') this.emit('viewer-join', id);
    this.emit('clients', this.counts(), this.clientList());
  }

  clientList() { return [...this.clients.entries()].map(([id, c]) => ({ id, role: c.role, name: c.name })); }

  send(id, obj) {
    const c = this.clients.get(id);
    if (c && c.ws.readyState === 1) c.ws.send(JSON.stringify(obj));
  }

  broadcast(obj) { for (const id of this.clients.keys()) this.send(id, obj); }

  setCast(on) { this.castOn = on; this.broadcast({ t: 'cast', on }); }

  viewers() { return [...this.clients.entries()].filter(([, c]) => c.role === 'viewer').map(([id]) => id); }
}

function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      const virtual = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|docker|vbox|Loopback/i.test(name);
      const score = (/^192\.168\./.test(a.address) ? 3 : /^10\./.test(a.address) ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.address) ? 1 : 0) - (virtual ? 5 : 0)
        + (/wi-?fi|wlan|wireless/i.test(name) ? 2 : 0);
      out.push({ ip: a.address, score });
    }
  }
  return out.sort((a, b) => b.score - a.score).map(x => x.ip);
}

module.exports = { RemoteServer, lanAddresses };
