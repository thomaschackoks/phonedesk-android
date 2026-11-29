// Small mDNS browser for the phone's wireless-debugging services.
// It finds "_adb-tls-pairing._tcp" (a phone waiting to pair) and "_adb-tls-connect._tcp"
// (a paired phone ready to connect) without relying on adb's own discovery, which is often
// blocked on Windows or listens on the wrong network adapter.
//
// Two ways of asking, on every network adapter:
//  - "one-shot" queries from a random port: phones answer straight back to us, and
//    Windows Firewall lets those answers through by default;
//  - a listener on the standard mDNS port 5353 for phones that only answer to the group.
const dgram = require('dgram');
const os = require('os');
const EventEmitter = require('events');

const GROUP = '224.0.0.251';
const PORT = 5353;
const TYPES = ['_adb-tls-pairing._tcp.local', '_adb-tls-connect._tcp.local'];

// ---------- DNS packet helpers ----------
function encodeName(name) {
  const parts = name.split('.').filter(Boolean);
  const bufs = parts.map(p => { const b = Buffer.from(p, 'utf8'); return Buffer.concat([Buffer.from([b.length]), b]); });
  return Buffer.concat([...bufs, Buffer.from([0])]);
}

function buildQuery(names, unicastResponse = false) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(names.length, 4); // question count
  const qs = names.map(n => {
    const tail = Buffer.alloc(4);
    tail.writeUInt16BE(12, 0); // PTR
    tail.writeUInt16BE(unicastResponse ? 0x8001 : 0x0001, 2); // class IN (+ "answer me directly")
    return Buffer.concat([encodeName(n), tail]);
  });
  return Buffer.concat([header, ...qs]);
}

function readName(buf, off) {
  const labels = [];
  let jumped = false, end = off, guard = 0;
  while (guard++ < 128) {
    if (off >= buf.length) throw new Error('bad name');
    const len = buf[off];
    if (len === 0) { if (!jumped) end = off + 1; break; }
    if ((len & 0xC0) === 0xC0) {
      if (!jumped) end = off + 2;
      off = ((len & 0x3F) << 8) | buf[off + 1];
      jumped = true;
      continue;
    }
    labels.push(buf.toString('utf8', off + 1, off + 1 + len));
    off += 1 + len;
  }
  return { name: labels.join('.'), next: end };
}

// Returns { ptr: [{owner, target}], srv: [{owner, port, target}], a: [{owner, ip}] }
function parsePacket(buf) {
  const out = { ptr: [], srv: [], a: [] };
  if (buf.length < 12) return out;
  const flags = buf.readUInt16BE(2);
  if (!(flags & 0x8000)) return out; // queries, not answers
  const qd = buf.readUInt16BE(4), an = buf.readUInt16BE(6), ns = buf.readUInt16BE(8), ar = buf.readUInt16BE(10);
  let off = 12;
  for (let i = 0; i < qd; i++) { off = readName(buf, off).next + 4; }
  for (let i = 0; i < an + ns + ar; i++) {
    const { name, next } = readName(buf, off);
    off = next;
    const type = buf.readUInt16BE(off), rdlen = buf.readUInt16BE(off + 8);
    const rd = off + 10;
    if (type === 12) out.ptr.push({ owner: name.toLowerCase(), target: readName(buf, rd).name });
    else if (type === 33) out.srv.push({ owner: name, port: buf.readUInt16BE(rd + 4), target: readName(buf, rd + 6).name.toLowerCase() });
    else if (type === 1 && rdlen === 4) out.a.push({ owner: name.toLowerCase(), ip: `${buf[rd]}.${buf[rd + 1]}.${buf[rd + 2]}.${buf[rd + 3]}` });
    off = rd + rdlen;
  }
  return out;
}

// Turn one answer packet into services: [{ name, type: 'pairing'|'connect', ip, port }]
function servicesFrom(buf, fromIp) {
  let p;
  try { p = parsePacket(buf); } catch (e) { return []; }
  const list = [];
  for (const s of p.srv) {
    const m = s.owner.match(/^(.*)\._adb-tls-(pairing|connect)\._tcp\.local$/i);
    if (!m) continue;
    const a = p.a.find(x => x.owner === s.target);
    list.push({ name: m[1], type: m[2].toLowerCase(), ip: a ? a.ip : fromIp, port: s.port });
  }
  return list;
}

function lanInterfaces() {
  const out = [];
  for (const [ifname, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal && !a.address.startsWith('169.254.')) out.push({ ifname, ip: a.address });
    }
  }
  return out;
}

// ---------- Browser ----------
class MdnsBrowser extends EventEmitter {
  constructor() {
    super();
    this.sockets = [];
    this.found = new Map(); // key -> { ...service, seen }
    this.timer = null;
    this.fast = false;
  }

  start() {
    if (this.sockets.length) return;
    const ifaces = lanInterfaces();
    // One-shot query sockets, one per adapter.
    for (const { ip } of ifaces) {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      s.on('error', () => {});
      s.on('message', (msg, rinfo) => this.onMessage(msg, rinfo));
      s.bind({ address: ip, port: 0 }, () => {
        try { s.setMulticastInterface(ip); s.setMulticastTTL(255); } catch (e) {}
        s._pdIp = ip;
        this.sockets.push(s);
        this.query(s, false);
      });
    }
    // Listener on 5353 for answers sent to the whole group.
    const l = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    l.on('error', () => { try { l.close(); } catch (e) {} });
    l.on('message', (msg, rinfo) => this.onMessage(msg, rinfo));
    l.bind(PORT, () => {
      for (const { ip } of ifaces) { try { l.addMembership(GROUP, ip); } catch (e) {} }
      try { l.setMulticastTTL(255); } catch (e) {}
      l._pdListener = true; l._pdIfaces = ifaces.map(i => i.ip);
      this.sockets.push(l);
    });
    this.schedule();
  }

  stop() {
    clearTimeout(this.timer); this.timer = null;
    for (const s of this.sockets) { try { s.close(); } catch (e) {} }
    this.sockets = [];
  }

  // Ask often while pairing, rarely otherwise.
  setFast(on) { this.fast = on; if (!this.sockets.length) this.start(); this.schedule(true); }

  schedule(now) {
    clearTimeout(this.timer);
    const tick = () => { this.queryAll(); this.timer = setTimeout(tick, this.fast ? 1500 : 12000); };
    this.timer = setTimeout(tick, now ? 0 : (this.fast ? 1500 : 12000));
  }

  queryAll() {
    // Network adapters can change (Wi-Fi reconnects); restart if so.
    const now = lanInterfaces().map(i => i.ip).sort().join();
    if (this._ifaces && this._ifaces !== now) { this.stop(); this._ifaces = now; this.start(); return; }
    this._ifaces = now;
    for (const s of this.sockets) {
      if (s._pdListener) {
        for (const ip of s._pdIfaces) { try { s.setMulticastInterface(ip); this.query(s, false); } catch (e) {} }
      } else this.query(s, false);
    }
  }

  query(sock, unicast) {
    const q = buildQuery(TYPES, unicast);
    sock.send(q, PORT, GROUP, () => {});
  }

  onMessage(msg, rinfo) {
    for (const svc of servicesFrom(msg, rinfo.address)) {
      const key = `${svc.type}|${svc.name}`;
      const prev = this.found.get(key);
      this.found.set(key, Object.assign({}, svc, { seen: Date.now() }));
      if (!prev || prev.ip !== svc.ip || prev.port !== svc.port) this.emit('service', svc);
    }
  }

  // Services seen recently (pairing ones expire fast: they exist only while the phone's dialog is open).
  list(type) {
    const now = Date.now();
    return [...this.found.values()].filter(s => (!type || s.type === type) && now - s.seen < (s.type === 'pairing' ? 20000 : 60000));
  }
}

module.exports = { MdnsBrowser, buildQuery, parsePacket, servicesFrom, encodeName };
