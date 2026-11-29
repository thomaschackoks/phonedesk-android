// Wireless debugging "Pair device with QR code" (Android 11+), the same way Android Studio does it:
// 1. PC shows a QR code:  WIFI:T:ADB;S:<service name>;P:<password>;;
// 2. The phone scans it and announces "<service name>._adb-tls-pairing._tcp" on the local network.
// 3. PC finds that announcement with `adb mdns services`, runs `adb pair ip:port password`,
//    then connects to the phone's "_adb-tls-connect._tcp" service.
const crypto = require('crypto');
const EventEmitter = require('events');

const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const rand = (n) => Array.from(crypto.randomBytes(n), b => ALNUM[b % ALNUM.length]).join('');

// Parse `adb mdns services` output into [{ name, type: 'pairing'|'connect', ip, port }]
function parseMdns(out) {
  const list = [];
  for (const line of String(out).split(/\r?\n/)) {
    const m = line.match(/^\s*(\S+)\s+_adb-tls-(pairing|connect)\._tcp\.?\s+(\d+\.\d+\.\d+\.\d+):(\d+)/);
    if (m) list.push({ name: m[1], type: m[2], ip: m[3], port: Number(m[4]) });
  }
  return list;
}

class QrPairing extends EventEmitter {
  constructor(tools, browser) { super(); this.tools = tools; this.browser = browser; this.job = null; }

  // Try to get adb's own network discovery running. Not required: PhoneDesk also searches by itself.
  async ensureMdns() {
    await this.tools.adbRun(['start-server'], 15000).catch(() => {});
    const out = await this.tools.adbRun(['mdns', 'check'], 10000).catch(e => String(e.message));
    if (!/mdns daemon version/i.test(out)) {
      // Restart the adb server so it picks up ADB_MDNS_OPENSCREEN=1 from our environment.
      await this.tools.adbRun(['kill-server'], 10000).catch(() => {});
      await this.tools.adbRun(['start-server'], 15000).catch(() => {});
    }
  }

  // Services found by adb's discovery and by PhoneDesk's own search, merged.
  async services() {
    const out = await this.tools.adbRun(['mdns', 'services'], 10000).catch(() => '');
    const list = parseMdns(out);
    for (const s of (this.browser ? this.browser.list() : [])) {
      if (!list.find(x => x.type === s.type && x.name === s.name)) list.push({ name: s.name, type: s.type, ip: s.ip, port: s.port });
    }
    return list;
  }

  async start(makeQr) {
    this.cancel();
    const name = 'studio-' + rand(8);
    const pass = rand(10);
    const job = this.job = { name, pass, cancelled: false, startedAt: Date.now() };
    const qr = await makeQr(`WIFI:T:ADB;S:${name};P:${pass};;`);
    this.run(job).catch(err => { if (!job.cancelled) this.emit('status', { state: 'error', message: err.message }); });
    return { qr, name };
  }

  cancel() { if (this.job) this.job.cancelled = true; this.job = null; if (this.browser) this.browser.setFast(false); }

  async run(job) {
    const say = (state, extra = {}) => { if (!job.cancelled) this.emit('status', Object.assign({ state }, extra)); };
    say('checking');
    if (this.browser) this.browser.setFast(true);
    await this.ensureMdns();
    say('waiting');
    let hinted = false;

    // 1. Wait for the phone to announce our pairing service (up to 3 minutes).
    let svc = null;
    while (!job.cancelled && !svc) {
      if (Date.now() - job.startedAt > 180000) throw new Error('No phone scanned the code. Make a new code and try again.');
      svc = (await this.services()).find(s => s.type === 'pairing' && s.name === job.name);
      if (!svc && !hinted && Date.now() - job.startedAt > 30000) {
        hinted = true;
        say('waiting', { message: 'Still looking. If the phone shows “Pairing…”, allow PhoneDesk and adb in Windows Firewall (Private networks), then make a new code.', slow: true });
      }
      if (!svc) await sleep(1000);
    }
    if (job.cancelled) return;

    // 2. Pair.
    say('pairing', { ip: svc.ip });
    const out = await this.tools.adbRun(['pair', `${svc.ip}:${svc.port}`, job.pass], 30000);
    if (!/success/i.test(out)) throw new Error(out.trim().split(/\r?\n/).pop() || 'Pairing failed');

    // 3. Connect. adb usually connects to a paired phone by itself; if not, connect to its service.
    say('connecting', { ip: svc.ip });
    const t0 = Date.now();
    while (!job.cancelled && Date.now() - t0 < 20000) {
      const serial = await this.connectedSerialFor(svc.ip);
      if (serial) { say('connected', { serial, ip: svc.ip }); this.cancel(); return; }
      const conn = (await this.services()).find(s => s.type === 'connect' && s.ip === svc.ip);
      if (conn && Date.now() - t0 > 3000) await this.tools.adbRun(['connect', `${conn.ip}:${conn.port}`], 15000).catch(() => {});
      await sleep(1500);
    }
    if (!job.cancelled) throw new Error('Paired, but the phone didn’t connect. Keep Wireless debugging on and try “Enter address”.');
  }

  // Find a connected device that is this phone (by IP or by its mDNS name).
  async connectedSerialFor(ip) {
    const out = await this.tools.adbRun(['devices'], 10000).catch(() => '');
    const serials = out.split(/\r?\n/).map(l => l.match(/^(\S+)\s+device\b/)).filter(Boolean).map(m => m[1]);
    const byIp = serials.find(s => s.startsWith(ip + ':'));
    if (byIp) return byIp;
    const conn = (await this.services()).filter(s => s.type === 'connect' && s.ip === ip).map(s => s.name);
    return serials.find(s => conn.some(n => s.startsWith(n))) || null;
  }

  // Reconnect phones that were paired before and have Wireless debugging on.
  async autoReconnect() {
    const services = (await this.services()).filter(s => s.type === 'connect');
    if (!services.length) return [];
    const out = await this.tools.adbRun(['devices'], 10000).catch(() => '');
    const done = [];
    for (const s of services) {
      if (out.includes(s.name) || out.includes(`${s.ip}:`)) continue;
      const r = await this.tools.adbRun(['connect', `${s.ip}:${s.port}`], 8000).catch(() => '');
      if (/connected to/i.test(r)) done.push(`${s.ip}:${s.port}`);
    }
    return done;
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

module.exports = { QrPairing, parseMdns };
