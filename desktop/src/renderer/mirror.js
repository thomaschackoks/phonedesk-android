// Mirror window for the phone app: decodes the phone's H.264 stream and sends taps, swipes and typing back.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const q = new URLSearchParams(location.search);
  const ID = q.get('id');
  const MODE = q.get('mode') || 'screen'; // screen | camera | keys
  document.title = (q.get('name') || 'Phone') + (MODE === 'camera' ? ' · Camera' : MODE === 'keys' ? ' · Keyboard' : '');
  document.body.classList.add('mode-' + MODE);
  const pd = window.pd;

  if (MODE === 'camera') document.querySelector('#waiting .art').dataset.scene = 'camera';
  if (MODE === 'keys') {
    document.querySelector('#waiting .art').dataset.scene = 'hid';
    $('#waitTitle').textContent = 'Type here to write on the phone';
    $('#waitText').innerHTML = 'Keys go to the text box that’s selected on the phone. <b>Ctrl+V</b> pastes from this PC.';
  }
  // Art and icons
  document.querySelectorAll('[data-scene]').forEach(el => { el.innerHTML = SCENES[el.dataset.scene] || ''; });
  document.querySelectorAll('i[data-i]').forEach(el => { el.innerHTML = icon(el.dataset.i); });

  const canvas = $('#screen');
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  const send = (msg) => pd.send('mirror:input', ID, msg);
  const requestKey = () => pd.send('mirror:keyframe', ID, MODE === 'camera' ? 'camera' : 'screen');
  let rotate = 0, flip = false;

  let toastT;
  function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2200); }

  // ---------- Video ----------
  let decoder = null, codec = null, config = null, waitingKey = true, lastFrameAt = 0, shown = false;

  function codecFromConfig(buf) {
    // Find the SPS (NAL type 7) after a start code and read profile, constraints and level.
    for (let i = 0; i + 4 < buf.length; i++) {
      const sc3 = buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1;
      if (!sc3) continue;
      const n = i + 3;
      if ((buf[n] & 0x1f) === 7 && n + 3 < buf.length) {
        const h = (v) => v.toString(16).padStart(2, '0');
        return 'avc1.' + h(buf[n + 1]) + h(buf[n + 2]) + h(buf[n + 3]);
      }
    }
    return 'avc1.42e01f';
  }

  function setup(c) {
    codec = c;
    try { decoder && decoder.close(); } catch (e) {}
    decoder = new VideoDecoder({
      output: draw,
      error: (e) => { console.warn('decoder', e); setTimeout(() => { if (config) setup(codec); }, 50); }
    });
    decoder.configure({ codec: c, optimizeForLatency: true, hardwareAcceleration: 'no-preference' });
    waitingKey = true;
    requestKey();
  }

  function draw(frame) {
    const fw = frame.displayWidth, fh = frame.displayHeight;
    const turned = rotate === 90 || rotate === 270;
    const cw = turned ? fh : fw, ch = turned ? fw : fh;
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    if (rotate || flip) {
      // Camera pictures arrive sideways; turn (and mirror, for the front camera) to match the phone.
      ctx.save();
      ctx.translate(cw / 2, ch / 2);
      if (flip) ctx.scale(-1, 1);
      ctx.rotate(rotate * Math.PI / 180);
      ctx.drawImage(frame, -fw / 2, -fh / 2);
      ctx.restore();
    } else ctx.drawImage(frame, 0, 0);
    frame.close();
    lastFrameAt = performance.now();
    if (!shown) { shown = true; $('#waiting').classList.add('gone'); canvas.focus(); }
  }

  pd.on('mirror:frame', (data) => {
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (u8.length < 10) return;
    const flags = u8[0];
    const pts = Number(new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getBigInt64(1));
    const payload = u8.subarray(9);
    if (flags & 1) {
      config = payload.slice();
      const c = codecFromConfig(config);
      if (!decoder || c !== codec || decoder.state === 'closed') setup(c);
      return;
    }
    if (!decoder || decoder.state !== 'configured') return;
    const key = !!(flags & 2);
    if (waitingKey && !key) return;
    // Falling behind: skip to the next key frame instead of building up delay.
    if (!key && decoder.decodeQueueSize > 3) { waitingKey = true; requestKey(); return; }
    let chunk = payload;
    if (key) {
      waitingKey = false;
      if (config) { chunk = new Uint8Array(config.length + payload.length); chunk.set(config, 0); chunk.set(payload, config.length); }
    }
    try { decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: pts, data: chunk })); }
    catch (e) { waitingKey = true; requestKey(); }
  });

  // If the picture stops arriving, ask for a fresh key frame.
  setInterval(() => { if (shown && performance.now() - lastFrameAt > 3000) requestKey(); }, 3000);

  pd.on('mirror:state', (o) => {
    if (o.state === 'size' && MODE === 'camera') { rotate = o.rotate || 0; flip = !!o.mirror; }
    if (o.state === 'asking' && MODE === 'camera') { $('#waitTitle').textContent = 'Check your phone'; $('#waitText').innerHTML = 'Allow the camera on the phone if it asks.'; return; }
    if (o.state === 'asking') { $('#waitTitle').textContent = 'Check your phone'; $('#waitText').innerHTML = 'Tap <b>Start now</b> on the phone to share its screen.'; }
    if (o.state === 'started' && !shown) { $('#waitTitle').textContent = 'Connecting…'; $('#waitText').textContent = 'The picture appears in a moment.'; }
  });
  pd.on('mirror:need', (what) => {
    if (what === 'control') $('#needControl').hidden = false;
    if (what === 'audio') toast('Turn on “Sound on PC” in the phone app to hear the phone.');
  });
  $('#hideBanner').addEventListener('click', () => { $('#needControl').hidden = true; });

  // Sound on PC toggle, shared with the main window.
  let soundOn = true;
  function paintSound(on) {
    soundOn = on; const b = $('#soundBtn');
    b.setAttribute('aria-pressed', on); b.dataset.tip = on ? 'Phone sound on PC: on' : 'Phone sound on PC: off';
    b.innerHTML = icon(on ? 'sound' : 'soundoff');
  }
  $('#soundBtn').addEventListener('click', () => pd.call('sound:set', !soundOn).then(on => toast(on ? 'Sound on PC' : 'Sound back on the phone')));
  pd.on('sound:state', paintSound);
  pd.call('sound:get').then(paintSound);

  // ---------- Pointer → taps and swipes ----------
  function point(e) {
    const r = canvas.getBoundingClientRect();
    const vw = canvas.width || 1, vh = canvas.height || 1;
    const k = Math.min(r.width / vw, r.height / vh);
    const w = vw * k, h = vh * k, ox = r.left + (r.width - w) / 2, oy = r.top + (r.height - h) / 2;
    return { x: (e.clientX - ox) / w, y: (e.clientY - oy) / h };
  }
  const inside = (p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;

  let down = null, longTimer = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!shown || MODE !== 'screen') return;
    const p = point(e);
    if (!inside(p)) return;
    if (e.button === 2) { send({ t: 'key', k: 'back' }); return; }
    if (e.button === 1) { e.preventDefault(); send({ t: 'key', k: 'home' }); return; }
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    down = { p, last: p, at: performance.now(), moved: 0, long: false };
    clearTimeout(longTimer);
    longTimer = setTimeout(() => { if (down && down.moved < 0.01) { down.long = true; send({ t: 'long', x: down.p.x, y: down.p.y }); } }, 550);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!down) return;
    const p = point(e);
    down.moved = Math.max(down.moved, Math.hypot(p.x - down.p.x, p.y - down.p.y));
    down.last = p;
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    clearTimeout(longTimer);
    const d = down; down = null;
    if (d.long) return;
    const ms = performance.now() - d.at;
    const end = point(e);
    if (d.moved < 0.012) send({ t: 'tap', x: d.p.x, y: d.p.y });
    else send({ t: 'swipe', x1: d.p.x, y1: d.p.y, x2: clamp01(end.x), y2: clamp01(end.y), ms: Math.round(Math.min(1500, Math.max(80, ms))) });
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('auxclick', (e) => e.preventDefault());
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  // Wheel → one short swipe per burst
  let wheel = 0, wheelAt = null, wheelT;
  canvas.addEventListener('wheel', (e) => {
    if (!shown || MODE !== 'screen') return;
    e.preventDefault();
    wheel += e.deltaY;
    wheelAt = point(e);
    clearTimeout(wheelT);
    wheelT = setTimeout(() => {
      const dy = Math.max(-1, Math.min(1, wheel / 500));
      wheel = 0;
      if (Math.abs(dy) > 0.05 && inside(wheelAt)) send({ t: 'scroll', x: wheelAt.x, y: wheelAt.y, dy });
    }, 90);
  }, { passive: false });

  // ---------- Keyboard → typing ----------
  let textBuf = '', textT;
  const flushText = () => { if (textBuf) { send({ t: 'text', s: textBuf }); textBuf = ''; } };
  window.addEventListener('keydown', (e) => {
    if (MODE === 'camera' || (MODE === 'screen' && !shown)) return;
    if (e.altKey && !e.ctrlKey) {
      const map = { h: 'home', b: 'back', s: 'recents', n: 'notifications', arrowup: 'volup', arrowdown: 'voldown' };
      const k = map[e.key.toLowerCase()];
      if (k) { e.preventDefault(); send({ t: 'key', k }); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'a') { e.preventDefault(); flushText(); send({ t: 'cursor', d: 'all' }); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      navigator.clipboard.readText().then(t => { if (t) { flushText(); send({ t: 'text', s: t.slice(0, 5000) }); } }).catch(() => {});
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === 'Backspace') { e.preventDefault(); flushText(); send({ t: 'backspace' }); return; }
    if (e.key === 'Enter') { e.preventDefault(); flushText(); send({ t: 'enter' }); return; }
    const nav = { ArrowLeft: 'left', ArrowRight: 'right', Home: 'home', End: 'end' }[e.key];
    if (nav) { e.preventDefault(); flushText(); send({ t: 'cursor', d: nav }); return; }
    if (e.key === 'Delete') { e.preventDefault(); flushText(); send({ t: 'delete' }); return; }
    if (e.key === 'Tab') { e.preventDefault(); textBuf += '\t'; clearTimeout(textT); textT = setTimeout(flushText, 40); return; }
    if (e.key === 'Escape') { e.preventDefault(); send({ t: 'key', k: 'back' }); return; }
    if (e.isComposing || e.key === 'Dead') return;
    if (e.key.length === 1) {
      e.preventDefault();
      textBuf += e.key;
      clearTimeout(textT);
      textT = setTimeout(flushText, 40);
    }
  });

  // ---------- Buttons ----------
  document.querySelectorAll('.bar [data-key]').forEach(b => b.addEventListener('click', () => send({ t: 'key', k: b.dataset.key })));

  // ---------- Drop files to send ----------
  const drop = $('#drop');
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; drop.hidden = false; });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; drop.hidden = true; } });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault(); dragDepth = 0; drop.hidden = true;
    const files = [...e.dataTransfer.files].map(f => pd.pathFor(f)).filter(Boolean);
    if (!files.length) return;
    toast(`Sending ${files.length} file${files.length > 1 ? 's' : ''}…`);
    try { await pd.call('mirror:files', ID, files); toast('Sent to Download/PhoneDesk on the phone'); }
    catch (err) { toast(err.message); }
  });
})();
