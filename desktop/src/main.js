const { app, BrowserWindow, ipcMain, dialog, shell, desktopCapturer, session, Notification, nativeTheme, nativeImage, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');
const { Tools, isNewer } = require('./tools');
const { Devices } = require('./devices');
const { Sessions } = require('./sessions');
const { InputInjector } = require('./input');
const { RemoteServer } = require('./remote-server');
const { QrPairing } = require('./qrpair');
const { MdnsBrowser } = require('./mdns');
const { LinkHub } = require('./link');

// Let the phone reach this PC directly on the LAN for screen casting.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

if (process.platform === 'win32') app.setAppUserModelId('com.thomas.phonedesk');
let win;
let tools, devices, sessions, injector, remote, qrpair, browser, link;
const receivedFiles = [];            // newest first, shown in the Files drawer
const fileIcons = new Map();        // file -> icon used while dragging it out
const linkMirror = new Map(); // phoneId -> { win, opts, videoSession, audioSession }
let lastAutoReconnect = 0;
let castSourceId = null;
let soundOn = true; // phone sound plays on the PC; the sound toggle flips it while windows are open
const infoCache = new Map(); // serial -> { at, info }

function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }

// Tell the user when a newer PhoneDesk is on GitHub. Store copies open the Store page, others the website.
async function checkForUpdate() {
  try {
    const r = await fetch('https://api.github.com/repos/thomaschackoks/phonedesk-android/releases/latest',
      { headers: { 'User-Agent': 'PhoneDesk', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) });
    const v = String((await r.json()).tag_name || '').replace(/^v/, '');
    if (v && isNewer(v, app.getVersion())) send('app:update', { version: v });
  } catch (e) {} // offline or rate-limited: check again next launch
}
const updateUrl = () => process.windowsStore ? 'ms-windows-store://pdp/?productid=9P4T30M2W4GD' : 'https://thomaschackoks.github.io/phonedesk-android/#download';

function createWindow() {
  nativeTheme.themeSource = 'system';
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 980, minHeight: 640,
    backgroundColor: dark ? '#141618' : '#ECEEEA',
    title: 'PhoneDesk',
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 18, y: 20 },
    titleBarOverlay: (process.platform === 'win32' || process.platform === 'linux') ? { color: dark ? '#141618' : '#ECEEEA', symbolColor: dark ? '#E9EBE7' : '#1C2023', height: 56 } : undefined,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.once('did-finish-load', checkForUpdate);
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

app.whenReady().then(async () => {
  tools = new Tools(app.getPath('userData'));
  devices = new Devices(tools);
  sessions = new Sessions(tools);
  injector = new InputInjector();
  remote = new RemoteServer({ pageDir: path.join(__dirname, 'remote') });
  browser = new MdnsBrowser();
  browser.start(); // quietly looks for paired phones so they reconnect by themselves
  browser.on('service', svc => send('mdns:service', svc));
  qrpair = new QrPairing(tools, browser);
  qrpair.on('status', st => send('qrpair:status', st));

  sessions.on('start', s => send('session:start', s));
  sessions.on('exit', e => send('session:exit', e));
  sessions.on('log', e => send('session:log', e));

  remote.on('input', (msg) => injector.handle(msg));
  remote.on('clients', (counts, list) => send('remote:clients', { counts, list }));
  remote.on('viewer-join', id => send('cast:viewer-join', id));
  remote.on('viewer-leave', id => send('cast:viewer-leave', id));
  remote.on('signal', (id, data) => send('cast:signal-in', { id, data }));

  // Screen capture for "Cast PC to phone": hand the chosen screen to getDisplayMedia().
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
    const src = sources.find(s => s.id === castSourceId) || sources.find(s => s.id.startsWith('screen')) || sources[0];
    callback(src ? { video: src, audio: process.platform === 'win32' ? 'loopback' : undefined } : {});
  });

  // Phone app: always listening, so a paired phone can connect any time.
  link = new LinkHub({ version: app.getVersion(), dataDir: app.getPath('userData'), downloadsDir: path.join(app.getPath('downloads'), 'PhoneDesk') });
  remote.apkPath = findApk();
  remote.on('link-upgrade', (req, socket, head) => link.handleUpgrade(req, socket, head));
  remote.listen().then(() => link.startDiscovery(remote.port)).catch(e => console.warn('[link] server', e.message));
  remote.bridgeReply = (id, nonce) => link.bridgeReply(id, nonce);
  wireLink();
  // Keep a route open for phones whose VPN blocks the Wi-Fi (needs USB or Wireless debugging).
  let bridging = false;
  setInterval(() => {
    if (!tools.adb || !remote.server || bridging) return;
    bridging = true;
    devices.openBridges(remote.port).catch(() => {}).finally(() => { bridging = false; });
  }, 5000);

  createWindow();
  setTimeout(() => require('./firewall').ensure(win).catch(e => console.warn('[firewall]', e.message)), 4000);
  tools.locate().then(st => send('tools:status', st));
}).catch((e) => {
  // Never leave the app running with no window: show what went wrong, and open the window anyway.
  console.error('[startup]', e);
  try { dialog.showErrorBox('PhoneDesk had a problem starting', String(e && e.stack || e)); } catch (x) {}
  if (!win) createWindow();
});

function findApk() {
  const places = [
    path.join(process.resourcesPath || '', 'phone-app', 'PhoneDesk.apk'),
    path.join(app.getAppPath(), 'phone-app', 'PhoneDesk.apk'),
    path.join(path.dirname(app.getPath('exe')), 'PhoneDesk.apk'),
    path.join(app.getPath('userData'), 'PhoneDesk.apk')
  ];
  return places.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } }) || places[0];
}

// ---------- Phone app ----------
function linkState(id) { if (!linkMirror.has(id)) linkMirror.set(id, {}); return linkMirror.get(id); }
function phoneName(id) { const p = link.list().find(x => x.id === id); return p ? (p.name || p.model || 'Phone') : 'Phone'; }

// Tell the phone what to share: video while a mirror window is open, sound while either asks for it.
function applyMirror(id) {
  const st = linkState(id);
  const video = !!(st.win && !st.win.isDestroyed());
  const audio = !!st.audioSession || (video && !!(st.opts && st.opts.audio));
  if (!video && !audio) link.send(id, { t: 'mirror-stop' });
  else link.send(id, Object.assign({ t: 'mirror-start', video, audio }, st.opts || {}, { audioBoth: !!st.audioBoth }));
}

function openMirror(id, opts) {
  const st = linkState(id);
  if (opts.audioBoth !== undefined) st.audioBoth = !!opts.audioBoth;
  st.opts = { maxSize: opts.maxSize || 1600, bitrate: opts.bitrate || 8, fps: opts.fps || 60, audio: opts.audio !== false };
  if (st.win && !st.win.isDestroyed()) { st.win.focus(); applyMirror(id); return st.videoSession; }
  const name = phoneName(id);
  const w = new BrowserWindow({
    width: 400, height: 820, minWidth: 220, minHeight: 300, title: name, backgroundColor: '#000000', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  w.loadFile(path.join(__dirname, 'renderer', 'mirror.html'), { query: { id, name } });
  st.win = w;
  st.videoSession = sessions.addVirtual('mirror', 'link:' + id, name, () => { if (!w.isDestroyed()) w.close(); });
  w.on('closed', () => {
    st.win = null;
    if (st.videoSession) sessions.endVirtual(st.videoSession.id);
    st.videoSession = null;
    applyMirror(id);
  });
  applyMirror(id);
  return st.videoSession;
}

// Small helper windows for the phone app: the camera picture, and a typing window.
function openHelperWindow(id, mode, size, kind, onClose) {
  const st = linkState(id);
  const key = mode + 'Win';
  if (st[key] && !st[key].isDestroyed()) { st[key].focus(); return st[mode + 'Session']; }
  const name = phoneName(id);
  const w = new BrowserWindow({
    width: size[0], height: size[1], minWidth: 260, minHeight: 200, title: `${name} · ${mode === 'camera' ? 'Camera' : 'Keyboard'}`,
    backgroundColor: '#000000', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  w.loadFile(path.join(__dirname, 'renderer', 'mirror.html'), { query: { id, name, mode } });
  st[key] = w;
  st[mode + 'Session'] = sessions.addVirtual(kind, 'link:' + id, name, () => { if (!w.isDestroyed()) w.close(); });
  w.on('closed', () => {
    st[key] = null;
    if (st[mode + 'Session']) sessions.endVirtual(st[mode + 'Session'].id);
    st[mode + 'Session'] = null;
    if (onClose) onClose();
  });
  return st[mode + 'Session'];
}

function openCamera(id, opts) {
  const s = openHelperWindow(id, 'camera', [720, 440], 'camera', () => link.send(id, { t: 'camera-stop' }));
  link.send(id, { t: 'camera-start', front: !!opts.front, maxSize: 1280, bitrate: 6, fps: 30 });
  return s;
}

function openKeys(id) { return openHelperWindow(id, 'keys', [440, 320], 'hid'); }

function startLinkAudio(id, opts = {}) {
  const st = linkState(id);
  st.audioBoth = !!opts.audioBoth;
  if (st.audioSession) return st.audioSession;
  st.audioSession = sessions.addVirtual('audio', 'link:' + id, phoneName(id), () => {
    sessions.endVirtual(st.audioSession.id); st.audioSession = null; applyMirror(id);
  });
  applyMirror(id);
  return st.audioSession;
}

function endLinkSessions(id) {
  const st = linkState(id);
  if (st.audioSession) { sessions.endVirtual(st.audioSession.id); st.audioSession = null; }
  if (st.win && !st.win.isDestroyed()) st.win.close();
  if (st.cameraWin && !st.cameraWin.isDestroyed()) st.cameraWin.close();
  if (st.keysWin && !st.keysWin.isDestroyed()) st.keysWin.close();
}

function toMirror(id, ch, data, which = 'win') { const w = linkState(id)[which]; if (w && !w.isDestroyed()) w.webContents.send(ch, data); }

function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  if (onClick) n.on('click', onClick);
  n.show();
}

// A small pop-up in the corner of the screen, with buttons. Used when files arrive from the phone.
let toastWin = null, toastActions = {}, toastTimer = null;
function closeToast() { clearTimeout(toastTimer); if (toastWin && !toastWin.isDestroyed()) toastWin.close(); toastWin = null; }
function showToast({ title, body, buttons }) {
  try {
    closeToast();
    toastActions = {};
    for (const b of buttons) toastActions[b.action] = b.run;
    const W = 392, H = 150;
    const wa = screen.getPrimaryDisplay().workArea;
    const w = new BrowserWindow({
      width: W, height: H, x: wa.x + wa.width - W - 8, y: wa.y + wa.height - H - 8,
      frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
      alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, hasShadow: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
    });
    toastWin = w;
    w.setAlwaysOnTop(true, 'screen-saver');
    w.loadFile(path.join(__dirname, 'renderer', 'toast.html'), { query: { title, body, buttons: JSON.stringify(buttons.map(b => ({ label: b.label, action: b.action }))) } });
    w.once('ready-to-show', () => { if (!w.isDestroyed()) w.showInactive(); });
    w.on('closed', () => { if (toastWin === w) toastWin = null; });
    toastTimer = setTimeout(closeToast, 12000);
    return true;
  } catch (e) { console.warn('[toast]', e.message); return false; }
}
ipcMain.on('toast:action', (e, action) => {
  if (!toastWin || toastWin.isDestroyed() || e.sender !== toastWin.webContents) return;
  const run = toastActions[action];
  closeToast();
  if (run) try { run(); } catch (err) { console.warn('[toast]', err.message); }
});

function wireLink() {
  link.on('phones', () => send('link:phones'));
  link.on('online', (id) => {
    const p = link.list().find(x => x.id === id);
    if (p && p.app && p.app !== app.getVersion())
      send('link:toast', { kind: 'err', text: `${p.name || 'The phone'} has app ${p.app}, this PC has ${app.getVersion()}. Install the latest version on both.` });
  });
  link.on('pair-request', (p) => {
    send('link:pair', p);
    if (win && !win.isFocused()) {
      win.flashFrame(true);
      notify(`${p.name} wants to connect`, `Check that the phone shows ${p.code}, then click Connect in PhoneDesk.`, () => { win.show(); win.focus(); });
    }
  });
  link.on('pair-cancel', (id) => send('link:pair-cancel', id));
  link.on('offline', (id) => endLinkSessions(id));
  link.on('video', (id, buf) => toMirror(id, 'mirror:frame', buf));
  link.on('audio', (id, buf) => send('link:audio', buf));
  link.on('mirror-state', (id, o) => {
    toMirror(id, 'mirror:state', o);
    if (o.state === 'size') {
      const w = linkState(id).win;
      if (w && !w.isDestroyed() && o.w && o.h) {
        const [, ch] = w.getContentSize();
        w.setAspectRatio(o.w / o.h);
        w.setContentSize(Math.max(220, Math.round(ch * o.w / o.h)), ch);
      }
    }
    if (o.state === 'stopped' || o.state === 'failed') endLinkSessions(id);
    if (o.state === 'declined') { send('link:toast', { kind: 'err', text: 'Screen sharing was cancelled on the phone.' }); endLinkSessions(id); }
  });
  link.on('mirror-request', (id) => send('link:mirror-request', id));
  // Features started or stopped from the phone's screen.
  link.on('start-request', (id, o) => {
    try {
      if (o.what === 'mirror') send('link:mirror-request', id);      // the app starts it with the chosen quality
      else if (o.what === 'audio') { setSound(true); startLinkAudio(id); }
      else if (o.what === 'camera') openCamera(id, { front: !!o.front });
      else if (o.what === 'keys') openKeys(id);
    } catch (e) { send('link:toast', { kind: 'err', text: String(e && e.message || e) }); }
  });
  link.on('stop-request', (id, o) => {
    const st = linkState(id);
    const close = (w) => { if (w && !w.isDestroyed()) w.close(); };
    if (o.what === 'mirror') close(st.win);
    else if (o.what === 'camera') close(st.cameraWin);
    else if (o.what === 'keys') close(st.keysWin);
    else if (o.what === 'audio') setSound(false);
  });
  link.on('camera-video', (id, buf) => toMirror(id, 'mirror:frame', buf, 'cameraWin'));
  link.on('camera-state', (id, o) => {
    toMirror(id, 'mirror:state', o, 'cameraWin');
    const w = linkState(id).cameraWin;
    if (o.state === 'size' && w && !w.isDestroyed() && o.w && o.h) {
      const turned = o.rotate === 90 || o.rotate === 270;
      const ratio = turned ? o.h / o.w : o.w / o.h;
      const [, ch] = w.getContentSize();
      w.setAspectRatio(ratio);
      w.setContentSize(Math.max(260, Math.round(ch * ratio)), ch);
    }
    if (o.state === 'declined' || o.state === 'failed') {
      send('link:toast', { kind: 'err', text: o.message || 'The camera didn’t start on the phone.' });
      if (w && !w.isDestroyed()) w.close();
    }
    if (o.state === 'stopped' && w && !w.isDestroyed()) w.close();
  });
  // The phone app opens the trackpad / keyboard / PC screen in itself; give it the page's address.
  link.on('remote-open', async (id, o) => {
    try {
      const info = await remote.start();
      injector.start();
      link.send(id, { t: 'remote', port: info.port, token: info.token, view: o.view || 'pad' });
    } catch (e) { link.send(id, { t: 'remote', error: e.message }); }
  });
  link.on('need', (id, what) => {
    toMirror(id, 'mirror:need', what);
    send('link:need', { id, what });
  });
  link.on('notif', (id, o) => notify(o.title || o.app, o.title ? `${o.app}: ${o.text}` : o.text));
  // Files from the phone: tell the person, and keep a list they can open, reveal or drag out.
  let batch = [], batchT = null;
  link.on('file-received', async (id, f) => {
    let size = 0; try { size = fs.statSync(f.file).size; } catch (e) {}
    try { fileIcons.set(f.file, await app.getFileIcon(f.file, { size: 'normal' })); } catch (e) {}
    const item = { phone: phoneName(id), name: f.name, file: f.file, size, at: Date.now() };
    receivedFiles.unshift(item); receivedFiles.length = Math.min(receivedFiles.length, 50);
    send('files:received', item);
    // One notification for a whole batch of files. Clicking it opens the folder.
    batch.push(item);
    clearTimeout(batchT);
    batchT = setTimeout(() => {
      const list = batch; batch = [];
      const names = list.length === 1 ? list[0].name : list.slice(0, 3).map(x => x.name).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');
      const phone = list[0].phone;
      const openFolder = () => shell.openPath(link.downloadsDir);
      const buttons = list.length === 1
        ? [{ label: 'View file', action: 'view', run: () => shell.openPath(list[0].file) }, { label: 'Open folder', action: 'folder', run: () => shell.showItemInFolder(list[0].file) }]
        : [{ label: 'Open folder', action: 'folder', run: openFolder }];
      const shown = showToast({ title: list.length === 1 ? `Received from ${phone}` : `Received ${list.length} files from ${phone}`, body: names, buttons });
      if (!shown) notify(`Received from ${phone}`, names, openFolder);
    }, 1200);
  });
  link.on('file-failed', (id, f) => {
    send('link:toast', { kind: 'err', text: `Couldn't save ${f.name}: ${f.error}` });
    notify(`Couldn't save a file from ${phoneName(id)}`, `${f.name}: ${f.error}`);
  });
}

app.on('window-all-closed', () => {
  qrpair && qrpair.cancel();
  browser && browser.stop();
  sessions && sessions.stopAll();
  injector && injector.stop();
  link && link.stop();
  remote && remote.shutdown();
  app.quit();
});

const handle = (ch, fn) => ipcMain.handle(ch, async (e, ...args) => {
  try { return { ok: true, data: await fn(...args) }; }
  catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

// Tools
handle('tools:status', () => tools.locate());
handle('tools:install', () => tools.install(p => send('tools:progress', p)));
handle('tools:folder', () => shell.openPath(tools.toolsDir));

// Devices (info is cached so polling stays light)
handle('devices:list', async () => {
  const phones = link.list().map(p => ({
    serial: 'link:' + p.id, state: 'device', via: 'app', wireless: true,
    maker: p.maker, model: p.name || p.model, android: p.android, sdk: p.sdk,
    battery: p.battery, charging: p.charging, control: p.control, audio: p.audio, notif: p.notif
  }));
  if (!tools.adb) return phones;
  return phones.concat(await adbDevices());
});

async function adbDevices() {
  // Every 10 s, quietly reconnect phones paired before that have Wireless debugging on.
  if (Date.now() - lastAutoReconnect > 10000) { lastAutoReconnect = Date.now(); qrpair.autoReconnect().catch(() => {}); }
  const out = await tools.adbRun(['devices', '-l'], 15000);
  const list = [];
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(\S+)\s+(device|unauthorized|offline|authorizing|no permissions)\b(.*)$/);
    if (!m || line.startsWith('List of')) continue;
    const [, serial, state, rest] = m;
    const d = { serial, state, model: ((rest.match(/model:(\S+)/) || [])[1] || serial).replace(/_/g, ' '),
      wireless: /:\d+$/.test(serial) || serial.includes('._adb-tls-connect.') };
    if (state === 'device') {
      const c = infoCache.get(serial);
      if (!c || Date.now() - c.at > 30000) {
        try { infoCache.set(serial, { at: Date.now(), info: await devices.info(serial) }); } catch (e) {}
      }
      Object.assign(d, (infoCache.get(serial) || {}).info || {});
    }
    list.push(d);
  }
  return list;
}
const isLink = (serial) => typeof serial === 'string' && serial.startsWith('link:');
const linkId = (serial) => serial.slice(5);
const NEEDS_DEBUG = 'This needs USB debugging. Plug the phone in once with USB debugging on to use it.';

handle('devices:toWifi', (serial) => devices.toWifi(serial));
handle('devices:pair', (hp, code) => devices.pair(hp, code));
handle('devices:connect', async (hp) => {
  let addr = String(hp || '').trim();
  // Only an IP given? Use the port the phone announced on the network, if PhoneDesk has seen it.
  if (addr && !addr.includes(':')) {
    const svc = browser.list('connect').find(x => x.ip === addr);
    if (svc) addr = `${svc.ip}:${svc.port}`;
  }
  try { return await devices.connect(addr); }
  catch (e) {
    const msg = String(e.message);
    if (/refused|10061/i.test(msg)) throw new Error('The phone was found, but it isn’t accepting connections on that port. Pair it first with the QR or # tab, or enter the IP and port shown on the phone’s Wireless debugging screen.');
    if (/authenticat|unauthorized/i.test(msg)) throw new Error('This phone hasn’t been paired with this PC yet. Pair it first with the QR or # tab.');
    if (/timed out|10060|no route/i.test(msg)) throw new Error('Couldn’t reach the phone. Check that it’s on the same Wi-Fi as this PC and that Wireless debugging is on.');
    throw e;
  }
});
handle('qrpair:start', () => qrpair.start(text => QRCode.toDataURL(text, { margin: 1, width: 300, errorCorrectionLevel: 'M', color: { dark: '#1C2023', light: '#FFFFFF' } })));
handle('qrpair:cancel', () => { qrpair.cancel(); return true; });
// While the code-pairing tab is open, search fast and report phones so the address fields fill in by themselves.
handle('mdns:watch', (on) => { browser.setFast(!!on); return browser.list(); });
handle('devices:disconnect', (serial) => { if (isLink(serial)) { link.forget(linkId(serial)); return true; } return devices.disconnect(serial); });
// Switch where the phone's sound plays while it is being shared: only on the PC, or on the PC and the phone.
handle('audio:both', (serial, both) => { if (!isLink(serial)) return false; const id = linkId(serial), st = linkState(id); st.audioBoth = !!both; if (st.audioSession || (st.win && !st.win.isDestroyed())) applyMirror(id); return true; });
handle('devices:key', (serial, k) => { if (isLink(serial)) { link.send(linkId(serial), { t: 'key', k }); return true; } return devices.key(serial, k); });
handle('devices:panel', (serial, which) => isLink(serial) ? link.send(linkId(serial), { t: 'key', k: which === 'settings' ? 'quick' : 'notifications' }) : which === 'settings' ? devices.quickSettings(serial) : which === 'collapse' ? devices.collapse(serial) : devices.notifications(serial));
handle('devices:apps', (serial) => { if (isLink(serial)) throw new Error(NEEDS_DEBUG); return devices.apps(serial); });
handle('devices:prepareDesktop', (serial) => { if (isLink(serial)) throw new Error(NEEDS_DEBUG); return devices.prepareDesktop(serial); });
handle('devices:reboot', (serial) => tools.adbRun(['-s', serial, 'reboot'], 15000));
handle('devices:screenshot', async (serial) => {
  if (isLink(serial)) { link.send(linkId(serial), { t: 'key', k: 'screenshot' }); return 'phone'; }
  const png = await devices.screenshot(serial);
  const dir = path.join(app.getPath('pictures'), 'PhoneDesk');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `phone-${stamp()}.png`);
  fs.writeFileSync(file, png);
  shell.showItemInFolder(file);
  return file;
});
handle('devices:install', async (serial, file) => {
  if (isLink(serial)) {
    if (!file) return null;
    await link.sendFiles(linkId(serial), [file]);
    throw new Error('Sent the APK to the phone’s Downloads. Open it there to install (installing directly needs USB debugging).');
  }
  if (!file) {
    const r = await dialog.showOpenDialog(win, { title: 'Install app on phone', filters: [{ name: 'Android app', extensions: ['apk'] }], properties: ['openFile'] });
    if (r.canceled) return null; file = r.filePaths[0];
  }
  const out = await devices.install(serial, file);
  if (!/Success/i.test(out)) throw new Error(out.trim().split(/\r?\n/).pop());
  return path.basename(file);
});
handle('devices:push', async (serial, files) => {
  if (!files || !files.length) {
    const r = await dialog.showOpenDialog(win, { title: 'Send files to phone (Downloads folder)', properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return null; files = r.filePaths;
  }
  if (isLink(serial)) return link.sendFiles(linkId(serial), files);
  for (const f of files) await devices.push(serial, f);
  return files.map(f => path.basename(f));
});

// Sound on PC, switched live. Phone-app phones stop or resume sending sound at once (the phone's own
// speaker comes back when it's off); USB windows restart with or without sound.
handle('app:openUpdate', () => shell.openExternal(updateUrl()));
handle('sound:get', () => soundOn);
handle('sound:set', (on) => setSound(on));
function setSound(on) {
  soundOn = !!on;
  for (const [id, st] of linkMirror) {
    const mirroring = st.win && !st.win.isDestroyed();
    if (st.opts) st.opts.audio = soundOn;
    if (!soundOn && st.audioSession) { st.soundPaused = true; sessions.stop(st.audioSession.id); }
    else if (soundOn && st.soundPaused) { st.soundPaused = false; if (link.isOnline(id)) startLinkAudio(id, { audioBoth: st.audioBoth }); }
    else if (mirroring) applyMirror(id);
  }
  sessions.setAudio(soundOn);
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('sound:state', soundOn);
  return soundOn;
}

// scrcpy windows
handle('session:start', (kind, serial, opts = {}) => {
  if (isLink(serial)) {
    const id = linkId(serial);
    if (!link.isOnline(id)) throw new Error('The phone isn’t connected.');
    if (kind === 'mirror') return openMirror(id, opts);
    if (kind === 'audio') return startLinkAudio(id, opts);
    if (kind === 'camera') return openCamera(id, { front: opts.facing === 'front' });
    if (kind === 'hid') return openKeys(id);
    throw new Error(NEEDS_DEBUG);
  }
  if (opts.record) {
    const dir = path.join(app.getPath('videos'), 'PhoneDesk');
    fs.mkdirSync(dir, { recursive: true });
    opts.record = path.join(dir, `${kind}-${stamp()}.mp4`);
  }
  return sessions.start(kind, serial, opts);
});
handle('session:stop', (id) => sessions.stop(id));
handle('session:list', () => sessions.list());
handle('open:videos', () => { const d = path.join(app.getPath('videos'), 'PhoneDesk'); fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); });

// Phone remote (trackpad / keyboard / PC cast)
handle('remote:start', async () => {
  const info = await remote.start();
  injector.start();
  info.qr = await Promise.all(info.urls.slice(0, 3).map(u => QRCode.toDataURL(u, { margin: 1, width: 280, color: { dark: '#0b0d12', light: '#ffffff' } })));
  info.inputSupported = injector.supported;
  return info;
});
handle('remote:stop', () => { remote.stop(); injector.stop(); return true; });
handle('remote:info', () => remote.info());

handle('cast:sources', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
  return sources.slice(0, 16).map(s => ({ id: s.id, name: s.name, thumb: s.thumbnail.toDataURL(), screen: s.id.startsWith('screen') }));
});
handle('cast:select', (id) => { castSourceId = id; return true; });
handle('cast:state', (on) => {
  remote.setCast(!!on);
  if (on) {
    // Open the screen view on every connected phone, so the person doesn't have to find the tab.
    remote.start().then(info => { for (const p of link.list()) link.send(p.id, { t: 'open-screen', port: info.port, token: info.token, view: 'screen' }); }).catch(() => {});
  }
  return remote.viewers();
});
handle('cast:signal', (id, data) => { remote.send(id, { t: 'signal', data }); return true; });

// Phone app pairing and info
handle('link:approve', (id, ok) => link.approve(id, !!ok));
// The phone downloads its app from GitHub (always current, and it works even when this PC's firewall or network blocks the phone).
const APK_URL = 'https://github.com/thomaschackoks/phonedesk-android/releases/latest/download/PhoneDesk.apk';
handle('link:info', async () => {
  const hosts = remote.hosts();
  return {
    pc: require('os').hostname(), hosts, port: remote.port, apk: true, apkUrl: APK_URL,
    apkQr: await QRCode.toDataURL(APK_URL, { margin: 1, width: 260, color: { dark: '#1C2023', light: '#FFFFFF' } }),
    paired: Object.keys(link.data.phones).length
  };
});
handle('link:apkFolder', () => { const d = path.dirname(remote.apkPath); fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); });

// Mirror window → phone
// Phone storage on the PC: browse the phone's files and copy them over the Wi-Fi link.
const storagePhone = () => { const id = link.firstOnline(); if (!id) throw new Error('No phone connected. Connect the phone app first.'); return id; };
handle('storage:list', async (rel) => {
  try { return { name: phoneName(storagePhone()), ...(await link.fsList(storagePhone(), rel)) }; }
  catch (e) { if (e.code === 'access') return { denied: true }; throw e; }
});
handle('storage:get', async (rel, mode) => {
  const id = storagePhone();
  const name = path.basename(String(rel)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'file';
  const dest = mode === 'open'
    ? path.join(app.getPath('temp'), 'PhoneDesk', Date.now() + '-' + name)
    : path.join(link.downloadsDir, 'Phone storage', name);
  const file = await link.fsGet(id, rel, dest);
  if (mode === 'open') await shell.openPath(file); else shell.showItemInFolder(file);
  return file;
});
handle('files:received', () => receivedFiles.filter(f => { try { return fs.existsSync(f.file); } catch (e) { return false; } }));
handle('files:reveal', (file) => { if (receivedFiles.some(f => f.file === file)) shell.showItemInFolder(file); return true; });
handle('files:open', (file) => { if (receivedFiles.some(f => f.file === file)) return shell.openPath(file).then(() => true); return false; });
handle('files:folder', () => { const d = link.downloadsDir; fs.mkdirSync(d, { recursive: true }); return shell.openPath(d).then(() => true); });
// Dragging a received file out of the window onto the desktop, a folder or another app.
ipcMain.on('files:drag', (e, file) => {
  if (!receivedFiles.some(f => f.file === file)) return;
  const icon = fileIcons.get(file) || nativeImage.createEmpty();
  try { e.sender.startDrag({ file, icon }); } catch (err) { console.warn('[drag]', err.message); }
});
ipcMain.on('mirror:input', (e, id, msg) => { if (msg && typeof msg.t === 'string') link.send(id, msg); });
ipcMain.on('mirror:keyframe', (e, id, src) => link.send(id, { t: 'keyframe', src: src || 'screen' }));
handle('mirror:files', (id, files) => link.sendFiles(id, files));

// Keep the Windows caption buttons in step with the app theme.
handle('theme:set', ({ color, symbol }) => {
  if ((process.platform === 'win32' || process.platform === 'linux') && win && color) win.setTitleBarOverlay({ color, symbolColor: symbol, height: 56 });
  if (win && color) win.setBackgroundColor(color);
  return true;
});
handle('open:external', (url) => shell.openExternal(url));
handle('notify', (title, body) => { if (Notification.isSupported()) new Notification({ title, body, silent: true }).show(); return true; });

function stamp() { return new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19); }
