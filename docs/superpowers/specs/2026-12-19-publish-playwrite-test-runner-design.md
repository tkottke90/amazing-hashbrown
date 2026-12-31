# Publish `@tkottke90/playwrite-test-runner` to the private registry

## Goal

Publish `lib/playwrite-test-runner` as an npm package to the private registry
(`https://npm.artifacts.tdkottke.com/`) so other projects can depend on it.
First published version: `0.1.0` (never previously published).

## Decisions

- **Trigger:** CI publish on a package-specific tag `playwrite-test-runner-v<version>`.
  Independent of the app's `v*` release flow (`release.yml`), which is untouched.
- **Versioning:** independent of the monorepo version.
- **Monorepo consumers:** `e2e` keeps using the workspace link (`"*"`); registry
  state never affects in-repo development.

## Changes

### 1. `lib/playwrite-test-runner/package.json`

- `@playwright/test`: move from `dependencies` to `peerDependencies` (`^1.50.0`);
  also list it in `devDependencies` for building and testing. The README already
  tells consumers to install it themselves; a regular dependency risks two
  Playwright copies, which breaks `test` registration.
- Keep `version` `0.1.0`, the scope, `publishConfig.registry`, `files`, `exports`, `prepack`.
- Add `repository` (`directory: lib/playwrite-test-runner`) and `license`.
  Root `LICENSE` is Apache-2.0 while root `package.json` says `ISC`; the package
  uses `Apache-2.0` to match the actual license file. The root mismatch is a
  separate issue and not fixed here.
- `test` script: Mocha + Chai (matching other `lib/*` packages), replacing the placeholder.

### 2. Tests

- `src/index.test.ts`: unit tests with Playwright's `test` stubbed. Cover how
  `suiteRunner` turns a suite into a registered test, and `pauseForVideo`
  (no-op when not recording, pauses when recording).
- `tags.ts` is a plain enum with no processing: covered by the testing
  blacklist, no tests.

### 3. Workflow `.github/workflows/publish-playwrite-test-runner.yml`

Triggers on tags `playwrite-test-runner-v*`. Steps:

1. Checkout; `setup-node` 24.
2. Write `~/.npmrc` from `vars.NPM_DOMAIN` / `secrets.NPM_TOKEN` (same as `tests.yml`).
3. `npm ci`.
4. Verify the tag version equals the package's `package.json` version; fail on mismatch.
   (Inline; `bin/release.sh verify-tag-version` checks the root version.)
5. Build and test the package.
6. `npm publish --workspace lib/playwrite-test-runner` (`prepack` rebuilds).

No dry-run mode (YAGNI).

### 4. Docs

Add a "Publishing" section to `lib/playwrite-test-runner/AGENTS.md`: bump
`version`, commit, tag `playwrite-test-runner-vX.Y.Z`, push the tag.
`docs-site` is unchanged (no user-visible app behaviour).

## Out of scope

- Changes to `release.yml` or the app version.
- Fixing the root ISC/Apache license mismatch.
- Provenance/signing, dry-run mode.

## Risks

- The first real publish is the end-to-end test; it can't be exercised without
  registry credentials. Version and build checks run before `npm publish`, so a
  bad tag fails early.
- Registry may reject republishing an existing version; the tag/version check
  doesn't prevent a retag of an already-published version.
