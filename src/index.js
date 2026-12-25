/**
 * Cloudflare SEO & GEO Preflight Starter (MIT, zero dependencies)
 *
 * Strictly audits ONLY user-supplied text pasted or posted to POST /check.
 * Makes ZERO outbound network requests (never acts as a proxy or scraper).
 */

const MAX_FIELD_BYTES = 200_000;
const MAX_BODY_BYTES = 650_000;

const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ClaudeBot",
  "PerplexityBot",
  "Google-Extended",
  "CCBot",
];

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

const LANDING_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'none'; base-uri 'none'; form-action 'self'";

function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

function decodeBasicEntities(str) {
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripTags(html) {
  return decodeBasicEntities(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

function parseAttributes(tag) {
  const attrs = Object.create(null);
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = re.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    const raw = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeBasicEntities(raw.trim());
  }
  return attrs;
}

function parseUrlSafe(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function normalizeHost(host) {
  return String(host || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
}

function addIssue(issues, severity, code, scope, message) {
  issues.push({ severity, code, scope, message });
}

export function parseHtmlSignals(html, expectedHost = "") {
  const issues = [];
  const normHost = normalizeHost(expectedHost);
  const withoutComments = String(html || "").replace(/<!--[\s\S]*?-->/g, "");

  // Title tags
  const titles = [];
  const titleRe = /<title\b[^>]*>([\s\S]*?)<\/title>/gi;
  let m;
  while ((m = titleRe.exec(withoutComments)) !== null) {
    titles.push(stripTags(m[1]));
  }
  if (titles.length === 0 || !titles[0]) {
    addIssue(issues, "error", "HTML_MISSING_TITLE", "html", "Missing or empty <title> element.");
  } else {
    if (titles.length > 1) {
      addIssue(issues, "warn", "HTML_DUPLICATE_TITLE", "html", `Found ${titles.length} <title> elements; keep exactly one.`);
    }
    const tLen = titles[0].length;
    if (tLen < 20) {
      addIssue(issues, "warn", "HTML_SHORT_TITLE", "html", `<title> is short (${tLen} chars); consider 20-70 chars for clarity.`);
    } else if (tLen > 70) {
      addIssue(issues, "warn", "HTML_LONG_TITLE", "html", `<title> is long (${tLen} chars); search snippets may truncate past ~60-70 chars.`);
    }
  }

  // Meta tags
  let description = "";
  let descriptionCount = 0;
  let robotsMeta = "";
  const og = {};
  let twitterCard = "";
  const metaRe = /<meta\b[^>]*>/gi;
  while ((m = metaRe.exec(withoutComments)) !== null) {
    const attrs = parseAttributes(m[0]);
    const name = (attrs.name || "").toLowerCase();
    const prop = (attrs.property || "").toLowerCase();
    const content = attrs.content || "";
    if (name === "description") {
      descriptionCount += 1;
      if (!description) description = content;
    } else if (name === "robots" && content) {
      robotsMeta = robotsMeta ? `${robotsMeta}, ${content}` : content;
    } else if (name === "twitter:card" && content) {
      twitterCard = content;
    } else if (prop.startsWith("og:") && content) {
      og[prop] = content;
    }
  }

  if (descriptionCount === 0 || !description) {
    addIssue(issues, "error", "HTML_MISSING_DESCRIPTION", "html", 'Missing or empty <meta name="description"> tag.');
  } else {
    if (descriptionCount > 1) {
      addIssue(issues, "warn", "HTML_DUPLICATE_DESCRIPTION", "html", `Found ${descriptionCount} meta description tags.`);
    }
    if (description.length < 50) {
      addIssue(issues, "warn", "HTML_SHORT_DESCRIPTION", "html", `Meta description is short (${description.length} chars).`);
    } else if (description.length > 160) {
      addIssue(issues, "warn", "HTML_LONG_DESCRIPTION", "html", `Meta description is long (${description.length} chars).`);
    }
  }

  if (/\bnoindex\b/i.test(robotsMeta)) {
    addIssue(issues, "warn", "HTML_ROBOTS_NOINDEX", "html", `Meta robots directive contains noindex ("${robotsMeta}").`);
  }

  // Canonical link
  const canonicals = [];
  const linkRe = /<link\b[^>]*>/gi;
  while ((m = linkRe.exec(withoutComments)) !== null) {
    const attrs = parseAttributes(m[0]);
    const relTokens = (attrs.rel || "").toLowerCase().split(/\s+/);
    if (relTokens.includes("canonical") && attrs.href) {
      canonicals.push(attrs.href);
    }
  }
  if (canonicals.length === 0) {
    addIssue(issues, "error", "HTML_MISSING_CANONICAL", "html", 'Missing <link rel="canonical" href="..."> tag.');
  } else {
    if (canonicals.length > 1) {
      addIssue(issues, "error", "HTML_MULTIPLE_CANONICALS", "html", `Found ${canonicals.length} canonical links; keep exactly one.`);
    }
    const cUrl = parseUrlSafe(canonicals[0]);
    if (!cUrl) {
      addIssue(issues, "error", "HTML_RELATIVE_CANONICAL", "html", `Canonical URL must be an absolute https:// URL: "${canonicals[0]}".`);
    } else if (cUrl.protocol !== "https:") {
      addIssue(issues, "error", "HTML_INSECURE_CANONICAL", "html", `Canonical URL should use https:// instead of ${cUrl.protocol}//.`);
    } else if (normHost && normalizeHost(cUrl.hostname) !== normHost) {
      addIssue(issues, "warn", "HTML_CANONICAL_HOST_MISMATCH", "html", `Canonical host "${cUrl.hostname}" differs from expected host "${normHost}".`);
    }
  }

  // Headings (h1)
  const h1s = [];
  const h1Re = /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi;
  while ((m = h1Re.exec(withoutComments)) !== null) {
    h1s.push(stripTags(m[1]));
  }
  if (h1s.length === 0) {
    addIssue(issues, "warn", "HTML_MISSING_H1", "html", "No <h1> heading found.");
  } else if (h1s.length > 1) {
    addIssue(issues, "warn", "HTML_MULTIPLE_H1", "html", `Found ${h1s.length} <h1> headings; prefer one primary <h1> per page.`);
  }

  // Open Graph & Twitter Card
  for (const key of ["og:title", "og:description", "og:image"]) {
    if (!og[key]) {
      addIssue(issues, "warn", `HTML_MISSING_${key.replace(":", "_").toUpperCase()}`, "html", `Missing <meta property="${key}"> tag.`);
    }
  }
  if (og["og:image"]) {
    const ogUrl = parseUrlSafe(og["og:image"]);
    if (!ogUrl) {
      addIssue(issues, "warn", "HTML_RELATIVE_OG_IMAGE", "html", `og:image should be an absolute https:// URL: "${og["og:image"]}".`);
    } else if (ogUrl.protocol !== "https:") {
      addIssue(issues, "warn", "HTML_INSECURE_OG_IMAGE", "html", `og:image should use https:// instead of ${ogUrl.protocol}//.`);
    }
  }
  if (!twitterCard) {
    addIssue(issues, "info", "HTML_MISSING_TWITTER_CARD", "html", 'Optional <meta name="twitter:card"> tag not found.');
  }

  // JSON-LD structured data
  const jsonLdBlocks = [];
  const ldRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  while ((m = ldRe.exec(withoutComments)) !== null) {
    const attrs = parseAttributes(`<script ${m[1]}>`);
    if ((attrs.type || "").toLowerCase().includes("application/ld+json")) {
      const raw = m[2].trim();
      try {
        const parsed = JSON.parse(raw);
        const typeValue = Array.isArray(parsed)
          ? parsed.map((item) => item && item["@type"]).filter(Boolean).join(", ")
          : parsed && parsed["@type"]
            ? String(parsed["@type"])
            : "";
        const hasContext = Array.isArray(parsed)
          ? parsed.some((item) => item && Boolean(item["@context"]))
          : Boolean(parsed && parsed["@context"]);
        jsonLdBlocks.push({ valid: true, hasContext, type: typeValue || null });
        if (!hasContext) {
          addIssue(issues, "warn", "HTML_JSONLD_MISSING_CONTEXT", "html", 'JSON-LD block is missing "@context".');
        }
        if (!typeValue) {
          addIssue(issues, "warn", "HTML_JSONLD_MISSING_TYPE", "html", 'JSON-LD block is missing "@type".');
        }
      } catch (err) {
        jsonLdBlocks.push({ valid: false, error: err instanceof Error ? err.message : "Invalid JSON" });
        addIssue(issues, "error", "HTML_INVALID_JSONLD", "html", "Malformed JSON inside application/ld+json script block.");
      }
    }
  }
  if (jsonLdBlocks.length === 0) {
    addIssue(issues, "info", "HTML_NO_JSONLD", "html", "No application/ld+json structured data block found.");
  }

  return {
    signals: {
      title: titles[0] || null,
      titleCount: titles.length,
      description: description || null,
      canonical: canonicals[0] || null,
      h1Count: h1s.length,
      robotsMeta: robotsMeta || null,
      openGraph: og,
      twitterCard: twitterCard || null,
      jsonLdCount: jsonLdBlocks.length,
      jsonLdBlocks,
    },
    issues,
  };
}

export function parseRobotsTxt(robotsTxt, expectedHost = "") {
  const issues = [];
  const normHost = normalizeHost(expectedHost);
  const sitemaps = [];
  const groups = [];
  let current = null;

  for (const rawLine of String(robotsTxt || "").split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const field = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (field === "sitemap") {
      sitemaps.push(value);
      const sUrl = parseUrlSafe(value);
      if (!sUrl || sUrl.protocol !== "https:") {
        addIssue(issues, "warn", "ROBOTS_SITEMAP_NOT_HTTPS", "robots", `Sitemap URL should use absolute https://: "${value}".`);
      } else if (normHost && normalizeHost(sUrl.hostname) !== normHost) {
        addIssue(issues, "warn", "ROBOTS_SITEMAP_HOST_MISMATCH", "robots", `Sitemap host "${sUrl.hostname}" differs from expected host "${normHost}".`);
      }
      continue;
    }

    if (field === "user-agent") {
      if (!current || current.rules.length > 0) {
        current = { agents: [value], rules: [] };
        groups.push(current);
      } else {
        current.agents.push(value);
      }
      continue;
    }

    if ((field === "allow" || field === "disallow") && current) {
      current.rules.push({ type: field, path: value });
    }
  }

  if (groups.length === 0) {
    addIssue(issues, "warn", "ROBOTS_NO_GROUPS", "robots", "robots.txt has no User-agent rule groups.");
  }
  if (sitemaps.length === 0) {
    addIssue(issues, "info", "ROBOTS_NO_SITEMAP", "robots", "No Sitemap directive found in robots.txt.");
  }

  function evaluateAgent(agentName) {
    const lower = agentName.toLowerCase();
    const exact = groups.filter((g) => g.agents.some((a) => a.toLowerCase() === lower));
    const wildcard = groups.filter((g) => g.agents.some((a) => a === "*"));
    const selected = exact.length > 0 ? exact : wildcard;
    if (selected.length === 0) return "unspecified";

    const rules = selected.flatMap((g) => g.rules);
    if (rules.length === 0) return "allow-all";

    const disallowsRoot = rules.some((r) => r.type === "disallow" && r.path === "/");
    const allowsRoot = rules.some((r) => r.type === "allow" && r.path === "/");
    const hasPartialDisallow = rules.some((r) => r.type === "disallow" && r.path && r.path !== "/");
    if (disallowsRoot && !allowsRoot) return "disallow-all";
    if (hasPartialDisallow) return "partial";
    return "allow-all";
  }

  const crawlerStatus = {};
  for (const agent of AI_CRAWLERS) {
    const status = evaluateAgent(agent);
    crawlerStatus[agent] = status;
    if (status === "disallow-all") {
      addIssue(issues, "warn", "ROBOTS_AI_CRAWLER_BLOCKED", "robots", `${agent} is blocked by Disallow: / (verify if intentional).`);
    }
  }

  return {
    signals: {
      groupCount: groups.length,
      sitemaps,
      defaultStatus: evaluateAgent("*"),
      aiCrawlers: crawlerStatus,
    },
    issues,
  };
}

export function parseLlmsTxt(llmsTxt, expectedHost = "") {
  const issues = [];
  const normHost = normalizeHost(expectedHost);
  const lines = String(llmsTxt || "").split(/\r?\n/);

  const h1Line = lines.find((ln) => /^#\s+\S+/.test(ln.trim()));
  const blockquoteLine = lines.find((ln) => /^>\s+\S+/.test(ln.trim()));
  const links = [];
  const seenUrls = new Set();
  const duplicateUrls = [];
  const linkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;

  for (const line of lines) {
    let m;
    while ((m = linkRe.exec(line)) !== null) {
      const label = m[1].trim();
      const rawUrl = m[2].trim();
      links.push({ label, url: rawUrl });
      if (seenUrls.has(rawUrl)) {
        duplicateUrls.push(rawUrl);
      } else {
        seenUrls.add(rawUrl);
      }
      const parsed = parseUrlSafe(rawUrl);
      if (!parsed) {
        addIssue(issues, "warn", "LLMS_RELATIVE_LINK", "llms", `llms.txt link "${rawUrl}" should be an absolute https:// URL.`);
      } else if (parsed.protocol !== "https:") {
        addIssue(issues, "warn", "LLMS_INSECURE_LINK", "llms", `llms.txt link "${rawUrl}" should use https://.`);
      } else if (normHost && normalizeHost(parsed.hostname) !== normHost) {
        addIssue(issues, "warn", "LLMS_HOST_MISMATCH", "llms", `llms.txt link host "${parsed.hostname}" differs from expected host "${normHost}".`);
      }
    }
  }

  if (!h1Line) {
    addIssue(issues, "error", "LLMS_MISSING_H1", "llms", "llms.txt should start with a single '# Project Name' heading.");
  }
  if (!blockquoteLine) {
    addIssue(issues, "warn", "LLMS_MISSING_SUMMARY", "llms", "llms.txt should include a '> Short summary' blockquote line.");
  }
  if (links.length === 0) {
    addIssue(issues, "warn", "LLMS_NO_LINKS", "llms", "llms.txt contains no Markdown links.");
  }
  if (duplicateUrls.length > 0) {
    addIssue(issues, "info", "LLMS_DUPLICATE_LINKS", "llms", `Found ${duplicateUrls.length} duplicate URL(s) in llms.txt.`);
  }

  return {
    signals: {
      hasH1: Boolean(h1Line),
      hasSummaryBlockquote: Boolean(blockquoteLine),
      linkCount: links.length,
      duplicateCount: duplicateUrls.length,
    },
    issues,
  };
}

export function auditPreflight(input = {}) {
  const html = typeof input.html === "string" ? input.html : "";
  const robotsTxt = typeof input.robotsTxt === "string" ? input.robotsTxt : "";
  const llmsTxt = typeof input.llmsTxt === "string" ? input.llmsTxt : "";
  const expectedHost = typeof input.expectedHost === "string" ? input.expectedHost : "";

  const issues = [];
  const results = {};

  if (html.trim()) {
    const htmlRes = parseHtmlSignals(html, expectedHost);
    results.html = htmlRes.signals;
    issues.push(...htmlRes.issues);
  }
  if (robotsTxt.trim()) {
    const robotsRes = parseRobotsTxt(robotsTxt, expectedHost);
    results.robots = robotsRes.signals;
    issues.push(...robotsRes.issues);
  }
  if (llmsTxt.trim()) {
    const llmsRes = parseLlmsTxt(llmsTxt, expectedHost);
    results.llms = llmsRes.signals;
    issues.push(...llmsRes.issues);
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warnCount = issues.filter((i) => i.severity === "warn").length;
  const infoCount = issues.filter((i) => i.severity === "info").length;
  const score = Math.max(0, Math.min(100, 100 - errorCount * 15 - warnCount * 5));

  return {
    ok: true,
    score,
    counts: { error: errorCount, warn: warnCount, info: infoCount },
    checked: Object.keys(results),
    results,
    issues,
    boundaries: {
      externalFetch: false,
      staticTextOnly: true,
      rankingGuarantee: false,
    },
  };
}

export function renderLandingPage() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Cloudflare SEO &amp; GEO Preflight Starter</title>
  <meta name="description" content="Zero-dependency Worker starter that checks pasted HTML, robots.txt, and llms.txt locally with zero outbound network requests." />
  <style>
    :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
    body { max-width: 820px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
    h1 { font-size: 1.5rem; margin-bottom: 0.25rem; }
    p.note { margin-top: 0; opacity: 0.85; font-size: 0.95rem; }
    label { display: block; font-weight: 600; margin-top: 1rem; }
    input, textarea { width: 100%; box-sizing: border-box; font-family: ui-monospace, monospace; font-size: 0.85rem; padding: 0.5rem; margin-top: 0.25rem; }
    button { margin-top: 1rem; padding: 0.6rem 1.2rem; font-weight: 600; cursor: pointer; }
    pre { overflow-x: auto; padding: 0.75rem; border: 1px solid currentColor; font-size: 0.82rem; white-space: pre-wrap; }
    footer { margin-top: 2rem; font-size: 0.85rem; opacity: 0.85; border-top: 1px solid currentColor; padding-top: 0.75rem; }
  </style>
</head>
<body>
  <main>
    <h1>Cloudflare SEO &amp; GEO Preflight Starter</h1>
    <p class="note">Paste static HTML, <code>robots.txt</code>, or <code>llms.txt</code> text below. This Worker performs local string parsing only and makes zero outbound network calls.</p>
    <form id="check-form" method="post" action="/check">
      <label for="expectedHost">Expected Host (optional, e.g. example.com)</label>
      <input id="expectedHost" name="expectedHost" type="text" placeholder="example.com" />
      <label for="html">HTML snippet</label>
      <textarea id="html" name="html" rows="8" placeholder="<!doctype html><html><head><title>Example</title></head><body><h1>Example</h1></body></html>"></textarea>
      <label for="robotsTxt">robots.txt</label>
      <textarea id="robotsTxt" name="robotsTxt" rows="5" placeholder="User-agent: *&#10;Allow: /&#10;Sitemap: https://example.com/sitemap.xml"></textarea>
      <label for="llmsTxt">llms.txt</label>
      <textarea id="llmsTxt" name="llmsTxt" rows="5" placeholder="# Example&#10;> Concise site summary.&#10;- [Docs](https://example.com/docs)"></textarea>
      <button type="submit">Run Preflight Check</button>
    </form>
    <h2>Report</h2>
    <pre id="output">Waiting for input.</pre>
  </main>
  <footer>
    Honest scope: static text parsing only, no headless browser, no outbound fetches, and no ranking or traffic guarantees.
    MIT starter template (not affiliated with or endorsed by Cloudflare).
  </footer>
  <script>
    const form = document.getElementById("check-form");
    const output = document.getElementById("output");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      output.textContent = "Checking...";
      const payload = {
        expectedHost: document.getElementById("expectedHost").value,
        html: document.getElementById("html").value,
        robotsTxt: document.getElementById("robotsTxt").value,
        llmsTxt: document.getElementById("llmsTxt").value,
      };
      try {
        const res = await fetch("/check", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        output.textContent = JSON.stringify(data, null, 2);
      } catch (err) {
        output.textContent = "Request failed: " + (err && err.message ? err.message : String(err));
      }
    });
  </script>
</body>
</html>`;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "content-type": "application/json; charset=utf-8",
    },
  });
}

async function parseCheckPayload(request) {
  const rawBody = await request.text();
  if (byteLength(rawBody) > MAX_BODY_BYTES) {
    return { error: "Payload exceeds maximum size limit.", status: 413 };
  }
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(rawBody);
    return {
      data: {
        expectedHost: params.get("expectedHost") || "",
        html: params.get("html") || "",
        robotsTxt: params.get("robotsTxt") || "",
        llmsTxt: params.get("llmsTxt") || "",
      },
    };
  }
  try {
    const parsed = JSON.parse(rawBody || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: "JSON body must be an object.", status: 400 };
    }
    return { data: parsed };
  } catch {
    return { error: "Invalid JSON body.", status: 400 };
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (url.pathname === "/health") {
      if (method !== "GET" && method !== "HEAD") {
        return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      }
      return jsonResponse({ ok: true, mode: "local-text-only", externalFetch: false });
    }

    if (url.pathname === "/") {
      if (method !== "GET" && method !== "HEAD") {
        return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      }
      return new Response(renderLandingPage(), {
        status: 200,
        headers: {
          ...SECURITY_HEADERS,
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": LANDING_CSP,
        },
      });
    }

    if (url.pathname === "/check") {
      if (method !== "POST") {
        return jsonResponse({ ok: false, error: "Method not allowed. Use POST /check." }, 405);
      }
      const parsed = await parseCheckPayload(request);
      if (parsed.error) {
        return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
      }
      const { html = "", robotsTxt = "", llmsTxt = "", expectedHost = "" } = parsed.data;
      if (
        typeof html !== "string" ||
        typeof robotsTxt !== "string" ||
        typeof llmsTxt !== "string" ||
        typeof expectedHost !== "string"
      ) {
        return jsonResponse({ ok: false, error: "All fields must be strings." }, 400);
      }
      if (
        byteLength(html) > MAX_FIELD_BYTES ||
        byteLength(robotsTxt) > MAX_FIELD_BYTES ||
        byteLength(llmsTxt) > MAX_FIELD_BYTES
      ) {
        return jsonResponse({ ok: false, error: "One or more fields exceed the per-field size limit." }, 413);
      }
      if (!html.trim() && !robotsTxt.trim() && !llmsTxt.trim()) {
        return jsonResponse({ ok: false, error: "Provide at least one of html, robotsTxt, or llmsTxt." }, 400);
      }
      return jsonResponse(auditPreflight({ html, robotsTxt, llmsTxt, expectedHost }), 200);
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
