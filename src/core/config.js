import fs from 'fs-extra';
import path from 'path';
import { readFileSync } from 'fs';

export const CONFIG_FILE = 'langshake.config.json';

export const DEFAULTS = Object.freeze({
  input: 'out',
  out: 'public/langshake',
  llm: 'public/.well-known/llm.json',
  baseUrl: undefined,
  llmsTxt: undefined, // derived from `llm` when undefined; false disables it
  context: 'llm_context.json',
  exclude: [],
  prune: true,
  concurrency: 16,
});

/** Config-file keys (kebab-case, as written by `langshakeit init`) mapped to option names. */
const FILE_KEYS = {
  input: 'input',
  out: 'out',
  llm: 'llm',
  'base-url': 'baseUrl',
  'llms-txt': 'llmsTxt',
  context: 'context',
  exclude: 'exclude',
  prune: 'prune',
  concurrency: 'concurrency',
  build: 'build',
};

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf-8'));
/** Where people and agents can learn more. Embedded in llm.json and llms.txt. */
export const LINKS = Object.freeze({
  protocol: 'https://langshake.github.io/',
  whitepaper: 'https://github.com/langshake/langshake.github.io/blob/master/whitepaper.md',
  generator: 'https://github.com/langshake/langshake-it',
  verifier: 'https://github.com/langshake/shake-proof',
});

export const GENERATOR = Object.freeze({
  name: pkg.name,
  version: pkg.version,
  url: LINKS.generator,
  protocol: LINKS.protocol,
});

/**
 * True when a base URL is missing or only a local placeholder.
 * @param {string|undefined|null} url
 */
export function isPlaceholderUrl(url) {
  if (!url) return true;
  try {
    const { hostname } = new URL(url);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0';
  } catch {
    return true;
  }
}

/**
 * Load langshake.config.json. Returns {} when it does not exist.
 * Throws a readable error when the file exists but is not valid JSON.
 *
 * @param {string} [cwd]
 * @param {string} [file]
 * @returns {Promise<object>}
 */
export async function loadConfig(cwd = process.cwd(), file = CONFIG_FILE) {
  const configPath = path.resolve(cwd, file);
  if (!(await fs.pathExists(configPath))) return {};
  try {
    const raw = await fs.readJson(configPath);
    return raw && typeof raw === 'object' ? raw : {};
  } catch (err) {
    throw new Error(`Could not parse ${configPath}: ${err.message}`, { cause: err });
  }
}

/**
 * Convert a config-file object to option names. Runtime-only flags that older
 * versions persisted by accident (force, dry-run, verbose) are ignored.
 * @param {object} fileConfig
 */
export function normalizeFileConfig(fileConfig) {
  const out = {};
  for (const [fileKey, optKey] of Object.entries(FILE_KEYS)) {
    if (fileConfig[fileKey] !== undefined) out[optKey] = fileConfig[fileKey];
  }
  return out;
}

/**
 * Resolve effective options. Precedence: explicit CLI/API options, then the
 * config file, then defaults. `undefined` means "not set".
 *
 * @param {object} fileConfig - Raw config file contents
 * @param {object} explicit - Options passed on the CLI or to the API
 * @returns {object}
 */
export function resolveOptions(fileConfig = {}, explicit = {}) {
  const fromFile = normalizeFileConfig(fileConfig);
  const resolved = { ...DEFAULTS };
  for (const source of [fromFile, explicit]) {
    for (const [key, value] of Object.entries(source)) {
      if (value !== undefined) resolved[key] = value;
    }
  }
  if (resolved.llmsTxt === 'false') resolved.llmsTxt = false;
  if (resolved.llmsTxt === undefined) resolved.llmsTxt = defaultLlmsTxtPath(resolved.llm);
  if (typeof resolved.exclude === 'string') resolved.exclude = [resolved.exclude];
  resolved.concurrency = Math.max(1, Number(resolved.concurrency) || DEFAULTS.concurrency);
  return resolved;
}

/**
 * llms.txt lives at the web root, next to the `.well-known` folder.
 * @param {string} llmPath
 */
export function defaultLlmsTxtPath(llmPath) {
  const dir = path.dirname(llmPath);
  const root = path.basename(dir) === '.well-known' ? path.dirname(dir) : dir;
  return path.join(root, 'llms.txt');
}

/**
 * Serialize options to the config-file shape.
 * @param {object} options
 */
export function toFileConfig(options) {
  const out = {};
  for (const [fileKey, optKey] of Object.entries(FILE_KEYS)) {
    if (optKey === 'build') continue;
    const value = options[optKey];
    if (value === undefined) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    out[fileKey] = value;
  }
  return out;
}

/**
 * Write langshake.config.json.
 * @param {object} options
 * @param {string} [cwd]
 */
export async function saveConfig(options, cwd = process.cwd()) {
  const configPath = path.resolve(cwd, CONFIG_FILE);
  await fs.writeJson(configPath, toFileConfig(options), { spaces: 2 });
  return configPath;
}
