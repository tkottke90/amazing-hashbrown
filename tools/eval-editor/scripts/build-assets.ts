// Builds public/: the Tailwind stylesheet and one esbuild bundle per page script.
// Page scripts are src/client/*.page.ts; anything else in src/client is a shared helper.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDir = join(root, 'public');

rmSync(publicDir, { recursive: true, force: true });
mkdirSync(join(publicDir, 'css'), { recursive: true });

// `tailwindcss` is on PATH when this runs through an npm script.
execFileSync('tailwindcss', ['-i', 'src/styles.css', '-o', 'public/css/app.css', '--minify'], {
  cwd: root,
  stdio: 'inherit',
});

const entries = readdirSync(join(root, 'src/client'))
  .filter((name) => name.endsWith('.page.ts'))
  .map((name) => join(root, 'src/client', name));

await build({
  entryPoints: entries,
  outdir: join(publicDir, 'js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  sourcemap: true,
  minify: true,
  logLevel: 'info',
});
