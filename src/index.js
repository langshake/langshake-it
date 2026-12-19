/**
 * LangshakeIt programmatic API.
 *
 *   import { generate, verify } from 'langshakeit';
 *   const report = await generate({ input: 'out', baseUrl: 'https://example.com' });
 */
export { generate, routeFromFile, slugFromPathname } from './core/generate.js';
export { verify } from './core/verify.js';
export { loadConfig, resolveOptions, saveConfig, DEFAULTS, GENERATOR } from './core/config.js';
export { scanPages, DEFAULT_EXCLUDE } from './core/scanPages.js';
export { parseHtml, parseHtmlFile, generateSchema } from './core/generateSchema.js';
export { writeJsonLD, buildModule, readModuleChecksum } from './core/writeJsonLD.js';
export { buildLLMIndex, createLLMIndex, loadLLMContext } from './core/buildLLMIndex.js';
export { renderLlmsTxt, writeLlmsTxt } from './core/llmsTxt.js';
export { detectBaseUrl } from './core/baseUrl.js';
export { pickSiteMetadata, extractSiteMetadata } from './core/extractSiteMetadata.js';
export { calculateModuleChecksum, calculateMerkleRoot, prepareMerkleIndex, stableStringify } from './utils/merkle.js';
