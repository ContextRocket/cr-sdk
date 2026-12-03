# ContextRocket SDK (`cr-sdk`)

Public CLI, browser SDK, and embeddable widgets for ContextRocket.

Agent-oriented rules and day-to-day commands live in [AGENTS.md](./AGENTS.md).
That is the shared source for Claude, Gemini, Cursor, Codex, OpenCode, and
GitHub Copilot; the agent entry files point to it instead of repeating package
policy.

## Packages

| Package | Name | Role |
| --- | --- | --- |
| `packages/cli` | `contextrocket` | Run Website Probe and connect AI tools over MCP |
| `packages/sdk` | `@contextrocket/sdk` | A2A wire client + `createCRClient`, typed JSON Render responses, contact forms, credentials, and config |
| `packages/embed-chat` | `@contextrocket/embed-chat` | Standalone chat widget IIFE (`dist/widget.js`) |
| `packages/embed-search` | `@contextrocket/embed-search` | Standalone accessible search suggestions IIFE (`dist/search.js`) |
| `packages/site-publisher` | `@contextrocket/site-publisher` | Node-only static CDN publishing API + TypeScript CLI |

Future widgets land as `packages/embed-<name>` siblings.
The site publisher is a Node-only capability: it uses a private, admin-scoped
organization machine token and is not exported from the browser SDK.

## Website Probe in the CLI

Run a public website Probe from your terminal.

```bash
npx --yes contextrocket probe https://example.com
```

For the browser option, run
`npx --yes contextrocket probe --web https://example.com`.
See the [CLI guide](packages/cli/README.md) for registry installation,
offline previews, browser handoff, and Organization setup.

## Local development (pnpm)

A standalone starter build uses checked-in browser artifacts under
`public/embed/`. The optional starter `pnpm run build:embeds` command refreshes
those artifacts from this repository.

For package development, build from this repository:

```bash
pnpm install
pnpm build
```

Each publishable package runs its build automatically when packed. `pnpm pack`
also rewrites workspace protocol dependencies in the archive, so use it to
inspect the exact package that the release workflow publishes:

```bash
cd packages/sdk && pnpm pack --out /tmp/contextrocket-sdk-%v.tgz
cd ../embed-chat && pnpm pack --out /tmp/contextrocket-embed-chat-%v.tgz
cd ../embed-search && pnpm pack --out /tmp/contextrocket-embed-search-%v.tgz
```

For a local application prototype that imports the TypeScript SDK, use local
package links while both repositories are checked out:

```json
"@contextrocket/sdk": "file:../cr-sdk/packages/sdk",
"@contextrocket/embed-chat": "file:../cr-sdk/packages/embed-chat"
```

Build the SDK packages first, then install the local links in the prototype.
Use these paths for local development. For registry installs, use a published
package version. Import the SDK:

```ts
import { createCRClient, resolveCRConfig, streamTask } from "@contextrocket/sdk";
import {
  extractContactAttribution,
  submitContactForm,
} from "@contextrocket/sdk/contact-form";
```

`extractContactAttribution(pageUrl, referrerUrl)` returns only the page origin and
path, the referrer origin, and bounded `utm_*` values. It omits other query
parameters and fragments so form URLs do not accidentally forward tokens or
personal data.

## npm release

Release one changed package at a time. Use `next` for a prerelease and `latest`
for a stable release. The root workspace is private.

| Workflow input | Directory | npm package |
| --- | --- | --- |
| `cli` | `packages/cli` | `contextrocket` |
| `sdk` | `packages/sdk` | `@contextrocket/sdk` |
| `embed-chat` | `packages/embed-chat` | `@contextrocket/embed-chat` |
| `embed-search` | `packages/embed-search` | `@contextrocket/embed-search` |
| `site-publisher` | `packages/site-publisher` | `@contextrocket/site-publisher` |

### Prepare and publish

1. Bump `version` in the package manifest. Run `pnpm install --frozen-lockfile`
   and `pnpm verify`.
2. From the repository root, confirm the exact version and inspect the archive.
   This example uses the CLI and the `latest` tag. `npm view` should return `E404`
   for the unpublished version. If it returns a version, bump again. If it
   fails for any other reason, resolve that error first.

```bash
npm_package_dir=packages/cli
npm_tag=latest
npm_registry=https://registry.npmjs.org
npm_name=$(node -p "require('./$npm_package_dir/package.json').name")
npm_version=$(node -p "require('./$npm_package_dir/package.json').version")
npm view "$npm_name@$npm_version" version --registry "$npm_registry"

mkdir -p scratchpad
npm_release_dir=$(mktemp -d "$PWD/scratchpad/npm-release.XXXXXX")
npm_archive="$npm_release_dir/$(basename "$npm_name")-$npm_version.tgz"
pnpm --dir "$npm_package_dir" pack --out "$npm_archive"
tar -tzf "$npm_archive"
```

3. Land the release commit on GitHub `main`. Run **Publish npm package** on
   `main` and select the package and tag. Watch **Publish selected package**.
   The workflow verifies the workspace and packs the selected package with
   pnpm so the archive contains registry-ready dependencies.

```bash
gh workflow run publish-npm.yml --repo ContextRocket/cr-sdk --ref main \
  -f package=cli -f "dist_tag=$npm_tag"
```

4. Verify that both registry queries return the version you released. A publish
   can return HTTP `202` before the new version is visible. Recheck the
   registry before retrying. For a CLI release with Probe, run the offline smoke
   from the tag.

```bash
npm view "$npm_name@$npm_version" version --registry "$npm_registry"
npm view "$npm_name@$npm_tag" version --registry "$npm_registry"
npx --yes "contextrocket@$npm_tag" probe --demo=reconnect --no-color
```

### Set up GitHub trusted publishing

On npm, add a GitHub trusted publisher in the settings of each package.
Set the GitHub organization to `ContextRocket`, repository to `cr-sdk`, and
workflow filename to `publish-npm.yml`. Leave Environment blank for the current
workflow and allow direct `npm publish`. The workflow uses a GitHub-hosted
runner with `id-token: write`. For a new name, publish the first version with
maintainer npm access, then configure the trusted publisher.
[npm trusted publishing guide](https://docs.npmjs.com/trusted-publishers/)

### Recover from a publish failure

- If `npm publish` fails with `ENEEDAUTH` or a registry `PUT` returns `E404`,
  check the trusted publisher fields, direct publish permission, and the
  package manifest's `repository.url`. npm authorizes the release.
  ContextRocket OAuth is used later when a customer connects to an Organization.
- If an authorized maintainer needs to release while GitHub publishing is
  being fixed, wait for the workflow to end. Confirm the exact version is
  still absent. Publish the inspected archive from the same commit with a
  maintainer npm session or a package-scoped npm token from the secrets manager.
  Keep the token out of the checkout and command line. Then repeat step 4.

Run `npm login --registry "$npm_registry"` for an interactive session. For
token authentication, load `NODE_AUTH_TOKEN` from the secrets manager. Point
`NPM_CONFIG_USERCONFIG` at a temporary file outside the checkout with the literal
line `//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}`. Remove the temporary
file and unset the token after the release.

```bash
npm publish "$npm_archive" --access public --tag "$npm_tag" --registry "$npm_registry"
```

## Static site publishing from Node.js

Install `@contextrocket/site-publisher` in a site repository to publish a
static build without Python or a GitHub Actions dependency:

```bash
npm install --save-dev @contextrocket/site-publisher
npx contextrocket-site-publish ./dist --org your-handle --prefix blog
```

In `cr-starter`, the CLI can resolve the organization handle from
`CR_ORG_HANDLE`, `PUBLIC_CONTEXTROCKET_HANDLE`, or `config/site.json` →
`contextrocket.handle`, so `--org` is optional. The handle selects the
organization; authorization comes from the private credential.

The command reads `CR_API_TOKEN` from the environment. Use `--env-file
../cr-vault/.env.prod` for an operator environment file, or use `--api-base
http://localhost:8000` with a local development token. The token currently
must be a private admin-scoped machine credential for the target organization. It is
never written into the built site or printed. `--dry-run` packages and reports
the archive without requiring a token; `--no-wait` prints the queued release
status URL. Publishing remains an API operation; the CLI only packages the
static directory and calls the existing org-scoped publish/status endpoints.

The SDK build also emits `packages/sdk/dist/contact-form.browser.js`, a
dependency-free IIFE that installs `window.ContextRocketSDK` for static sites
that cannot bundle npm modules. The starter checks in that generated file as
`public/embed/contact-form.js`; refresh it with `pnpm run build:contact-form` from
the starter checkout. The npm subpath above is the typed ESM entry point; the
`.browser.js` file is only for a `<script>` tag.

From a starter or fork with a sibling `cr-sdk` checkout, build and sync the
widget in one step:

```bash
pnpm run build:widget
```

That command builds the package and runs
`node scripts/sync-embed-artifact.mjs widget`. Generated bundles belong in each
standalone site’s `public/embed/`; widget source and tests remain centralized
here.

## CDN distribution

Use the CDN for standalone browser artifacts that a site loads with a script
tag. Keep the typed SDK on npm for sites that bundle TypeScript modules. The
ContextRocket CDN origin is `https://contextrocket.cdn.contextrocket.com`;
embed releases live under `/embeds/`, separate from the shared `/brand/` kit.

Publish each package version to a versioned prefix and never overwrite a
published prefix. The publishing backend does not enforce version immutability:
publishing to the same prefix activates a new release at that public path. The
current CDN gives files outside `/_next/static/` a five-minute public cache;
only `/_next/static/` assets receive a one-year immutable cache. Treat versioned
embed URLs as stable by release discipline, not as an immutable storage
guarantee. The published `@contextrocket/embed-chat` version `0.0.2` is
available at:

```text
https://contextrocket.cdn.contextrocket.com/embeds/chat/v0.0.2/widget.js
```

The next chat widget build stages at `embeds/chat/v0.0.3/`. The published
`v0.0.2` path keeps its existing bytes.

The published contact-form browser bridge version `0.1.1` is available at:

```text
https://contextrocket.cdn.contextrocket.com/embeds/contact-form/v0.1.1/contact-form.browser.js
```

The published consent and site-integrations browser bundle version `0.1.1` is
available at:

```text
https://contextrocket.cdn.contextrocket.com/embeds/site-behaviors/v0.1.1/site-behaviors.browser.js
```

The first website-search browser artifact is pinned to version `0.1.0` and is
not published yet. Its release path will be:

```text
https://contextrocket.cdn.contextrocket.com/embeds/search/v0.1.0/search.js
```

SDK `0.1.2` adds `mapCustomContactAnswers` to the contact-form bridge. Its
contact-form and site-behaviors browser artifacts are staged under the new
`v0.1.2` prefixes; those URLs are not public until the operator publish
completes. The published `v0.1.1` contact-form bridge does not include the
mapper. Keep existing releases intact and use the checked-in bundle for offline
sites until `v0.1.2` is published.

Each browser package tracks its CDN artifact version separately from the npm
package version in `browserArtifactVersion`. Bump that field when publishing a
changed IIFE; both `pnpm prepare:cdn` and `pnpm verify:cdn` use it to choose the
versioned CDN prefix.

A site can pin these URLs with `PUBLIC_CONTEXTROCKET_CHAT_WIDGET_URL`,
`PUBLIC_CONTEXTROCKET_CONTACT_FORM_SCRIPT_URL`, and
`PUBLIC_CONTEXTROCKET_SITE_BEHAVIORS_URL`; keep the checked-in local artifacts
available for offline demos and standalone builds.

Prepare only the standalone browser files (not the rest of the SDK package
output) after building both packages:

```bash
pnpm build
pnpm prepare:cdn
```

This stages one file per prefix under `scratchpad/cdn/embeds/`, using each
browser artifact's configured version, and clears stale staged paths first. The
existing operator CLI publishes a directory under an organization prefix. From
the ContextRocket `backend/` checkout, validate each staged artifact without
uploading it:

```bash
uv run --env-file ../../cr-vault/.env.prod cr-operator sites publish \
  ../../cr-sdk/scratchpad/cdn/embeds/chat/v0.0.3 \
  --org contextrocket \
  --prefix embeds/chat/v0.0.3 \
  --dry-run

uv run --env-file ../../cr-vault/.env.prod cr-operator sites publish \
  ../../cr-sdk/scratchpad/cdn/embeds/contact-form/v0.1.2 \
  --org contextrocket \
  --prefix embeds/contact-form/v0.1.2 \
  --dry-run

uv run --env-file ../../cr-vault/.env.prod cr-operator sites publish \
  ../../cr-sdk/scratchpad/cdn/embeds/site-behaviors/v0.1.2 \
  --org contextrocket \
  --prefix embeds/site-behaviors/v0.1.2 \
  --dry-run
```

For a new release, dry-run each changed package. Publish only new, unreleased
prefixes; do not republish chat `v0.0.2` or either SDK `v0.1.1` prefix. For the
SDK `v0.1.2` release, publish only the two new SDK prefixes after confirming
they are unused. Repeat the relevant command without `--dry-run` to upload.
This is an operator task; customer sites only load the public URL and do not
need an operator token. After publishing, run
`pnpm run verify:cdn -- --artifacts=contact-form,site-behaviors` from the SDK
checkout. It checks status, JavaScript content type, byte count, and SHA-256
against the local package builds. To check all configured CDN artifacts,
including the independently versioned chat widget, run:

```bash
pnpm verify:cdn
```

Do not publish a mutable `/latest` path. Version `0.0.1` remains available;
version `0.0.2`
adds the consent visibility fix and is the recommended release for new sites.
The prior `0.1.x` chat routes and objects were removed before public npm
adoption.
The `v0.1.1` contact-form and site-behaviors URLs were published and verified
on 2026-11-12. After publishing a new version, verify its exact URL and
checksum; an immediate CDN request can briefly return a cached 403 while a new
object propagates.


## License

MIT
