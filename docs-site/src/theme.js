// @ts-check

/**
 * Which theme to render. A stored explicit choice wins; anything else follows the OS.
 * This function is also inlined verbatim into every page's <head> (see .eleventy.js), so it must
 * stay self-contained: no imports, no references to anything outside its own body.
 * @param {string | null | undefined} stored value saved by the theme toggle
 * @param {boolean} prefersDark result of matchMedia('(prefers-color-scheme: dark)')
 * @returns {'light' | 'dark'}
 */
export function resolveTheme(stored, prefersDark) {
  if (stored === 'light' || stored === 'dark') return stored;
  return prefersDark ? 'dark' : 'light';
}

export const THEME_STORAGE_KEY = 'theme';

/** Inline <head> script: applies the theme before first paint so there is no flash. */
export function themeInitScript() {
  return `<script>(function(){var r=${resolveTheme.toString()};var s=null;try{s=localStorage.getItem('${THEME_STORAGE_KEY}')}catch(e){}document.documentElement.dataset.theme=r(s,window.matchMedia('(prefers-color-scheme: dark)').matches)})()</script>`;
}
