(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const KEY = new URLSearchParams(location.search).get('k') || '';
  const WS_URL = (role) => `ws://${location.host}/ws?k=${encodeURIComponent(KEY)}&role=${role}`;

  // Opened from the phone app: start on the requested tab, and skip browser-only buttons.
  const inApp = new URLSearchParams(location.search).get('app') === '1';
  if (inApp) document.body.classList.add('in-app');
  window.addEventListener('DOMContentLoaded', () => {});
  setTimeout(() => {
    const want = { pad: 'v-pad', keys: 'v-keys', screen: 'v-screen' }[location.hash.slice(1)];
    const tab = want && document.querySelector(`.tab[data-view="${want}"]`);
    if (tab) tab.click();
  }, 0);

  // ---------- Settings ----------
  const prefs = Object.assign({ sens: 1.8, sspeed: 1.2, natural: true, haptics: true },
    safeJSON(localStorageGet('pd-prefs')));
  function savePrefs() { localStorageSet('pd-prefs', JSON.stringify(prefs)); }

  // ---------- Control socket (trackpad + keys) ----------
  let ws = null, retry = 0, pingTimer = null;
  function connect() {
    ws = new WebSocket(WS_URL('pad'));
    ws.onopen = () => {
      retry = 0; $('#dot').classList.add('on');
      clearInterval(pingTimer);
      pingTimer = setInterval(() => send({ t: 'ping', at: performance.now() }), 2000);
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'hello') { $('#pcName').textContent = m.pc || 'PhoneDesk'; setCast(m.castOn); }
      else if (m.t === 'pong') $('#lat').textContent = Math.round(performance.now() - m.at) + ' ms';
      else if (m.t === 'cast') setCast(m.on);
    };
    ws.onclose = () => {
      $('#dot').classList.remove('on'); $('#lat').textContent = '';
      clearInterval(pingTimer);
      setTimeout(connect, Math.min(5000, 400 * Math.pow(1.6, retry++)));
    };
  }
  function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
  connect();

  // ---------- Tabs ----------
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === t.dataset.view));
    if (t.dataset.view === 'v-screen') viewer.open(); else viewer.close();
    if (t.dataset.view === 'v-keys') setTimeout(() => $('#typer').focus(), 50);
  }));

  // ---------- Trackpad ----------
  const pad = $('#pad');
  let acc = { dx: 0, dy: 0, sx: 0, sy: 0 }, raf = 0;
  let touches = new Map(), maxFingers = 0, startAt = 0, moved = 0, lastMid = null;
  let pendingTap = null, dragCandidate = false, dragging = false, lastTapEnd = 0;

  function flush() {
    raf = 0;
    const dx = Math.trunc(acc.dx), dy = Math.trunc(acc.dy);
    if (dx || dy) { send({ t: 'move', dx, dy }); acc.dx -= dx; acc.dy -= dy; }
    const sx = Math.trunc(acc.sx), sy = Math.trunc(acc.sy);
    if (sx || sy) { send({ t: 'scroll', dx: sx, dy: sy }); acc.sx -= sx; acc.sy -= sy; }
  }
  function queue() { if (!raf) raf = requestAnimationFrame(flush); }
  function buzz() { if (prefs.haptics && navigator.vibrate) navigator.vibrate(8); }
  function ripple(x, y) {
    const r = pad.getBoundingClientRect(), el = document.createElement('div');
    el.className = 'ripple'; el.style.left = (x - r.left) + 'px'; el.style.top = (y - r.top) + 'px';
    pad.appendChild(el); setTimeout(() => el.remove(), 400);
  }
  function mid(list) {
    let x = 0, y = 0; for (const t of list) { x += t.clientX; y += t.clientY; }
    return { x: x / list.length, y: y / list.length };
  }

  pad.addEventListener('touchstart', (e) => {
    e.preventDefault();
    $('#padHint').classList.add('gone');
    pad.classList.add('touching');
    for (const t of e.changedTouches) touches.set(t.identifier, { x: t.clientX, y: t.clientY });
    if (touches.size === 1 && e.touches.length === 1) {
      startAt = performance.now(); moved = 0; maxFingers = 1;
      // Second touch right after a tap = drag or double-click.
      if (pendingTap) { clearTimeout(pendingTap); pendingTap = null; dragCandidate = true; }
    }
    maxFingers = Math.max(maxFingers, e.touches.length);
    lastMid = mid([...e.touches]);
  }, { passive: false });

  pad.addEventListener('touchmove', (e) => {
    e.preventDefault();
    const list = [...e.touches];
    if (list.length === 1) {
      const t = list[0], p = touches.get(t.identifier);
      if (!p) return;
      const dx = t.clientX - p.x, dy = t.clientY - p.y;
      p.x = t.clientX; p.y = t.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (dragCandidate && !dragging && moved > 6) { dragging = true; send({ t: 'down', b: 'l' }); buzz(); }
      // Gentle acceleration: faster swipes travel further.
      const speed = Math.hypot(dx, dy);
      const gain = prefs.sens * (1 + Math.min(speed, 40) / 22);
      acc.dx += dx * gain; acc.dy += dy * gain; queue();
    } else if (list.length >= 2) {
      const m = mid(list);
      if (lastMid) {
        const dx = m.x - lastMid.x, dy = m.y - lastMid.y;
        moved += Math.abs(dx) + Math.abs(dy);
        const k = prefs.sspeed * 4 * (prefs.natural ? 1 : -1);
        acc.sy += dy * k; acc.sx += -dx * k; queue();
      }
      lastMid = m;
      for (const t of list) { const p = touches.get(t.identifier); if (p) { p.x = t.clientX; p.y = t.clientY; } }
    }
  }, { passive: false });

  function touchEnd(e) {
    e.preventDefault();
    for (const t of e.changedTouches) touches.delete(t.identifier);
    lastMid = e.touches.length ? mid([...e.touches]) : null;
    if (e.touches.length) return;
    pad.classList.remove('touching');
    const quick = performance.now() - startAt < 220 && moved < 12;
    const at = e.changedTouches[0];
    if (dragging) { send({ t: 'up', b: 'l' }); dragging = false; dragCandidate = false; return; }
    if (dragCandidate) {
      dragCandidate = false;
      if (quick) { send({ t: 'click', b: 'l' }); buzz(); } // second click of a double-click
      return;
    }
    if (!quick) return;
    if (maxFingers === 2) { send({ t: 'click', b: 'r' }); buzz(); ripple(at.clientX, at.clientY); return; }
    if (maxFingers >= 3) { send({ t: 'click', b: 'm' }); buzz(); return; }
    // Single tap: click now, and give a short window for tap-and-drag.
    send({ t: 'click', b: 'l' }); buzz(); ripple(at.clientX, at.clientY);
    lastTapEnd = performance.now();
    pendingTap = setTimeout(() => { pendingTap = null; }, 260);
  }
  pad.addEventListener('touchend', touchEnd, { passive: false });
  pad.addEventListener('touchcancel', touchEnd, { passive: false });

  // Physical-style buttons: hold Left and move on the pad to drag.
  document.querySelectorAll('.mbtn').forEach(b => {
    b.addEventListener('touchstart', (e) => { e.preventDefault(); b.classList.add('down'); send({ t: 'down', b: b.dataset.btn }); buzz(); }, { passive: false });
    const up = (e) => { e.preventDefault(); if (b.classList.contains('down')) { b.classList.remove('down'); send({ t: 'up', b: b.dataset.btn }); } };
    b.addEventListener('touchend', up, { passive: false });
    b.addEventListener('touchcancel', up, { passive: false });
  });

  // ---------- Keyboard ----------
  const typer = $('#typer');
  let prev = '';
  typer.addEventListener('input', () => {
    const cur = typer.value;
    let i = 0; while (i < prev.length && i < cur.length && prev[i] === cur[i]) i++;
    const removed = prev.length - i, added = cur.slice(i);
    for (let n = 0; n < removed; n++) send({ t: 'key', k: 'backspace' });
    if (added) {
      const parts = added.split('\n');
      parts.forEach((p, idx) => { if (p) send({ t: 'text', s: p }); if (idx < parts.length - 1) send({ t: 'key', k: 'enter' }); });
    }
    prev = cur;
    if (cur.length > 400 || cur.endsWith('\n')) { typer.value = ''; prev = ''; }
  });
  typer.addEventListener('keydown', (e) => {
    // Backspace on an empty box still deletes on the PC.
    if (e.key === 'Backspace' && typer.value === '') { send({ t: 'key', k: 'backspace' }); }
  });
  document.querySelectorAll('[data-key]').forEach(b => b.addEventListener('click', () => {
    send({ t: 'key', k: b.dataset.key }); buzz();
    if (b.dataset.key === 'enter') { typer.value = ''; prev = ''; }
  }));
  document.querySelectorAll('[data-combo]').forEach(b => b.addEventListener('click', () => { send({ t: 'combo', k: b.dataset.combo }); buzz(); }));

  // ---------- PC screen viewer (WebRTC) ----------
  const video = $('#video'), stage = $('#stage');
  let castOn = false, touchControl = true;
  function setCast(on) {
    castOn = !!on;
    $('#stageMsg').innerHTML = castOn ? 'Connecting to your PC screen…' : 'Start <b>Cast PC to phone</b> in PhoneDesk on your PC.';
    if (!castOn) { $('#stageEmpty').classList.remove('hide'); viewer.reset(); }
    else if (document.querySelector('#v-screen.active')) viewer.open();
  }

  const viewer = {
    ws: null, pc: null,
    open() {
      if (this.ws) return;
      this.ws = new WebSocket(WS_URL('viewer'));
      this.ws.onmessage = async (e) => {
        const m = JSON.parse(e.data);
        if (m.t === 'cast') setCast(m.on);
        if (m.t !== 'signal') return;
        const d = m.data;
        if (d.sdp) {
          this.newPeer();
          await this.pc.setRemoteDescription(d.sdp);
          const ans = await this.pc.createAnswer();
          await this.pc.setLocalDescription(ans);
          this.ws.send(JSON.stringify({ t: 'signal', data: { sdp: this.pc.localDescription } }));
        } else if (d.candidate && this.pc) {
          try { await this.pc.addIceCandidate(d.candidate); } catch (err) {}
        }
      };
      this.ws.onclose = () => { this.ws = null; this.reset(); if (document.querySelector('#v-screen.active')) setTimeout(() => viewer.open(), 1500); };
    },
    newPeer() {
      this.reset();
      const pc = this.pc = new RTCPeerConnection({ iceServers: [] });
      pc.onicecandidate = (e) => { if (e.candidate && this.ws) this.ws.send(JSON.stringify({ t: 'signal', data: { candidate: e.candidate } })); };
      pc.ontrack = (e) => {
        for (const r of pc.getReceivers()) { try { r.jitterBufferTarget = 0; r.playoutDelayHint = 0; } catch (err) {} }
        video.srcObject = e.streams[0] || new MediaStream([e.track]);
        video.play().catch(() => {});
        $('#stageEmpty').classList.add('hide');
      };
      pc.onconnectionstatechange = () => {
        if (['failed', 'disconnected'].includes(pc.connectionState)) {
          $('#stageEmpty').classList.remove('hide');
          $('#stageMsg').textContent = 'Lost the PC screen. Reconnecting…';
        }
      };
    },
    reset() { if (this.pc) { try { this.pc.close(); } catch (e) {} this.pc = null; } video.srcObject = null; },
    close() { if (this.ws) { const w = this.ws; this.ws = null; w.onclose = null; w.close(); } this.reset(); }
  };

  // Map a touch on the video to a point on the PC screen (0..1).
  function videoPoint(t) {
    const r = video.getBoundingClientRect(), vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    const scale = Math.min(r.width / vw, r.height / vh);
    const w = vw * scale, h = vh * scale, ox = r.left + (r.width - w) / 2, oy = r.top + (r.height - h) / 2;
    const x = (t.clientX - ox) / w, y = (t.clientY - oy) / h;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
  }
  let sStart = 0, sMoved = 0, sDown = false, sMid = null, sMax = 0, longPress = null, sLast = null;
  stage.addEventListener('touchstart', (e) => {
    if (!touchControl || !video.srcObject) return;
    e.preventDefault();
    sMax = Math.max(e.touches.length === 1 ? 1 : sMax, e.touches.length);
    if (e.touches.length === 1) {
      sStart = performance.now(); sMoved = 0; sDown = false;
      const p = videoPoint(e.touches[0]); sLast = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      if (p) send({ t: 'abs', x: p.x, y: p.y });
      clearTimeout(longPress);
      longPress = setTimeout(() => { if (sMoved < 10) { send({ t: 'click', b: 'r' }); buzz(); sMax = 99; } }, 550);
    } else { clearTimeout(longPress); sMid = mid([...e.touches]); }
  }, { passive: false });
  stage.addEventListener('touchmove', (e) => {
    if (!touchControl || !video.srcObject) return;
    e.preventDefault();
    if (e.touches.length === 1) {
      const t = e.touches[0];
      sMoved += Math.abs(t.clientX - sLast.x) + Math.abs(t.clientY - sLast.y); sLast = { x: t.clientX, y: t.clientY };
      if (sMoved > 10) clearTimeout(longPress);
      const p = videoPoint(t); if (!p) return;
      if (!sDown && sMoved > 10) { sDown = true; send({ t: 'down', b: 'l' }); }
      send({ t: 'abs', x: p.x, y: p.y });
    } else if (e.touches.length >= 2 && sMid) {
      const m = mid([...e.touches]);
      acc.sy += (m.y - sMid.y) * prefs.sspeed * 4 * (prefs.natural ? 1 : -1); queue(); sMid = m;
    }
  }, { passive: false });
  stage.addEventListener('touchend', (e) => {
    if (!touchControl || !video.srcObject) return;
    e.preventDefault();
    if (e.touches.length) return;
    clearTimeout(longPress);
    if (sDown) { send({ t: 'up', b: 'l' }); sDown = false; return; }
    if (sMax === 1 && performance.now() - sStart < 500 && sMoved < 10) { send({ t: 'click', b: 'l' }); buzz(); }
    sMid = null;
  }, { passive: false });

  $('#soundBtn').addEventListener('click', (e) => {
    video.muted = !video.muted; e.target.textContent = video.muted ? 'Sound off' : 'Sound on';
    e.target.classList.toggle('on', !video.muted); video.play().catch(() => {});
  });
  $('#touchBtn').addEventListener('click', (e) => {
    touchControl = !touchControl; e.target.textContent = touchControl ? 'Touch: on' : 'Touch: off';
    e.target.classList.toggle('on', touchControl);
  });
  $('#rotBtn').addEventListener('click', async () => {
    try {
      await document.documentElement.requestFullscreen();
      if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape');
      document.body.classList.add('landscape');
    } catch (err) { toast('Rotate your phone sideways'); document.body.classList.add('landscape'); }
  });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.classList.remove('landscape'); });
  stage.addEventListener('dblclick', () => document.body.classList.remove('landscape'));

  // ---------- Chrome ----------
  $('#fsBtn').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => toast('Full screen not available'));
  });
  const sheet = $('#sheet');
  $('#setBtn').addEventListener('click', () => { sheet.hidden = false; });
  $('#sheetClose').addEventListener('click', () => { sheet.hidden = true; });
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.hidden = true; });
  [['#sens', 'sens'], ['#sspeed', 'sspeed']].forEach(([sel, key]) => {
    const el = $(sel); el.value = prefs[key];
    el.addEventListener('input', () => { prefs[key] = Number(el.value); savePrefs(); });
  });
  [['#natural', 'natural'], ['#haptics', 'haptics']].forEach(([sel, key]) => {
    const el = $(sel); el.checked = prefs[key];
    el.addEventListener('change', () => { prefs[key] = el.checked; savePrefs(); });
  });

  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1800); }
  function safeJSON(s) { try { return JSON.parse(s) || {}; } catch (e) { return {}; } }
  function localStorageGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function localStorageSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
})();
