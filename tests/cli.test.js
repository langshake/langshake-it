import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { execa } from 'execa';

const CLI = path.join(__dirname, '../src/cli/index.js');
const FIXTURE = path.join(__dirname, 'fixtures/static-site');
let cwd;

const cli = (args, opts = {}) => execa('node', [CLI, ...args], { cwd, reject: false, ...opts });

beforeEach(async () => {
  cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'langshake-cli-'));
  await fs.copy(FIXTURE, path.join(cwd, 'out'));
});
afterEach(async () => {
  await fs.remove(cwd);
});

describe('langshakeit CLI', () => {
  it('runs with zero configuration and does not create files it was not asked for', async () => {
    const result = await cli([]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/3 modules, 3 written/);
    expect(await fs.pathExists(path.join(cwd, 'public/.well-known/llm.json'))).toBe(true);
    expect(await fs.pathExists(path.join(cwd, 'langshake.config.json'))).toBe(false);
    expect(await fs.pathExists(path.join(cwd, '.langshake-cache.json'))).toBe(false);
  });

  it('prints a JSON report with --json', async () => {
    const result = await cli(['--json']);
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.ok).toBe(true);
    expect(report.modules.map((m) => m.slug)).toEqual(['about', 'blog.hello-world', 'index']);
  });

  it('honours langshake.config.json values that older versions ignored', async () => {
    await fs.move(path.join(cwd, 'out'), path.join(cwd, 'dist'));
    await fs.writeJson(path.join(cwd, 'langshake.config.json'), { input: 'dist', out: 'site/ls', llm: 'site/.well-known/llm.json' });
    const result = await cli(['--quiet']);
    expect(result.exitCode).toBe(0);
    expect(await fs.pathExists(path.join(cwd, 'site/ls/index.json'))).toBe(true);
    expect(await fs.pathExists(path.join(cwd, 'site/llms.txt'))).toBe(true);
    // The config file is left untouched.
    expect(await fs.readJson(path.join(cwd, 'langshake.config.json'))).toEqual({ input: 'dist', out: 'site/ls', llm: 'site/.well-known/llm.json' });
  });

  it('--no-llms-txt skips llms.txt', async () => {
    await cli(['--no-llms-txt', '--quiet']);
    expect(await fs.pathExists(path.join(cwd, 'public/llms.txt'))).toBe(false);
  });

  it('verify passes after generate and --strict fails once stale', async () => {
    await cli(['--quiet']);
    expect((await cli(['verify'])).exitCode).toBe(0);
    const page = path.join(cwd, 'out/index.html');
    await fs.writeFile(page, (await fs.readFile(page, 'utf-8')).replaceAll('Example Site', 'Renamed Site'));
    expect((await cli(['verify'])).exitCode).toBe(0);
    const strict = await cli(['verify', '--strict']);
    expect(strict.exitCode).toBe(1);
    expect(strict.stderr).toMatch(/index.json would change/);
  });

  it('init writes a config with the detected URL and a context file', async () => {
    const result = await cli(['init']);
    expect(result.exitCode).toBe(0);
    const config = await fs.readJson(path.join(cwd, 'langshake.config.json'));
    expect(config['base-url']).toBe('https://example.com');
    expect(await fs.pathExists(path.join(cwd, 'llm_context.json'))).toBe(true);
  });

  it('exits 1 with a helpful message when the build output is missing', async () => {
    const result = await cli(['-i', 'missing']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/Input directory not found/);
  });

  it('rejects unknown options', async () => {
    const result = await cli(['--frobnicate']);
    expect(result.exitCode).toBe(2);
  });
});
