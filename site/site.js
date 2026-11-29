(() => {
  const REPO = 'https://github.com/thomaschackoks/phonedesk-android/releases/latest/download/';
  const ART = window.PD_ART;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  // ---------- downloads ----------
  document.querySelectorAll('[data-file]').forEach(a => { a.href = REPO + a.dataset.file; a.setAttribute('download', ''); });
  document.querySelectorAll('[data-scene]').forEach(el => { el.innerHTML = (window.SCENES || {})[el.dataset.scene] || ''; });

  const ua = navigator.userAgent;
  const btn = document.getElementById('heroBtn'), label = document.getElementById('heroLabel');
  const alt = document.getElementById('heroAlt'), note = document.getElementById('heroNote');
  const mark = (os) => {
    const card = document.querySelector(`.plat[data-os="${os}"]`);
    if (!card) return;
    card.classList.add('mine');
    card.insertAdjacentHTML('beforeend', '<span class="mine-tag">Your device</span>');
  };
  const point = (a, file) => { a.href = REPO + file; a.setAttribute('download', ''); };
  if (/Android/.test(ua)) {
    label.textContent = 'Download the Android app'; point(btn, 'PhoneDesk.apk'); mark('android');
    alt.textContent = 'Get it for Windows'; alt.href = '#download';
    note.textContent = 'Free. Android 10 or newer. Install PhoneDesk on your PC too.';
  } else if (/Windows/.test(ua)) {
    point(btn, 'PhoneDesk-Setup-x64.exe'); mark('windows');
    note.innerHTML = 'Free. Windows 10 and 11, 64-bit. <a href="#download">Other versions</a>';
    // Chrome and Edge can say when the PC has an Arm chip (Snapdragon laptops).
    if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      navigator.userAgentData.getHighEntropyValues(['architecture']).then(v => {
        if (v.architecture === 'arm') { point(btn, 'PhoneDesk-Setup-arm64.exe'); note.innerHTML = 'Free. For Windows on Arm. <a href="#download">Other versions</a>'; }
      }).catch(() => {});
    }
  } else {
    label.textContent = 'Download';
    note.textContent = 'Free, for Windows PCs and Android phones.';
  }

  // ---------- top bar edge ----------
  const top = document.getElementById('top');
  const onScroll = () => top.classList.toggle('scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true }); onScroll();

  // ---------- hero: the link ----------
  const holder = document.getElementById('heroArt');
  holder.innerHTML = ART.hero();
  const svg = holder.querySelector('svg');
  const path = svg.querySelector('#heroLink');
  const packets = svg.querySelector('.packets');
  const toast = svg.querySelector('.toast');
  const chips = [...document.querySelectorAll('.chip')];
  chips.forEach(c => c.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 24 24" aria-hidden="true">${ART.GLYPH[c.dataset.kind]}</svg>`));

  const STATES = ['s-search', 's-link', 's-pair', 's-ok', 's-mirror', 's-live'];
  const setState = (s) => { STATES.forEach(x => svg.classList.remove(x)); if (s) svg.classList.add(s); };
  let run = 0, live = false, auto = null, idleUntil = 0, toastTimer = null;

  // Move a small shape along the link, from the phone to the PC.
  function travel(markup, ms = 900) {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.innerHTML = markup;
    packets.appendChild(g);
    const len = path.getTotalLength();
    if (still) { g.remove(); return Promise.resolve(); }
    return new Promise(done => {
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / ms), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        const p = path.getPointAtLength(e * len);
        g.setAttribute('transform', `translate(${p.x} ${p.y})`);
        g.style.opacity = k > .9 ? (1 - k) * 10 : 1;
        if (k < 1) requestAnimationFrame(step); else { g.remove(); done(); }
      };
      requestAnimationFrame(step);
    });
  }
  const packet = (kind) => `<circle r="17" fill="#fff" stroke="${ART.C.cobalt}" stroke-width="2"/>
    <g transform="translate(-8.5 -8.5) scale(.71)" color="${ART.C.cobalt}">${ART.GLYPH[kind]}</g>`;
  const dot = (fill) => `<rect x="-6" y="-6" width="12" height="12" rx="3.5" fill="${fill}"/>`;

  function pulse(cls) { svg.classList.remove(cls); void svg.getBBox(); svg.classList.add(cls); setTimeout(() => svg.classList.remove(cls), 800); }

  async function send(kind) {
    const chip = chips.find(c => c.dataset.kind === kind);
    chip.classList.add('fired'); setTimeout(() => chip.classList.remove('fired'), 900);
    if (kind === 'photo') pulse('flash');
    if (kind === 'screen') pulse('tap');
    await travel(packet(kind));
    if (kind === 'screen') { pulse('tap'); return; }
    if (kind === 'alert') {
      toast.classList.remove('on'); void toast.getBBox(); toast.classList.add('on');
      clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('on'), 3600);
      return;
    }
    svg.removeAttribute('data-slot'); void svg.getBBox();
    svg.setAttribute('data-slot', kind);
  }

  async function play() {
    const me = ++run;
    live = false; clearInterval(auto);
    chips.forEach(c => c.disabled = true);
    svg.removeAttribute('data-slot'); toast.classList.remove('on');
    if (still) { setState('s-live'); svg.setAttribute('data-slot', 'photo'); return goLive(me); }
    setState(''); await wait(400); if (me !== run) return;
    setState('s-search'); await wait(1900); if (me !== run) return;
    setState('s-link'); travel(dot(ART.C.cobalt), 1000); await wait(1200); if (me !== run) return;
    setState('s-pair'); await wait(1700); if (me !== run) return;
    setState('s-ok'); await wait(900); if (me !== run) return;
    setState('s-mirror');
    [ART.C.cobalt, ART.C.tint2, ART.C.bar2, ART.C.tint2, ART.C.cobalt].forEach((f, i) => setTimeout(() => travel(dot(f), 700), i * 110));
    await wait(1200); if (me !== run) return;
    setState('s-live');
    goLive(me);
  }

  function goLive(me) {
    live = true;
    chips.forEach(c => c.disabled = false);
    if (still) return;
    const order = ['alert', 'photo', 'sound', 'file', 'screen'];
    let i = 0;
    const next = () => { if (me !== run || Date.now() < idleUntil || document.hidden) return; send(order[i++ % order.length]); };
    setTimeout(next, 500);
    auto = setInterval(next, 3000);
  }

  chips.forEach(c => c.addEventListener('click', () => { if (!live) return; idleUntil = Date.now() + 9000; send(c.dataset.kind); }));
  document.getElementById('replay').addEventListener('click', play);

  // Start when the hero is on screen.
  let started = false;
  new IntersectionObserver((es) => { if (!started && es[0].isIntersecting) { started = true; play(); } }, { threshold: .3 }).observe(svg);

  // A slight tilt that follows the pointer.
  const stage = document.getElementById('stage');
  if (!still && matchMedia('(pointer: fine)').matches) {
    stage.addEventListener('pointermove', (e) => {
      const r = stage.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      holder.style.setProperty('--ry', (x * 4).toFixed(2) + 'deg');
      holder.style.setProperty('--rx', (-y * 3).toFixed(2) + 'deg');
    });
    stage.addEventListener('pointerleave', () => { holder.style.setProperty('--ry', '0deg'); holder.style.setProperty('--rx', '0deg'); });
  }

  // ---------- the day: change the scene as the chapters scroll past ----------
  document.getElementById('dayArt').innerHTML = ART.day();
  const scenes = [...document.querySelectorAll('.scene')];
  const chapters = [...document.querySelectorAll('.chapter')];
  const ticks = [...document.querySelectorAll('#ticks span')];
  const show = (n) => {
    scenes.forEach((s, i) => s.classList.toggle('on', i === n));
    chapters.forEach((c, i) => c.classList.toggle('on', i === n));
    ticks.forEach((t, i) => t.classList.toggle('on', i <= n));
  };
  const io = new IntersectionObserver((es) => {
    es.forEach(e => { if (e.isIntersecting) show(+e.target.dataset.step); });
  }, { rootMargin: matchMedia('(max-width: 960px)').matches ? '-60% 0px -32% 0px' : '-45% 0px -45% 0px' });
  chapters.forEach(c => io.observe(c));
})();
