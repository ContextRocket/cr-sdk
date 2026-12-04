# @contextrocket/embed-search

Small, framework-independent typeahead search for a public website. It sends a
bounded query to ContextRocket's public Search endpoint and opens canonical
same-site results. It does not include an organization or site identifier in
the request; the website Search credential and browser origin select the site.

The browser package contains no server credential. Use a publishable website
Search key restricted to the site's origin. Search is separate from Agent chat
and does not change chat credentials or behavior.

```html
<div
  data-contextrocket-search
  data-contextrocket-api-base="https://api.contextrocket.com"
  data-contextrocket-api-key="publishable-website-search-key"
></div>
<script src="/embed/search.js" defer></script>
```

The widget uses `POST /public/search/suggestions` with `X-Api-Key` and JSON
`{"query":"…"}`. The browser supplies the page Origin. The query is limited to
160 characters and is never placed in the URL or sent to analytics. Suggestions
are capped at eight. The widget distinguishes no results from unavailable
search and refuses a result URL outside the current page origin.

The control is an accessible combobox with ArrowUp/ArrowDown, Enter and Escape
support. Touch and pointer users can open a result directly. Text is inserted
as text, never interpreted as markup. English, Spanish, German, French, Italian,
Dutch and European Portuguese labels follow the widget's `lang` attribute,
then the page language. Regional BCP 47 tags first use an exact label override,
then the base-language labels, then English. For example, `pt-PT` currently
uses the `pt` labels; add a `pt-PT` entry in the widget copy map only when its
wording needs to differ.
The fixture lets you change both to check label, progress, no-results and
unavailable states in each language.

The standalone browser artifact is built at `dist/search.js` and staged for
versioned CDN publishing at
`embeds/search/v0.1.0/search.js`. The version is pinned in
`browserArtifactVersion`; bump it when publishing changed bytes. The current
version has not been published.

Build the package with `pnpm run build`. `pnpm run verify` typechecks and builds
the browser artifact.
