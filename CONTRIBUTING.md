# Contributing to Orbittest_Client

Thanks for taking the time to contribute! Orbittest_Client is a local-first API testing desktop app, and it gets better with every bug report, idea, and pull request.

This guide explains how to get the app running from source, what we expect from a change, and how a pull request gets merged.

- [Code of Conduct](#code-of-conduct)
- [Ways to contribute](#ways-to-contribute)
- [Development setup](#development-setup)
- [Project layout](#project-layout)
- [Making a change](#making-a-change)
- [Pull request process](#pull-request-process)
- [Releases](#releases)
- [License of contributions](#license-of-contributions)

## Code of Conduct

Everyone taking part in this project is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Please read it before you join in.

## Ways to contribute

- **Report a bug.** Open a [bug report](https://github.com/abhay-1994/Orbittest_client/issues/new/choose). Include your app version, operating system, and the exact steps to reproduce it.
- **Suggest a feature.** Open a [feature request](https://github.com/abhay-1994/Orbittest_client/issues/new/choose). Describe the problem you want solved, not only the solution you have in mind.
- **Improve the docs.** The [README](README.md) and [User Guide](USER_GUIDE.md) are plain Markdown, and fixes to them are always welcome.
- **Write code.** Look for issues labelled `good first issue` or `help wanted`. For anything larger than a small fix, please open an issue first so we can agree on the approach before you invest time in it.

> **Found a security vulnerability?** Do **not** open a public issue. Follow [SECURITY.md](SECURITY.md) to report it privately.

## Development setup

### Prerequisites

- **Node.js 22.12 or newer** (CI uses Node 24; an [`.nvmrc`](.nvmrc) is included, so `nvm use` picks the right version)
- **npm** (comes with Node.js)
- **Git**

You do **not** need a C++ toolchain. The integrated terminal uses [`@lydell/node-pty`](https://www.npmjs.com/package/@lydell/node-pty), which ships prebuilt binaries for Windows, macOS, and Linux.

### Get the app running

```bash
git clone https://github.com/abhay-1994/Orbittest_client.git
cd Orbittest_client
npm ci
npm run dev
```

`npm run dev` starts the Vite dev server and Electron together, with hot reload for the renderer. Changes to files in `electron/` need an app restart.

### Useful scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the app in development mode |
| `npm run lint` | Type-check the app and the CLI (`tsc --noEmit`) |
| `npm run lint:eslint` | Run ESLint over the whole repo |
| `npm run format` | Format the whole repo with Prettier (`npm run format:check` only reports) |
| `npm run test:unit` | Run the Vitest unit tests |
| `npm test` | Run the backend smoke test (IPC handlers, request engine, Beacon, Surge, terminal) |
| `npm run build` | Type-check and build the renderer into `dist/` |
| `npm run build:cli` | Build the `orbittest` command-line runner into `dist-cli/` |
| `npm run dist` | Build an installer for your platform into `release/` |

### Building an installer on Windows

If your clone lives under `Documents`, Windows **Controlled Folder Access** can block electron-builder from renaming its staging folder (`EPERM ... win-unpacked.tmp`). Build to a folder outside `Documents` instead:

```bash
npm run build
npx electron-builder --win --x64 -c.directories.output="C:/Users/<you>/AppData/Local/Temp/orbittest_release"
```

Please don't turn off Controlled Folder Access or add Defender exclusions to work around this.

## Project layout

```
electron/          Main process (main.cjs), preload bridge (preload.cjs), and lib/ modules:
                   request engine, Beacon proxy, Ghost mock server, Surge, Pulsar, Git sync, terminal
src/               React renderer: components/ (UI) and lib/ (pure logic, hooks, report builders)
cli/               The `orbittest` command-line runner and its reporters
scripts/           Smoke test, dev launcher, and the pitch-deck generator
docs/              Screenshots used by the README
assets/, public/   App icon and static assets
```

A few architecture rules matter for every change:

- **The renderer is sandboxed.** It has no Node.js access. Anything privileged (files, network, OS) goes through a named IPC channel exposed in `electron/preload.cjs` and handled in `electron/main.cjs`.
- **The main process validates its inputs.** Treat every IPC argument as untrusted: check types, clamp numbers, and never pass renderer-supplied strings into a shell or file path without checks.
- **Secrets never touch the workspace file.** Tokens, keys, and passwords live in the OS-encrypted store (Electron `safeStorage`). Variables marked secret are redacted from exports and Git pushes.
- **User scripts run in a locked-down Web Worker** with no DOM, no network, and no bridge. Changes to `src/lib/script-runtime.ts` or `src/lib/tests.ts` need extra care and tests.

## Making a change

1. **Fork** the repo and create a branch from `main`, for example `fix/oauth-refresh` or `feat/grpc-support`.
2. **Make your change.** Keep it focused: one bug fix or one feature per pull request.
3. **Add or update tests.**
   - Pure logic in `src/lib/` or `cli/` gets a Vitest test next to it (`something.test.ts`).
   - New or changed IPC handlers get a check in `scripts/smoke-test.cjs`.
4. **Run the checks** that CI runs:

   ```bash
   npm run format:check
   npm run lint
   npm run lint:eslint
   npm run test:unit
   npm test
   npm run build
   ```

5. **Format your changes** with Prettier (config in `.prettierrc.json`). CI fails if any file isn't formatted:

   ```bash
   npm run format
   ```

   Most editors can also format on save with the Prettier extension.

6. **Update the docs.** If users will notice the change, add a line under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md) (in *Features Added* or *Bugs Fixed*), and update the [User Guide](USER_GUIDE.md) if a feature's behaviour changed.

### Code style

- TypeScript in `strict` mode for the renderer and CLI; CommonJS (`.cjs`) for the Electron main process.
- Prefer small, pure functions in `lib/` modules that can be unit-tested without Electron.
- Write comments that explain **why** something is done, not what the next line does.
- Don't add a dependency when a few lines of code will do. If you do need one, explain why in the pull request.

### Commit messages

We use short, prefixed commit messages in the [Conventional Commits](https://www.conventionalcommits.org/) style:

```
feat: add gRPC request support
fix(beacon): keep decrypted bodies when the upstream closes early
docs: explain Surge ramp-up in the user guide
```

Common prefixes: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, and `chore`.

## Pull request process

1. Open the pull request against `main` and fill in the template.
2. Make sure CI is green. A pull request with failing checks won't be reviewed until it's fixed.
3. A maintainer will review it. We may ask for changes; that's a normal part of the process, not a rejection.
4. Once approved, a maintainer merges it (usually as a squash merge).

For UI changes, please attach a screenshot or short screen recording.

## Releases

Releases are cut by maintainers:

1. Bump `version` in `package.json` (`npm version X.Y.Z --no-git-tag-version`), rename `## Unreleased` in the changelog to `## vX.Y.Z — <date>`, and write the user-facing notes in `build/release-notes.md`.
2. Commit as `release: vX.Y.Z`, then push an annotated tag: `git tag -a vX.Y.Z -m "Orbittest_Client vX.Y.Z" && git push origin main vX.Y.Z`.

The tag runs [`.github/workflows/release.yml`](.github/workflows/release.yml). It refuses a tag that doesn't match `package.json`, builds the Windows, macOS, and Linux installers into a single draft on this repository's [Releases page](https://github.com/abhay-1994/Orbittest_client/releases), and publishes it once the Windows installer and its `latest.yml` are in place. The in-app auto-updater reads the same Releases page, and the workflow needs no secrets beyond the built-in `GITHUB_TOKEN`.

## License of contributions

Orbittest_Client is released under the [MIT License](LICENSE). By submitting a contribution, you agree that it is licensed under the same terms. There is no separate contributor license agreement to sign.
