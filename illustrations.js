// Theme-aware scene illustrations. Colours come from CSS variables:
// --dev (device body), --dev2 (stands, hinges), --scr (screens), --ui (screen detail),
// --deep (the tile's own colour), --acc (signal accent), --shade (ground shadow).
(() => {
  const r = (x, y, w, h, rx, fill, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" ${extra}/>`;
  const shadow = (cx, cy, rx, ry = 7) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="var(--shade)"/>`;

  function monitor(x, y, w, h, inner = '') {
    const cx = x + w / 2;
    return `<g>${r(cx - 9, y + h - 2, 18, 16, 2, 'var(--dev2)')}${r(cx - 30, y + h + 12, 60, 6, 3, 'var(--dev)')}
      ${r(x, y, w, h, 8, 'var(--dev)')}${r(x + 5, y + 5, w - 10, h - 12, 4, 'var(--scr)')}
      <circle cx="${cx}" cy="${y + h - 3.5}" r="1.4" fill="var(--dev2)"/>${inner}</g>`;
  }
  function phone(x, y, w, h, inner = '', rot = 0) {
    const t = rot ? `transform="rotate(${rot} ${x + w / 2} ${y + h / 2})"` : '';
    return `<g ${t}>${r(x, y, w, h, w * 0.18, 'var(--dev)')}${r(x + 3.5, y + 3.5, w - 7, h - 7, w * 0.13, 'var(--scr)')}
      ${r(x + w / 2 - 6, y + 6, 12, 3, 1.5, 'var(--dev)')}${inner}</g>`;
  }
  // A tiny app-grid screen
  function grid(x, y, cols, rows, gap, s, colors = ['var(--deep)', 'var(--acc)', 'var(--ui)']) {
    let out = '';
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      out += r(x + j * gap, y + i * gap, s, s, s * 0.3, colors[(i * cols + j) % colors.length]);
    }
    return out;
  }
  const lines = (x, y, ws, gap = 6, h = 3, fill = 'var(--ui)') => ws.map((w, i) => r(x, y + i * gap, w, h, h / 2, fill)).join('');
  const win = (x, y, w, h, bar = 'var(--deep)', body = '') =>
    `<g>${r(x + 2, y + 3, w, h, 5, 'var(--shade)')}${r(x, y, w, h, 5, 'var(--scr)', 'stroke="var(--dev)" stroke-width="2"')}
     <path d="M${x} ${y + 9}V${y + 5}a5 5 0 0 1 5-5h${w - 10}a5 5 0 0 1 5 5v4Z" fill="${bar}"/>${body}</g>`;

  const S = {};

  S.mirror = `<svg viewBox="0 0 240 180">${shadow(120, 160, 100)}
    ${monitor(22, 26, 140, 92, `${r(74, 36, 36, 70, 6, 'var(--dev)')}${r(77, 39, 30, 64, 4, 'var(--scr)')}${grid(81, 48, 3, 4, 8, 6)}`)}
    <path d="M186 50 C 182 18, 140 10, 118 28" fill="none" stroke="var(--deep)" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="1 6"/>
    <circle cx="118" cy="28" r="3.5" fill="var(--deep)"/>
    ${phone(168, 54, 50, 100, grid(176, 70, 3, 4, 12, 9))}
  </svg>`;

  S.desktop = `<svg viewBox="0 0 240 180">${shadow(118, 160, 104)}
    ${monitor(16, 18, 180, 112, `
      ${r(21, 114, 170, 9, 0, 'var(--ui)', 'opacity=".55"')}${r(26, 116.5, 5, 5, 1.5, 'var(--deep)')}${r(35, 116.5, 5, 5, 1.5, 'var(--acc)')}${r(44, 116.5, 5, 5, 1.5, 'var(--dev2)')}
      ${win(30, 30, 76, 56, 'var(--acc)', lines(37, 46, [50, 38, 44, 26]))}
      ${win(92, 50, 84, 56, 'var(--deep)', grid(100, 65, 4, 2, 17, 12))}`)}
    ${phone(196, 86, 34, 66, grid(202, 100, 2, 3, 12, 9), 6)}
  </svg>`;

  S.apps = `<svg viewBox="0 0 240 180">${shadow(120, 162, 92)}
    <path d="M110 64 C 90 50, 80 46, 64 52 M130 60 C 150 40, 168 38, 182 44 M138 100 C 160 104, 170 110, 186 112" fill="none" stroke="var(--deep)" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="1 6"/>
    ${phone(94, 44, 52, 104, grid(102, 60, 3, 4, 13, 10))}
    ${win(14, 30, 58, 44, 'var(--deep)', `<circle cx="43" cy="55" r="9" fill="var(--acc)"/>`)}
    ${win(170, 18, 58, 44, 'var(--acc)', lines(177, 34, [40, 30, 36]))}
    ${win(176, 94, 52, 40, 'var(--dev2)', `${r(184, 110, 14, 14, 4, 'var(--deep)')}${lines(203, 112, [18, 12], 6)}`)}
  </svg>`;

  S.trackpad = `<svg viewBox="0 0 240 180">${shadow(120, 162, 96)}
    ${monitor(52, 10, 136, 82, `${lines(64, 24, [60, 44, 52], 8)}
      <path d="M128 52 l0 18 l5 -5 l4 8 l4 -2 l-4 -8 l7 0 Z" fill="var(--deep)" stroke="var(--scr)" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M98 70 C 108 50, 118 66, 126 54" fill="none" stroke="var(--deep)" stroke-width="2" stroke-dasharray="1 5" stroke-linecap="round"/>`)}
    <g transform="rotate(-4 120 132)">${r(34, 104, 172, 54, 12, 'var(--dev)')}${r(39, 109, 162, 44, 8, 'var(--scr)')}
      <path d="M78 140 C 100 122, 116 142, 140 126" fill="none" stroke="var(--deep)" stroke-width="3" stroke-linecap="round" opacity=".45"/>
      <circle cx="142" cy="125" r="9" fill="var(--deep)" opacity=".2"/><circle cx="142" cy="125" r="5" fill="var(--deep)"/></g>
  </svg>`;

  S.cast = `<svg viewBox="0 0 240 180">${shadow(120, 162, 100)}
    ${monitor(14, 26, 120, 80, `${win(28, 38, 56, 40, 'var(--deep)', lines(34, 52, [40, 28, 34]))}${r(90, 38, 32, 54, 4, 'var(--ui)', 'opacity=".6"')}`)}
    <g fill="none" stroke="var(--deep)" stroke-width="2.6" stroke-linecap="round">
      <path d="M146 62 a14 14 0 0 1 0 22"/><path d="M152 52 a26 26 0 0 1 0 42" opacity=".6"/><path d="M158 42 a38 38 0 0 1 0 62" opacity=".3"/></g>
    <g transform="rotate(8 196 104)">${r(162, 48, 70, 116, 12, 'var(--dev)')}${r(166, 52, 62, 108, 9, 'var(--scr)')}
      ${win(171, 80, 52, 36, 'var(--deep)', lines(176, 94, [36, 24, 30], 6, 2.6))}</g>
  </svg>`;

  S.camera = `<svg viewBox="0 0 240 180">${shadow(120, 162, 96)}
    <g>${r(26, 34, 70, 124, 14, 'var(--dev)')}${r(34, 42, 34, 50, 10, 'var(--dev2)')}
      <circle cx="51" cy="56" r="9" fill="var(--scr)" opacity=".25"/><circle cx="51" cy="56" r="5.5" fill="var(--deep)"/>
      <circle cx="51" cy="80" r="9" fill="var(--scr)" opacity=".25"/><circle cx="51" cy="80" r="5.5" fill="var(--acc)"/>
      <circle cx="78" cy="50" r="2.5" fill="var(--scr)" opacity=".7"/></g>
    <path d="M100 82 C 112 74, 120 74, 130 78" fill="none" stroke="var(--deep)" stroke-width="2.2" stroke-dasharray="1 6" stroke-linecap="round"/>
    ${r(126, 40, 98, 80, 10, 'var(--dev)')}${r(131, 45, 88, 70, 6, 'var(--scr)')}
    <circle cx="196" cy="62" r="9" fill="var(--acc)" opacity=".75"/>
    <path d="M131 106 L158 74 L176 94 L188 82 L219 110 L219 115 L131 115Z" fill="var(--deep)"/>
    <g fill="none" stroke="var(--dev)" stroke-width="2.4" stroke-linecap="round"><path d="M138 56v-6h6M212 56v-6h-6M138 98v6h6M212 98v6h-6" opacity=".55"/></g>
  </svg>`;

  S.audio = `<svg viewBox="0 0 240 180">${shadow(120, 162, 96)}
    ${phone(30, 44, 50, 104, `<circle cx="55" cy="96" r="13" fill="var(--deep)"/><path d="M51 90v12l10-6Z" fill="var(--scr)"/>${lines(41, 120, [28, 20], 6, 2.6)}`)}
    <g fill="none" stroke="var(--deep)" stroke-width="2.6" stroke-linecap="round">
      <path d="M92 84 a14 14 0 0 1 0 24"/><path d="M100 74 a28 28 0 0 1 0 44" opacity=".6"/><path d="M108 64 a42 42 0 0 1 0 64" opacity=".3"/></g>
    ${r(140, 36, 70, 116, 12, 'var(--dev)')}
    <circle cx="175" cy="70" r="17" fill="var(--dev2)"/><circle cx="175" cy="70" r="8" fill="var(--deep)"/>
    <circle cx="175" cy="118" r="23" fill="var(--dev2)"/><circle cx="175" cy="118" r="12" fill="var(--acc)"/><circle cx="175" cy="118" r="4" fill="var(--dev)"/>
    <path d="M212 30 v18 a5 5 0 1 1 -3 -4.6 V34 l10 -3 v14 a5 5 0 1 1 -3 -4.6 V30 Z" fill="var(--deep)" opacity=".8" transform="translate(0 -6) scale(.95)"/>
  </svg>`;

  S.hid = `<svg viewBox="0 0 240 180">${shadow(120, 164, 104)}
    <path d="M110 112 l-14 -16 h48 l-14 16" fill="var(--dev2)"/>
    ${phone(96, 12, 48, 88, `${lines(104, 30, [32, 26, 30, 18], 7)}${r(123, 51, 2, 9, 1, 'var(--acc)')}`)}
    <g>${r(22, 112, 196, 48, 10, 'var(--dev)')}
      ${Array.from({ length: 3 }, (_, i) => Array.from({ length: 12 }, (_, j) => r(30 + j * 15.3, 119 + i * 11, 12, 8, 2, j === 11 && i === 1 ? 'var(--deep)' : 'var(--key)')).join('')).join('')}
      ${r(76, 152, 88, 5, 2, 'var(--key)')}</g>
  </svg>`;

  S.files = `<svg viewBox="0 0 240 180">${shadow(120, 162, 100)}
    <path d="M24 82 a8 8 0 0 1 8 -8 h26 l8 8 h56 a8 8 0 0 1 8 8 v58 a8 8 0 0 1 -8 8 H32 a8 8 0 0 1 -8 -8Z" fill="var(--deep)" opacity=".55"/>
    <g transform="rotate(-10 70 74)">${r(46, 40, 50, 62, 5, 'var(--scr)', 'stroke="var(--dev)" stroke-width="2"')}${lines(54, 54, [30, 24, 32, 20], 7)}</g>
    <g transform="rotate(8 104 70)">${r(80, 36, 50, 62, 5, 'var(--scr)', 'stroke="var(--dev)" stroke-width="2"')}${r(88, 46, 34, 22, 3, 'var(--deep)')}${lines(88, 76, [30, 20], 7)}</g>
    <path d="M24 98 h106 a8 8 0 0 1 8 8 v42 a8 8 0 0 1 -8 8 H32 a8 8 0 0 1 -8 -8Z" fill="var(--deep)"/>
    <path d="M140 70 C 156 54, 166 52, 176 56" fill="none" stroke="var(--deep)" stroke-width="2.2" stroke-dasharray="1 6" stroke-linecap="round"/>
    <path d="M171 50 l7 6 -8 4" fill="none" stroke="var(--deep)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    ${phone(172, 44, 50, 104, `${r(180, 64, 34, 28, 4, 'var(--deep)', 'opacity=".25"')}${r(180, 98, 34, 6, 3, 'var(--ui)')}${r(180, 98, 22, 6, 3, 'var(--deep)')}`)}
  </svg>`;

  // Empty states
  S.setup = `<svg viewBox="0 0 320 200">${shadow(160, 178, 120, 9)}
    ${monitor(48, 22, 160, 104, `${r(84, 50, 88, 10, 5, 'var(--ui)')}${r(84, 50, 58, 10, 5, 'var(--deep)')}${lines(84, 72, [70, 50], 8)}`)}
    ${r(206, 96, 70, 70, 14, 'var(--deep)')}
    <path d="M241 112 v28 M230 130 l11 11 11 -11 M228 152 h26" fill="none" stroke="var(--scr)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

  S.connect = `<svg viewBox="0 0 320 200">${shadow(160, 180, 130, 9)}
    ${r(40, 40, 150, 96, 9, 'var(--dev)')}${r(46, 46, 138, 84, 5, 'var(--scr)')}
    <path d="M24 136 h182 l-10 16 H34Z" fill="var(--dev2)"/>${r(98, 136, 34, 4, 2, 'var(--dev)')}
    ${grid(62, 62, 6, 3, 18, 12, ['var(--ui)'])}
    <path d="M206 146 C 236 146, 222 112, 250 112" fill="none" stroke="var(--dev)" stroke-width="4" stroke-linecap="round"/>
    <circle cx="206" cy="146" r="0" />
    ${phone(240, 52, 56, 112, `<circle cx="268" cy="100" r="16" fill="var(--deep)" opacity=".18"/><path d="M260 100 l6 6 11 -12" fill="none" stroke="var(--deep)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`)}
  </svg>`;

  S.wifi = `<svg viewBox="0 0 320 160">${shadow(160, 146, 110, 8)}
    ${r(38, 34, 130, 84, 8, 'var(--dev)')}${r(43, 39, 120, 72, 4, 'var(--scr)')}<path d="M24 118 h158 l-9 14 H33Z" fill="var(--dev2)"/>
    ${lines(56, 54, [70, 50, 60], 9)}
    <g fill="none" stroke="var(--deep)" stroke-width="3.2" stroke-linecap="round"><path d="M188 66 a26 26 0 0 1 36 0"/><path d="M196 76 a14 14 0 0 1 20 0"/></g>
    <circle cx="206" cy="86" r="3.5" fill="var(--deep)"/>
    ${phone(232, 36, 50, 100, `${r(241, 70, 32, 14, 4, 'var(--deep)', 'opacity=".2"')}${lines(244, 75, [26], 0, 4, 'var(--deep)')}`)}
  </svg>`;

  // Trackpad gestures (60 × 60)
  const pad = (inner) => `<svg viewBox="0 0 60 60">${r(6, 6, 48, 48, 12, 'var(--scr)', 'stroke="var(--line)" stroke-width="1.5"')}${inner}</svg>`;
  const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="5" fill="var(--deep)"/>`;
  S.g_move = pad(`<path d="M16 42 C 24 28, 32 40, 40 24" fill="none" stroke="var(--deep)" stroke-width="2" stroke-dasharray="1 4" stroke-linecap="round"/>${dot(40, 24)}`);
  S.g_tap = pad(`<circle cx="30" cy="30" r="12" fill="none" stroke="var(--deep)" stroke-width="1.5" opacity=".4"/>${dot(30, 30)}`);
  S.g_right = pad(`<circle cx="30" cy="30" r="15" fill="none" stroke="var(--deep)" stroke-width="1.5" opacity=".4"/>${dot(24, 30)}${dot(36, 30)}`);
  S.g_scroll = pad(`${dot(24, 32)}${dot(36, 32)}<path d="M30 14 v8 M26 18 l4 -4 4 4 M30 46 v-6" fill="none" stroke="var(--deep)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
  S.g_drag = pad(`<circle cx="20" cy="38" r="9" fill="none" stroke="var(--deep)" stroke-width="1.5" opacity=".4"/>${dot(20, 38)}<path d="M26 32 L40 20 M34 19 h7 v7" fill="none" stroke="var(--deep)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);

  window.SCENES = S;
})();
