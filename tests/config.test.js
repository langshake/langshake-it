import { describe, it, expect } from 'vitest';
import path from 'path';
import { resolveOptions, toFileConfig, defaultLlmsTxtPath, isPlaceholderUrl } from '../src/core/config.js';
import { originFromRobots, originFromSitemap } from '../src/core/baseUrl.js';

describe('resolveOptions', () => {
  it('uses defaults when nothing is set', () => {
    const o = resolveOptions();
    expect(o.input).toBe('out');
    expect(o.out).toBe('public/langshake');
    expect(o.llmsTxt).toBe(path.join('public', 'llms.txt'));
    expect(o.prune).toBe(true);
  });

  it('config file overrides defaults and explicit options override the config file', () => {
    const o = resolveOptions({ input: 'dist', 'base-url': 'https://a.com' }, { baseUrl: 'https://b.com', input: undefined });
    expect(o.input).toBe('dist');
    expect(o.baseUrl).toBe('https://b.com');
  });

  it('accepts false or "false" to disable llms.txt', () => {
    expect(resolveOptions({ 'llms-txt': false }).llmsTxt).toBe(false);
    expect(resolveOptions({}, { llmsTxt: 'false' }).llmsTxt).toBe(false);
  });

  it('round-trips to the kebab-case file format without runtime flags', () => {
    const file = toFileConfig(resolveOptions({}, { baseUrl: 'https://a.com', force: true, dryRun: true }));
    expect(file['base-url']).toBe('https://a.com');
    expect(file).not.toHaveProperty('force');
    expect(file).not.toHaveProperty('dry-run');
  });
});

describe('helpers', () => {
  it('derives llms.txt next to .well-known', () => {
    expect(defaultLlmsTxtPath('dist/.well-known/llm.json')).toBe(path.join('dist', 'llms.txt'));
    expect(defaultLlmsTxtPath('site/llm.json')).toBe(path.join('site', 'llms.txt'));
  });

  it('treats localhost as a placeholder', () => {
    expect(isPlaceholderUrl('http://localhost')).toBe(true);
    expect(isPlaceholderUrl(undefined)).toBe(true);
    expect(isPlaceholderUrl('https://example.com')).toBe(false);
  });

  it('reads the origin from robots.txt and sitemap.xml', () => {
    expect(originFromRobots('User-agent: *\nSitemap: https://example.com/sitemap.xml\n')).toBe('https://example.com');
    expect(originFromRobots('sitemap:https://x.org/s.xml')).toBe('https://x.org');
    expect(originFromRobots('User-agent: *')).toBeNull();
    expect(originFromSitemap('<urlset><url><loc> https://y.dev/a </loc></url></urlset>')).toBe('https://y.dev');
  });
});
