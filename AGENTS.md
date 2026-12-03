# ContextRocket SDK (`cr-sdk`) -- Agent Guide

This file is the canonical instruction source for the SDK repository. Read
[`README.md`](README.md) for the public package overview and install/publish
guidance. If an `AGENTS.project.md` exists, read it for local repository
constraints. More specific nested `AGENTS.md` files also apply. Keep Claude,
Gemini, Cursor, Codex, OpenCode, and GitHub Copilot launchers pointed here
rather than copying the rules into each launcher.

Public CLI, browser SDK, and embeddable widgets for ContextRocket. Author
browser A2A clients and embed scripts here. Starters
and product apps consume packages from here; they must not copy SDK or widget
source in-tree.

## Layout

| Path | npm name | Role |
| --- | --- | --- |
| `packages/cli` | `contextrocket` | Public CLI for Website Probe and MCP setup. See [CLI README](packages/cli/README.md) for commands. |
| `packages/sdk` | `@contextrocket/sdk` | Typed browser SDK: A2A client, `createCRClient`, credentials, config |
| `packages/embed-chat` | `@contextrocket/embed-chat` | Standalone chat widget IIFE → `dist/widget.js` |
| `packages/embed-search` | `@contextrocket/embed-search` | Standalone website search IIFE → `dist/search.js` |
| `packages/site-publisher` | `@contextrocket/site-publisher` | Node-only static-site CDN publisher + `contextrocket-site-publish` command |

Root `package.json` is **private**. Publishable units are the packages under
`packages/`. Future widgets belong as `packages/embed-<name>` siblings.

## Hard rules

1. Do not add LLM API keys or server secrets. Browser credentials are
   publishable, origin-bound Website API keys only.
   The site-publisher package is Node-only and handles private org machine
   tokens; never import it into browser code or add its credential path to the
   browser SDK exports.
2. Consumers import `@contextrocket/sdk` (or load the embed IIFE). Do not tell
   apps to reintroduce `lib/a2a-client` or `lib/cr-sdk` shims.
3. Keep packages self-contained. No imports from sibling app repos
   (`cr-starter`, `cr-auth-starter`, `cr-luna`, etc.).
4. Prefer day-zero APIs: no deprecation shims or compatibility fallbacks unless
   a published semver contract already requires them.
5. Temporary files only under `scratchpad/` (git-ignored).

## Local development

```bash
source ~/.zshrc && nvm use --silent   # Node from .nvmrc
pnpm install
pnpm build                            # builds all packages
pnpm verify                           # build, typecheck, and test all packages
```

Develop on Node **22** (`.nvmrc`); published packages support Node **>= 18**
(`engines`), proven by `pnpm smoke:runtime` in CI on 18, 20, 22 and 24. Package manager: **pnpm** (see root `packageManager`).

### Consume from a sibling checkout

In the consumer `package.json`:

```json
"@contextrocket/sdk": "file:../cr-sdk/packages/sdk",
"@contextrocket/embed-chat": "file:../cr-sdk/packages/embed-chat"
```

(Auth-line apps under `frontend/` use `file:../../cr-sdk/packages/...`.)

```ts
import { createCRClient, resolveCRConfig, streamTask } from "@contextrocket/sdk";
```

Refresh a site’s served widget:

```bash
pnpm --dir packages/embed-chat build
# consumer: cp ../cr-sdk/packages/embed-chat/dist/widget.js public/embed/widget.js
```

## Publishing mindset (npm / CDN)

- Follow the [npm release guide](README.md#npm-release) for package selection,
  trusted publishing, recovery and registry verification.
- Ship each package's declared artifacts. The browser packages publish `dist`;
  the CLI publishes `bin` and `lib`. npm includes the README, license and metadata.
- Standalone browser artifacts can be published to the ContextRocket CDN at
  versioned paths under `/embeds/`. `pnpm prepare:cdn` stages the chat,
  search, contact-form, and site-behaviors browser files, each in a separate
  prefix directory. Publish with the ContextRocket operator CLI; never
  overwrite a released version path.
- Standalone starters use checked-in browser artifacts for normal builds. Use
  `file:` dependencies for local application development with a sibling `cr-sdk` checkout.

## What belongs elsewhere

| Concern | Home |
| --- | --- |
| Branded static sites | `cr-starter` / Astro forks |
| Auth + dashboard product base | `cr-auth-starter` / `cr-luna` |
| Customer static-site publishing | `packages/site-publisher` (Node-only; private org token) |
| ContextRocket operator commands | Product backend CLI; keep operator-only flows out of public browser packages |
| ContextRocket product slices | product repos — do not port here |

## Docs

- `README.md` — human overview and install snippets
- `AGENTS.md` — shared coding-agent rules and package ownership boundaries
- Package READMEs under `packages/*/README.md` when present
