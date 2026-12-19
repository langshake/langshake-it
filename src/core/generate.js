import fs from 'fs-extra';
import path from 'path';
import { scanPages } from './scanPages.js';
import { parseHtmlFile } from './generateSchema.js';
import { writeJsonLD } from './writeJsonLD.js';
import { buildLLMIndex, loadLLMContext } from './buildLLMIndex.js';
import { pickSiteMetadata } from './extractSiteMetadata.js';
import { detectBaseUrl } from './baseUrl.js';
import { renderLlmsTxt, writeLlmsTxt } from './llmsTxt.js';
import { GENERATOR, isPlaceholderUrl, resolveOptions } from './config.js';

/**
 * Run `fn` over `items` with at most `limit` in flight. Keeps input order.
 */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

const toPosix = (p) => p.split(path.sep).join('/');

/** Web root that `.well-known/llm.json` is served from. */
function webRootFor(llmPath) {
  const dir = path.dirname(llmPath);
  return path.basename(dir) === '.well-known' ? path.dirname(dir) : dir;
}

/** Public URL path of a file inside the web root ("langshake", ".well-known/llm.json"). */
function publicPath(webRoot, target, fallback) {
  const rel = toPosix(path.relative(webRoot, target));
  return !rel || rel.startsWith('..') || path.isAbsolute(rel) ? fallback : rel;
}

/** Route for a built HTML file: "index.html" -> "/", "blog/a/index.html" -> "/blog/a/", "about.html" -> "/about". */
export function routeFromFile(relFile) {
  const rel = toPosix(relFile);
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'index.html'.length)}`;
  return `/${rel.replace(/\.html$/, '')}`;
}

/** Module name for a URL path: "/" -> "index", "/blog/post/" -> "blog.post". */
export function slugFromPathname(pathname) {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Reason: keep the raw path when it is not valid percent-encoding.
  }
  const slug = decoded
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.html$/, '')
    .replace(/\//g, '.')
    .replace(/[^\w.-]+/g, '-');
  return slug || 'index';
}

function sameOriginUrl(candidate, origin) {
  if (typeof candidate !== 'string' || !/^https?:\/\//i.test(candidate)) return null;
  try {
    const u = new URL(candidate);
    if (origin && u.origin !== origin) return null;
    return u;
  } catch {
    return null;
  }
}

function firstString(...values) {
  return values.find((v) => typeof v === 'string' && v.trim()) || null;
}

/** Drop values that are clearly a rendering bug, such as "[object Object]". */
function usableText(value) {
  return typeof value === 'string' && !/^\[object \w+\]$/.test(value.trim()) ? value : null;
}

/**
 * Generate LangShake modules, `.well-known/llm.json` and `llms.txt` from a built site.
 *
 * @param {object} [explicit] - Options (input, out, llm, baseUrl, llmsTxt, context, exclude,
 *   prune, concurrency, force, dryRun, cwd). Missing options fall back to
 *   langshake.config.json, then defaults.
 * @param {object} [fileConfig] - Raw config file contents (the CLI passes this in).
 * @returns {Promise<object>} Report describing what was (or would be) written.
 */
export async function generate(explicit = {}, fileConfig = {}) {
  const started = Date.now();
  const cwd = explicit.cwd || process.cwd();
  const options = resolveOptions(fileConfig, explicit);
  const abs = (p) => path.resolve(cwd, p);
  const inputDir = abs(options.input);
  const outDir = abs(options.out);
  const llmPath = abs(options.llm);
  const llmsTxtPath = options.llmsTxt ? abs(options.llmsTxt) : null;
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);

  const report = {
    ok: true,
    dryRun,
    input: inputDir,
    baseUrl: null,
    baseUrlSource: null,
    site: null,
    pagesScanned: 0,
    modules: [],
    written: [],
    unchanged: [],
    skipped: [],
    pruned: [],
    errors: [],
    llm: { file: llmPath, url: null, written: false, merkleRoot: null },
    llmsTxt: llmsTxtPath ? { file: llmsTxtPath, url: null, written: false } : null,
    durationMs: 0,
  };

  if (!(await fs.pathExists(inputDir))) {
    report.ok = false;
    report.errors.push({ file: inputDir, message: `Input directory not found. Build your site first, or pass --input <dir> (or --build "npm run build").` });
    report.durationMs = Date.now() - started;
    return report;
  }

  // 1. Scan and parse every page exactly once, in parallel.
  const files = await scanPages(inputDir, { exclude: options.exclude });
  report.pagesScanned = files.length;
  const parsed = await mapLimit(files, options.concurrency, async (file) => {
    const rel = toPosix(path.relative(inputDir, file));
    const page = await parseHtmlFile(file);
    if (!page) {
      report.errors.push({ file: rel, message: 'Could not read file' });
      return null;
    }
    return { ...page, file: rel, isHome: rel === 'index.html' };
  });
  const pages = parsed.filter(Boolean);

  // 2. Base URL: an explicit option always wins (even localhost, for local testing).
  // A config-file value wins unless it is only a localhost placeholder, which
  // older versions saved automatically; then detection, then the placeholder.
  const homePage = pages.find((p) => p.isHome) || null;
  const toOrigin = (url) => {
    try {
      return new URL(url).origin;
    } catch {
      throw new Error(`Invalid base URL "${url}". Use a full URL such as https://example.com`);
    }
  };
  if (explicit.baseUrl) {
    report.baseUrl = toOrigin(explicit.baseUrl);
    report.baseUrlSource = 'option';
  } else if (options.baseUrl && !isPlaceholderUrl(options.baseUrl)) {
    report.baseUrl = toOrigin(options.baseUrl);
    report.baseUrlSource = 'config';
  } else {
    const detected = await detectBaseUrl(inputDir, homePage);
    report.baseUrl = detected?.url || (options.baseUrl ? toOrigin(options.baseUrl) : 'http://localhost');
    report.baseUrlSource = detected?.source || 'default';
  }
  const origin = isPlaceholderUrl(report.baseUrl) ? null : report.baseUrl;
  const base = report.baseUrl.replace(/\/$/, '');
  const webRoot = webRootFor(llmPath);
  const modulePrefix = publicPath(webRoot, outDir, 'langshake');
  report.llm.url = `${base}/${publicPath(webRoot, llmPath, '.well-known/llm.json')}`;
  if (report.llmsTxt) report.llmsTxt.url = `${base}/${publicPath(webRoot, llmsTxtPath, 'llms.txt')}`;

  // 3. Decide slugs and page URLs; skip noindex pages and duplicates.
  const bySlug = new Map();
  const indexable = [];
  for (const page of pages) {
    if (page.noindex) {
      report.skipped.push({ file: page.file, reason: 'noindex' });
      continue;
    }
    const route = routeFromFile(page.file);
    const schemaUrl = sameOriginUrl(page.schemas[0]?.url, origin);
    const canonicalUrl = sameOriginUrl(page.canonical, origin);
    const slugSource = schemaUrl || canonicalUrl;
    const slug = slugFromPathname(slugSource ? slugSource.pathname : route);
    const url = canonicalUrl?.href || schemaUrl?.href || `${base}${route}`;
    const first = page.schemas[0] || {};
    const entry = {
      ...page,
      slug,
      url,
      // Reason: <title> and meta description are written as page summaries; schema
      // descriptions are often full intros. Fall back to JSON-LD when they are missing.
      title: firstString(page.title, first.headline, first.name),
      summary: firstString(usableText(page.description), first.description),
      type: Array.isArray(first['@type']) ? first['@type'].join(',') : first['@type'] || null,
    };
    indexable.push(entry);
    if (page.schemas.length === 0) {
      report.skipped.push({ file: page.file, reason: 'no JSON-LD' });
      continue;
    }
    if (bySlug.has(slug)) {
      report.skipped.push({ file: page.file, reason: `duplicate of ${bySlug.get(slug).file} (module ${slug}.json)` });
      continue;
    }
    bySlug.set(slug, entry);
  }

  // 4. Write modules (only when their checksum changed).
  const moduleEntries = [...bySlug.values()];
  await mapLimit(moduleEntries, options.concurrency, async (entry) => {
    try {
      const result = await writeJsonLD(outDir, entry.slug, entry.schemas, undefined, { force, dryRun });
      entry.hash = result.hash;
      entry.moduleUrl = `${base}/${modulePrefix}/${entry.slug}.json`;
      (result.written ? report.written : report.unchanged).push(`${entry.slug}.json`);
    } catch (err) {
      report.errors.push({ file: entry.file, message: err.message });
    }
  });
  const ok = moduleEntries.filter((e) => e.hash);
  report.modules = ok
    .map((e) => ({ slug: e.slug, url: e.moduleUrl, page: e.url, file: e.file, type: e.type, checksum: e.hash }))
    .sort((a, b) => a.url.localeCompare(b.url));
  report.written.sort();
  report.unchanged.sort();

  // 5. Remove modules left behind by pages that no longer exist.
  if (options.prune && (await fs.pathExists(outDir))) {
    const keep = new Set(ok.map((e) => `${e.slug}.json`));
    for (const name of (await fs.readdir(outDir)).sort()) {
      if (!name.endsWith('.json') || keep.has(name)) continue;
      const file = path.join(outDir, name);
      const data = await fs.readJson(file).catch(() => null);
      const isModule = Array.isArray(data) && typeof data[data.length - 1]?.checksum === 'string';
      if (!isModule) continue;
      if (!dryRun) await fs.remove(file);
      report.pruned.push(name);
    }
  }

  // 6. Site metadata, context, llm.json.
  report.site = pickSiteMetadata(pages);
  const llmContext = options.context ? await loadLLMContext(abs(options.context)) : null;
  try {
    const { written, changed, index } = await buildLLMIndex(
      llmPath,
      ok.map((e) => ({ path: e.moduleUrl, hash: e.hash })),
      report.site,
      llmContext,
      {
        pages: ok.map((e) => ({ url: e.url, module: e.moduleUrl, title: e.title, type: e.type })),
        discovery: report.llmsTxt ? { llms_txt: report.llmsTxt.url } : undefined,
        generator: GENERATOR,
      },
      { dryRun },
    );
    report.llm.written = dryRun ? changed : written;
    report.llm.merkleRoot = index.verification.merkleRoot;
  } catch (err) {
    report.errors.push({ file: llmPath, message: err.message });
  }

  // 7. llms.txt for agents that look for it.
  if (report.llmsTxt) {
    try {
      const content = renderLlmsTxt({
        site: report.site,
        baseUrl: base,
        llmUrl: report.llm.url,
        llmContext,
        pages: indexable.map((e) => ({
          url: e.url,
          module: bySlug.get(e.slug) === e && e.moduleUrl ? e.moduleUrl : null,
          title: e.title,
          description: e.summary,
          isHome: e.isHome,
        })),
      });
      const result = await writeLlmsTxt(llmsTxtPath, content, { force, dryRun });
      report.llmsTxt.written = result.written;
      if (result.skipped) report.llmsTxt.skipped = result.skipped;
    } catch (err) {
      report.errors.push({ file: llmsTxtPath, message: `Failed to write llms.txt: ${err.message}` });
    }
  }

  report.ok = report.errors.length === 0;
  report.durationMs = Date.now() - started;
  return report;
}
