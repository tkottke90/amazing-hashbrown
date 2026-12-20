// Small DOM helpers shared by the page scripts. Pages are server-rendered; scripts only add live feedback.
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Expected element #${id} on this page`);
  return node as T;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const GLYPH: Record<string, string> = { good: '✓', warn: '▲', crit: '✗' };

export function badge(level: string): HTMLElement {
  const node = el('span', `hb hb-${level}`, GLYPH[level] ?? '–');
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', { good: 'OK', warn: 'Warning', crit: 'Problem' }[level] ?? level);
  return node;
}

export function readEntries(form: HTMLFormElement): [string, string][] {
  return Array.from(new FormData(form), ([key, value]): [string, string] => [key, String(value)]);
}

export function readPageData<T>(): T {
  return JSON.parse(byId('page-data').textContent ?? '{}') as T;
}
