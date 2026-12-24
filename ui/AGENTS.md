# AGENTS.md — ui

Preact + Vite frontend for the local LLM agent harness. TypeScript, styled
with Tailwind CSS v4 (`@tailwindcss/vite` plugin, imported in `src/style.css`
via `@import 'tailwindcss'`).

See the root `AGENTS.md` for repo-wide conventions and the required
pre-commit checks.

## Layout

```
src/
  pages/        One folder per route, e.g. pages/wiki/. The root component
                lives in that folder's index.tsx (imported in app.tsx as
                @/pages/<name>). Components and hooks used by only that page
                live alongside index.tsx in the same folder.
    chat/
    wiki/
    settings/
  components/   Components used by 2+ pages. See src/components/AGENTS.md
                for component conventions (e.g. the Dialog / trigger-as-prop
                pattern)
    ui/         shadcn/ui components (generated, see below)
  hooks/        Global hooks — state/context needed across pages or at the
                app root (e.g. active thread, theme, providers). A hook
                consumed only within one page's folder belongs in that
                page's folder instead (see pages/wiki/use-wiki.ts).
  lib/
    utils.ts    cn() helper (clsx + tailwind-merge)
  services/     API client code (fetches against /api/v1/*)
  app.tsx       Root component
  index.tsx     Entry point — mounts <App /> and imports style.css
  style.css     Tailwind entry point
test/           Jest + @testing-library/preact tests
public/         Static assets copied as-is into the Vite build output
```

### Where does this file go?

- New page → new folder under `pages/` with `index.tsx` as the route
  component.
- Component used by only one page → that page's folder.
- Component used by 2+ pages → `src/components/`.
- Hook/state used by only one page → that page's folder.
- Hook/state used across pages, or needed at the app root (`app.tsx`) →
  `src/hooks/`.

## shadcn/ui + Radix on Preact

Component UI is built with [shadcn/ui](https://ui.shadcn.com) (Radix
primitives) and icons come from `lucide-preact`. shadcn's CLI generates React
code, so this project aliases `react` / `react-dom` / `react/jsx-runtime` to
`preact/compat`, and `lucide-react` to `lucide-preact`, in both
`vite.config.ts` (runtime) and `tsconfig.json` (`compilerOptions.paths`, for
types). Generated components still say `import * as React from "react"` and
`import { X } from "lucide-react"` — leave those imports as-is, the aliases
resolve them to the Preact equivalents.

To add another component, run from `ui/` (the bundled CLI conflicts with the
repo's root `zod` override, so invoke it from outside the workspace tree and
point `--cwd` back here):

```sh
cd /tmp && npx shadcn@latest add <component> -y --cwd /path/to/repo/ui
```

Then run `npx prettier --write src/components/ui/<component>.tsx` — the CLI
emits double-quote/no-semicolon style that doesn't match this repo's
Prettier config — and typecheck/build to confirm it compiles cleanly against
Preact's stricter JSX types (the `asChild`/`Slot` polymorphic pattern, as
used in `button.tsx`, may need an `as React.ElementType<...>` cast).

## Talking to the API

The Vite dev server proxies `/api` to `http://localhost:3000` (see
`vite.config.ts`). Set `DEV_API_URL` to point it elsewhere, and `DEV_UI_PORT`
to change the dev server's own port. Both come from the shell, not `.env`. With the proxy, `fetch('/api/v1/...')` works the same in dev and in the
built app. Backend routes are versioned under `/api/v1` — see `api/AGENT.md`.

## Styling

Use Tailwind utility classes directly in components (`className="..."`, not
`class`). Avoid hand-written CSS files unless a utility genuinely can't
express what you need.

## Commands (run from `ui/`, or with `--workspace ui` from the repo root)

```sh
npm run dev       # vite dev server on :5173
npm run build     # tsc typecheck, then vite build -> dist/
npm run preview   # preview the production build locally
npm test          # jest (test/**/*.test.tsx)
```

Linting and formatting are configured at the repo root — run `npm run lint`
/ `npx prettier --check .` from the repo root, not from `ui/`.

## Before committing

Tests, linting, and style checks must all pass — see the root `AGENTS.md`
checklist. For changes scoped to `ui/`, at minimum run `npm test` here and
`npm run lint` from the repo root before committing. For UI-visible changes,
also run `npm run dev` and check the change in a browser before committing.

## State Management

Prefer `@preact/signals` (`useSignal`, `useComputed`) over `useState`/`useReducer`
from `preact/hooks` for component-level reactive state.

`useComputed` only tracks **signals**. A computed that reads a plain prop
(e.g. `useComputed(() => taskList.find(…))`) keeps the prop's value from the
first render forever — compute prop-derived values directly in the render
body instead.

## Tasks board

The workspace Tasks tab is `pages/workspaces/task-board/` — the five-lane
drag-and-drop board at ≥1024px (`task-board.tsx`) and the grouped mobile
list below that (`task-list-mobile.tsx`). Both render the server's
`task.board` projection and never derive a lane or a legal drop from
`status`. Every move — a drop, a card button, the drawer's "Move to…" — goes
through `components/task-board/board-move.ts` (`requestMove` /
`performMove`), which asks for any input the move `needs` via the app-root
`MovePrompts`, applies it optimistically, and rolls back with the server's
reason on a rejection.

## Documentation screenshots

Some screens appear as generated screenshots in the public docs (`docs-site/content/img/docs/`, defined in `e2e/screenshots/shots.ts`). If you change a captured screen, re-run `npm run docs:screenshots` and commit the new PNGs in the same PR; nothing in CI regenerates them. Also keep button and field names in step with the docs: Docs Pages quote them exactly.
