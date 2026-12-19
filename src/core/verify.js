import fs from 'fs-extra';
import path from 'path';
import { calculateModuleChecksum, calculateMerkleRoot } from '../utils/merkle.js';
import { resolveOptions } from './config.js';
import { generate } from './generate.js';

/**
 * Verify generated LangShake files on disk, the same way a LangShake client does:
 * every module listed in llm.json must exist locally, its stored checksum must
 * match its content, and the Merkle root must match the module checksums.
 *
 * When the build output (input directory) is present, also report whether the
 * files are stale, meaning a fresh `generate` would change them.
 *
 * @param {object} [explicit] - Same options as generate()
 * @param {object} [fileConfig] - Raw config file contents
 * @returns {Promise<{ ok: boolean, modules: number, merkleRoot: string|null, errors: string[], stale: string[]|null }>}
 */
export async function verify(explicit = {}, fileConfig = {}) {
  const cwd = explicit.cwd || process.cwd();
  const options = resolveOptions(fileConfig, explicit);
  const llmPath = path.resolve(cwd, options.llm);
  const outDir = path.resolve(cwd, options.out);
  const errors = [];
  const result = { ok: false, modules: 0, merkleRoot: null, errors, stale: null };

  let index;
  try {
    index = await fs.readJson(llmPath);
  } catch (err) {
    errors.push(`Cannot read ${llmPath}: ${err.message}`);
    return result;
  }
  if (!Array.isArray(index.modules)) {
    errors.push('llm.json has no "modules" array');
    return result;
  }

  const checksums = [];
  for (const moduleUrl of index.modules) {
    const name = path.posix.basename(new URL(moduleUrl, 'http://localhost').pathname);
    const file = path.join(outDir, name);
    let data;
    try {
      data = await fs.readJson(file);
    } catch {
      errors.push(`${name}: listed in llm.json but missing or unreadable at ${file}`);
      continue;
    }
    const last = Array.isArray(data) ? data[data.length - 1] : null;
    if (typeof last?.checksum !== 'string') {
      errors.push(`${name}: not a LangShake module (expected an array ending with { "checksum": ... })`);
      continue;
    }
    const calculated = calculateModuleChecksum(data.slice(0, -1));
    if (calculated !== last.checksum) errors.push(`${name}: checksum mismatch (stored ${last.checksum}, calculated ${calculated})`);
    checksums.push(last.checksum);
  }

  const merkleRoot = calculateMerkleRoot(checksums);
  result.modules = index.modules.length;
  result.merkleRoot = merkleRoot;
  if (index.verification?.merkleRoot !== merkleRoot) {
    errors.push(`Merkle root mismatch (llm.json ${index.verification?.merkleRoot || 'missing'}, calculated ${merkleRoot})`);
  }

  if (await fs.pathExists(path.resolve(cwd, options.input))) {
    const dry = await generate({ ...explicit, cwd, dryRun: true, force: false }, fileConfig);
    result.stale = [
      ...dry.written.map((f) => `${f} would change`),
      ...dry.pruned.map((f) => `${f} would be removed`),
      ...(dry.llm.written ? ['llm.json would change'] : []),
      ...(dry.llmsTxt?.written ? ['llms.txt would change'] : []),
    ];
  }

  result.ok = errors.length === 0;
  return result;
}
