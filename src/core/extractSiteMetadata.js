import fs from 'fs-extra';
import { parseHtml } from './generateSchema.js';

const SITE_TYPES = ['WebSite', 'Organization', 'Person'];

function hasType(schema, type) {
  const t = schema?.['@type'];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

/**
 * Extracts site metadata from an array of JSON-LD schemas.
 * Prefers @type: WebSite, then Organization, then Person.
 *
 * @param {object[]} schemas - Array of JSON-LD objects
 * @returns {{ name: string|null, description: string|null, language: string|null }}
 */
export function extractSiteMetadataFromSchemas(schemas) {
  let siteSchema;
  for (const type of SITE_TYPES) {
    siteSchema = schemas.find((s) => hasType(s, type));
    if (siteSchema) break;
  }
  return {
    name: siteSchema?.name || null,
    description: siteSchema?.description || null,
    language: siteSchema?.inLanguage || siteSchema?.language || null,
  };
}

/**
 * Extracts site metadata from HTML content.
 *
 * @param {string} html - HTML content
 * @returns {{ name: string|null, description: string|null, language: string|null }}
 */
export function extractSiteMetadataFromHTML(html) {
  const page = parseHtml(html);
  return { name: page.title, description: page.description, language: page.language };
}

const FALLBACK_SITE = { name: 'My Site', description: 'A site using Langshake', language: 'en' };

/**
 * Picks site metadata from already-parsed pages, preferring the home page.
 * Missing fields are filled from the home page HTML, then defaults.
 *
 * @param {Array<{ schemas: object[], title: string|null, description: string|null, language: string|null, isHome?: boolean }>} pages
 * @returns {{ name: string, description: string, language: string }}
 */
export function pickSiteMetadata(pages) {
  const ordered = [...pages].sort((a, b) => Number(Boolean(b.isHome)) - Number(Boolean(a.isHome)));
  for (const page of ordered) {
    const meta = extractSiteMetadataFromSchemas(page.schemas);
    if (meta.name && meta.description && meta.language) return meta;
  }
  const home = ordered[0];
  if (!home) return { ...FALLBACK_SITE };
  const fromSchemas = extractSiteMetadataFromSchemas(home.schemas);
  return {
    name: home.title || fromSchemas.name || FALLBACK_SITE.name,
    description: home.description || fromSchemas.description || FALLBACK_SITE.description,
    language: home.language || fromSchemas.language || FALLBACK_SITE.language,
  };
}

/**
 * Extracts site metadata from a list of files (JSON-LD and HTML fallback).
 * Kept for backwards compatibility; the CLI uses pickSiteMetadata on parsed pages.
 *
 * @param {string[]} files - List of HTML file paths
 * @returns {Promise<{ name: string, description: string, language: string }>}
 */
export async function extractSiteMetadata(files) {
  const pages = [];
  for (const [i, file] of files.entries()) {
    try {
      pages.push({ ...parseHtml(await fs.readFile(file, 'utf-8')), isHome: i === 0 });
    } catch {
      // Reason: unreadable files are skipped.
    }
  }
  return pickSiteMetadata(pages);
}
