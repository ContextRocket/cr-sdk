const ESCAPE = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|(?:\x1b[\]P^_X]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c|$)/gu;
const CONTROL = /[\p{Cc}\p{Bidi_Control}]/gu;

function clean(value) {
  if (typeof value !== "string") return "";
  return value.replace(ESCAPE, "").replace(CONTROL, " ").replace(/\s+/gu, " ").trim();
}

function sourceUrl(value) {
  if (typeof value !== "string" || clean(value) !== value) return "";
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

function label(value) {
  return clean(value).replaceAll("_", " ");
}

function rows(value) {
  return Array.isArray(value) ? value.filter((row) => row != null) : [];
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function readCount(read, target) {
  if (!count(read)) return "";
  return count(target) ? `${read}/${target} pages read` : `${read} pages read`;
}

export function probeOutput(io, plain) {
  const sources = new Map();
  const shownCheckpoints = new Set();
  let highestPercent = -1;
  const line = (value = "") => io.stdout.write(`${value}\n`);
  const update = (value) => io.stderr.write(`${value}\n`);
  const ref = (value) => {
    const url = sourceUrl(value);
    if (!url) return "";
    if (!sources.has(url)) sources.set(url, sources.size + 1);
    return `[${sources.get(url)}]`;
  };
  const entry = (parts, refs = "") => {
    const text = parts.filter(Boolean).join(" · ");
    line(`  ${refs ? `${text} ${refs}` : text}`);
  };
  const citations = (items) => [...new Set(rows(items).map(ref).filter(Boolean))].join(" ");
  const checkpoint = (name, percent, details = []) => {
    const measured = Number.isFinite(percent) && percent >= 0 && percent <= 100;
    // A resumed read can replay earlier checkpoints before new progress.
    if (measured && percent < highestPercent) return;
    if (measured) highestPercent = percent;
    const message = [name, measured && `${Math.round(percent)}%`, ...details].filter(Boolean).join(" · ");
    if (!message || shownCheckpoints.has(message)) return;
    shownCheckpoints.add(message);
    update(message);
  };

  return {
    launch: (url) => update(`${plain ? "" : "🚀 "}Probe ${url}`),
    retry: () => update("Connection interrupted. Resuming the same Probe."),
    error(message, details) {
      update(clean(details?.message) || clean(message));
      const reference = clean(details?.log_reference_id);
      if (reference && !clean(details?.message).includes(reference)) update(`Reference ${reference}`);
    },
    notification({ message, progress, total }) {
      if (!Number.isFinite(progress) || progress < 0) return;
      const percent = Number.isFinite(total) && total > 0 ? (progress / total) * 100 : undefined;
      checkpoint(clean(message), percent);
    },
    progress(progress) {
      if (!progress?.stage) return;
      const { stage, percent, pages_read: read, pages_target: target, pages_discovered: discovered } = progress;
      checkpoint(label(stage), percent, [
        readCount(read, target),
        count(discovered) && `${discovered} pages discovered`,
      ]);
    },
    report(report, status) {
      const source = sourceUrl(report.source_url);
      const title = clean(report.display_name);
      line([status === "partial" ? "Partial Probe report" : "Probe report", title || source].filter(Boolean).join(" · "));
      const details = [readCount(report.pages_read, report.pages_target), label(report.coverage)].filter(Boolean);
      if (details.length) entry(details);
      if (title && source) entry([source]);
      const basics = report.buyer_basics;
      if (count(basics?.present) && count(basics?.applicable)) {
        entry([`Buyer basics · ${basics.present}/${basics.applicable} found`]);
      }

      const facts = rows(report.facts).filter((fact) => label(fact.field) && clean(fact.value) && sourceUrl(fact.url));
      if (facts.length) {
        line();
        line(`${plain ? "" : "🧠 "}Company Brain evidence`);
        for (const fact of facts) {
          line(`  ${label(fact.field)} — ${clean(fact.value)} ${ref(fact.url)}`);
          if (clean(fact.quote)) line(`    “${clean(fact.quote)}”`);
        }
      }

      const questions = rows(report.buyer_questions).filter((row) => clean(row.question));
      if (questions.length) {
        line();
        line("Buyer questions");
        for (const row of questions) {
          const status = label(row.status);
          const answerability = label(row.answerability);
          entry([clean(row.question), status, answerability !== status && answerability], citations(row.citations));
        }
      }

      const issues = rows(report.site_issues).filter((row) => label(row.code));
      if (issues.length) {
        line();
        line("Site issues");
        for (const row of issues) {
          const affected = count(row.affected) ? String(row.affected) : "";
          const extent = affected && (count(row.total) ? `${affected}/${row.total}` : affected);
          entry([label(row.code), [extent, label(row.unit)].filter(Boolean).join(" ")], citations(row.citations));
        }
      }

      for (const url of rows(report.citations)) ref(url);
      if (sources.size) {
        line();
        line("Sources");
        for (const [url, index] of sources) line(`  [${index}] ${url}`);
      }
    },
  };
}
