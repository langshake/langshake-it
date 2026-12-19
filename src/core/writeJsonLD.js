import fs from 'fs-extra';
import path from 'path';
import { calculateModuleChecksum } from '../utils/merkle.js';

/**
 * Build the LangShake module array for a page: the JSON-LD objects followed by
 * a final { checksum } object.
 *
 * @param {object|object[]} jsonLD
 * @returns {{ module: object[], hash: string }}
 */
export function buildModule(jsonLD) {
  const arr = Array.isArray(jsonLD) ? jsonLD : [jsonLD];
  const hash = calculateModuleChecksum(arr);
  return { module: [...arr, { checksum: hash }], hash };
}

/**
 * Read the checksum stored in an existing module file, or null.
 * @param {string} filePath
 * @returns {Promise<string|null>}
 */
export async function readModuleChecksum(filePath) {
  try {
    const data = await fs.readJson(filePath);
    const last = Array.isArray(data) ? data[data.length - 1] : null;
    return typeof last?.checksum === 'string' ? last.checksum : null;
  } catch {
    return null;
  }
}

/**
 * Write a LangShake module to `<outDir>/<slug>.json` when its content changed.
 *
 * Change detection compares against the checksum already on disk, so no
 * separate cache file is needed. A cache object can still be passed for
 * backwards compatibility and is kept up to date.
 *
 * @param {string} outDir - Output directory (e.g., public/langshake)
 * @param {string} slug - Module name without extension (e.g., 'about')
 * @param {object|object[]} jsonLD - JSON-LD object or array to write
 * @param {object} [cache] - Optional legacy cache object (mutated)
 * @param {{ force?: boolean, dryRun?: boolean }} [options]
 * @returns {Promise<{written: boolean, hash: string, file: string}>}
 */
export async function writeJsonLD(outDir, slug, jsonLD, cache, options = {}) {
  const { force = false, dryRun = false } = options;
  try {
    const filePath = path.join(outDir, `${slug}.json`);
    const { module, hash } = buildModule(jsonLD);
    if (!force && (await readModuleChecksum(filePath)) === hash) {
      if (cache) cache[slug] = hash;
      return { written: false, hash, file: filePath };
    }
    if (!dryRun) {
      await fs.ensureDir(outDir);
      await fs.writeJson(filePath, module, { spaces: 2 });
    }
    if (cache) cache[slug] = hash;
    return { written: true, hash, file: filePath };
  } catch (err) {
    throw new Error(`Failed to write JSON-LD for slug '${slug}': ${err.message}`, { cause: err });
  }
}
