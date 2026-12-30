// Drawings for the website: the hero link scene and the five "day" scenes.
// Light palette only. Every shape is drawn here so the page has no image requests for art.
(() => {
  const C = {
    body: '#FFFFFF', edge: '#C9D2DE', screen: '#F4F6F9', bar: '#DCE2EA', bar2: '#C9D2DE',
    task: '#EAEEF4', ground: '#EEF1F6', cobalt: '#2E4BE8', tint: '#E6EBFF', tint2: '#C8D3FF', ok: '#0F9D6E',
  };
  const NS = 'vector-effect="non-scaling-stroke"';
  let uid = 0;

  const rect = (x, y, w, h, r, fill, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${extra}/>`;
  const framed = (x, y, w, h, r, extra = '') => rect(x, y, w, h, r, C.body, `stroke="${C.edge}" stroke-width="2" ${NS} ${extra}`);
  const cursor = `<path d="M0 0 L0 17 L4.6 12.8 L7.6 19.6 L10.4 18.4 L7.4 11.6 L13.4 11.6 Z" fill="${C.cobalt}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>`;

  // The phone's own screen, drawn in a 170 x 360 box. Used on the phone and, scaled, in the PC window.
  function ui() {
    const id = 'clip' + (++uid);
    const fills = [C.cobalt, C.bar, C.tint2, C.bar, C.tint2, C.bar];
    const tiles = fills.map((f, i) => {
      const x = 14 + (i % 3) * 51, y = 184 + Math.floor(i / 3) * 52;
      return `<rect class="${i === 0 ? 'tile0' : ''}" x="${x}" y="${y}" width="40" height="40" rx="12" fill="${f}"/>`;
    }).join('');
    return `
      ${rect(14, 24, 34, 5, 2.5, C.bar)}${rect(122, 24, 34, 5, 2.5, C.bar)}
      ${rect(14, 44, 84, 9, 4.5, C.bar2)}
      <g class="ui-photo">
        <clipPath id="${id}">${rect(14, 66, 142, 100, 14, '#000')}</clipPath>
        <g clip-path="url(#${id})">
          ${rect(14, 66, 142, 100, 0, C.tint)}
          <path d="M14 146 L58 106 L90 134 L112 116 L156 152 L156 166 L14 166Z" fill="${C.tint2}"/>
          <circle cx="128" cy="92" r="9" fill="${C.cobalt}" opacity=".85"/>
        </g>
      </g>
      ${tiles}
      ${rect(14, 296, 142, 13, 6.5, C.bar)}${rect(14, 318, 96, 13, 6.5, C.bar)}`;
  }

  // A phone at (x, y), 190 x 380 at scale 1. `inner` is drawn in the 170 x 360 screen box.
  function phone(x, y, s, inner = ui(), cls = '') {
    return `<g class="${cls}" transform="translate(${x} ${y}) scale(${s})">
      ${framed(0, 0, 190, 380, 34)}${rect(10, 10, 170, 360, 26, C.screen)}${rect(80, 18, 30, 6, 3, C.bar)}
      <g transform="translate(10 10)">${inner}</g></g>`;
  }

  // A monitor. Returns its markup and the screen box so content can be placed on it.
  function monitor(x, y, w, h) {
    const sx = x + 12, sy = y + 12, sw = w - 24, sh = h - 54, cx = x + w / 2;
    const svg = `
      <ellipse cx="${cx}" cy="${y + h + 52}" rx="${w * 0.36}" ry="10" fill="${C.ground}"/>
      ${rect(cx - 26, y + h - 4, 52, 46, 0, C.ground, `stroke="${C.edge}" stroke-width="2" ${NS}`)}
      ${framed(cx - 80, y + h + 38, 160, 12, 6)}
      ${framed(x, y, w, h, 16)}
      ${rect(sx, sy, sw, sh, 8, C.screen)}
      <circle cx="${cx}" cy="${y + h - 21}" r="3" fill="${C.bar}"/>`;
    return { svg, sx, sy, sw, sh };
  }

  // A window on the PC desktop with a small title bar.
  function win(x, y, w, h, cls = '', inner = '') {
    return `<g class="${cls}">${framed(x, y, w, h, 10)}
      <circle cx="${x + 12}" cy="${y + 12}" r="3" fill="${C.bar}"/><circle cx="${x + 22}" cy="${y + 12}" r="3" fill="${C.bar}"/>
      ${rect(x + w / 2 - 22, y + 9, 44, 6, 3, C.bar)}${inner}</g>`;
  }

  // A phone window on the PC: the phone's screen, scaled, inside a window.
  function phoneWin(x, y, s, cls = '') {
    const w = Math.round(170 * s) + 16, h = Math.round(360 * s) + 32;
    return win(x, y, w, h, cls, `<g transform="translate(${x + 8} ${y + 24}) scale(${s})">${ui()}</g>`);
  }

  const lines = (x, y, widths, gap = 16, h = 8) =>
    widths.map((w, i) => rect(x, y + i * gap, w, h, h / 2, i === 0 ? C.bar2 : C.bar)).join('');

  // Small glyphs (24 x 24) for the packets that travel along the link.
  const GLYPH = {
    screen: `<rect x="7" y="3" width="10" height="18" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/>`,
    sound: `<path d="M4 9h3l5-4v14l-5-4H4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
    photo: `<rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 17l5-5 3 3 2-2 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`,
    file: `<path d="M6 3h8l5 5v13H6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M14 3v5h5" fill="none" stroke="currentColor" stroke-width="2"/>`,
    alert: `<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M10 20.5a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="2"/>`,
  };

  // ---------- Hero: the phone finds the PC, they pair, the screen flows across ----------
  function hero() {
    const m = monitor(470, 40, 660, 400);
    const LINK = 'M314 270 C 424 270, 448 212, 558 212';
    return `<svg class="link-scene" viewBox="0 0 1200 520" role="img" aria-label="A phone links to a PC over Wi-Fi. Both show the number 4821, and the phone's screen appears in a window on the PC.">
      <ellipse cx="215" cy="492" rx="110" ry="9" fill="${C.ground}"/>
      ${m.svg}
      ${rect(482, 370, 636, 28, 0, C.task)}
      ${[760, 784, 808, 832].map((x, i) => rect(x, 376, 16, 16, 4, i === 2 ? C.cobalt : C.bar)).join('')}
      ${[0, 1].map(i => rect(502, 74 + i * 62, 28, 28, 7, i === 1 ? C.tint2 : C.bar) + rect(500, 108 + i * 62, 32, 5, 2.5, C.bar)).join('')}

      <g class="rings">${[0, 1, 2].map(i => `<circle cx="215" cy="280" r="60" fill="none" stroke="${C.cobalt}" stroke-opacity=".35" stroke-width="2" style="animation-delay:${i * 0.55}s"/>`).join('')}</g>
      ${phone(120, 90, 1, ui(), 'hero-phone')}

      <g class="phone-code">
        ${framed(140, 226, 150, 112, 16)}
        <text x="215" y="252" text-anchor="middle" class="t-small">Match on your PC</text>
        <text x="215" y="300" text-anchor="middle" class="t-code">4821</text>
      </g>

      <mask id="linkMask" maskUnits="userSpaceOnUse"><path class="link-draw" d="${LINK}" fill="none" stroke="#fff" stroke-width="14" pathLength="1"/></mask>
      <path d="${LINK}" fill="none" stroke="${C.tint2}" stroke-width="3" stroke-dasharray="2 9" stroke-linecap="round" mask="url(#linkMask)"/>
      <path id="heroLink" d="${LINK}" fill="none" stroke="none"/>

      ${phoneWin(560, 64, 0.74, 'mirror-win')}

      <g class="pc-code">
        ${framed(690, 120, 220, 186, 16)}
        ${phone(786, 136, 0.15, '')}
        <text x="800" y="210" text-anchor="middle" class="t-small">Phone wants to connect</text>
        <text x="800" y="252" text-anchor="middle" class="t-code">4821</text>
        <g class="ok-mark"><circle cx="800" cy="240" r="22" fill="${C.ok}"/><path d="M789 240l7 7 14-14" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></g>
        <g class="connect-btn">${rect(745, 268, 110, 28, 8, C.cobalt)}<text x="800" y="287" text-anchor="middle" class="t-btn">Connect</text></g>
      </g>

      <g class="toast">${framed(900, 66, 202, 54, 12)}
        <circle cx="924" cy="93" r="12" fill="${C.tint}"/><g transform="translate(916 85) scale(.66)" color="${C.cobalt}">${GLYPH.alert}</g>
        <text x="944" y="89" class="t-strong">New message</text><text x="944" y="106" class="t-small">Lunch at one?</text></g>

      <g class="slot slot-photo">${framed(760, 134, 300, 214, 14)}
        <clipPath id="heroPhoto">${rect(772, 146, 276, 190, 8, '#000')}</clipPath>
        <g clip-path="url(#heroPhoto)">${rect(772, 146, 276, 190, 0, C.tint)}
          <path d="M772 300 L860 212 L928 274 L968 238 L1048 314 L1048 336 L772 336Z" fill="${C.tint2}"/>
          <circle cx="1000" cy="190" r="17" fill="${C.cobalt}" opacity=".85"/></g></g>

      <g class="slot slot-file">
        <g transform="translate(884 160)">${framed(0, 0, 70, 88, 10)}<path d="M50 0 L70 20 L50 20Z" fill="${C.bar}"/>${rect(12, 54, 46, 16, 5, C.cobalt)}<text x="35" y="66.5" text-anchor="middle" class="t-tag">PDF</text></g>
        <text x="919" y="276" text-anchor="middle" class="t-strong">Report.pdf</text>
        ${rect(864, 290, 110, 6, 3, C.bar)}<rect class="file-prog" x="864" y="290" width="110" height="6" rx="3" fill="${C.cobalt}"/>
      </g>

      <g class="slot slot-sound">${framed(760, 206, 300, 100, 14)}
        ${rect(776, 222, 68, 68, 10, C.tint)}<g transform="translate(796 242) scale(1.2)" color="${C.cobalt}">${GLYPH.sound}</g>
        <text x="860" y="244" class="t-strong">Phone sound</text><text x="860" y="262" class="t-small">On the PC speakers</text>
        <g class="bars">${[0, 1, 2, 3, 4, 5, 6].map(i => rect(992 + i * 9, 236, 5, 40, 2.5, C.cobalt, `style="animation-delay:${(i * 0.13).toFixed(2)}s"`)).join('')}</g>
      </g>

      <g class="packets"></g>
    </svg>`;
  }

  // ---------- The day: five scenes in one drawing, one shown at a time ----------
  function day() {
    // 09:12 Mirror and control
    const a = monitor(40, 40, 560, 340);
    const sceneA = `<g class="scene" data-scene="0">${a.svg}
      ${phoneWin(80, 66, 0.62, '')}
      ${win(224, 66, 340, 255, '', lines(248, 96, [150, 280, 260, 290, 210, 270, 120]))}
      <rect class="typed" x="97" y="273" width="88" height="9" rx="4.5" fill="${C.tint2}"/>
      <circle class="click-ring" cx="109" cy="216" r="16" fill="none" stroke="${C.cobalt}" stroke-width="2"/>
      <g class="cur-a">${cursor}</g></g>`;

    // 10:40 Notifications
    const b = monitor(20, 40, 520, 330);
    const toast = (y, i, w1, w2) => `<g class="toast-b" style="animation-delay:${i * 0.9}s">${framed(366, y, 160, 46, 10)}
      <circle cx="388" cy="${y + 23}" r="11" fill="${C.tint}"/><g transform="translate(381 ${y + 16}) scale(.58)" color="${C.cobalt}">${GLYPH.alert}</g>
      ${rect(406, y + 14, w1, 7, 3.5, C.bar2)}${rect(406, y + 27, w2, 7, 3.5, C.bar)}</g>`;
    const sceneB = `<g class="scene" data-scene="1">${b.svg}
      ${win(52, 66, 296, 240, '', lines(76, 96, [140, 240, 220, 250, 180, 230]))}
      ${toast(70, 0, 80, 104)}${toast(124, 1, 96, 70)}${toast(178, 2, 70, 92)}
      <circle class="ping" cx="592" cy="290" r="30" fill="none" stroke="${C.tint2}" stroke-width="2"/>
      ${phone(554, 214, 0.4, `${rect(40, 150, 90, 60, 14, C.body)}<g transform="translate(66 161) scale(1.6)" color="${C.cobalt}">${GLYPH.alert}</g>`)}</g>`;

    // 13:05 Files
    const c = monitor(40, 40, 560, 340);
    const sceneC = `<g class="scene" data-scene="2">${c.svg}
      ${phoneWin(80, 66, 0.62, '')}
      ${rect(92, 300, 80, 6, 3, C.bar)}<rect class="prog-c" x="92" y="300" width="80" height="6" rx="3" fill="${C.cobalt}"/>
      <g class="done-c"><circle cx="186" cy="303" r="9" fill="${C.ok}"/><path d="M181.5 303l3 3 6-6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g>
      <g class="drag-c"><g class="file-c">${framed(430, 150, 52, 66, 8)}<path d="M466 150 L482 166 L466 166Z" fill="${C.bar}"/>${rect(440, 192, 32, 12, 4, C.cobalt)}</g>
        <g transform="translate(468 196)">${cursor}</g></g></g>`;

    // 15:30 Camera
    const d = monitor(300, 60, 320, 240);
    const plant = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})">
      <g class="leaves">
        <ellipse cx="30" cy="40" rx="11" ry="30" fill="${C.tint2}" transform="rotate(-24 30 70)"/>
        <ellipse cx="50" cy="34" rx="11" ry="34" fill="${C.cobalt}" opacity=".8"/>
        <ellipse cx="70" cy="40" rx="11" ry="30" fill="${C.tint2}" transform="rotate(24 70 70)"/></g>
      <path d="M24 70 H76 L70 118 H30 Z" fill="${C.body}" stroke="${C.edge}" stroke-width="2" ${NS}/></g>`;
    const sceneD = `<g class="scene" data-scene="3">${d.svg}
      <path class="cone" d="M126 214 L262 276 L262 402 L126 236 Z" fill="${C.tint}"/>
      <path d="M78 340 L52 414 M78 340 L104 414 M78 340 V414" stroke="${C.edge}" stroke-width="2" ${NS}/>
      ${phone(30, 148, 0.5, `<circle cx="85" cy="80" r="30" fill="${C.tint}"/><circle cx="85" cy="80" r="14" fill="${C.cobalt}" opacity=".85"/>${rect(30, 300, 110, 26, 13, C.body)}`)}
      ${plant(186, 290, 1)}
      ${win(326, 80, 268, 160, '', `${rect(338, 104, 244, 126, 6, C.tint)}`)}
      <g clip-path="url(#camClip)">${plant(410, 118, 1.05)}</g>
      <clipPath id="camClip">${rect(338, 104, 244, 126, 6, '#000')}</clipPath>
      <circle class="live" cx="568" cy="118" r="5" fill="${C.cobalt}"/></g>`;

    // 19:00 Trackpad and sound
    const e = monitor(100, 30, 440, 300);
    const sceneE = `<g class="scene" data-scene="4">${e.svg}
      ${win(132, 52, 300, 216, '', `<clipPath id="vidClip">${rect(142, 74, 280, 168, 6, '#000')}</clipPath>
        <g clip-path="url(#vidClip)">${rect(142, 74, 280, 168, 0, C.tint)}<path d="M142 214 L222 150 L290 200 L330 170 L422 232 L422 242 L142 242Z" fill="${C.tint2}"/></g>
        ${rect(142, 252, 280, 5, 2.5, C.bar)}<rect class="vid-prog" x="142" y="252" width="280" height="5" rx="2.5" fill="${C.cobalt}"/>`)}
      <g class="bars">${[0, 1, 2, 3, 4].map(i => rect(452 + i * 14, 120, 8, 70, 4, C.cobalt, `style="animation-delay:${(i * 0.15).toFixed(2)}s"`)).join('')}</g>
      <g class="waves">${[0, 1, 2].map(i => `<path d="M${552 + i * 14} ${124 - i * 12} a ${34 + i * 14} ${34 + i * 14} 0 0 1 0 ${92 + i * 24}" fill="none" stroke="${C.tint2}" stroke-width="3" stroke-linecap="round" style="animation-delay:${i * 0.3}s"/>`).join('')}</g>
      <g class="cur-e"><g transform="translate(280 150)">${cursor}</g></g>
      ${framed(196, 392, 248, 92, 22)}${rect(206, 402, 228, 72, 14, C.screen)}${rect(212, 428, 4, 20, 2, C.bar)}
      <g class="finger"><circle cx="320" cy="438" r="14" fill="${C.cobalt}" opacity=".16"/><circle cx="320" cy="438" r="6" fill="${C.cobalt}"/></g></g>`;

    return [sceneA, sceneB, sceneC, sceneD, sceneE];
  }
  const dayScene = (i) => `<svg class="day-scene" viewBox="0 0 640 500" aria-hidden="true">${day()[i]}</svg>`;

  window.PD_ART = { hero, dayScene, GLYPH, C };
})();
