/**
 * Build-time generator for public/sitemap.xml.
 *
 * Single-URL sitemap (the site is one HTML page). `<lastmod>` derives from
 * the merged timeline — max(updatedDate) truncated to YYYY-MM-DD — so the
 * file only changes when releases or blog content actually changes, never
 * from wall-clock time.
 *
 * Primary path: prepare-data.ts passes the in-memory `contentDate` computed
 * by generateFeeds (max updatedDate, or null on an empty timeline), so no
 * disk round-trip and no duplicated date logic.
 * Standalone CLI (`npm run generate:sitemap`) reads public/releases.json
 * instead; under CI a missing/corrupt/dateless releases.json throws,
 * locally it warns and falls back to the committed `<lastmod>`.
 * `<lastmod>` is optional per Sitemap Protocol 0.9 and is omitted when no
 * valid date is available — never fabricated.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { ROOT, escapeXml } from './lib/build-utils.ts';
import { appConfig } from '../src/config/appConfig.ts';

const SITEMAP_PATH = join(ROOT, 'public', 'sitemap.xml');
const RELEASES_PATH = join(ROOT, 'public', 'releases.json');

/** Truncate an ISO timestamp to a calendar day, or null when invalid. */
function toDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return isValidDay(trimmed) ? trimmed : null;
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

function readReleasesMaxDay(): { day: string | null; error: string | null } {
  try {
    if (!existsSync(RELEASES_PATH)) return { day: null, error: 'public/releases.json missing' };
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(RELEASES_PATH, 'utf-8')) as unknown;
    } catch (err) {
      return { day: null, error: `public/releases.json unparseable: ${(err as Error).message}` };
    }
    const items = (data as { items?: Array<{ date_published?: unknown; date_modified?: unknown }> })?.items;
    let maxMs = Number.NaN;
    for (const it of items ?? []) {
      for (const raw of [it?.date_modified, it?.date_published]) {
        if (typeof raw !== 'string' || !raw.trim()) continue;
        const ms = Date.parse(raw);
        if (!Number.isNaN(ms) && (Number.isNaN(maxMs) || ms > maxMs)) maxMs = ms;
      }
    }
    if (Number.isNaN(maxMs)) return { day: null, error: 'public/releases.json has no valid item dates' };
    return { day: new Date(maxMs).toISOString().slice(0, 10), error: null };
  } catch (err) {
    return { day: null, error: (err as Error).message };
  }
}

/** Round-trip check rejects V8 calendar-overflow rollover (e.g. 2026-02-31). */
function isValidDay(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const ms = Date.parse(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === raw;
}

function readCommittedLastmod(): string | null {
  try {
    if (!existsSync(SITEMAP_PATH)) return null;
    const m = readFileSync(SITEMAP_PATH, 'utf-8').match(/<lastmod>([^<]+)<\/lastmod>/);
    const raw = m?.[1]?.trim() ?? '';
    return isValidDay(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function generateSitemap(input: { lastmod?: string | null } = {}): {
  lastmod: string | null;
  changed: boolean;
} {
  // Canonical root with trailing slash, matching releases.{xml,atom,json}.
  const baseUrl = (appConfig.site?.baseUrl ?? 'https://zenosmosis.com').replace(/\/$/, '');
  const loc = `${baseUrl}/`;
  let lastmod: string | null = null;
  if (input.lastmod !== undefined) {
    if (input.lastmod === null) {
      lastmod = null;
    } else {
      const day = toDay(input.lastmod);
      if (day === null) {
        const msg = `sitemap lastmod invalid: ${JSON.stringify(String(input.lastmod).slice(0, 64))}`;
        if (process.env.CI) throw new Error(msg);
        console.warn(`[sitemap] ${msg}; omitting lastmod.`);
      } else {
        lastmod = day;
      }
    }
  } else {
    const { day, error } = readReleasesMaxDay();
    if (day !== null) {
      lastmod = day;
    } else if (process.env.CI) {
      throw new Error(`sitemap lastmod unavailable: ${error ?? 'no date provided'}`);
    } else {
      console.warn(`[sitemap] ${error ?? 'no date provided'}; falling back to committed lastmod.`);
      lastmod = readCommittedLastmod();
    }
  }
  const lastmodEl = lastmod !== null ? `        <lastmod>${escapeXml(lastmod)}</lastmod>\n` : '';
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `    <url>\n` +
    `        <loc>${escapeXml(loc)}</loc>\n` +
    lastmodEl +
    `    </url>\n` +
    `</urlset>\n`;
  const prev = existsSync(SITEMAP_PATH) ? readFileSync(SITEMAP_PATH, 'utf-8') : null;
  const changed = prev !== xml;
  if (changed) writeFileSync(SITEMAP_PATH, xml);
  console.log(
    `[sitemap] ${changed ? `wrote sitemap.xml (lastmod ${lastmod ?? 'omitted'})` : `sitemap.xml unchanged (lastmod ${lastmod ?? 'omitted'})`}`,
  );
  return { lastmod, changed };
}

// CLI entry: `node scripts/generate-sitemap.ts`. No-op when imported.
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    generateSitemap();
  } catch (err) {
    console.error(`[sitemap] ${(err as Error).message}`);
    process.exit(1);
  }
}
