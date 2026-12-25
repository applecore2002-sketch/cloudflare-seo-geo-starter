import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import worker, { auditPreflight } from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SOURCE = fs.readFileSync(path.join(__dirname, "..", "src", "index.js"), "utf8");

test("GET / returns clean self-contained HTML with CSP and zero external assets", async () => {
  const res = await worker.fetch(new Request("https://starter.local/"));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /text\/html/i);
  assert.match(res.headers.get("content-security-policy") || "", /default-src 'none'/);
  const html = await res.text();
  assert.match(html, /Cloudflare SEO &amp; GEO Preflight Starter/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+href="https?:/i);
});

test("GET /health reports local-text-only mode with externalFetch false", async () => {
  const res = await worker.fetch(new Request("https://starter.local/health"));
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.externalFetch, false);
});

test("POST /check passes clean HTML, robots.txt, and llms.txt with 0 errors", async () => {
  const body = {
    expectedHost: "example.com",
    html: `<!doctype html>
<html lang="en">
<head>
  <title>Example Static Documentation — Technical Reference</title>
  <meta name="description" content="Concise static documentation reference covering deployment checklists, configuration guides, and release notes." />
  <link rel="canonical" href="https://example.com/docs" />
  <meta property="og:title" content="Example Docs" />
  <meta property="og:description" content="Concise static documentation reference." />
  <meta property="og:image" content="https://example.com/og.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">
  {"@context":"https://schema.org","@type":"WebPage","name":"Example Docs"}
  </script>
</head>
<body><h1>Example Docs</h1></body>
</html>`,
    robotsTxt: `User-agent: *
Allow: /
Sitemap: https://example.com/sitemap.xml`,
    llmsTxt: `# Example Docs
> Static technical documentation reference.
- [Docs](https://example.com/docs)
- [Changelog](https://example.com/changelog)`,
  };

  const res = await worker.fetch(
    new Request("https://starter.local/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
  assert.equal(res.status, 200);
  const report = await res.json();
  assert.equal(report.ok, true);
  assert.equal(report.score, 100);
  assert.equal(report.counts.error, 0);
  assert.equal(report.counts.warn, 0);
  assert.equal(report.boundaries.externalFetch, false);
  assert.equal(report.boundaries.rankingGuarantee, false);
  assert.equal(report.results.robots.aiCrawlers.GPTBot, "allow-all");
});

test("POST /check flags HTML SEO defects accurately", async () => {
  const report = auditPreflight({
    expectedHost: "example.com",
    html: `<html><head>
  <meta name="robots" content="noindex" />
  <meta property="og:image" content="http://example.com/og.png" />
  <script type="application/ld+json">{ bad json }</script>
</head><body><h1>One</h1><h1>Two</h1></body></html>`,
  });
  const codes = new Set(report.issues.map((i) => i.code));
  assert.ok(codes.has("HTML_MISSING_TITLE"));
  assert.ok(codes.has("HTML_MISSING_DESCRIPTION"));
  assert.ok(codes.has("HTML_MISSING_CANONICAL"));
  assert.ok(codes.has("HTML_MULTIPLE_H1"));
  assert.ok(codes.has("HTML_ROBOTS_NOINDEX"));
  assert.ok(codes.has("HTML_INSECURE_OG_IMAGE"));
  assert.ok(codes.has("HTML_INVALID_JSONLD"));
});

test("POST /check flags blocked AI crawlers and llms.txt issues", async () => {
  const report = auditPreflight({
    expectedHost: "example.com",
    robotsTxt: `User-agent: GPTBot
Disallow: /

Sitemap: http://other.example/sitemap.xml`,
    llmsTxt: `No heading here
- [Bad](http://other.example/page)
- [Bad](http://other.example/page)`,
  });
  const codes = new Set(report.issues.map((i) => i.code));
  assert.equal(report.results.robots.aiCrawlers.GPTBot, "disallow-all");
  assert.ok(codes.has("ROBOTS_AI_CRAWLER_BLOCKED"));
  assert.ok(codes.has("ROBOTS_SITEMAP_NOT_HTTPS"));
  assert.ok(codes.has("LLMS_MISSING_H1"));
  assert.ok(codes.has("LLMS_MISSING_SUMMARY"));
  assert.ok(codes.has("LLMS_INSECURE_LINK"));
  assert.ok(codes.has("LLMS_DUPLICATE_LINKS"));
});

test("POST /check accepts application/x-www-form-urlencoded", async () => {
  const form = new URLSearchParams({
    llmsTxt: "# Demo\n> Summary\n- [Home](https://example.com/)",
  });
  const res = await worker.fetch(
    new Request("https://starter.local/check", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    })
  );
  assert.equal(res.status, 200);
  const report = await res.json();
  assert.deepEqual(report.checked, ["llms"]);
  assert.equal(report.score, 100);
});

test("POST /check validates empty, malformed, and oversized inputs", async () => {
  const emptyRes = await worker.fetch(
    new Request("https://starter.local/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    })
  );
  assert.equal(emptyRes.status, 400);

  const badJsonRes = await worker.fetch(
    new Request("https://starter.local/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not-json",
    })
  );
  assert.equal(badJsonRes.status, 400);

  const bigRes = await worker.fetch(
    new Request("https://starter.local/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ html: "x".repeat(210_000) }),
    })
  );
  assert.equal(bigRes.status, 413);
});

test("Method and path guards return 405 and 404", async () => {
  const wrongMethod = await worker.fetch(new Request("https://starter.local/check", { method: "GET" }));
  assert.equal(wrongMethod.status, 405);

  const notFound = await worker.fetch(new Request("https://starter.local/missing"));
  assert.equal(notFound.status, 404);
});

test("Worker makes zero outbound network fetch calls (static + runtime)", async () => {
  const withoutComments = WORKER_SOURCE
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  // Strip the rendered browser <script> block so we verify server-side code separately.
  const withoutInlineScript = withoutComments.replace(/<script>[\s\S]*?<\/script>/g, "");
  const serverFetchMatches = withoutInlineScript.match(/\bfetch\s*\(/g) || [];
  assert.equal(serverFetchMatches.length, 1, `Expected only Worker fetch handler, found: ${serverFetchMatches.join(", ")}`);
  assert.doesNotMatch(withoutInlineScript, /\bawait\s+fetch\s*\(/);
  assert.doesNotMatch(withoutComments, /new\s+WebSocket\b/);
  assert.doesNotMatch(withoutComments, /XMLHttpRequest/);

  // Inline client-side script may only POST to same-origin "/check".
  const scriptMatch = WORKER_SOURCE.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "Expected inline form script");
  const clientFetchArgs = [...scriptMatch[1].matchAll(/\bfetch\s*\(\s*([^,)]+)/g)].map((m) => m[1].trim());
  assert.deepEqual(clientFetchArgs, ['"/check"']);

  // Runtime guard: globalThis.fetch must never be invoked while handling requests.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("Outbound fetch is forbidden in this Worker");
  };
  try {
    const r1 = await worker.fetch(new Request("https://starter.local/"));
    assert.equal(r1.status, 200);
    const r2 = await worker.fetch(new Request("https://starter.local/health"));
    assert.equal(r2.status, 200);
    const r3 = await worker.fetch(
      new Request("https://starter.local/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ html: "<html><head><title>Safe Check Example Title</title></head><body><h1>Hi</h1></body></html>" }),
      })
    );
    assert.equal(r3.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
