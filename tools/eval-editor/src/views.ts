import express, { type Express } from 'express';
import nunjucks from 'nunjucks';
import { fileURLToPath } from 'node:url';

export const VIEWS_DIR = fileURLToPath(new URL('./views', import.meta.url));

// JSON that is safe inside a <script type="application/json"> block: "<" and friends are escaped so
// a value containing "</script>" cannot end the block early.
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function configureViews(app: Express): void {
  const env = nunjucks.configure(VIEWS_DIR, { autoescape: true, express: app, noCache: true });
  env.addFilter(
    'script_json',
    (value: unknown) => new nunjucks.runtime.SafeString(jsonForScript(value)),
  );
  env.addFilter('glyph', (level: string) => ({ good: '✓', warn: '▲', crit: '✗' })[level] ?? '–');
  app.set('view engine', 'njk');
  app.use(express.urlencoded({ extended: false }));
}
