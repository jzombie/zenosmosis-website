/**
 * Shared build-time utilities for scripts/fetch-graph.ts,
 * scripts/generate-llms.ts, and scripts/generate-feeds.ts.
 *
 * Single source of truth for GRAPH_URL, fetching, and text
 * normalization so all build artifacts derive from identical helpers —
 * and, via an injected graph object, an identical point-in-time
 * portfolio-graph.json snapshot.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { parseDocument } from 'htmlparser2';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(__dirname, '..', '..');

export const GRAPH_URL =
  process.env.GRAPH_URL ??
  'https://raw.githubusercontent.com/jzombie/jzombie-graph/refs/heads/main/data/portfolio-graph.json';

export const GRAPH_TIMEOUT_MS = 20000;

/** Subset of portfolio-graph.json used by the build scripts. */
export interface PortfolioGraphRelease {
  tag_name: string;
  name?: string | null;
  published_at?: string | null;
  url?: string | null;
  description?: string | null;
  body?: string | null;
  /** Optional clean upstream changelog (schema v15+); only some releases carry it. */
  upstream_release_notes?: string | null;
}

export interface PortfolioGraphEdge {
  source: string;
  target: string;
  kind: string;
}

export interface PortfolioGraphNode {
  id: string;
  name?: string;
  description?: string | null;
  visible?: boolean;
  stars?: number;
  pushed_at?: string | null;
  releases_total?: number;
  recent_releases?: PortfolioGraphRelease[];
  homepage?: string | null;
  topics?: string[];
  license?: string | null;
  layer?: string[];
  language?: string | null;
  /** Per-language byte counts from the GitHub languages endpoint (schema v13+). */
  languages?: Record<string, number>;
}

export interface PortfolioGraph {
  schema_version?: number | null;
  generated_at?: string | null;
  nodes?: PortfolioGraphNode[];
  edges?: PortfolioGraphEdge[];
}

/** Subset of the blog's activity.json (JSON Feed 1.1). */
export interface BlogFeedPost {
  url?: string;
  title?: string;
  summary?: string;
  content_text?: string;
  content_html?: string;
  date_published?: string;
  date_modified?: string;
  tags?: string[];
}

export interface BlogFeed {
  items?: BlogFeedPost[];
}

export async function fetchJson(url: string, timeoutMs: number = GRAPH_TIMEOUT_MS): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch portfolio-graph.json once per build; throws on failure. */
export async function fetchGraph(): Promise<PortfolioGraph> {
  return (await fetchJson(GRAPH_URL, GRAPH_TIMEOUT_MS)) as PortfolioGraph;
}

export const repoId = (url: string): string => url.replace(/^https:\/\/github\.com\//, '');

/**
 * Release track for multi-product repos.
 *   qemu-v11.1.4      -> "qemu"
 *   wimlib-v1.14.5-54  -> "wimlib"
 *   drivers-20261207  -> "drivers"
 *   v0.49.0-alpha     -> "" (single-track repo)
 */
export function trackForTag(tag: string): string {
  if (typeof tag !== 'string') return '';
  if (/^v\d/.test(tag)) return '';
  const m = tag.match(/^(.+?)-v?\d/);
  return m ? m[1] : '';
}

/**
 * Strip characters forbidden by XML 1.0 §2.2: C0 controls except tab/LF/CR,
 * UTF-16 surrogate halves, and noncharacters (0xFFFE/0xFFFF). Idempotent.
 * Note: 0x7F–0x9F are legal per §2.2 (#x20–#xD7FF) and are retained.
 */
export function sanitizeText(s: string | null | undefined): string {
  const str = String(s ?? '');
  let out = '';
  for (const ch of str) {
    const cp = ch.codePointAt(0) as number;
    if (
      cp === 0x09 ||
      cp === 0x0a ||
      cp === 0x0d ||
      (cp >= 0x20 && cp <= 0xd7ff) ||
      (cp >= 0xe000 && cp <= 0xfffd) ||
      (cp >= 0x10000 && cp <= 0x10ffff)
    ) {
      out += ch;
    }
  }
  return out;
}

const DROP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg']);

const BLOCK_TAGS = new Set([
  'p', 'div', 'br', 'hr', 'li', 'ul', 'ol', 'dl', 'dt', 'dd',
  'blockquote', 'pre', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
  'section', 'article', 'header', 'footer', 'main', 'nav', 'aside',
  'figure', 'figcaption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);

interface DomNode {
  type?: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: DomNode[];
}

function walkDom(nodes: DomNode[] | undefined, dropHeadings: boolean, buf: string[]): void {
  for (const n of nodes ?? []) {
    if (!n || typeof n !== 'object') continue;
    if (n.type === 'text') {
      if (typeof n.data === 'string') buf.push(n.data);
      continue;
    }
    if (n.type === 'cdata') {
      walkDom(n.children, dropHeadings, buf);
      continue;
    }
    if (n.type !== 'tag' && n.type !== 'script' && n.type !== 'style') continue;
    const name = typeof n.name === 'string' ? n.name.toLowerCase() : '';
    if (DROP_TAGS.has(name)) continue;
    if (dropHeadings && /^h[1-6]$/.test(name)) continue;
    if (name === 'img' && typeof n.attribs?.alt === 'string' && n.attribs.alt.trim()) {
      buf.push(n.attribs.alt);
      continue;
    }
    const block = BLOCK_TAGS.has(name);
    if (block) buf.push(' ');
    walkDom(n.children, dropHeadings, buf);
    if (block) buf.push(' ');
  }
}

/**
 * Deterministic HTML-to-text via a real parser: drops script/style/noscript/
 * template/svg subtrees, decodes entities, separates block boundaries with
 * spaces while concatenating inline runs verbatim. Returns '' on parse
 * failure.
 */
export function stripHtml(html: string | null | undefined, opts?: { dropHeadings?: boolean }): string {
  const src = String(html ?? '');
  if (!src.trim()) return '';
  const dropHeadings = opts?.dropHeadings ?? false;
  let doc;
  try {
    doc = parseDocument(src, { decodeEntities: true });
  } catch {
    return '';
  }
  try {
    const buf: string[] = [];
    walkDom(doc.children as unknown as DomNode[], dropHeadings, buf);
    return sanitizeText(buf.join('')).replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

export function collapseWs(s: string): string {
  return s.replace(/\s+/g, ' ').replace(/\s-{3,}\s/g, ' — ').trim();
}

/**
 * Render markdown as plain text: marked renders to HTML (grammar handles
 * fences, headings, tables, emphasis, entities), then stripHtml extracts
 * text with block-aware spacing. Changelog headings are dropped unless the
 * body holds nothing else. Falls back to collapsed raw text if parsing
 * fails.
 */
export function markdownToPlainText(markdown: string | null | undefined): string {
  const src = sanitizeText(String(markdown ?? ''));
  if (!src.trim()) return '';
  try {
    const rendered = marked.parse(src, { async: false }) as string;
    const text = stripHtml(rendered, { dropHeadings: true });
    if (text) return collapseWs(text);
    return collapseWs(stripHtml(rendered));
  } catch {
    return collapseWs(src);
  }
}

/** Truncate by Unicode code points so surrogate pairs are never split. */
export function excerpt(text: string | null | undefined, maxLength: number): string {
  const t = String(text ?? '').trim();
  const chars = Array.from(t);
  if (chars.length <= maxLength) return t;
  return `${chars.slice(0, maxLength).join('').trimEnd().replace(/[\s.,;:-]*$/, '')}…`;
}

function walkDomMultiline(nodes: DomNode[] | undefined, buf: string[]): void {
  for (const n of nodes ?? []) {
    if (!n || typeof n !== 'object') continue;
    if (n.type === 'text') {
      if (typeof n.data === 'string') buf.push(n.data);
      continue;
    }
    if (n.type === 'cdata') {
      walkDomMultiline(n.children, buf);
      continue;
    }
    if (n.type !== 'tag' && n.type !== 'script' && n.type !== 'style') continue;
    const name = typeof n.name === 'string' ? n.name.toLowerCase() : '';
    if (DROP_TAGS.has(name)) continue;
    if (name === 'img' && typeof n.attribs?.alt === 'string' && n.attribs.alt.trim()) {
      buf.push(n.attribs.alt);
      continue;
    }
    if (name === 'br') {
      buf.push('\n');
      continue;
    }
    if (name === 'hr') {
      buf.push('\n—\n');
      continue;
    }
    const block = BLOCK_TAGS.has(name);
    if (block) buf.push('\n');
    walkDomMultiline(n.children, buf);
    if (block) buf.push('\n');
  }
}

/**
 * Render markdown as multi-line plain text: same `marked` + `htmlparser2`
 * pipeline as {@link markdownToPlainText}, but block boundaries become
 * newlines instead of spaces. Callers render with `white-space: pre-wrap`.
 * Inline markup (emphasis, links, code, inline HTML, images) resolves to
 * its text content via the parser — no regex stripping involved.
 */
export function markdownToPlainTextMultiline(markdown: string | null | undefined): string {
  const src = sanitizeText(String(markdown ?? ''));
  if (!src.trim()) return '';
  try {
    const rendered = marked.parse(src, { async: false }) as string;
    const doc = parseDocument(rendered, { decodeEntities: true });
    const buf: string[] = [];
    walkDomMultiline(doc.children as unknown as DomNode[], buf);
    const lines = buf
      .join('')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim());
    const out: string[] = [];
    for (const line of lines) {
      if (line === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
      out.push(line);
    }
    while (out.length > 0 && out[0] === '') out.shift();
    while (out.length > 0 && out[out.length - 1] === '') out.pop();
    if (out.length > 0) return out.join('\n');
    return collapseWs(stripHtml(rendered));
  } catch {
    return collapseWs(src);
  }
}

export function escapeXml(s: string | null | undefined): string {
  return sanitizeText(String(s ?? ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
