namespace ContextRocketSearch {
  type SearchStatus = "ready" | "no_results" | "unavailable";

  interface Suggestion {
    url: string;
    title: string;
    snippet: string;
  }

  interface SearchResponse {
    status: SearchStatus;
    suggestions: Suggestion[];
  }

  interface Copy {
    label: string;
    placeholder: string;
    searching: string;
    noResults: string;
    unavailable: string;
  }

  const COPY: Record<string, Copy> = {
    en: {
      label: "Search this site",
      placeholder: "Search this site",
      searching: "Searching…",
      noResults: "No results",
      unavailable: "Search unavailable",
    },
    es: {
      label: "Buscar en este sitio",
      placeholder: "Buscar en este sitio",
      searching: "Buscando…",
      noResults: "Sin resultados",
      unavailable: "Búsqueda no disponible",
    },
    de: {
      label: "Diese Website durchsuchen",
      placeholder: "Diese Website durchsuchen",
      searching: "Suche läuft…",
      noResults: "Keine Ergebnisse",
      unavailable: "Suche nicht verfügbar",
    },
    fr: {
      label: "Rechercher sur ce site",
      placeholder: "Rechercher sur ce site",
      searching: "Recherche en cours…",
      noResults: "Aucun résultat",
      unavailable: "Recherche indisponible",
    },
    it: {
      label: "Cerca in questo sito",
      placeholder: "Cerca in questo sito",
      searching: "Ricerca in corso…",
      noResults: "Nessun risultato",
      unavailable: "Ricerca non disponibile",
    },
    nl: {
      label: "Zoek op deze site",
      placeholder: "Zoek op deze site",
      searching: "Zoeken…",
      noResults: "Geen resultaten",
      unavailable: "Zoeken niet beschikbaar",
    },
    pt: {
      label: "Pesquisar neste site",
      placeholder: "Pesquisar neste site",
      searching: "A pesquisar…",
      noResults: "Sem resultados",
      unavailable: "Pesquisa indisponível",
    },
  };

  const STYLE = `
    :host {
      display: block;
      color: var(--cr-search-foreground, #0E0F13);
      font: inherit;
    }
    * { box-sizing: border-box; }
    .search { position: relative; width: 100%; }
    .label {
      display: block;
      margin: 0 0 0.4rem;
      color: var(--cr-search-muted, #5E616B);
      font-size: 0.875rem;
      line-height: 1.35;
    }
    input {
      display: block;
      width: 100%;
      min-height: 48px;
      padding: 0.75rem 1rem;
      border: 1px solid var(--cr-search-border, #BFC1C8);
      border-radius: var(--cr-search-radius, 0.5rem);
      background: var(--cr-search-surface, #FFFFFF);
      color: inherit;
      font: inherit;
      font-size: 1rem;
    }
    input:focus-visible, a:focus-visible {
      outline: 3px solid var(--cr-search-focus, #FF2B67);
      outline-offset: 2px;
    }
    .status {
      min-height: 1.4em;
      margin: 0.5rem 0 0;
      color: var(--cr-search-muted, #5E616B);
      font-size: 0.875rem;
      line-height: 1.4;
    }
    .results {
      position: absolute;
      z-index: 20;
      inset: calc(100% + 0.35rem) 0 auto;
      max-height: min(24rem, 65vh);
      margin: 0;
      padding: 0;
      overflow: auto;
      list-style: none;
      border: 1px solid var(--cr-search-border, #D8DAE0);
      border-radius: var(--cr-search-radius, 0.5rem);
      background: var(--cr-search-surface, #FFFFFF);
      box-shadow: 0 0.5rem 1.5rem rgb(14 15 19 / 14%);
    }
    .results[hidden] { display: none; }
    .results a {
      display: block;
      min-height: 48px;
      padding: 0.75rem 1rem;
      color: inherit;
      text-decoration: none;
    }
    .results li + li { border-top: 1px solid var(--cr-search-border, #E3E4E8); }
    .results a:hover, .results a[aria-selected="true"] {
      background: var(--cr-search-hover, #F5F5F7);
    }
    .title {
      display: block;
      font-weight: 600;
      line-height: 1.4;
    }
    .snippet {
      display: block;
      margin-top: 0.2rem;
      color: var(--cr-search-muted, #5E616B);
      font-size: 0.875rem;
      line-height: 1.4;
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { scroll-behavior: auto !important; }
    }
  `;

  let nextId = 0;

  function copyFor(host: HTMLElement): Copy {
    const requested = host.getAttribute("lang")?.trim();
    const pageLanguage = document.documentElement.lang.trim();
    const language = requested || pageLanguage;
    let canonical: string | undefined;
    try {
      canonical = Intl.getCanonicalLocales(language)[0];
    } catch {
      canonical = undefined;
    }
    if (!canonical) return COPY.en;
    const baseLanguage = canonical.split("-")[0].toLowerCase();
    return COPY[canonical] ?? COPY[baseLanguage] ?? COPY.en;
  }

  function boundedText(value: unknown, maximum: number): value is string {
    return typeof value === "string" && value.length <= maximum;
  }

  function canonicalSuggestion(value: unknown): Suggestion | null {
    if (!value || typeof value !== "object") return null;
    const candidate = value as Record<string, unknown>;
    if (
      !boundedText(candidate.url, 2048) ||
      !boundedText(candidate.title, 240) ||
      !boundedText(candidate.snippet, 1200)
    ) {
      return null;
    }
    try {
      const url = new URL(candidate.url, window.location.href);
      if (
        (url.protocol !== "https:" && url.protocol !== "http:") ||
        url.origin !== window.location.origin ||
        url.username ||
        url.password
      ) {
        return null;
      }
      return { url: url.href, title: candidate.title, snippet: candidate.snippet };
    } catch {
      return null;
    }
  }

  function parseResponse(value: unknown): SearchResponse | null {
    if (!value || typeof value !== "object") return null;
    const body = value as Record<string, unknown>;
    if (
      !["ready", "no_results", "unavailable"].includes(String(body.status)) ||
      !Array.isArray(body.suggestions) ||
      body.suggestions.length > 8
    ) {
      return null;
    }
    const suggestions = body.suggestions
      .map(canonicalSuggestion)
      .filter((item): item is Suggestion => item !== null);
    if (suggestions.length !== body.suggestions.length) return null;
    const status = body.status as SearchStatus;
    if (status === "ready" && suggestions.length === 0) return null;
    if (status !== "ready" && suggestions.length !== 0) return null;
    return { status, suggestions };
  }

  function apiEndpoint(value: string | null): URL | null {
    if (!value?.trim()) return null;
    try {
      const base = new URL(value.trim());
      const local =
        base.hostname === "localhost" ||
        base.hostname === "127.0.0.1" ||
        base.hostname === "[::1]";
      if (base.protocol !== "https:" && !(local && base.protocol === "http:")) {
        return null;
      }
      if (base.username || base.password || base.search || base.hash) return null;
      return new URL("/public/search/suggestions", base.origin);
    } catch {
      return null;
    }
  }

  function setStatus(node: HTMLElement, message: string): void {
    node.textContent = message;
  }

  function mount(host: HTMLElement): void {
    if (host.shadowRoot) return;
    const root = host.attachShadow({ mode: "open" });
    const copy = copyFor(host);
    const id = `cr-search-${++nextId}`;
    const listId = `${id}-results`;
    root.innerHTML = `
      <style>${STYLE}</style>
      <div class="search" role="search">
        <label class="label" for="${id}-input"></label>
        <input id="${id}-input" type="search" role="combobox"
          autocomplete="off" autocapitalize="off" spellcheck="false"
          aria-autocomplete="list" aria-expanded="false"
          aria-controls="${listId}" aria-haspopup="listbox" maxlength="160">
        <p class="status" role="status" aria-live="polite" aria-atomic="true"></p>
        <ul class="results" id="${listId}" role="listbox" hidden></ul>
      </div>
    `;
    const inputNode = root.querySelector<HTMLInputElement>("input");
    const labelNode = root.querySelector<HTMLLabelElement>("label");
    const statusNode = root.querySelector<HTMLElement>(".status");
    const listNode = root.querySelector<HTMLUListElement>(".results");
    if (!inputNode || !labelNode || !statusNode || !listNode) return;
    const input = inputNode;
    const label = labelNode;
    const status = statusNode;
    const list = listNode;
    label.textContent = copy.label;
    input.placeholder = copy.placeholder;

    const endpoint = apiEndpoint(host.getAttribute("data-contextrocket-api-base"));
    const apiKey = host.getAttribute("data-contextrocket-api-key")?.trim();
    let activeIndex = -1;
    let generation = 0;
    let debounce: number | undefined;
    let controller: AbortController | undefined;
    let anchors: HTMLAnchorElement[] = [];

    function clearResults(): void {
      activeIndex = -1;
      anchors = [];
      list.replaceChildren();
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }

    function setActive(index: number): void {
      if (anchors.length === 0) return;
      activeIndex = (index + anchors.length) % anchors.length;
      anchors.forEach((anchor, itemIndex) => {
        anchor.setAttribute(
          "aria-selected",
          itemIndex === activeIndex ? "true" : "false",
        );
      });
      const active = anchors[activeIndex];
      input.setAttribute("aria-activedescendant", active.id);
      active.scrollIntoView({ block: "nearest" });
    }

    function renderResults(suggestions: Suggestion[]): void {
      clearResults();
      suggestions.forEach((suggestion, index) => {
        const item = document.createElement("li");
        item.setAttribute("role", "presentation");
        const anchor = document.createElement("a");
        anchor.id = `${id}-option-${index}`;
        anchor.href = suggestion.url;
        anchor.setAttribute("role", "option");
        anchor.setAttribute("aria-selected", "false");
        anchor.tabIndex = -1;
        const title = document.createElement("span");
        title.className = "title";
        title.textContent = suggestion.title;
        const snippet = document.createElement("span");
        snippet.className = "snippet";
        snippet.textContent = suggestion.snippet;
        anchor.append(title, snippet);
        item.append(anchor);
        list.append(item);
        anchors.push(anchor);
      });
      if (anchors.length) {
        list.hidden = false;
        input.setAttribute("aria-expanded", "true");
      }
    }

    async function requestSuggestions(query: string, requestGeneration: number): Promise<void> {
      if (!endpoint || !apiKey) {
        if (requestGeneration === generation) setStatus(status, copy.unavailable);
        return;
      }
      controller = new AbortController();
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Api-Key": apiKey,
          },
          body: JSON.stringify({ query }),
          signal: controller.signal,
        });
        if (requestGeneration !== generation) return;
        if (response.status === 503 || response.status === 403 || !response.ok) {
          clearResults();
          setStatus(status, copy.unavailable);
          return;
        }
        const result = parseResponse(await response.json());
        if (requestGeneration !== generation) return;
        if (!result || result.status === "unavailable") {
          clearResults();
          setStatus(status, copy.unavailable);
        } else if (result.status === "no_results") {
          clearResults();
          setStatus(status, copy.noResults);
        } else {
          renderResults(result.suggestions);
          setStatus(status, "");
        }
      } catch (error) {
        if (requestGeneration !== generation || (error as Error).name === "AbortError") {
          return;
        }
        clearResults();
        setStatus(status, copy.unavailable);
      }
    }

    input.addEventListener("input", () => {
      generation += 1;
      const requestGeneration = generation;
      if (debounce !== undefined) window.clearTimeout(debounce);
      controller?.abort();
      controller = undefined;
      clearResults();
      const query = input.value.replace(/\s+/g, " ").trim().slice(0, 160);
      if (query.length < 2) {
        setStatus(status, query ? copy.noResults : "");
        return;
      }
      setStatus(status, copy.searching);
      debounce = window.setTimeout(() => {
        void requestSuggestions(query, requestGeneration);
      }, 180);
    });

    input.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "ArrowDown" && anchors.length) {
        event.preventDefault();
        setActive(activeIndex + 1);
      } else if (event.key === "ArrowUp" && anchors.length) {
        event.preventDefault();
        setActive(activeIndex <= 0 ? anchors.length - 1 : activeIndex - 1);
      } else if (event.key === "Enter" && activeIndex >= 0) {
        event.preventDefault();
        anchors[activeIndex]?.click();
      } else if (event.key === "Escape" && !list.hidden) {
        event.preventDefault();
        clearResults();
      }
    });

    list.addEventListener("pointermove", (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLAnchorElement>("a[role=option]");
      const index = anchor ? anchors.indexOf(anchor) : -1;
      if (index >= 0 && index !== activeIndex) setActive(index);
    });

    host.setAttribute("data-contextrocket-search-mounted", "true");
  }

  function mountAll(): void {
    document
      .querySelectorAll<HTMLElement>("[data-contextrocket-search]")
      .forEach(mount);
  }

  const publicApi = window as unknown as Window & {
    ContextRocketSearch?: { mount: (host: HTMLElement) => void };
  };
  publicApi.ContextRocketSearch = Object.freeze({ mount });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountAll, { once: true });
  } else {
    mountAll();
  }
}
