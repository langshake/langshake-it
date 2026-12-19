import fs from 'fs-extra';
import path from 'path';
import { prepareMerkleIndex } from '../utils/merkle.js';

/**
 * Loads llm_context.json (if present and valid).
 * @param {string} [contextPath] - Path to llm_context.json, relative to the current directory by default
 * @returns {Promise<object|null>} Parsed context or null if not found/invalid
 */
export async function loadLLMContext(contextPath = 'llm_context.json') {
  try {
    const resolved = path.resolve(process.cwd(), contextPath);
    if (await fs.pathExists(resolved)) {
      const ctx = await fs.readJson(resolved);
      if (typeof ctx === 'object' && ctx !== null) return ctx;
    }
  } catch {
    // Reason: an invalid context file must not break generation; it is optional.
  }
  return null;
}

/**
 * Builds the llm.json index object. Pure function: does not touch the disk.
 *
 * Protocol fields (`version`, `site`, `modules`, `verification`) are unchanged
 * from LangShake 1.0, so existing verifiers keep working. `pages`, `discovery`
 * and `generator` are additive hints for agents and tools.
 *
 * @param {Array<{ path: string, hash: string }>} modules - Module URLs and checksums
 * @param {object} site - Site metadata (name, description, language)
 * @param {object|null} [llmContext] - Optional unverified context
 * @param {{
 *   pages?: Array<{ url: string, module: string, title?: string|null, type?: string|null }>,
 *   discovery?: object,
 *   generator?: { name: string, version: string },
 *   previous?: object|null,
 *   today?: string,
 * }} [extras]
 * @returns {object}
 */
export function createLLMIndex(modules, site, llmContext, extras = {}) {
  const { modulePaths, merkleRoot } = prepareMerkleIndex(modules);
  const today = extras.today || new Date().toISOString().split('T')[0];
  // Reason: keep the previous date when nothing changed, so unchanged sites produce no diff.
  const previous = extras.previous?.verification;
  const lastVerified = previous?.merkleRoot === merkleRoot && previous?.lastVerified ? previous.lastVerified : today;
  const pages = extras.pages ? [...extras.pages].sort((a, b) => a.module.localeCompare(b.module)) : undefined;

  return {
    version: '1.0',
    site,
    modules: modulePaths,
    ...(pages && pages.length ? { pages } : {}),
    ...(llmContext ? { llm_context: llmContext } : {}),
    ...(extras.discovery ? { discovery: extras.discovery } : {}),
    verification: {
      strategy: 'merkle',
      merkleRoot,
      lastVerified,
    },
    ...(extras.generator ? { generator: extras.generator } : {}),
  };
}

/**
 * Builds and writes the .well-known/llm.json index with Merkle root and site metadata.
 *
 * @param {string} llmPath - Path to llm.json (e.g., public/.well-known/llm.json)
 * @param {Array<{ path: string, hash: string }>} modules - List of modules with their URLs and hashes
 * @param {object} site - Site metadata (name, description, language)
 * @param {object|null} [llmContext] - Optional LLM context (summary, principles, usage_notes)
 * @param {object} [extras] - See createLLMIndex
 * @param {{ dryRun?: boolean }} [options]
 * @returns {Promise<{ written: boolean, changed: boolean, index: object }>}
 */
export async function buildLLMIndex(llmPath, modules, site, llmContext, extras = {}, options = {}) {
  try {
    let previous = null;
    if (await fs.pathExists(llmPath)) {
      previous = await fs.readJson(llmPath).catch(() => null);
    }
    const index = createLLMIndex(modules, site, llmContext, { ...extras, previous });
    const changed = !previous || JSON.stringify(previous) !== JSON.stringify(index);
    if (!changed || options.dryRun) return { written: false, changed, index };
    await fs.ensureDir(path.dirname(llmPath));
    await fs.writeJson(llmPath, index, { spaces: 2 });
    return { written: true, changed, index };
  } catch (err) {
    throw new Error(`Failed to build LLM index: ${err.message}`, { cause: err });
  }
}
