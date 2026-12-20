(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const pd = window.pd;

  // macOS: room for the window buttons at the top left.
  document.body.classList.add('os-' + (pd.platform || 'win32'));

  // ---------- State ----------
  const S = {
    tools: null, devices: [], serial: null, sessions: new Map(),
    apps: { serial: null, list: [] }, appShape: 'phone', showSystem: false,
    remote: null, remoteIdx: 0, clients: { pads: 0, viewers: 0 },
    cast: { on: false, stream: null, peers: new Map(), source: null, mode: 'detail', fps: 60, audio: true },
    sheet: null,
    settings: Object.assign({ maxSize: '1600', fps: '60', bitrate: '8', codec: 'h264', lowLatency: true, alwaysOnTop: false, hidKeyboard: false, stayAwake: true, preset: 'balanced' }, load('pd-settings')),
    opts: Object.assign({ 'mirror.audio': true, 'mirror.screenOff': false, 'mirror.record': false, 'desktop.shape': 'desktop1080', 'camera.front': false, 'audio.audioBoth': false }, load('pd-opts'))
  };
  function load(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------- Art, icons, tooltips, toasts ----------
  function paint(root = document) {
    $$('i[data-i]', root).forEach(el => { if (!el.firstChild) el.innerHTML = icon(el.dataset.i); });
    $$('[data-scene]', root).forEach(el => { if (!el.firstChild) el.innerHTML = SCENES[el.dataset.scene] || ''; });
  }
  paint();

  const tip = $('#tip');
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) { tip.classList.remove('show'); return; }
    tip.textContent = t.dataset.tip;
    const r = t.getBoundingClientRect();
    let left = r.left + r.width / 2 - tip.offsetWidth / 2;
    left = Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, left));
    const below = r.bottom + 8 + tip.offsetHeight < window.innerHeight;
    tip.style.left = left + 'px';
    tip.style.top = (below ? r.bottom + 8 : r.top - tip.offsetHeight - 8) + 'px';
    tip.classList.add('show');
  });
  function toast(msg, kind = 'ok') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.innerHTML = `<span class="ti">${icon(kind === 'err' ? 'x' : 'check')}</span><div>${esc(msg)}</div>`;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 250); }, kind === 'err' ? 7000 : 3000);
  }
  async function act(fn, okMsg) {
    try { const r = await fn(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg); return r; }
    catch (e) { toast(e.message, 'err'); return undefined; }
  }

  // ---------- Theme ----------
  const themeOrder = ['system', 'light', 'dark'];
  const themeIcon = { system: 'auto', light: 'sun', dark: 'moon' };
  const themeTip = { system: 'Theme: match Windows', light: 'Theme: light', dark: 'Theme: dark' };
  const mq = matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const pref = document.documentElement.dataset.pref || 'system';
    const dark = pref === 'dark' || (pref === 'system' && mq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const b = $('#themeBtn'); b.dataset.tip = themeTip[pref]; b.innerHTML = icon(themeIcon[pref]);
    const cs = getComputedStyle(document.documentElement);
    pd.call('theme:set', { color: cs.getPropertyValue('--ground').trim(), symbol: cs.getPropertyValue('--ink').trim() }).catch(() => {});
  }
  $('#themeBtn').addEventListener('click', () => {
    const cur = document.documentElement.dataset.pref || 'system';
    const next = themeOrder[(themeOrder.indexOf(cur) + 1) % 3];
    document.documentElement.dataset.pref = next;
    try { localStorage.setItem('pd-theme', next); } catch (e) {}
    applyTheme();
    tip.textContent = themeTip[next];
  });
  mq.addEventListener('change', applyTheme);
  applyTheme();

  // ---------- Views ----------
  // The phone app needs nothing installed on the PC; the scrcpy setup only appears for the USB-debugging route.
  function view() {
    const ready = S.tools && S.tools.ready;
    const dev = cur();
    const setup = !!S.showSetup && !ready && !dev;
    $('#setupView').hidden = !setup;
    $('#connectView').hidden = !S.tools || !!dev || setup;
    $('#tiles').hidden = !dev;
    $('#dock').hidden = !dev;
    $('#deviceChip').style.visibility = S.tools ? '' : 'hidden';
    paintForDevice(dev);
    if (!dev && !setup) loadAppInfo();
  }

  // Tiles the phone app can't do (they need USB debugging) are shown locked.
  const APP_LOCKED = ['desktop', 'apps'];
  const isApp = (d) => d && d.via === 'app';
  function paintForDevice(d) {
    const app = isApp(d);
    $$('.tile').forEach(t => t.classList.toggle('locked', app && APP_LOCKED.includes(t.dataset.k)));
    $$('[data-opt="mirror.screenOff"], [data-opt="mirror.record"]').forEach(o => o.classList.toggle('hide', app));
  }

  // ---------- Tools ----------
  pd.on('tools:status', setTools);
  pd.on('tools:progress', (p) => {
    $('#installArc').style.strokeDashoffset = String(119.4 * (1 - p.pct / 100));
    $('#installPct').textContent = p.pct + '%';
  });
  function setTools(st) {
    S.tools = st;
    $('#engineInfo').textContent = st.ready ? `scrcpy ${st.version}` : 'Engine not installed';
    if (st.ready) S.showSetup = false;
    view();
    refreshDevices(true);
  }
  $('#installBtn').addEventListener('click', async () => {
    $('#installBtn').hidden = true; $('#installProg').hidden = false;
    const st = await act(() => pd.call('tools:install'), 'Engine ready');
    $('#installBtn').hidden = false; $('#installProg').hidden = true;
    if (st) setTools(st);
  });
  $('#recheck').addEventListener('click', async () => { const st = await act(() => pd.call('tools:status')); if (st) setTools(st); });
  $('#updateEngine').addEventListener('click', async () => { toast('Downloading the latest scrcpy…'); const st = await act(() => pd.call('tools:install'), 'Engine updated'); if (st) setTools(st); });
  $('#openTools').addEventListener('click', () => pd.call('tools:folder'));

  // ---------- Devices ----------
  let polling = false;
  async function refreshDevices(force) {
    if (!S.tools || polling) return;
    polling = true;
    try {
      const list = await pd.call('devices:list');
      const before = JSON.stringify(S.devices) + S.serial;
      S.devices = list;
      const ready = list.filter(d => d.state === 'device');
      if (!ready.find(d => d.serial === S.serial)) S.serial = ready[0] ? ready[0].serial : null;
      if (force || before !== JSON.stringify(list) + S.serial) { renderChip(); if (!$('#deviceMenu').hidden) renderMenu(); view(); }
    } catch (e) { if (force) toast(e.message, 'err'); }
    polling = false;
  }
  setInterval(() => refreshDevices(), 3000);

  function cur() { return S.devices.find(d => d.serial === S.serial && d.state === 'device'); }
  function need() { const d = cur(); if (!d) toast('Connect a phone first', 'err'); return d; }
  const devName = (d) => [d.maker, d.model].filter(Boolean).join(' ') || d.serial;
  const batt = (d) => d.battery == null ? '' :
    `<span class="batt"><b style="width:${Math.max(8, d.battery)}%"></b></span>${d.charging ? icon('bolt') : ''}${d.battery}%`;

  function renderChip() {
    const d = cur();
    $('#dcName').textContent = d ? devName(d) : (S.devices.length ? 'Waiting for “Allow”' : 'No phone');
    $('#dcBatt').innerHTML = d ? batt(d) : '';
    $('#dcDot').classList.toggle('on', !!d);
  }
  function renderMenu() {
    const m = $('#deviceMenu');
    m.innerHTML = S.devices.map(d => {
      const ok = d.state === 'device';
      const meta = !ok ? (d.state === 'unauthorized' ? 'Tap “Allow” on the phone' : esc(d.state))
        : isApp(d) ? `<span class="badge">App</span>${d.android ? 'Android ' + esc(d.android) : ''}`
        : `${icon(d.wireless ? 'wifi' : 'usb')}${d.android ? 'Android ' + esc(d.android) : ''}`;
      return `<button class="menu-item ${d.serial === S.serial ? 'sel' : ''} ${ok ? '' : 'warn'}" data-serial="${esc(d.serial)}" ${ok ? '' : 'data-off'}>
        <span class="mi-ico">${icon('phone')}</span><span class="mi-name">${esc(devName(d))}</span><span class="mi-meta">${meta}</span>
        ${d.wireless ? `<span class="round sm x" data-disc="${esc(d.serial)}" data-tip="${isApp(d) ? 'Forget this phone' : 'Disconnect'}">${icon('x')}</span>` : ''}</button>`;
    }).join('') + `${S.devices.length ? '<hr>' : ''}<button class="menu-item" id="menuApp"><span class="mi-ico">${icon('plus')}</span><span class="mi-name">Add a phone with the app</span></button>
      <button class="menu-item" id="menuWifi"><span class="mi-ico">${icon('wifi')}</span><span class="mi-name">Wireless debugging</span></button>`;
    $$('.menu-item[data-serial]', m).forEach(b => b.addEventListener('click', (e) => {
      const disc = e.target.closest('[data-disc]');
      if (disc) {
        e.stopPropagation();
        const app = disc.dataset.disc.startsWith('link:');
        act(() => pd.call('devices:disconnect', disc.dataset.disc), app ? 'Phone forgotten. Pair it again from the app.' : 'Disconnected').then(() => refreshDevices(true));
        return;
      }
      if (b.hasAttribute('data-off')) return;
      S.serial = b.dataset.serial; S.apps.serial = null; m.hidden = true; renderChip(); view();
    }));
    $('#menuWifi').addEventListener('click', () => { m.hidden = true; if (S.tools && S.tools.ready) openWifi(); else { S.showSetup = true; view(); } });
    $('#menuApp').addEventListener('click', () => { m.hidden = true; openAppModal(); });
  }
  $('#deviceChip').addEventListener('click', (e) => {
    e.stopPropagation();
    const m = $('#deviceMenu'); m.hidden = !m.hidden; if (!m.hidden) renderMenu();
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#deviceMenu')) $('#deviceMenu').hidden = true; });

  // Phone controls dock
  $$('#dock [data-key]').forEach(b => b.addEventListener('click', () => need() && act(() => pd.call('devices:key', S.serial, b.dataset.key))));
  $$('#dock [data-panel]').forEach(b => b.addEventListener('click', () => need() && act(() => pd.call('devices:panel', S.serial, b.dataset.panel))));
  $('#shotBtn').addEventListener('click', () => need() && act(() => pd.call('devices:screenshot', S.serial), r => r === 'phone' ? 'Screenshot saved on the phone' : 'Screenshot saved to Pictures'));

  // ---------- Tile options ----------
  const SHAPES = [['desktop1080', '1080p'], ['desktop1440', '1440p'], ['wide', 'Large']];
  function paintOpts() {
    $$('[data-opt]').forEach(b => b.classList.toggle('on', !!S.opts[b.dataset.opt]));
    $$('[data-cycle="desktop.shape"]').forEach(b => { b.textContent = (SHAPES.find(s => s[0] === S.opts['desktop.shape']) || SHAPES[0])[1]; });
  }
  $$('[data-opt]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation(); const k = b.dataset.opt; S.opts[k] = !S.opts[k]; save('pd-opts', S.opts); paintOpts();
    if (k === 'audio.audioBoth' && S.serial) pd.call('audio:both', S.serial, S.opts[k]).catch(() => {});
    if (k === 'mirror.audio') pd.call('sound:set', S.opts[k]).catch(() => {});
    tip.textContent = b.dataset.tip + (S.opts[k] ? ' · on' : ' · off');
  }));
  $$('[data-cycle]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const i = SHAPES.findIndex(s => s[0] === S.opts['desktop.shape']);
    S.opts['desktop.shape'] = SHAPES[(i + 1) % SHAPES.length][0]; save('pd-opts', S.opts); paintOpts();
  }));
  $('#prepDesktop').addEventListener('click', async (e) => {
    e.stopPropagation(); if (!need()) return;
    await act(() => pd.call('devices:prepareDesktop', S.serial), 'Desktop mode prepared. Restart the phone once.');
  });
  paintOpts();

  // Sound on PC: the dock button, the Mirror tile option and the mirror window's button all flip it live.
  function paintSound(on) {
    S.opts['mirror.audio'] = on; save('pd-opts', S.opts); paintOpts();
    const b = $('#soundBtn');
    b.setAttribute('aria-pressed', on); b.dataset.tip = on ? 'Phone sound on PC: on' : 'Phone sound on PC: off';
    b.innerHTML = icon(on ? 'sound' : 'soundoff');
  }
  $('#soundBtn').addEventListener('click', () => act(() => pd.call('sound:set', !S.opts['mirror.audio']), on => on ? 'Sound on PC' : 'Sound back on the phone'));
  pd.on('sound:state', paintSound);
  pd.call('sound:set', S.opts['mirror.audio']).then(paintSound).catch(() => {});
  pd.on('session:start', (s) => { S.sessions.set(s.id, s); paintLive(); });

  // A newer PhoneDesk is out: a notice that stays until it's used or closed.
  pd.on('app:update', ({ version }) => {
    const el = document.createElement('div');
    el.className = 'toast update';
    el.innerHTML = `<span class="ti">${icon('refresh')}</span><div>PhoneDesk ${esc(version)} is available.</div><button class="tb">Update</button><button class="tb" aria-label="Close">${icon('x')}</button>`;
    const [go, close] = el.querySelectorAll('button');
    go.addEventListener('click', () => { act(() => pd.call('app:openUpdate')); el.remove(); });
    close.addEventListener('click', () => el.remove());
    $('#toasts').appendChild(el);
  });

  // ---------- Starting phone windows ----------
  function quality() {
    const s = S.settings;
    return { maxSize: Number(s.maxSize) || 0, fps: Number(s.fps), bitrate: Number(s.bitrate), codec: s.codec,
      lowLatency: s.lowLatency, alwaysOnTop: s.alwaysOnTop, hidKeyboard: s.hidKeyboard };
  }
  function optsFor(kind) {
    const o = quality(); const d = cur(); const name = d ? (d.model || 'Phone') : 'Phone';
    if (kind === 'mirror') Object.assign(o, { audio: S.opts['mirror.audio'], audioBoth: S.opts['audio.audioBoth'], screenOff: S.opts['mirror.screenOff'], record: S.opts['mirror.record'], stayAwake: S.settings.stayAwake, title: name });
    if (kind === 'desktop') Object.assign(o, { shape: S.opts['desktop.shape'], audio: true, maxSize: 0, title: `${name} · Desktop` });
    if (kind === 'camera') Object.assign(o, { facing: S.opts['camera.front'] ? 'front' : 'back', title: `${name} · Camera` });
    if (kind === 'audio') Object.assign(o, { audioBoth: S.opts['audio.audioBoth'], title: `${name} · Sound` });
    if (kind === 'hid') Object.assign(o, { title: `PC keyboard → ${name}` });
    return o;
  }
  // Minimum Android API level per mode: 29 = Android 10, 30 = 11, 31 = 12.
  const NEEDS = { desktop: [29, '10'], app: [29, '10'], camera: [31, '12'], audio: [30, '11'] };
  async function startSession(kind, extra = {}) {
    const d = need(); if (!d) return;
    const req = NEEDS[kind];
    if (req && d.sdk && d.sdk < req[0] && !isApp(d)) { toast(`Needs Android ${req[1]} or newer. This phone has Android ${d.android}.`, 'err'); return; }
    const s = await act(() => pd.call('session:start', kind, S.serial, Object.assign(optsFor(kind), extra)));
    if (s) { S.sessions.set(s.id, s); paintLive(); }
    return s;
  }
  pd.on('session:exit', (e) => {
    const s = S.sessions.get(e.id); S.sessions.delete(e.id); paintLive();
    if (s && e.code && e.ranMs < 15000) {
      const msg = (e.errors && e.errors.length ? e.errors.join(' ') : 'The window closed unexpectedly.').replace(/^.*?ERROR:\s*/i, '');
      toast(friendly(msg, s.kind), 'err');
    }
  });
  function friendly(msg, kind) {
    if (/new-display|virtual display/i.test(msg)) return 'This phone doesn’t support virtual screens (needs Android 10+).';
    if (/camera/i.test(msg) && kind === 'camera') return 'Couldn’t open the camera (needs Android 12+).';
    if (/audio/i.test(msg)) return 'Sound capture failed (needs Android 11+). Turn off phone sound and try again.';
    if (/codec|encoder/i.test(msg)) return 'The phone can’t use that video codec. Pick H.264 in Settings.';
    if (/Unknown option|unrecognized/i.test(msg)) return 'scrcpy is too old for this. Update it in Settings.';
    return msg;
  }
  pd.call('session:list').then(l => { l.forEach(s => S.sessions.set(s.id, s)); paintLive(); }).catch(() => {});

  // Live state on tiles
  const KIND_TILE = { mirror: 'mirror', desktop: 'desktop', app: 'apps', camera: 'camera', audio: 'audio', hid: 'hid' };
  function paintLive() {
    const count = {};
    for (const s of S.sessions.values()) { const t = KIND_TILE[s.kind]; count[t] = (count[t] || 0) + 1; }
    if (S.cast.on) count.cast = S.clients.viewers || -1; // -1: live, no number shown
    if (S.remote && S.remote.running && S.clients.pads) count.trackpad = S.clients.pads;
    $$('.tile').forEach(t => {
      const n = count[t.dataset.k] || 0, live = n !== 0;
      t.classList.toggle('live', live);
      let dot = $('.live-dot', t), stop = $('.stop', t);
      if (live && !dot) { t.insertAdjacentHTML('beforeend', `<span class="live-dot"></span><button class="stop" data-tip="Stop">${icon('stop')}</button>`); dot = $('.live-dot', t); stop = $('.stop', t); stop.addEventListener('click', (e) => { e.stopPropagation(); stopTile(t.dataset.k); }); }
      if (!live && dot) { dot.remove(); stop.remove(); }
      if (dot) dot.textContent = n > 1 ? n : '';
    });
  }
  function stopTile(k) {
    if (k === 'cast') return stopCast();
    if (k === 'trackpad') return remoteOff();
    for (const s of S.sessions.values()) if (KIND_TILE[s.kind] === k) pd.call('session:stop', s.id);
  }

  // Tile clicks
  const TILE_DIRECT = ['mirror', 'desktop', 'camera', 'audio', 'hid'];
  $$('.tile').forEach(t => {
    const go = () => {
      const k = t.dataset.k;
      if (t.classList.contains('locked')) { toast('This needs USB debugging. Plug the phone in once with USB debugging on to use it.', 'err'); return; }
      if (t.dataset.sheet) return openSheet(t.dataset.sheet, t);
      if (TILE_DIRECT.includes(k)) {
        if (t.classList.contains('live')) return; // stop button handles live tiles
        startSession(k);
      }
    };
    t.addEventListener('click', go);
    t.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === t) { e.preventDefault(); go(); } });
  });

  // ---------- Sheet ----------
  const SHEET_META = {
    settings: { scene: 'setup', k: 'mirror', title: 'Settings', desc: 'Speed and quality for every phone window' }
  };
  function openSheet(name, tile) {
    S.sheet = name;
    const sheet = $('#sheet'), art = $('#sheetArt');
    let scene, k, title, desc;
    if (tile) { k = tile.dataset.k; scene = $('.art', tile).dataset.scene; title = $('.cap h3', tile).textContent; desc = $('.cap p', tile).textContent; }
    else ({ scene, k, title, desc } = SHEET_META[name]);
    art.style.setProperty('--t', `var(--${k})`); art.style.setProperty('--td', `var(--${k}-d)`);
    $$('div[data-scene]', art).forEach(x => x.remove());
    art.insertAdjacentHTML('afterbegin', `<div data-scene="${scene}">${SCENES[scene]}</div>`);
    $('#sheetTitle').textContent = title; $('#sheetDesc').textContent = desc;
    $$('.pane', sheet).forEach(p => p.classList.toggle('active', p.dataset.pane === name));
    sheet.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
    $('#scrim').hidden = false; document.body.classList.add('sheet-open');
    if (name === 'files' && window.setFilesTab) window.setFilesTab('received');
    if (name === 'apps') loadApps();
    if (name === 'remote') ensureRemote();
    if (name === 'cast') { loadSources(); ensureRemote(); }
    setTimeout(() => $('#sheetClose').focus(), 50);
  }
  function closeSheet() {
    $('#sheet').classList.remove('open'); $('#sheet').setAttribute('aria-hidden', 'true'); $('#scrim').hidden = true; document.body.classList.remove('sheet-open'); S.sheet = null;
  }
  $('#sheetClose').addEventListener('click', closeSheet);
  $('#scrim').addEventListener('click', closeSheet);
  // Belt and braces: any press outside the drawer closes it (the top bar is a drag area that swallows clicks).
  document.addEventListener('pointerdown', (e) => { if (S.sheet && !e.target.closest('#sheet, .modal, .tile, #settingsBtn')) closeSheet(); }, true);
  $('#settingsBtn').addEventListener('click', () => openSheet('settings'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSheet(); $('#deviceMenu').hidden = true; } });

  // ---------- Apps ----------
  $$('#appShape button').forEach(b => b.addEventListener('click', () => {
    $$('#appShape button').forEach(x => x.classList.toggle('on', x === b)); S.appShape = b.dataset.v;
  }));
  $('#appSearch').addEventListener('input', renderApps);
  $('#showSystem').addEventListener('click', () => { S.showSystem = !S.showSystem; $('#showSystem').classList.toggle('on', S.showSystem); renderApps(); });
  async function loadApps() {
    const d = cur(); if (!d) return;
    if (S.apps.serial === d.serial && S.apps.list.length) { renderApps(); return; }
    $('#appGrid').innerHTML = Array.from({ length: 12 }, () => '<div class="skeleton"></div>').join('');
    const list = await act(() => pd.call('devices:apps', d.serial));
    S.apps = { serial: d.serial, list: list || [] };
    renderApps();
  }
  const HUES = ['#2E4BE8', '#18935F', '#C08400', '#D2405E', '#1886B8', '#7451DB', '#138483', '#5C8F1F'];
  function renderApps() {
    const q = $('#appSearch').value.trim().toLowerCase();
    const list = S.apps.list.filter(a => (S.showSystem || !a.system) && (!q || a.name.toLowerCase().includes(q) || a.pkg.includes(q)));
    if (!list.length) { $('#appGrid').innerHTML = `<p class="fine">${S.apps.list.length ? 'No apps match.' : 'No apps found.'}</p>`; return; }
    $('#appGrid').innerHTML = list.slice(0, 400).map(a => {
      const h = HUES[[...a.pkg].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length];
      return `<button class="app" data-pkg="${esc(a.pkg)}" data-name="${esc(a.name)}" data-tip="${esc(a.pkg)}">
        <span class="av" style="background:${h}">${esc((a.name[0] || '?').toUpperCase())}</span><span class="an">${esc(a.name)}</span></button>`;
    }).join('');
    $$('.app').forEach(b => b.addEventListener('click', () => startSession('app', { pkg: b.dataset.pkg, title: b.dataset.name, shape: S.appShape, audio: true, maxSize: 0 })));
  }

  // ---------- Phone remote ----------
  pd.on('remote:clients', ({ counts, list }) => {
    S.clients = counts;
    $('#castViewers').textContent = counts.viewers;
    $('#remoteClients').innerHTML = (list || []).map(c => `<span class="peer ${c.role === 'viewer' ? 'viewer' : ''}" data-tip="${c.role === 'viewer' ? 'Watching the PC screen' : 'Using trackpad & keyboard'}">
      <span class="pi">${icon(c.role === 'viewer' ? 'cast' : 'trackpad')}</span>${esc(c.name)}</span>`).join('');
    paintLive();
  });
  async function ensureRemote() {
    if (S.remote && S.remote.running) { paintRemote(); return S.remote; }
    const info = await act(() => pd.call('remote:start'));
    if (!info) return null;
    S.remote = info; S.remoteIdx = 0; paintRemote(); return info;
  }
  function paintRemote() {
    const r = S.remote; if (!r || !r.running) return;
    if (!r.urls.length) { $('#remoteUrl').textContent = 'This PC isn’t on a network'; return; }
    const i = S.remoteIdx % r.urls.length;
    $('#qrImg').src = r.qr[i]; $('#remoteUrl').textContent = r.urls[i]; $('#castQr').src = r.qr[i];
    $('#nextUrl').hidden = r.urls.length < 2;
    if (!r.inputSupported) $('#fwNote').textContent = 'Mouse & keyboard control works on Windows only.';
  }
  $('#nextUrl').addEventListener('click', () => { S.remoteIdx++; paintRemote(); });
  async function remoteOff() {
    if (S.cast.on) stopCast();
    await pd.call('remote:stop').catch(() => {});
    if (S.remote) S.remote.running = false;
    S.clients = { pads: 0, viewers: 0 }; $('#remoteClients').innerHTML = ''; paintLive();
    if (S.sheet === 'remote') closeSheet();
    toast('Phone remote turned off');
  }
  $('#remoteToggle').addEventListener('click', remoteOff);
  $('#copyUrl').addEventListener('click', () => { navigator.clipboard.writeText($('#remoteUrl').textContent); toast('Link copied'); });

  // ---------- Cast PC → phone (WebRTC) ----------
  async function loadSources() {
    const list = await act(() => pd.call('cast:sources'));
    if (!list) return;
    if (!S.cast.source || !list.find(s => s.id === S.cast.source)) S.cast.source = (list.find(s => s.screen) || list[0] || {}).id;
    $('#sources').innerHTML = list.map(s => `<button class="src ${s.id === S.cast.source ? 'on' : ''}" data-src="${esc(s.id)}" data-tip="${esc(s.name)}"><img src="${s.thumb}" alt="${esc(s.name)}"></button>`).join('');
    $$('[data-src]').forEach(b => b.addEventListener('click', () => {
      S.cast.source = b.dataset.src; $$('.src').forEach(x => x.classList.toggle('on', x === b));
      if (S.cast.on) { stopCast(); startCast(); }
    }));
  }
  function segInit(id, key, after) {
    $$(`#${id} button`).forEach(b => b.addEventListener('click', () => {
      $$(`#${id} button`).forEach(x => x.classList.toggle('on', x === b));
      S.cast[key] = key === 'fps' ? Number(b.dataset.v) : b.dataset.v; after && after();
    }));
  }
  segInit('castMode', 'mode', () => { if (S.cast.stream) S.cast.stream.getVideoTracks().forEach(t => t.contentHint = S.cast.mode); applyEncodings(); });
  segInit('castFps', 'fps', () => { if (S.cast.on) { stopCast(); startCast(); } });
  $('#castAudio').addEventListener('click', () => { S.cast.audio = !S.cast.audio; $('#castAudio').classList.toggle('on', S.cast.audio); });
  $('#castToggle').addEventListener('click', () => S.cast.on ? stopCast() : startCast());
  $('#castStart').addEventListener('click', () => S.cast.on ? stopCast() : startCast());
  function paintCastBtn() { $('#castStart').innerHTML = icon(S.cast.on ? 'stop' : 'cast') + '<span>' + (S.cast.on ? 'Stop casting' : 'Start casting') + '</span>'; }

  async function startCast() {
    if (!await ensureRemote()) return;
    try {
      await pd.call('cast:select', S.cast.source);
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: S.cast.fps, max: S.cast.fps }, width: { max: 2560 }, height: { max: 1440 } }, audio: S.cast.audio
      });
      stream.getVideoTracks().forEach(t => { t.contentHint = S.cast.mode; t.onended = stopCast; });
      S.cast.stream = stream; S.cast.on = true;
      const pv = $('#castPreview'); pv.srcObject = stream; pv.play().catch(() => {});
      $('.preview').classList.add('on'); $('#castLive').hidden = false;
      $('#castToggle').innerHTML = icon('stop'); $('#castToggle').dataset.tip = 'Stop casting'; paintCastBtn();
      const viewers = await pd.call('cast:state', true);
      viewers.forEach(offer); paintLive();
      toast(viewers.length ? 'Casting to your phone' : 'Casting. On the phone, open the screen tab.');
    } catch (e) { toast('Couldn’t capture the screen: ' + e.message, 'err'); stopCast(); }
  }
  function stopCast() {
    const was = S.cast.on;
    S.cast.on = false;
    for (const pc of S.cast.peers.values()) try { pc.close(); } catch (e) {}
    S.cast.peers.clear();
    if (S.cast.stream) S.cast.stream.getTracks().forEach(t => t.stop());
    S.cast.stream = null; $('#castPreview').srcObject = null;
    $('.preview').classList.remove('on'); $('#castLive').hidden = true;
    $('#castToggle').innerHTML = icon('cast'); $('#castToggle').dataset.tip = 'Start casting'; paintCastBtn();
    if (was) pd.call('cast:state', false).catch(() => {});
    paintLive();
  }
  async function offer(id) {
    if (!S.cast.on || !S.cast.stream) return;
    const old = S.cast.peers.get(id); if (old) try { old.close(); } catch (e) {}
    const pc = new RTCPeerConnection({ iceServers: [] });
    S.cast.peers.set(id, pc);
    for (const t of S.cast.stream.getTracks()) {
      const tr = pc.addTransceiver(t, { direction: 'sendonly', streams: [S.cast.stream] });
      if (t.kind === 'video' && RTCRtpSender.getCapabilities) {
        // Prefer H.264: phones decode it in hardware, which keeps lag low.
        const caps = RTCRtpSender.getCapabilities('video').codecs;
        try { tr.setCodecPreferences([...caps.filter(c => /h264/i.test(c.mimeType)), ...caps.filter(c => !/h264/i.test(c.mimeType))]); } catch (e) {}
      }
    }
    pc.onicecandidate = (e) => { if (e.candidate) pd.call('cast:signal', id, { candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { S.cast.peers.delete(id); setTimeout(() => offer(id), 1000); } };
    const o = await pc.createOffer();
    await pc.setLocalDescription(o);
    // Send the offer before any ICE candidates so the phone sees them in order.
    pd.call('cast:signal', id, { sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    await applyEncodings(pc);
  }
  async function applyEncodings(only) {
    for (const pc of only ? [only] : [...S.cast.peers.values()]) for (const s of pc.getSenders()) {
      if (!s.track || s.track.kind !== 'video') continue;
      const p = s.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      p.encodings[0].maxBitrate = S.cast.mode === 'detail' ? 10_000_000 : 8_000_000;
      p.encodings[0].maxFramerate = S.cast.fps;
      p.degradationPreference = S.cast.mode === 'detail' ? 'maintain-resolution' : 'maintain-framerate';
      try { await s.setParameters(p); } catch (e) {}
    }
  }
  pd.on('cast:viewer-join', (id) => { if (S.cast.on) offer(id); });
  pd.on('cast:viewer-leave', (id) => { const pc = S.cast.peers.get(id); if (pc) pc.close(); S.cast.peers.delete(id); });
  pd.on('cast:signal-in', async ({ id, data }) => {
    const pc = S.cast.peers.get(id); if (!pc) return;
    try { if (data.sdp) await pc.setRemoteDescription(data.sdp); else if (data.candidate) await pc.addIceCandidate(data.candidate); }
    catch (e) { console.warn(e); }
  });

  // ---------- Files ----------
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => sendFiles([...e.dataTransfer.files].map(f => pd.pathFor(f)).filter(Boolean)));
  // Dropping anywhere on the window opens the files panel and sends.
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    if (drop.contains(e.target)) return;
    e.preventDefault();
    const f = [...e.dataTransfer.files].map(x => pd.pathFor(x)).filter(Boolean);
    if (f.length) { openSheet('files', $('.tile[data-k="files"]')); sendFiles(f); }
  });
  $('#pickFiles').addEventListener('click', () => sendFiles(null));
  $('#pickApk').addEventListener('click', async () => {
    if (!need()) return;
    const name = await act(() => pd.call('devices:install', S.serial, null));
    if (name) logFile(name, 'ok', 'Installed');
  });
  $('#openShots').addEventListener('click', () => pd.call('open:videos'));
  async function sendFiles(paths) {
    if (!need()) return;
    if (paths === null) {
      const names = await act(() => pd.call('devices:push', S.serial, null));
      (names || []).forEach(n => logFile(n, 'ok', 'Sent to Downloads')); return;
    }
    for (const p of paths) {
      const row = logFile(p.split(/[\\/]/).pop(), 'busy', /\.apk$/i.test(p) ? 'Installing' : 'Sending');
      try {
        if (/\.apk$/i.test(p)) { await pd.call('devices:install', S.serial, p); setRow(row, 'ok', 'Installed'); }
        else { await pd.call('devices:push', S.serial, [p]); setRow(row, 'ok', 'Sent to Downloads'); }
      } catch (e) { setRow(row, 'err', e.message); }
    }
  }
  // ---------- Phone storage ----------
  let stPath = '', stLoaded = false;
  const FILE_TABS = {
    received: ['Received files', 'What your phone sent to this PC'],
    storage: ['Phone folders', 'Browse the phone’s storage from here']
  };
  function setFilesTab(v) {
    $$('#filesTabs button').forEach(x => x.classList.toggle('on', x.dataset.v === v));
    const storage = v === 'storage';
    $('#receivedView').hidden = storage; $('#storageView').hidden = !storage;
    $('#sheetTitle').textContent = FILE_TABS[v][0]; $('#sheetDesc').textContent = FILE_TABS[v][1];
    if (storage) loadStorage(stLoaded ? stPath : '');
  }
  $$('#filesTabs button').forEach(b => b.addEventListener('click', () => setFilesTab(b.dataset.v)));
  window.setFilesTab = setFilesTab;
  // The main folders on a phone, one tap away.
  $('#quick').innerHTML = ['Download', 'DCIM', 'Pictures', 'Documents', 'Music', 'Movies'].map(n => `<button data-p="${n}">${n}</button>`).join('');
  $('#quick').addEventListener('click', (e) => { const b = e.target.closest('button[data-p]'); if (b) loadStorage(b.dataset.p); });
  async function loadStorage(p) {
    const box = $('#storageList');
    box.innerHTML = '<p class="hint">Opening…</p>';
    try {
      const r = await pd.call('storage:list', p);
      if (r.denied) {
        $('#crumbs').innerHTML = '';
        box.innerHTML = '<div class="storage-note"><b>Allow it on the phone first.</b><br>Open PhoneDesk on the phone, then under Allow turn on <b>Phone storage on PC</b>. Come back here and try again.</div>';
        return;
      }
      stPath = r.path || ''; stLoaded = true;
      paintCrumbs(r.name);
      box.innerHTML = (r.entries || []).length ? r.entries.map((e, i) => `<div class="st-row ${e.d ? 'dir' : ''}" data-i="${i}">
        <span class="ico">${icon(e.d ? 'folder' : 'file')}</span>
        <div class="nm"><b>${esc(e.n)}</b><small>${e.d ? 'Folder' : fmtSize(e.s)}</small></div>
        ${e.d ? '' : `<button class="round sm" data-act="open" data-tip="Open on this PC">${icon('check')}</button><button class="round sm" data-act="save" data-tip="Copy to Downloads\\PhoneDesk">${icon('download')}</button>`}</div>`).join('') : '<p class="hint">This folder is empty.</p>';
      box._entries = r.entries || [];
    } catch (e) {
      $('#crumbs').innerHTML = '';
      box.innerHTML = `<div class="storage-note">${esc(e.message)}</div>`;
    }
  }
  function paintCrumbs(phone) {
    const parts = stPath ? stPath.split('/') : [];
    let acc = '';
    $('#crumbs').innerHTML = `<button data-p="">${esc(phone || 'Phone')}</button>` + parts.map(x => { acc += (acc ? '/' : '') + x; return `<span>/</span><button data-p="${esc(acc)}">${esc(x)}</button>`; }).join('');
  }
  $('#crumbs').addEventListener('click', (e) => { const b = e.target.closest('button[data-p]'); if (b) loadStorage(b.dataset.p); });
  $('#storageList').addEventListener('click', async (e) => {
    const row = e.target.closest('.st-row'); if (!row) return;
    const ent = $('#storageList')._entries[+row.dataset.i];
    const rel = (stPath ? stPath + '/' : '') + ent.n;
    const act = e.target.closest('button[data-act]');
    if (!act) { if (ent.d) loadStorage(rel); return; }
    toast(act.dataset.act === 'open' ? `Opening ${ent.n}…` : `Copying ${ent.n}…`);
    try { await pd.call('storage:get', rel, act.dataset.act); if (act.dataset.act === 'save') toast('Copied. Showing it in the folder.'); }
    catch (err) { toast(err.message, 'err'); }
  });

  // ---------- Files from the phone ----------
  const inbox = [];
  const fmtSize = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  function paintInbox(newFile) {
    const box = $('#inboxList');
    if (!inbox.length) return;
    box.innerHTML = inbox.map((f, i) => `<div class="inbox-row ${f.file === newFile ? 'new' : ''}" draggable="true" data-i="${i}" data-tip="Drag to a folder or app">
      <div class="nm"><b>${esc(f.name)}</b><small>${esc(f.phone)} · ${fmtSize(f.size)}</small></div>
      <button class="round sm" data-act="open" data-tip="Open">${icon('check')}</button>
      <button class="round sm" data-act="show" data-tip="Show in folder">${icon('folder')}</button></div>`).join('');
  }
  $('#inboxList').addEventListener('dragstart', (e) => {
    const row = e.target.closest('.inbox-row'); if (!row) return;
    e.preventDefault(); pd.send('files:drag', inbox[+row.dataset.i].file);
  });
  $('#inboxList').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const f = inbox[+b.closest('.inbox-row').dataset.i];
    pd.call(b.dataset.act === 'open' ? 'files:open' : 'files:reveal', f.file).catch(() => {});
  });
  $('#openInbox').addEventListener('click', () => pd.call('files:folder').catch(() => {}));
  pd.call('files:received').then(list => { inbox.push(...list); paintInbox(); }).catch(() => {});
  pd.on('files:received', (f) => {
    inbox.unshift(f); paintInbox(f.file);
    toast(`Received ${f.name} from ${f.phone}. Open Files to find it.`);
  });

  function logFile(name, state, tipText) {
    const el = document.createElement('div');
    el.innerHTML = `<span>${esc(name)}</span><b class="st"></b>`;
    $('#fileLog').prepend(el); setRow(el, state, tipText); return el;
  }
  function setRow(el, state, tipText) {
    el.className = 'file-row ' + state; el.dataset.tip = tipText;
    $('.st', el).innerHTML = state === 'busy' ? '' : icon(state === 'ok' ? 'check' : 'x');
  }

  // ---------- Settings ----------
  const PRESETS = {
    fast: { maxSize: '1024', fps: '60', bitrate: '4', codec: 'h264' },
    balanced: { maxSize: '1600', fps: '60', bitrate: '8', codec: 'h264' },
    sharp: { maxSize: '0', fps: '60', bitrate: '20', codec: 'h265' }
  };
  function paintSettings() {
    $$('select[data-set]').forEach(el => { el.value = String(S.settings[el.dataset.set]); });
    $$('.tog[data-set]').forEach(el => el.classList.toggle('on', !!S.settings[el.dataset.set]));
    $$('#presets button').forEach(b => b.classList.toggle('on', b.dataset.v === S.settings.preset));
  }
  $$('select[data-set]').forEach(el => el.addEventListener('change', () => {
    S.settings[el.dataset.set] = el.value; S.settings.preset = 'custom'; save('pd-settings', S.settings); paintSettings();
  }));
  $$('.tog[data-set]').forEach(el => el.addEventListener('click', () => {
    const k = el.dataset.set; S.settings[k] = !S.settings[k]; save('pd-settings', S.settings); paintSettings();
    tip.textContent = el.dataset.tip + (S.settings[k] ? ' · on' : ' · off');
  }));
  $$('#presets button').forEach(b => b.addEventListener('click', () => {
    Object.assign(S.settings, PRESETS[b.dataset.v], { preset: b.dataset.v }); save('pd-settings', S.settings); paintSettings();
  }));
  paintSettings();

  // ---------- Wi-Fi dialog ----------
  const modal = $('#wifiModal');
  let wifiTab = 'qr';
  function openWifi() { modal.hidden = false; wmsg(''); showWifiTab(wifiTab); }
  function closeWifi() { modal.hidden = true; pd.call('qrpair:cancel').catch(() => {}); pd.call('mdns:watch', false).catch(() => {}); }
  function showWifiTab(v) {
    wifiTab = v;
    $$('#wifiTabs button').forEach(x => x.classList.toggle('on', x.dataset.v === v));
    $$('.wtab').forEach(t => { t.hidden = t.dataset.w !== v; });
    $('.modal-card', modal).classList.toggle('qr-mode', v === 'qr');
    wmsg('');
    if (v === 'qr') startQr(); else pd.call('qrpair:cancel').catch(() => {});
    // On the code and address tabs, look for the phone on the network and fill in its addresses.
    if (v === 'pair' || v === 'ip') pd.call('mdns:watch', true).then(list => (list || []).forEach(autofill)).catch(() => {});
  }
  function autofill(svc) {
    if (modal.hidden) return;
    const put = (sel, val) => { const el = $(sel); if (!el.value || el.dataset.auto) { el.value = val; el.dataset.auto = '1'; } };
    if (svc.type === 'pairing') put('#pairHost', `${svc.ip}:${svc.port}`);
    if (svc.type === 'connect') { put('#pairConnect', `${svc.ip}:${svc.port}`); put('#ipConnect', `${svc.ip}:${svc.port}`); }
  }
  pd.on('mdns:service', autofill);
  ['#pairHost', '#pairConnect', '#ipConnect'].forEach(sel => $(sel).addEventListener('input', (e) => { delete e.target.dataset.auto; }));
  const needEngine = () => { if (S.tools && S.tools.ready) return false; S.showSetup = true; view(); return true; };
  $('#wifiBtn2').addEventListener('click', () => { if (!needEngine()) openWifi(); });
  $('#usbHelpBtn').addEventListener('click', () => { if (!needEngine()) $('#usbSteps').hidden = !$('#usbSteps').hidden; });
  $('#setupBack').addEventListener('click', () => { S.showSetup = false; view(); });
  $$('[data-close]', modal).forEach(b => b.addEventListener('click', closeWifi));
  modal.addEventListener('click', (e) => { if (e.target === modal) closeWifi(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeWifi(); });
  $$('#wifiTabs button').forEach(b => b.addEventListener('click', () => showWifiTab(b.dataset.v)));

  // QR pairing: PhoneDesk shows the code, the phone scans it, PhoneDesk does the rest.
  const QR_TEXT = {
    checking: 'Getting ready…', waiting: 'Waiting for your phone to scan…',
    pairing: 'Pairing…', connecting: 'Connecting…', connected: 'Connected'
  };
  function qrState(state, text) {
    const box = $('#qrStatus');
    box.className = 'qr-status' + (state === 'connected' ? ' ok' : state === 'error' ? ' err' : '');
    $('#qrStatusText').textContent = text || QR_TEXT[state] || '';
    $('#qrRetry').hidden = state !== 'error';
    $('#qrFrame').classList.toggle('used', ['pairing', 'connecting', 'connected'].includes(state));
    $('#qrDone').hidden = state !== 'connected';
  }
  async function startQr() {
    qrState('checking');
    $('#pairQr').removeAttribute('src');
    try {
      const r = await pd.call('qrpair:start');
      if (wifiTab === 'qr' && !modal.hidden) $('#pairQr').src = r.qr;
    } catch (e) { qrState('error', e.message); }
  }
  $('#qrRetry').addEventListener('click', startQr);
  pd.on('qrpair:status', (st) => {
    if (modal.hidden || wifiTab !== 'qr') return;
    qrState(st.state, st.state === 'pairing' && st.ip ? `Pairing with ${st.ip}…` : st.message);
    if (st.state === 'connected') {
      if (st.serial) S.serial = st.serial;
      refreshDevices(true);
      setTimeout(() => { if (!modal.hidden) closeWifi(); toast('Phone connected over Wi-Fi'); }, 1100);
    }
  });

  function wmsg(t, kind = '') { const m = $('#wifiMsg'); m.textContent = t; m.className = 'modal-msg ' + kind; }
  async function wifiStep(fn, okText) {
    try { wmsg('Connecting…'); const r = await fn(); wmsg(okText || 'Connected', 'ok'); refreshDevices(true); setTimeout(closeWifi, 900); return r; }
    catch (e) { wmsg(e.message, 'err'); }
  }
  $('#doPair').addEventListener('click', () => wifiStep(async () => {
    const host = $('#pairHost').value, code = $('#pairCode').value, conn = $('#pairConnect').value;
    if (!host || !code) throw new Error('Enter the pairing address and the 6-digit code.');
    await pd.call('devices:pair', host, code);
    if (conn) await pd.call('devices:connect', conn);
    else await pd.call('devices:connect', host.split(':')[0] + ':5555').catch(() => { throw new Error('Paired. Now enter the connect address from the Wireless debugging screen.'); });
  }, 'Paired and connected'));
  $('#doUsbWifi').addEventListener('click', () => wifiStep(async () => {
    const d = cur(); if (!d || d.wireless) throw new Error('Select a phone connected by USB first.');
    const addr = await pd.call('devices:toWifi', d.serial); save('pd-last-ip', addr); return addr;
  }, 'Done. You can unplug the cable.'));
  $('#doConnect').addEventListener('click', () => wifiStep(() => pd.call('devices:connect', $('#ipConnect').value)));
  const lastIp = load('pd-last-ip'); $('#ipConnect').value = typeof lastIp === 'string' ? lastIp : '';

  // ---------- Phone app ----------
  let appInfoAt = 0;
  async function loadAppInfo(force) {
    if (!force && Date.now() - appInfoAt < 15000) return;
    appInfoAt = Date.now();
    try {
      const info = await pd.call('link:info');
      $$('.apk-qr').forEach(img => { if (info.apkQr) img.src = info.apkQr; else img.removeAttribute('src'); });
      $$('.apk-box').forEach(b => b.classList.toggle('has-apk', !!info.apk));
      $$('.pc-name').forEach(el => { el.textContent = info.pc; });
      $$('.pc-addr').forEach(el => {
        el.textContent = info.hosts.length ? `If the phone doesn’t list this PC, type ${info.hosts[0]} in the app.` : 'This PC isn’t on a network.';
      });
    } catch (e) {}
  }
  $$('[data-apk-folder]').forEach(b => b.addEventListener('click', () => pd.call('link:apkFolder')));
  function openAppModal() { $('#appModal').hidden = false; loadAppInfo(true); }
  $$('[data-close-app]').forEach(b => b.addEventListener('click', () => { $('#appModal').hidden = true; }));
  $('#appModal').addEventListener('click', (e) => { if (e.target.id === 'appModal') $('#appModal').hidden = true; });

  // Pairing: a phone shows a 4-digit number; the same number shows here.
  let pairing = null;
  pd.on('link:pair', (p) => {
    pairing = p;
    $('#pairTitle').textContent = `${p.name} wants to connect`;
    $('#pairCodeBig').textContent = p.code;
    $('#pairModal').hidden = false;
    $('#appModal').hidden = true;
    setTimeout(() => $('#pairYes').focus(), 50);
  });
  pd.on('link:pair-cancel', (id) => { if (pairing && pairing.id === id) { pairing = null; $('#pairModal').hidden = true; } });
  async function answerPair(ok) {
    if (!pairing) return;
    const p = pairing; pairing = null;
    $('#pairModal').hidden = true;
    await act(() => pd.call('link:approve', p.id, ok), ok ? `${p.name} connected` : null);
    if (ok) setTimeout(() => refreshDevices(true), 400);
  }
  $('#pairYes').addEventListener('click', () => answerPair(true));
  $('#pairNo').addEventListener('click', () => answerPair(false));

  pd.on('link:phones', () => refreshDevices(true));
  pd.on('link:toast', (t) => toast(t.text, t.kind || 'ok'));
  pd.on('link:need', ({ what }) => {
    if (what === 'keyboard') toast('To type on the phone, switch the phone to the PhoneDesk keyboard (use the keyboard switcher at the bottom right).', 'err');
    if (what === 'control') toast('To control the phone, turn on “Control from PC” in the PhoneDesk app on the phone.', 'err');
    if (what === 'audio') toast('To hear the phone, turn on “Sound on PC” in the PhoneDesk app on the phone.', 'err');
    if (what === 'camera') toast('To use the camera, turn on “Camera on PC” in the PhoneDesk app on the phone.', 'err');
  });
  // "Show screen on PC" pressed on the phone.
  pd.on('link:mirror-request', async (id) => {
    S.serial = 'link:' + id;
    await refreshDevices(true);
    renderChip(); view();
    startSession('mirror');
  });

  // Phone sound: 16-bit 48 kHz stereo, played with a small cushion so it doesn't crackle.
  let actx = null, nextAt = 0;
  pd.on('link:audio', (data) => {
    const u8 = new Uint8Array(data);
    if (u8.length < 4) return;
    if (!actx) actx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    const pcm = new Int16Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + (u8.byteLength & ~3)));
    const frames = pcm.length / 2;
    const buf = actx.createBuffer(2, frames, 48000);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    for (let i = 0; i < frames; i++) { L[i] = pcm[2 * i] / 32768; R[i] = pcm[2 * i + 1] / 32768; }
    const src = actx.createBufferSource();
    src.buffer = buf; src.connect(actx.destination);
    const now = actx.currentTime;
    if (nextAt < now + 0.01 || nextAt > now + 0.25) nextAt = now + 0.05;
    src.start(nextAt);
    nextAt += buf.duration;
  });

  // ---------- Boot ----------
  view();
  pd.call('tools:status').then(setTools).catch(e => toast(e.message, 'err'));
})();
