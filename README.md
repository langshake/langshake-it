# LangshakeIt

**Make any static site readable and verifiable for AI agents, in one command.**

LangshakeIt reads your built HTML, extracts the Schema.org JSON-LD you already publish, and writes:

| Output | What it is for |
| --- | --- |
| `public/langshake/<page>.json` | One **LangShake module** per page: the page's JSON-LD plus a SHA-256 checksum |
| `public/.well-known/llm.json` | The **index**: every module URL, site metadata, a Merkle root over all checksums, and a page-to-module map |
| `public/llms.txt` | An [llms.txt](https://llmstxt.org) file so agents and AI tools that look for it find your pages and your verifiable data |

It works with any framework that outputs HTML (Next.js static export, Astro, Hugo, Eleventy, Gatsby, Vite, plain HTML). Nothing in your source code changes.

```bash
npm run build && langshakeit
```

```
langshakeit 1.1.1  https://example.com (robots.txt)
10 modules, 2 written, 8 unchanged in 150 ms
  public/.well-known/llm.json updated, public/llms.txt updated
```

## Install

LangshakeIt needs Node.js 20.19 or newer.

```bash
git clone https://github.com/langshake/langshake-it
cd langshake-it
npm install
npm link        # makes `langshakeit` available everywhere
```

To update an existing install, pull and reinstall. `npm link` keeps pointing at the clone, so every project that uses it picks up the new version.

```bash
cd langshake-it && git pull && npm install
```

## Quick start

```bash
# 1. Optional: write langshake.config.json and llm_context.json
langshakeit init --base-url https://example.com

# 2. Build your site
npm run build

# 3. Generate modules, llm.json and llms.txt
langshakeit
```

No configuration is required. Without a config file LangshakeIt reads `out/`, writes to `public/`, and detects your public URL from `robots.txt`, `sitemap.xml`, the home page canonical link, or its JSON-LD, in that order.

### Run it on every build

```json
{
  "scripts": {
    "build": "next build",
    "postbuild": "langshakeit"
  }
}
```

Generated files go into `public/`, so commit them, or run LangshakeIt before the build step that copies `public/` into your deploy folder.

### Check it in CI

```bash
langshakeit verify --strict
```

`verify` checks that every module listed in `llm.json` exists, that each checksum matches its content, and that the Merkle root matches. With `--strict` it also fails when the files are out of date with the current build output.

## Commands

| Command | What it does |
| --- | --- |
| `langshakeit` (or `langshakeit generate`) | Generate modules, `llm.json` and `llms.txt` |
| `langshakeit verify [--strict]` | Verify checksums and the Merkle root, and report stale files |
| `langshakeit init` | Write `langshake.config.json` and a starter `llm_context.json` |

## Options

| Option | Description | Default |
| --- | --- | --- |
| `-i, --input` | Build output directory to scan for HTML | `out` |
| `-o, --out` | Directory for per-page modules | `public/langshake` |
| `--llm` | Path of the index | `public/.well-known/llm.json` |
| `-u, --base-url` | Public site URL | auto-detected |
| `--llms-txt` | Path of the generated llms.txt. `--no-llms-txt` skips it | `<web root>/llms.txt` |
| `--context` | Optional context file merged into `llm.json` | `llm_context.json` |
| `--exclude` | Extra glob patterns to skip, relative to `--input` | none |
| `-b, --build` | Command to run before extracting, e.g. `"npm run build"` | none |
| `-f, --force` | Rewrite every file, and replace a hand-written `llms.txt` | `false` |
| `-n, --dry-run` | Show what would change without writing | `false` |
| `--no-prune` | Keep modules for pages that no longer exist | prune on |
| `--concurrency` | Pages parsed in parallel | `16` |
| `--json` | Print a machine-readable report on stdout | `false` |
| `-q, --quiet` | Only print errors | `false` |
| `-v, --verbose` | List every file | `false` |
| `-c, --config` | Config file | `langshake.config.json` |

Exit codes are `0` for success, `1` for errors or failed verification, and `2` for invalid usage.

## Configuration

`langshake.config.json` is optional. Command-line flags override it, and it overrides the defaults. LangshakeIt never rewrites it during a normal run; only `init` writes it.

```json
{
  "input": "out",
  "out": "public/langshake",
  "llm": "public/.well-known/llm.json",
  "base-url": "https://example.com",
  "llms-txt": "public/llms.txt",
  "exclude": ["drafts/**"]
}
```

Set `"llms-txt": false` to turn off llms.txt. Runtime flags such as `force`, `dry-run` and `verbose` are ignored in the config file, because older versions saved them there by accident.

## What gets published

### Per-page modules

Each module is an array of the page's JSON-LD objects, unchanged, followed by one checksum object.

```json
[
  { "@context": "https://schema.org", "@type": "AboutPage", "name": "About" },
  { "@context": "https://schema.org", "@type": "Person", "name": "Ada Example" },
  { "checksum": "d331a28b4568528974860d703cde8b1dac5275e82449ece217c51e4b6882eee4" }
]
```

To verify a module, remove the last element, compute SHA-256 over the remaining array serialized with sorted keys, and compare. The reference implementation is `calculateModuleChecksum` in `src/utils/merkle.js`.

Module names come from the page URL: `/` becomes `index.json`, and `/blog/my-post/` becomes `blog.my-post.json`.

### The index: `.well-known/llm.json`

```json
{
  "version": "1.0",
  "site": { "name": "Example", "description": "…", "language": "en" },
  "modules": ["https://example.com/langshake/about.json", "https://example.com/langshake/index.json"],
  "pages": [
    { "url": "https://example.com/about/", "module": "https://example.com/langshake/about.json", "title": "About", "type": "AboutPage" }
  ],
  "llm_context": { "summary": "…" },
  "discovery": { "llms_txt": "https://example.com/llms.txt" },
  "verification": { "strategy": "merkle", "merkleRoot": "…", "lastVerified": "2026-12-19" },
  "generator": { "name": "langshakeit", "version": "1.1.0", "url": "https://github.com/langshake/langshake-it", "protocol": "https://langshake.github.io/" }
}
```

`version`, `site`, `modules` and `verification` are the LangShake 1.0 protocol and are unchanged. `pages`, `discovery` and `generator` are additive hints, so existing clients such as Shakeproof keep working. `modules` is sorted by URL, and the Merkle root is computed over the module checksums in that order. `lastVerified` only changes when the Merkle root changes, so rebuilding an unchanged site produces no diff.

### llms.txt

The generated `llms.txt` lists every indexable page with its title and description, points to `llm.json`, and links each page's JSON-LD module in its Optional section. It ends its structured-data section with short links to the LangShake protocol, this CLI and Shakeproof, so people and agents who find the files know where they come from. If you already have a hand-written `llms.txt`, LangshakeIt leaves it alone and warns you. Use `--force` to replace it, or `--llms-txt` to write somewhere else.

### What is skipped

- Pages with `<meta name="robots" content="noindex">`.
- Error and framework pages: `404.html`, `500.html`, `_not-found`, `_next/`.
- Pages without JSON-LD. They still appear in `llms.txt`, but get no module.
- A second page that maps to an existing module name.
- Anything matching `--exclude`.

Modules for pages that no longer exist are deleted, unless you pass `--no-prune`. Only files that look like LangShake modules are ever removed.

## Optional LLM context

Copy `llm_context.example.json` to `llm_context.json`, or run `langshakeit init`, and describe your site. The content is embedded in `llm.json` as `llm_context`, and its summary is used in `llms.txt`.

```json
{
  "summary": "What this site is and who it is for.",
  "principles": ["Accuracy: structured data is regenerated on every build."],
  "usage_notes": ["Use /.well-known/llm.json to discover and verify every module."]
}
```

Context fields are not covered by checksums. Clients should treat them as descriptive, not as facts.

## Help AI tools find it

- **llms.txt** is generated by default at the web root.
- **Link the index from your pages**, so crawlers that read HTML find it:

  ```html
  <link rel="alternate" type="application/json" href="/.well-known/llm.json" title="LangShake index">
  ```

- **Keep publishing JSON-LD in your pages.** LangShake mirrors it rather than replacing it, so search engines see the same data.

## For scripts and AI agents

Every command accepts `--json` and prints a single JSON report on stdout, with exit codes you can rely on.

```bash
langshakeit --json | jq '.modules[] | {slug, page, checksum}'
langshakeit verify --json | jq '.ok, .stale'
```

You can also use the API directly:

```js
import { generate, verify } from 'langshakeit';

const report = await generate({ input: 'dist', baseUrl: 'https://example.com' });
console.log(report.written, report.llm.merkleRoot);

const check = await verify({ input: 'dist' });
if (!check.ok || check.stale?.length) process.exit(1);
```

`generate` returns `ok`, `baseUrl`, `site`, `modules`, `written`, `unchanged`, `skipped`, `pruned`, `errors`, `llm`, `llmsTxt` and `durationMs`. Lower-level helpers such as `parseHtml`, `buildModule`, `createLLMIndex`, `renderLlmsTxt` and `calculateMerkleRoot` are exported from `src/index.js`.

## Performance

Each page is parsed once, with up to 16 pages in parallel, using a fast HTML parser. Files are only rewritten when their checksum changes, and that check reads the existing file, so no separate cache file is needed.

| Synthetic site, 1,000 pages | 1.0.0 | 1.1.0 |
| --- | --- | --- |
| First run | 13.5 s | 1.9 s |
| No changes | 13.3 s | 1.8 s |

## Project layout

```
src/
  cli/index.js              CLI (yargs)
  index.js                  Programmatic API
  core/
    generate.js             Pipeline: scan, parse, write, prune, index, llms.txt
    verify.js               Checksum, Merkle and staleness checks
    config.js               Options, defaults and the config file
    scanPages.js            Finds built HTML pages
    generateSchema.js       Parses HTML once: JSON-LD, title, canonical, robots
    writeJsonLD.js          Writes modules when their checksum changes
    buildLLMIndex.js        Builds .well-known/llm.json
    llmsTxt.js              Renders llms.txt
    baseUrl.js              Detects the public URL
    extractSiteMetadata.js  Site name, description and language
    cache.js                Legacy cache helpers, unused by the CLI
  utils/merkle.js           Checksums and Merkle root
tests/                      Vitest unit, pipeline and CLI tests
```

## Development

```bash
npm test            # unit, pipeline and CLI tests (offline, a few seconds)
npm run test:e2e    # also builds a real Next.js fixture (needs network)
npm run lint
```

## Upgrading from 1.0

- Module files, `modules` and the Merkle root are byte-for-byte the same, so nothing changes for clients.
- `langshake.config.json` values are now honoured. In 1.0, the built-in defaults silently overrode them.
- The config file is no longer rewritten on every run, and `.langshake-cache.json` is no longer used. You can delete it.
- An explicit `base-url` now wins over auto-detection.
- `--force` now really rewrites files.
- Stale modules are pruned, and `404` and `noindex` pages are skipped.
- `llms.txt` is new. Pass `--no-llms-txt` if you do not want it.

See [CHANGELOG.md](CHANGELOG.md) for details.

## The LangShake protocol

LangShake is a small standard for machine-readable web content. Sites publish their Schema.org data as checksummed modules, plus a `.well-known/llm.json` index with a Merkle root. AI agents can then fetch structured data directly instead of parsing HTML, and verify it has not been altered. Read the [whitepaper](https://github.com/langshake/langshake.github.io/blob/master/whitepaper.md).

## Companion tool: Shakeproof

[Shakeproof](https://github.com/langshake/shake-proof) checks a live site the way a LangShake client would. It fetches `llm.json` and every module, verifies checksums and the Merkle root, compares the modules with Schema.org data extracted from the HTML, and benchmarks speed and accuracy.

> Use **LangshakeIt** to publish trusted structured data. Use **Shakeproof** to prove it.

## Contributing

LangShake is open source (MIT) and community-driven. Web developers, toolmakers and crawler authors are welcome. See [github.com/langshake](https://github.com/langshake).

## License

MIT
