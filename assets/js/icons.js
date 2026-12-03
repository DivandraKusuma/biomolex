/**
 * icons.js — one line set
 *
 * 24px grid, 1.5px stroke, square caps and joins, no fills and no rounded
 * terminals, so the icons match the zero-radius plate. Every icon uses
 * `currentColor` and follows the surrounding text colour in both themes.
 *
 * The set holds only what the interface draws. An icon nothing calls is a
 * decoration with a file size, so it does not live here.
 */

const P = (d) =>
  `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter"/>`;

const SET = {
  /* a filled square inside a frame: the check that something holds */
  check: P('M4 12.5l4.5 4.5L20 5.5'),
  /* an open triangle: attention, never a colour on its own */
  alert: P('M12 3.5 21.5 20H2.5L12 3.5ZM12 9.5v5M12 17v.8'),
  /* a framed i: context */
  info: P('M3.5 3.5h17v17h-17v-17ZM12 10.5v6M12 7.2v.8'),
  /* leaves the page */
  external: P('M14 4h6v6M20 4l-8 8M18.5 13.5v5H5V5h5'),
  /* day and night, for the theme switch */
  sun: P('M12 7.5A4.5 4.5 0 1 1 7.5 12 4.5 4.5 0 0 1 12 7.5ZM12 1.8v2.6M12 19.6v2.6M4.3 4.3l1.9 1.9M17.8 17.8l1.9 1.9M1.8 12h2.6M19.6 12h2.6M4.3 19.7l1.9-1.9M17.8 6.2l1.9-1.9'),
  moon: P('M20 14.6A8.6 8.6 0 0 1 9.4 4 8.6 8.6 0 1 0 20 14.6Z'),
  /* onward */
  right: P('M5 12h13M12.5 6l6 6-6 6'),
  /* take it with you */
  copy: P('M8 8V3.5h12.5V16H16M3.5 8H16v12.5H3.5V8Z'),
  download: P('M12 3.5v12M7 10.5l5 5 5-5M3.5 20h17'),
};

export function icon(name, cls = '') {
  const body = SET[name] || SET.info;
  return `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true" focusable="false">${body}</svg>`;
}

export const ICON_NAMES = Object.keys(SET);
