# Changelog

## 1.1.1 (2026-12-19)

### Changed

- **Requires Node.js 20.19 or newer.** Node 18 is end-of-life, and the updated dependencies below need Node 20.
- Updated runtime dependencies: cheerio 1.2, globby 16, yargs 18, chalk 5.6 and fs-extra 11.4. This removes the high-severity advisories in undici and picomatch.

### Development

- ESLint 10 with a flat config (`eslint.config.js`), replacing `.eslintrc.cjs` and `.eslintignore`.
- Vitest 4, execa 9.6 and Prettier 3.10.
- The Next.js end-to-end fixture now uses Next.js 16 and React 19.
- Rethrown errors keep the original error as `cause`.

### Known issues

- cheerio still depends on css-what 6, which has moderate advisories about parsing crafted CSS selectors. LangshakeIt only uses fixed selectors from its own code, so it is not exposed. The fix arrives when cheerio moves to css-what 8.1.

## 1.1.0 (2026-12-19)

Faster, easier to run, and easier for AI tools to discover. Module files, the `modules` list and the Merkle root are unchanged, so existing LangShake clients keep working.

### Added

- **llms.txt** generated at the web root, listing every indexable page, the `llm.json` index and each page's JSON-LD module. A hand-written llms.txt is never overwritten without `--force`. Disable with `--no-llms-txt`.
- **Where to learn more**: llms.txt links to the LangShake protocol, the whitepaper, LangshakeIt and Shakeproof.
- **`verify` command** checks module checksums, the Merkle root and missing files, and reports whether outputs are stale compared with the build. `--strict` fails on stale files, for CI.
- **`--json` report** on every command, for scripts and AI agents.
- **Programmatic API**: `import { generate, verify } from 'langshakeit'`. Previously `main` pointed to a missing file.
- **Additive `llm.json` fields**: `pages` maps page URLs to modules, `discovery.llms_txt` links llms.txt, and `generator` names the tool and version, with links to the CLI and the protocol site.
- Options `--exclude`, `--context`, `--config`, `--concurrency`, `--quiet`, `--no-prune`, and short aliases such as `-i`, `-o`, `-u`, `-n`, `-f`.
- Offline test suite covering the pipeline, CLI, config precedence, pruning and verification. The Next.js build test is now opt-in with `npm run test:e2e`.

### Changed

- **About 7x faster on large sites.** Each page is parsed once instead of up to three times, in parallel, with htmlparser2 instead of parse5. A 1,000-page site went from 13.5 s to 1.9 s.
- Change detection reads the checksum in the existing module file. `.langshake-cache.json` is no longer created or needed.
- `lastVerified` only changes when the Merkle root changes, so unchanged sites produce no diff.
- Site metadata now prefers the home page.
- Module names fall back to the file path when a page has no same-origin URL, instead of the bare file name, which collided for `index.html` files.
- A missing input directory exits with code `1` and a hint, instead of silently succeeding.
- Unknown options are rejected with exit code `2`.
- Removed the `xml2js` dependency and the unused `zod` dev dependency.
- License field set to MIT, matching the README.

### Fixed

- Values in `langshake.config.json` were overridden by the CLI's built-in defaults, so `input`, `out`, `llm` and `base-url` from the file were ignored.
- The config file was rewritten on every run, including runtime flags such as `dry-run`. Those flags are now ignored when read from the file.
- `--force` counted files as written without rewriting them.
- `Sitemap:` lines in robots.txt were parsed incorrectly, so base URL detection from robots.txt never worked.
- Auto-detection overrode an explicit `base-url`. An explicit `--base-url` now always wins, including localhost for local testing; a localhost placeholder left in the config file still falls back to detection.
- Modules for deleted pages stayed in the output and in `llm.json`. They are now pruned.
- `404`, `_not-found` and `noindex` pages produced modules.
- Duplicate module names silently overwrote each other.

## 1.0.0

- Initial release: per-page JSON-LD modules with checksums, `.well-known/llm.json` with a Merkle root, optional `llm_context.json`, and base URL detection.
