import fs from 'fs-extra';
import path from 'path';

function originOf(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Read the origin from the first `Sitemap:` line of a robots.txt body.
 * @param {string} robots
 * @returns {string|null}
 */
export function originFromRobots(robots) {
  for (const line of robots.split(/\r?\n/)) {
    const match = line.match(/^\s*sitemap\s*:\s*(\S+)/i);
    if (match) {
      const origin = originOf(match[1]);
      if (origin) return origin;
    }
  }
  return null;
}

/**
 * Read the origin from the first <loc> of a sitemap.xml body.
 * @param {string} xml
 * @returns {string|null}
 */
export function originFromSitemap(xml) {
  const match = xml.match(/<loc>\s*([^<\s]+)\s*<\/loc>/i);
  return match ? originOf(match[1]) : null;
}

/**
 * Detect the public base URL of a built site.
 * Order: robots.txt Sitemap line, sitemap.xml, home page canonical, home page JSON-LD url.
 *
 * @param {string} inputDir - Build output directory
 * @param {{ canonical?: string|null, schemas?: object[] }|null} homePage - Parsed home page, if any
 * @returns {Promise<{ url: string, source: string }|null>}
 */
export async function detectBaseUrl(inputDir, homePage) {
  const robotsPath = path.join(inputDir, 'robots.txt');
  if (await fs.pathExists(robotsPath)) {
    const origin = originFromRobots(await fs.readFile(robotsPath, 'utf-8'));
    if (origin) return { url: origin, source: 'robots.txt' };
  }
  const sitemapPath = path.join(inputDir, 'sitemap.xml');
  if (await fs.pathExists(sitemapPath)) {
    const origin = originFromSitemap(await fs.readFile(sitemapPath, 'utf-8'));
    if (origin) return { url: origin, source: 'sitemap.xml' };
  }
  if (homePage) {
    const canonical = originOf(homePage.canonical);
    if (canonical) return { url: canonical, source: 'canonical link' };
    for (const schema of homePage.schemas || []) {
      const candidate = schema?.url || schema?.['@id'] || schema?.mainEntityOfPage?.url || schema?.mainEntityOfPage?.['@id'];
      const origin = originOf(candidate);
      if (origin) return { url: origin, source: 'JSON-LD' };
    }
  }
  return null;
}
