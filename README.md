# Cloudflare SEO & GEO Preflight Starter

A minimal, zero-dependency MIT Cloudflare Worker starter template that checks **user-pasted** HTML, `robots.txt`, and `llms.txt` text for common technical SEO and GEO metadata issues.

> **Independent MIT template:** This project is not affiliated with, sponsored by, or endorsed by Cloudflare.

## Why local text only?

This Worker deliberately makes **zero outbound network requests**. It never fetches URLs, crawls external domains, or acts as a proxy. You paste or `POST` your own built text and receive a deterministic JSON preflight report.

## What it checks

- **HTML technical SEO:** `<title>`, `<meta name="description">`, `<meta name="robots">` (`noindex` warning), absolute `https://` `<link rel="canonical">`, single `<h1>`, Open Graph (`og:title`, `og:description`, `og:image`), `twitter:card`, and `application/ld+json` syntax (`@context`, `@type`).
- **`robots.txt` AI crawler policy:** `Sitemap:` HTTPS/host check plus rule evaluation for `*`, `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, and `CCBot`.
- **`llms.txt` structure:** `# Title` heading, `> Summary` blockquote, absolute `https://` Markdown links, optional host consistency, and duplicate URL detection.

## Endpoints

| Route | Method | Description |
| --- | --- | --- |
| `/` | `GET` | Self-contained HTML form (no external scripts or CDNs) |
| `/check` | `POST` | Audits JSON or form-encoded `{ html, robotsTxt, llmsTxt, expectedHost }` |
| `/health` | `GET` | Returns `{ "ok": true, "mode": "local-text-only", "externalFetch": false }` |

## Quickstart

Zero dependencies to install (`node >= 18`):

```bash
npm run check
npm test
```

Run locally or deploy to your own Cloudflare account with Wrangler:

```bash
npx wrangler dev
npx wrangler deploy
```

No secrets, KV namespaces, D1 databases, or R2 buckets are required.

## Example `POST /check` request

```bash
curl -sS -X POST http://127.0.0.1:8787/check \
  -H "content-type: application/json" \
  -d '{
    "expectedHost": "example.com",
    "html": "<!doctype html><html><head><title>Example Static Documentation Reference</title><meta name=\"description\" content=\"Static documentation covering deployment checklists, configuration guides, and release notes.\"><link rel=\"canonical\" href=\"https://example.com/docs\"></head><body><h1>Docs</h1></body></html>",
    "robotsTxt": "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml",
    "llmsTxt": "# Example\n> Static docs.\n- [Docs](https://example.com/docs)"
  }'
```

## Honest scope and boundaries

- Static text parsing only — does not execute JavaScript or run a headless browser.
- Makes zero outbound requests and rejects oversized payloads (`413`) and empty inputs (`400`).
- Does not edit repositories or live sites automatically.
- Does not guarantee search engine rankings, indexing, traffic, or AI citations.

## Optional: CI/CD reversible diff workflow (AgentSEO Guard)

If you want a Remote MCP server that wraps HTML SEO checks into reviewable, byte-exact revertible Git unified diffs for CI/CD pull requests, see **AgentSEO Guard**:

- Free hosted MCP endpoint & live demo: https://agentseo-guard.applecore-mcp.workers.dev/
- Optional self-host kit (13-file `.zip`, one-time purchase): `$29` Solo / `$79` Agency — no subscription, and no ranking or traffic guarantees.

## License

[MIT](./LICENSE) © 2026 Cloudflare SEO & GEO Starter Contributors
