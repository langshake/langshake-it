import fs from 'fs-extra';
import * as cheerio from 'cheerio';

const HTML_PARSER_OPTIONS = { xml: { xmlMode: false, decodeEntities: true } };

/**
 * Parse an HTML document once and return everything LangshakeIt needs from it:
 * the JSON-LD blocks plus page-level metadata used for slugs, llms.txt and
 * site detection.
 *
 * @param {string} html - Raw HTML.
 * @returns {{
 *   schemas: object[],
 *   title: string|null,
 *   description: string|null,
 *   language: string|null,
 *   canonical: string|null,
 *   noindex: boolean,
 * }}
 */
export function parseHtml(html) {
  // Reason: htmlparser2 (via the `xml` option in HTML mode) is ~7x faster than the
  // default parse5 and yields identical JSON-LD; script contents stay raw text.
  const $ = cheerio.load(html, HTML_PARSER_OPTIONS);
  const schemas = [];
  $('script[type="application/ld+json"]').each((_, element) => {
    const content = $(element).html();
    if (!content || content.trim() === '') return;
    try {
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed)) schemas.push(...parsed);
      else schemas.push(parsed);
    } catch {
      // Reason: one malformed block should not prevent the other blocks from being read.
    }
  });

  const robots = [$('meta[name="robots"]').attr('content'), $('meta[name="googlebot"]').attr('content')]
    .filter(Boolean)
    .join(',')
    .toLowerCase();

  return {
    schemas,
    title: $('title').first().text().trim() || null,
    description: $('meta[name="description"]').attr('content')?.trim() || null,
    language: $('html').attr('lang') || null,
    canonical: $('link[rel="canonical"]').attr('href') || null,
    noindex: /\bnoindex\b/.test(robots),
  };
}

/**
 * Read and parse an HTML file. Returns null when the file cannot be read.
 *
 * @param {string} filePath
 * @returns {Promise<ReturnType<typeof parseHtml>|null>}
 */
export async function parseHtmlFile(filePath) {
  try {
    const html = await fs.readFile(filePath, 'utf-8');
    return parseHtml(html);
  } catch {
    return null;
  }
}

/**
 * Extracts all JSON-LD objects from <script type="application/ld+json"> in an HTML file.
 *
 * @param {string} filePath - Path to the compiled HTML file.
 * @returns {Promise<object[]>} Array of all JSON-LD objects found (empty if none).
 */
export async function generateSchema(filePath) {
  const page = await parseHtmlFile(filePath);
  return page ? page.schemas : [];
}
