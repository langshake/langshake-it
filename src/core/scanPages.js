import { globby } from 'globby';
import fs from 'fs-extra';

/**
 * Paths that are never real content pages in common static-site build outputs.
 */
export const DEFAULT_EXCLUDE = [
  '**/node_modules/**',
  '_next/**',
  '**/404.html',
  '**/404/index.html',
  '**/500.html',
  '**/_not-found.html',
  '**/_not-found/index.html',
];

/**
 * Scans the input directory for built HTML pages.
 *
 * @param {string} inputDir - Directory to scan.
 * @param {{ exclude?: string[] }} [options] - Extra glob patterns to ignore (relative to inputDir).
 * @returns {Promise<string[]>} Sorted list of absolute .html file paths.
 */
export async function scanPages(inputDir, options = {}) {
  if (!(await fs.pathExists(inputDir))) return [];
  const exclude = [...DEFAULT_EXCLUDE, ...(options.exclude || [])];
  try {
    const files = await globby(['**/*.html'], {
      cwd: inputDir,
      absolute: true,
      onlyFiles: true,
      followSymbolicLinks: true,
      ignore: exclude,
    });
    // Reason: a deterministic order keeps output and slug collisions stable between runs.
    return files.sort();
  } catch {
    // Reason: gracefully handle unreadable directories (e.g., EACCES).
    return [];
  }
}
