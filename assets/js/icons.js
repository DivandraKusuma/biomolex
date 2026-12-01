/**
 * icons.js — kumpulan ikon garis (SVG inline)
 *
 * Semua ikon memakai `currentColor` sehingga otomatis mengikuti warna teks dan
 * tema terang/gelap. Dipakai lewat `icon('nama')`.
 */

const P = (d, extra = '') =>
  `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>${extra}`;

const SET = {
  atom: P('M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0')
    + '<ellipse cx="12" cy="12" rx="9.5" ry="4" fill="none" stroke="currentColor" stroke-width="1.8"/>'
    + '<ellipse cx="12" cy="12" rx="9.5" ry="4" fill="none" stroke="currentColor" stroke-width="1.8" transform="rotate(60 12 12)"/>'
    + '<ellipse cx="12" cy="12" rx="9.5" ry="4" fill="none" stroke="currentColor" stroke-width="1.8" transform="rotate(-60 12 12)"/>',
  molecule: P('M6.5 6.5 L12 9.5 L17.5 6.5 M12 9.5 L12 15.5 M12 15.5 L6.5 18.5 M12 15.5 L17.5 18.5')
    + '<circle cx="6.5" cy="6.5" r="2.4" fill="currentColor"/><circle cx="17.5" cy="6.5" r="2.4" fill="currentColor"/>'
    + '<circle cx="12" cy="12" r="2.8" fill="currentColor"/>'
    + '<circle cx="6.5" cy="18.5" r="2.4" fill="currentColor"/><circle cx="17.5" cy="18.5" r="2.4" fill="currentColor"/>',
  scan: P('M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7.5 12h9'),
  layers: P('M12 3 3 8l9 5 9-5-9-5ZM3 13l9 5 9-5M3 17.5l9 5 9-5'),
  leaf: P('M4 20c0-8 5-13 16-14 0 10-5 15-13 15H4Zm4-2c2-4 5-6 8-7'),
  shield: P('M12 3l7.5 3v5.5c0 4.5-3 8.2-7.5 9.5-4.5-1.3-7.5-5-7.5-9.5V6L12 3Z M9.3 12.2l1.9 1.9 3.6-3.8'),
  chart: P('M4 20V9M10 20V4M16 20v-7M22 20H2'),
  compass: P('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M14.8 9.2l-1.6 4.4-4.4 1.6 1.6-4.4 4.4-1.6Z'),
  book: P('M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5V5.5ZM4 20.5A2.5 2.5 0 0 1 6.5 18H19v3H6.5A2.5 2.5 0 0 1 4 20.5Z'),
  sun: P('M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 1.8v2.4M12 19.8v2.4M4.5 4.5l1.7 1.7M17.8 17.8l1.7 1.7M1.8 12h2.4M19.8 12h2.4M4.5 19.5l1.7-1.7M17.8 6.2l1.7-1.7'),
  moon: P('M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z'),
  right: P('M9 6l6 6-6 6'),
  check: P('M4.5 12.5l5 5 10-11'),
  alert: P('M12 8.5v5M12 17.2v.1M10.3 3.9 2.6 17.4A2 2 0 0 0 4.3 20.4h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z'),
  info: P('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5M12 7.6v.1'),
  x: P('M6 6l12 12M18 6L6 18'),
  download: P('M12 3.5v11M7.5 10.5 12 15l4.5-4.5M4 19h16'),
  print: P('M7 9V3.8h10V9M7 18H5.5A1.5 1.5 0 0 1 4 16.5v-5A1.5 1.5 0 0 1 5.5 10h13a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H17M7 14h10v6.2H7V14Z'),
  copy: P('M9 9V5.5A1.5 1.5 0 0 1 10.5 4h8A1.5 1.5 0 0 1 20 5.5v8a1.5 1.5 0 0 1-1.5 1.5H15M5.5 9h8A1.5 1.5 0 0 1 15 10.5v8A1.5 1.5 0 0 1 13.5 20h-8A1.5 1.5 0 0 1 4 18.5v-8A1.5 1.5 0 0 1 5.5 9Z'),
  external: P('M14 4h6v6M20 4l-8.5 8.5M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10'),
  sparkle: P('M12 3l1.9 5.3L19 10l-5.1 1.7L12 17l-1.9-5.3L5 10l5.1-1.7L12 3ZM18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z'),
  target: P('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM12 13.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4Z'),
  drop: P('M12 3.5s6 6.4 6 10.3A6 6 0 0 1 6 13.8C6 9.9 12 3.5 12 3.5Z'),
  flask: P('M9.5 3h5M10.5 3v6.2L5.2 18a2 2 0 0 0 1.7 3h10.2a2 2 0 0 0 1.7-3l-5.3-8.8V3M8 14h8'),
  grid: P('M4 4h7v7H4V4ZM13 4h7v7h-7V4ZM4 13h7v7H4v-7ZM13 13h7v7h-7v-7Z'),
  upload: P('M12 15.5v-11M7.5 8.5 12 4l4.5 4.5M4 19h16'),
  play: P('M7 4.8v14.4l12-7.2-12-7.2Z'),
  rotate: P('M20 12a8 8 0 1 1-2.6-5.9M20 3.5V8h-4.5'),
  dna: P('M7 3c0 4.5 10 6 10 10.5S7 19.5 7 24M17 3c0 4.5-10 6-10 10.5S17 19.5 17 24M8.2 7h7.6M7.4 11h9.2M7.4 15h9.2M8.2 19h7.6'),
};

export function icon(name, cls = '') {
  const body = SET[name] || SET.info;
  return `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true" focusable="false">${body}</svg>`;
}

export const ICON_NAMES = Object.keys(SET);
