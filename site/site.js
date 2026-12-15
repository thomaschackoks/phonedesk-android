(() => {
  const REPO = 'https://github.com/thomaschackoks/phonedesk-android/releases/latest/download/';
  const ART = window.PD_ART;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  // ---------- downloads ----------
  document.querySelectorAll('[data-file]').forEach(a => { a.href = REPO + a.dataset.file; a.setAttribute('download', ''); });
  document.querySelectorAll('[data-scene]').forEach(el => { el.innerHTML = (window.SCENES || {})[el.dataset.scene] || ''; });

  // On a computer the Android app is for the phone, so show a QR code to scan instead of downloading it here.
  const onAndroid = /Android/.test(navigator.userAgent);
  const apkDlg = document.getElementById('apkDialog');
  function showApk() { if (apkDlg && apkDlg.showModal) { if (!apkDlg.open) apkDlg.showModal(); } else location.href = REPO + 'PhoneDesk.apk'; }
  if (apkDlg) {
    document.getElementById('apkClose').addEventListener('click', () => apkDlg.close());
    apkDlg.addEventListener('click', (e) => { if (e.target === apkDlg) apkDlg.close(); });
  }
  if (!onAndroid) {
    document.querySelectorAll('a[data-file="PhoneDesk.apk"]:not(.menu a)').forEach(a => {
      a.removeAttribute('download');
      a.addEventListener('click', (e) => { e.preventDefault(); showApk(); });
    });
  }

  // Split download buttons: the main part downloads the chosen version, the arrow opens a menu of versions.
  const NOTES = {
    'PhoneDesk-Setup-x64.exe': 'Now on the Microsoft Store (recommended, no warning). This direct installer may show a Windows warning.',
    'PhoneDesk-Setup-arm64.exe': 'Direct installer for Windows on Arm laptops. The Microsoft Store version has no warning.',
    'PhoneDesk-linux-amd64.deb': 'Free. Ubuntu and Debian, 64-bit. Install with: sudo apt install ./PhoneDesk-linux-amd64.deb',
    'PhoneDesk-linux-arm64.deb': 'Free. Ubuntu and Debian on Arm computers.',
    'PhoneDesk-linux-x86_64.AppImage': 'Free. Linux AppImage, 64-bit: make it executable, then run it.',
    'PhoneDesk-linux-arm64.AppImage': 'Free. Linux AppImage for Arm computers.',
    'PhoneDesk.apk': 'Free. Android 10 or newer. Install PhoneDesk on your PC too.',
  };
  const note = document.getElementById('heroNote');
  const splits = [...document.querySelectorAll('[data-split]')];

  function choose(split, file) {
    if (split.hasAttribute('data-fixed')) return;
    const item = split.querySelector(`.menu [data-file="${file}"]`);
    if (!item) return;
    const main = split.querySelector('.split-main');
    main.href = REPO + file; main.setAttribute('download', '');
    split.querySelector('.lbl').textContent = item.dataset.label;
    split.querySelectorAll('.menu a').forEach(a => a.setAttribute('aria-checked', String(a === item)));
    if (split.contains(document.getElementById('heroBtn'))) note.textContent = NOTES[file];
  }

  splits.forEach(split => {
    const toggle = split.querySelector('.split-toggle'), menu = split.querySelector('.menu');
    const items = [...menu.querySelectorAll('a')];
    const open = () => {
      splits.forEach(o => o !== split && o.close && o.close(false));
      menu.hidden = false; toggle.setAttribute('aria-expanded', 'true');
      (items.find(a => a.getAttribute('aria-checked') === 'true') || items[0]).focus();
    };
    const close = (refocus = true) => {
      if (menu.hidden) return;
      menu.hidden = true; toggle.setAttribute('aria-expanded', 'false');
      if (refocus) toggle.focus();
    };
    split.close = close;
    toggle.addEventListener('click', () => (menu.hidden ? open() : close()));
    // The main button of a PC download opens the list of versions instead of downloading straight away.
    const main = split.querySelector('.split-main');
    main.addEventListener('click', (e) => {
      if (split.hasAttribute('data-fixed') || main.dataset.file === 'PhoneDesk.apk' || main.getAttribute('href') === REPO + 'PhoneDesk.apk') return;
      e.preventDefault(); menu.hidden ? open() : close();
    });
    toggle.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); } });
    menu.addEventListener('keydown', (e) => {
      const i = items.indexOf(document.activeElement);
      const go = (n) => { e.preventDefault(); items[(n + items.length) % items.length].focus(); };
      if (e.key === 'ArrowDown') go(i + 1);
      else if (e.key === 'ArrowUp') go(i - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(items.length - 1);
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Tab') close(false);
      else if (e.key === ' ') { e.preventDefault(); document.activeElement.click(); }
    });
    // Picking a version downloads it and makes it the button's choice.
    items.forEach(a => a.addEventListener('click', (e) => {
      if (a.dataset.file === 'PhoneDesk.apk' && !onAndroid) { e.preventDefault(); close(false); showApk(); return; }
      choose(split, a.dataset.file); close();
    }));
  });
  document.addEventListener('pointerdown', (e) => splits.forEach(sp => { if (!sp.contains(e.target)) sp.close(false); }));

  const ua = navigator.userAgent;
  const alt = document.getElementById('heroAlt');
  const mark = (os) => {
    const card = document.querySelector(`.plat[data-os="${os}"]`);
    if (!card) return;
    card.classList.add('mine');
    card.insertAdjacentHTML('beforeend', '<span class="mine-tag">Your device</span>');
  };
  splits.forEach(sp => choose(sp, 'PhoneDesk-Setup-x64.exe'));
  splits.forEach(sp => choose(sp, 'PhoneDesk-linux-amd64.deb'));
  splits.forEach(sp => { if (sp.querySelector('#heroBtn')) choose(sp, 'PhoneDesk-Setup-x64.exe'); });
  if (/Android/.test(ua)) {
    choose(splits[0], 'PhoneDesk.apk'); mark('android');
    alt.textContent = 'Get it for Windows'; alt.href = '#download'; alt.removeAttribute('download');
  } else if (/Windows/.test(ua)) {
    mark('windows');
    // Chrome and Edge can say when the PC has an Arm chip (Snapdragon laptops).
    if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      navigator.userAgentData.getHighEntropyValues(['architecture']).then(v => {
        if (v.architecture === 'arm') splits.forEach(sp => choose(sp, 'PhoneDesk-Setup-arm64.exe'));
      }).catch(() => {});
    }
  } else if (/Linux|X11/.test(ua)) {
    mark('linux');
    splits.forEach(sp => choose(sp, /aarch64|arm/i.test(ua) ? 'PhoneDesk-linux-arm64.deb' : 'PhoneDesk-linux-amd64.deb'));
    alt.textContent = 'Get the Android app';
  } else {
    note.textContent = 'Free, for Windows and Ubuntu PCs and Android phones.';
  }

  // ---------- top bar edge ----------
  const top = document.getElementById('top');
  const onScroll = () => top.classList.toggle('scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true }); onScroll();

  // ---------- hero video: chapters that follow playback and jump on click ----------
  const vid = document.getElementById('heroVideo'), vctl = document.getElementById('vctl');
  const chaps = [...document.querySelectorAll('.chap')];
  let userPaused = still;            // people who ask for less motion start paused
  const syncBtn = () => { vctl.classList.toggle('paused', vid.paused); vctl.setAttribute('aria-label', vid.paused ? 'Play video' : 'Pause video'); };
  const play = () => vid.play().catch(() => {});
  vctl.addEventListener('click', () => { if (vid.paused) { userPaused = false; play(); } else { userPaused = true; vid.pause(); } });
  vid.addEventListener('play', syncBtn); vid.addEventListener('pause', syncBtn); syncBtn();
  chaps.forEach(c => c.addEventListener('click', () => { vid.currentTime = +c.dataset.start + 0.01; userPaused = false; play(); }));
  new IntersectionObserver(es => { es.forEach(e => { if (e.isIntersecting && !userPaused) play(); else if (!e.isIntersecting) vid.pause(); }); }, { threshold: .35 }).observe(vid);
  const tick = () => {
    const t = vid.currentTime || 0;
    chaps.forEach(c => {
      const s0 = +c.dataset.start, s1 = +c.dataset.end;
      c.classList.toggle('on', t >= s0 && t < s1);
      c.querySelector('i').style.width = (Math.max(0, Math.min(1, (t - s0) / (s1 - s0))) * 100) + '%';
    });
    requestAnimationFrame(tick);
  };
  tick();

  // ---------- the day: each moment draws its scene and animates while on screen ----------
  const moments = [...document.querySelectorAll('.moment')];
  moments.forEach(m => { m.querySelector('.frame').innerHTML = ART.dayScene(+m.dataset.moment); });
  const io = new IntersectionObserver((es) => {
    es.forEach(e => e.target.classList.toggle('play', e.isIntersecting));
  }, { rootMargin: '-10% 0px -10% 0px' });
  moments.forEach(m => io.observe(m));

  // ---------- latest version, read from the newest GitHub release (stays hidden if it can't be read) ----------
  fetch('https://api.github.com/repos/thomaschackoks/phonedesk-android/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
    .then(r => r.ok ? r.json() : Promise.reject())
    .then(rel => {
      const ver = String(rel.tag_name || '').replace(/^v/, '');
      if (!/^\d+(\.\d+)*$/.test(ver)) return;
      document.getElementById('relVer').textContent = ver;
      const d = rel.published_at ? new Date(rel.published_at) : null;
      if (d && !isNaN(d)) document.getElementById('relDate').textContent = '· ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      if (/^https:\/\/github\.com\//.test(rel.html_url || '')) document.getElementById('relLink').href = rel.html_url;
      document.getElementById('release').hidden = false;
    })
    .catch(() => {});
})();
