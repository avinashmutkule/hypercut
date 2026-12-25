'use strict';
/* Generates bold, on-brand SVG posters + photo stills for the demo content. */

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'public', 'media');
fs.mkdirSync(OUT, { recursive: true });

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const P = [
  ['#6C4BFF', '#FF5B3A', '#C8F135'],
  ['#FF5B3A', '#63C9FF', '#C8F135'],
  ['#C8F135', '#6C4BFF', '#FF5B3A'],
  ['#63C9FF', '#FF8AD4', '#C8F135'],
  ['#FFB13A', '#6C4BFF', '#63C9FF'],
  ['#18B26B', '#C8F135', '#FF5B3A'],
];
const INK = '#131316';

const grain = (id) => `
  <filter id="grain${id}" x="0" y="0" width="100%" height="100%">
    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch" result="n"/>
    <feColorMatrix in="n" type="saturate" values="0"/>
    <feComponentTransfer><feFuncA type="linear" slope="0.5"/></feComponentTransfer>
    <feBlend in2="SourceGraphic" mode="overlay"/>
  </filter>`;

function stripes(w, h, x, y, count, color = '#ffffff', op = 0.12, rot = -20) {
  let out = `<g transform="translate(${x} ${y}) rotate(${rot})" fill="${color}" opacity="${op}">`;
  for (let i = 0; i < count; i++) out += `<rect x="${i * 34}" y="0" width="14" height="${h}" rx="7"/>`;
  out += '</g>';
  return out;
}

function poster(i, title, category, year) {
  const W = 1280, H = 800;
  const [c1, c2, c3] = P[i % P.length];
  const words = title.split(' ');
  const mid = Math.ceil(words.length / 2);
  const titleLines = words.length > 1 ? [words.slice(0, mid).join(' '), words.slice(mid).join(' ')] : words;
  const maxLen = Math.max(...titleLines.map((l) => l.length));
  const fs1 = Math.min(96, Math.round(980 / (maxLen * 0.7)));
  const blockH = titleLines.length * (fs1 + 8);
  const topY = H * 0.52 - blockH / 2; // vertically centred — safe for 16:10 and 21:9 crops

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Archivo Black, Arial Black, Arial, sans-serif">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
  </linearGradient>
  <radialGradient id="vig" cx="0.5" cy="0.45" r="0.78">
    <stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.5"/>
  </radialGradient>
  <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0.28" stop-color="#000" stop-opacity="0"/><stop offset="0.62" stop-color="#000" stop-opacity="0.34"/><stop offset="1" stop-color="#000" stop-opacity="0.5"/>
  </linearGradient>
  <filter id="ts" x="-20%" y="-40%" width="140%" height="200%">
    <feDropShadow dx="0" dy="3" stdDeviation="14" flood-color="#000" flood-opacity="0.35"/>
  </filter>
  ${grain('P' + i)}
</defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<circle cx="${W - 170}" cy="140" r="310" fill="${c3}" opacity="0.24"/>
<circle cx="${W - 230}" cy="200" r="180" fill="none" stroke="#fff" stroke-width="2.5" opacity="0.45"/>
<circle cx="170" cy="${H - 90}" r="250" fill="${INK}" opacity="0.14"/>
${stripes(W, H, 70, H / 2 - 40, 9)}
<rect x="46" y="42" width="${W - 92}" height="${H - 84}" fill="none" stroke="#fff" stroke-width="2" opacity="0.26"/>
<text x="${W - 84}" y="${H - 96}" text-anchor="end" font-size="280" fill="none" stroke="#fff" stroke-width="3" opacity="0.25">${String(i + 1).padStart(2, '0')}</text>
<rect width="${W}" height="${H}" fill="url(#scrim)"/>
<g filter="url(#ts)">
  <text x="84" y="${topY - 30}" fill="#fff" font-size="21" letter-spacing="7" opacity="0.85">${esc(category.toUpperCase())} &#8212; ${esc(year)}</text>
  ${titleLines.map((l, li) => `<text x="82" y="${topY + fs1 * 0.82 + li * (fs1 + 6)}" font-size="${fs1}" letter-spacing="-2" fill="#fff">${esc(l.toUpperCase())}</text>`).join('')}
</g>
<rect x="84" y="${topY + blockH + 26}" width="64" height="7" fill="${c3}"/>
<text x="164" y="${topY + blockH + 34}" fill="#fff" font-size="17" letter-spacing="6" opacity="0.8">EDIT &#183; GRADE &#183; DELIVER</text>
<rect width="${W}" height="${H}" fill="url(#vig)"/>
<rect width="${W}" height="${H}" filter="url(#grainP${i})" opacity="0.16"/>
</svg>`;
}

function still(i, big, sub) {
  const sizes = [[1200, 1500], [1200, 900], [1200, 1500], [1600, 1000], [1200, 900], [1200, 1500], [1600, 1000], [1200, 900]];
  const [W, H] = sizes[i % sizes.length];
  const [c1, c2, c3] = P[(i + 2) % P.length];
  const portrait = H > W;
  const holes = [];
  const n = Math.floor(W / 46);
  for (let k = 0; k < n; k++) {
    holes.push(`<rect x="${20 + k * 46}" y="22" width="20" height="26" rx="5"/>`);
    holes.push(`<rect x="${20 + k * 46}" y="${H - 48}" width="20" height="26" rx="5"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Archivo Black, Arial Black, Arial, sans-serif">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
  <radialGradient id="vig" cx="0.5" cy="0.42" r="0.8"><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.45"/></radialGradient>
  <radialGradient id="blob"><stop offset="0" stop-color="${c3}" stop-opacity="0.95"/><stop offset="1" stop-color="${c3}" stop-opacity="0"/></radialGradient>
  ${grain('S' + i)}
</defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<circle cx="${portrait ? W * 0.62 : W * 0.68}" cy="${H * 0.38}" r="${Math.min(W, H) * 0.34}" fill="url(#blob)"/>
<circle cx="${W * 0.3}" cy="${H * 0.62}" r="${Math.min(W, H) * 0.22}" fill="${INK}" opacity="0.22"/>
<circle cx="${W * 0.72}" cy="${H * 0.68}" r="${Math.min(W, H) * 0.3}" fill="none" stroke="#fff" stroke-width="2" opacity="0.4"/>
${stripes(W, H, W * 0.1, H * 0.46, 8, '#ffffff', 0.1, 68)}
<g fill="#fff" opacity="0.28">${holes.join('')}</g>
<rect x="64" y="70" width="${W - 128}" height="${H - 140}" fill="none" stroke="#fff" stroke-width="2" opacity="0.28"/>

<text x="${W - 96}" y="${H - 118}" text-anchor="end" font-size="${Math.round(Math.min(W, H) * 0.5)}" fill="none" stroke="#fff" stroke-width="2.5" opacity="0.3">${String(i + 1).padStart(2, '0')}</text>
<g transform="translate(100 ${H - 130})">
  <text fill="#fff" font-size="${portrait ? 74 : 62}" letter-spacing="-1">${esc(big)}</text>
  <text y="52" fill="#fff" font-size="24" letter-spacing="5" opacity="0.85">${esc(sub)}</text>
</g>
<rect width="${W}" height="${H}" fill="url(#vig)"/>
<rect width="${W}" height="${H}" filter="url(#grainS${i})" opacity="0.22"/>
</svg>`;
}

const videos = [
  ['MIDNIGHT BLOOM', 'Music Video', '2026'],
  ['CHROME HEART', 'Brand Film', '2025'],
  ['SUMMER REWIND', 'Reel', '2026'],
  ['POUR DECISION', 'Commercial', '2025'],
  ['ANA & MIHAI', 'Wedding', '2025'],
  ['NIGHT SHIFT', 'Short Film', '2024'],
];
videos.forEach((v, i) => {
  fs.writeFileSync(path.join(OUT, `poster-0${i + 1}.svg`), poster(i, ...v));
});

const stills = [
  ['COLOR', 'STILL / 01'],
  ['SET LIFE', 'BTS / 02'],
  ['PREP', 'BTS / 03'],
  ['02:00 AM', 'EDIT BAY / 04'],
  ['SCOUTING', 'BTS / 05'],
  ['LENS TEST', 'STILL / 06'],
  ['WRAP DAY', 'CREW / 07'],
  ['THE GRADE', 'STILL / 08'],
];
stills.forEach((s, i) => {
  fs.writeFileSync(path.join(OUT, `still-0${i + 1}.svg`), still(i, ...s));
});

/* favicon */
fs.writeFileSync(path.join(OUT, '..', 'favicon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="14" fill="#131316"/>
<path d="M20 16v32M44 16v32M20 32h24" stroke="#C8F135" stroke-width="8" stroke-linecap="round"/>
<circle cx="52" cy="12" r="6" fill="#FF5B3A"/>
</svg>`);

console.log('posters + stills + favicon generated');
