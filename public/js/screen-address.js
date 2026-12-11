// A screen's address is its name as the URL fragment (/#automations, /#settings), so a reload, a
// bookmark or another app can open the page on it. Home is the page's bare address.

const HOME = 'home';

/** The screen a fragment names: "#settings" is "settings", and no fragment is Home. */
export const screenOfHash = (hash) => hash.replace(/^#/, '') || HOME;

/** A screen's address on the page at `location`, which keeps its path and query. */
export const addressOfScreen = (name, { pathname, search }) =>
  `${pathname}${search}${name === HOME ? '' : `#${name}`}`;
