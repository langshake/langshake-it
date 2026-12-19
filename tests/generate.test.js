import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { generate, routeFromFile, slugFromPathname } from '../src/core/generate.js';
import { verify } from '../src/core/verify.js';
import { calculateMerkleRoot, calculateModuleChecksum } from '../src/utils/merkle.js';
import { LLMS_TXT_MARKER } from '../src/core/llmsTxt.js';

const FIXTURE = path.join(__dirname, 'fixtures/static-site');

let cwd;
const outDir = () => path.join(cwd, 'public/langshake');
const llmPath = () => path.join(cwd, 'public/.well-known/llm.json');
const llmsPath = () => path.join(cwd, 'public/llms.txt');
const run = (opts = {}) => generate({ cwd, ...opts });

beforeEach(async () => {
  cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'langshake-generate-'));
  await fs.copy(FIXTURE, path.join(cwd, 'out'));
});
afterEach(async () => {
  await fs.remove(cwd);
});

describe('route and slug helpers', () => {
  it('maps built files to routes', () => {
    expect(routeFromFile('index.html')).toBe('/');
    expect(routeFromFile('blog/a/index.html')).toBe('/blog/a/');
    expect(routeFromFile('about.html')).toBe('/about');
  });
  it('maps paths to module names', () => {
    expect(slugFromPathname('/')).toBe('index');
    expect(slugFromPathname('/blog/my-post/')).toBe('blog.my-post');
    expect(slugFromPathname('/docs/intro.html')).toBe('docs.intro');
    expect(slugFromPathname('/our%20team/')).toBe('our-team');
  });
});

describe('generate', () => {
  it('writes one module per indexable page with JSON-LD', async () => {
    const report = await run();
    expect(report.ok).toBe(true);
    expect(report.baseUrl).toBe('https://example.com');
    expect(report.baseUrlSource).toBe('robots.txt');
    expect(report.written).toEqual(['about.json', 'blog.hello-world.json', 'index.json']);
    const skipped = Object.fromEntries(report.skipped.map((s) => [s.file, s.reason]));
    expect(skipped['drafts/index.html']).toBe('noindex');
    expect(skipped['contact.html']).toBe('no JSON-LD');
    expect(await fs.pathExists(path.join(outDir(), '404.json'))).toBe(false);

    const about = await fs.readJson(path.join(outDir(), 'about.json'));
    expect(about).toHaveLength(3);
    expect(about[1]['@type']).toBe('Person');
    expect(about[2].checksum).toBe(calculateModuleChecksum(about.slice(0, -1)));
  });

  it('writes a protocol-compatible llm.json with additive hints', async () => {
    await run();
    const index = await fs.readJson(llmPath());
    expect(index.version).toBe('1.0');
    expect(index.site).toEqual({ name: 'Example Site', description: 'A fixture site for LangshakeIt tests.', language: 'en' });
    expect(index.modules).toEqual([
      'https://example.com/langshake/about.json',
      'https://example.com/langshake/blog.hello-world.json',
      'https://example.com/langshake/index.json',
    ]);
    const checksums = [];
    for (const url of index.modules) {
      const data = await fs.readJson(path.join(outDir(), path.basename(url)));
      checksums.push(data[data.length - 1].checksum);
    }
    expect(index.verification.merkleRoot).toBe(calculateMerkleRoot(checksums));
    expect(index.pages.find((p) => p.module.endsWith('/about.json')).url).toBe('https://example.com/about/');
    expect(index.discovery.llms_txt).toBe('https://example.com/llms.txt');
    expect(index.generator.name).toBe('langshakeit');
    expect(index.generator.url).toBe('https://github.com/langshake/langshake-it');
    expect(index.generator.protocol).toBe('https://langshake.github.io/');
  });

  it('writes llms.txt listing pages and modules', async () => {
    await run();
    const txt = await fs.readFile(llmsPath(), 'utf-8');
    expect(txt.startsWith('# Example Site\n\n> A fixture site for LangshakeIt tests.')).toBe(true);
    expect(txt).toContain('- [Hello \\[World\\] | Example Site](https://example.com/blog/hello-world/): The first post.');
    expect(txt).toContain('- [Contact | Example Site](https://example.com/contact): How to reach us.');
    expect(txt).toContain('(https://example.com/langshake/index.json)');
    expect(txt).not.toContain('drafts');
    expect(txt).toContain(LLMS_TXT_MARKER);
    expect(txt).toContain('- [About LangShake](https://langshake.github.io/)');
    expect(txt).toContain('(https://github.com/langshake/langshake-it)');
  });

  it('honours an explicit localhost base URL, for local testing', async () => {
    const report = await run({ baseUrl: 'http://127.0.0.1:8080' });
    expect(report.baseUrl).toBe('http://127.0.0.1:8080');
    expect(report.baseUrlSource).toBe('option');
    expect((await fs.readJson(llmPath())).modules[0]).toBe('http://127.0.0.1:8080/langshake/about.json');
  });

  it('falls back to detection when the config file only has a localhost placeholder', async () => {
    const report = await generate({ cwd }, { 'base-url': 'http://localhost' });
    expect(report.baseUrl).toBe('https://example.com');
  });

  it('never overwrites a hand-written llms.txt unless forced', async () => {
    await fs.outputFile(llmsPath(), '# Mine\n');
    const report = await run();
    expect(report.llmsTxt.written).toBe(false);
    expect(report.llmsTxt.skipped).toMatch(/not generated by langshakeit/);
    expect(await fs.readFile(llmsPath(), 'utf-8')).toBe('# Mine\n');
    await run({ force: true });
    expect(await fs.readFile(llmsPath(), 'utf-8')).toContain(LLMS_TXT_MARKER);
  });

  it('is idempotent: a second run writes nothing', async () => {
    await run();
    const before = await fs.readFile(llmPath(), 'utf-8');
    const report = await run();
    expect(report.written).toEqual([]);
    expect(report.unchanged).toHaveLength(3);
    expect(report.llm.written).toBe(false);
    expect(report.llmsTxt.written).toBe(false);
    expect(await fs.readFile(llmPath(), 'utf-8')).toBe(before);
  });

  it('keeps lastVerified when the Merkle root is unchanged', async () => {
    await run();
    const index = await fs.readJson(llmPath());
    index.verification.lastVerified = '2000-01-01';
    await fs.writeJson(llmPath(), index);
    await run();
    expect((await fs.readJson(llmPath())).verification.lastVerified).toBe('2000-01-01');
  });

  it('--force rewrites every module', async () => {
    await run();
    const report = await run({ force: true });
    expect(report.written).toHaveLength(3);
  });

  it('prunes modules for deleted pages, but never other JSON files', async () => {
    await run();
    await fs.writeJson(path.join(outDir(), 'notes.json'), { keep: true });
    await fs.remove(path.join(cwd, 'out/about'));
    const report = await run();
    expect(report.pruned).toEqual(['about.json']);
    expect(await fs.pathExists(path.join(outDir(), 'about.json'))).toBe(false);
    expect(await fs.pathExists(path.join(outDir(), 'notes.json'))).toBe(true);
    expect((await fs.readJson(llmPath())).modules).not.toContain('https://example.com/langshake/about.json');
  });

  it('dry run reports changes without touching the disk', async () => {
    const report = await run({ dryRun: true });
    expect(report.written).toHaveLength(3);
    expect(report.llm.written).toBe(true);
    expect(await fs.pathExists(path.join(cwd, 'public'))).toBe(false);
  });

  it('explicit base URL wins over detection; config file is honoured', async () => {
    const report = await generate({ cwd }, { 'base-url': 'https://www.example.net/', 'llms-txt': false });
    expect(report.baseUrl).toBe('https://www.example.net');
    expect(report.llmsTxt).toBeNull();
    expect(await fs.pathExists(llmsPath())).toBe(false);
    // Canonical URLs on another origin are not used for slugs; the file route is.
    expect(report.written).toContain('about.json');
  });

  it('ignores runtime flags persisted by older versions in the config file', async () => {
    const report = await generate({ cwd }, { 'dry-run': true, force: true });
    expect(report.dryRun).toBe(false);
    expect(await fs.pathExists(llmPath())).toBe(true);
  });

  it('reports a missing input directory as an error', async () => {
    const report = await run({ input: 'nope' });
    expect(report.ok).toBe(false);
    expect(report.errors[0].message).toMatch(/Input directory not found/);
  });

  it('honours extra exclude patterns', async () => {
    const report = await run({ exclude: ['blog/**'] });
    expect(report.written).toEqual(['about.json', 'index.json']);
  });
});

describe('verify', () => {
  it('passes on fresh output and reports nothing stale', async () => {
    await run();
    const result = await verify({ cwd });
    expect(result.ok).toBe(true);
    expect(result.modules).toBe(3);
    expect(result.stale).toEqual([]);
  });

  it('detects tampered modules', async () => {
    await run();
    const file = path.join(outDir(), 'about.json');
    const data = await fs.readJson(file);
    data[0].name = 'Tampered';
    await fs.writeJson(file, data);
    const result = await verify({ cwd });
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toMatch(/about.json: checksum mismatch/);
  });

  it('detects stale output after the site changes', async () => {
    await run();
    const page = path.join(cwd, 'out/about/index.html');
    await fs.writeFile(page, (await fs.readFile(page, 'utf-8')).replaceAll('About the example site.', 'Changed.'));
    const result = await verify({ cwd });
    expect(result.ok).toBe(true);
    expect(result.stale).toContain('about.json would change');
  });

  it('fails when llm.json is missing', async () => {
    const result = await verify({ cwd, input: 'nope' });
    expect(result.ok).toBe(false);
  });
});
