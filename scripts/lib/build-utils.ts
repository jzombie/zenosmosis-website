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

const ALLOWED_HTML_TAGS = new Set([
  'p', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'strong', 'em', 'del', 'a', 'hr', 'br',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);

const HTML_BLOCK_TAGS = new Set([
  'p', 'ul', 'ol', 'blockquote', 'pre', 'table',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
]);

function isHttpHref(href: string): boolean {
  const value = href.trim();
  if (!/^https?:\/\/[^<>\s]+$/i.test(value)) return false;
  // Reject ASCII control characters (parsed DOM text can still carry DEL
  // and friends that survive upstream sanitization).
  for (const ch of value) {
    const cp = ch.codePointAt(0) as number;
    if ((cp >= 0x00 && cp <= 0x1f) || cp === 0x7f) return false;
  }
  return true;
}

/**
 * Serialize parsed markdown DOM to allowlisted HTML. Inline code spans
 * pass through as text content, so `<arch>`-style placeholders are never
 * mistaken for HTML tags. All attributes are stripped except `http(s)`
 * link targets; everything else is unwrapped, dangerous subtrees dropped.
 */
function appendSanitizedHtml(nodes: DomNode[] | undefined, buf: string[]): void {
  for (const n of nodes ?? []) {
    if (!n || typeof n !== 'object') continue;
    if (n.type === 'text') {
      if (typeof n.data === 'string') buf.push(escapeXml(n.data));
      continue;
    }
    if (n.type === 'cdata') {
      appendSanitizedHtml(n.children, buf);
      continue;
    }
    if (n.type !== 'tag') continue;
    const name = typeof n.name === 'string' ? n.name.toLowerCase() : '';
    if (DROP_TAGS.has(name)) continue;
    if (name === 'img') {
      const alt = typeof n.attribs?.alt === 'string' ? n.attribs.alt.trim() : '';
      if (alt) buf.push(escapeXml(alt));
      continue;
    }
    if (name === 'br') {
      buf.push('<br>');
      continue;
    }
    if (name === 'hr') {
      buf.push('<hr>');
      continue;
    }
    if (name === 'a') {
      const href = typeof n.attribs?.href === 'string' ? n.attribs.href.trim() : '';
      if (href && isHttpHref(href)) {
        buf.push(`<a href="${escapeXml(href)}" target="_blank" rel="noopener noreferrer">`);
        appendSanitizedHtml(n.children, buf);
        buf.push('</a>');
      } else {
        appendSanitizedHtml(n.children, buf);
      }
      continue;
    }
    if (/^h[1-6]$/.test(name)) {
      // Page outline already uses h1-h3 above this content; demote so
      // release-note headings nest correctly and never compete.
      const level = Math.min(6, parseInt(name.slice(1), 10) + 3);
      buf.push(`<h${level}>`);
      appendSanitizedHtml(n.children, buf);
      buf.push(`</h${level}>`);
      continue;
    }
    if (ALLOWED_HTML_TAGS.has(name)) {
      buf.push(`<${name}>`);
      appendSanitizedHtml(n.children, buf);
      buf.push(`</${name}>`);
      continue;
    }
    appendSanitizedHtml(n.children, buf);
  }
}

function blockInnerText(nodes: DomNode[] | undefined): string {
  const buf: string[] = [];
  const walk = (ns: DomNode[] | undefined): void => {
    for (const n of ns ?? []) {
      if (!n || typeof n !== 'object') continue;
      if (n.type === 'text') {
        if (typeof n.data === 'string') buf.push(n.data);
        continue;
      }
      if (n.type === 'cdata') {
        walk(n.children);
        continue;
      }
      if (n.type !== 'tag') continue;
      const name = typeof n.name === 'string' ? n.name.toLowerCase() : '';
      if (DROP_TAGS.has(name)) continue;
      if (name === 'img' && typeof n.attribs?.alt === 'string' && n.attribs.alt.trim()) {
        buf.push(n.attribs.alt);
        continue;
      }
      const block = HTML_BLOCK_TAGS.has(name) || name === 'li' || name === 'tr';
      if (block) buf.push(' ');
      walk(n.children);
      if (block) buf.push(' ');
    }
  };
  walk(nodes);
  return buf.join('').replace(/\s+/g, ' ').trim();
}

export interface SanitizedReleaseBlock {
  kind: 'para' | 'heading' | 'list' | 'code' | 'quote' | 'table' | 'hr' | 'other';
  html: string;
  text: string;
}

const BLOCK_TAG_KIND: Record<string, SanitizedReleaseBlock['kind']> = {
  ul: 'list',
  ol: 'list',
  pre: 'code',
  blockquote: 'quote',
  table: 'table',
};

/**
 * Render markdown to top-level sanitized HTML blocks with per-block plain
 * text. Single `marked` + `htmlparser2` parse; no regex post-processing.
 */
export function renderSanitizedBlocks(markdown: string | null | undefined): SanitizedReleaseBlock[] {
  const src = sanitizeText(String(markdown ?? ''));
  if (!src.trim()) return [];
  try {
    const rendered = marked.parse(src, { async: false }) as string;
    const doc = parseDocument(rendered, { decodeEntities: true });
    const blocks: SanitizedReleaseBlock[] = [];
    let para: DomNode[] = [];
    const flushPara = (): void => {
      if (para.length === 0) return;
      const htmlBuf: string[] = ['<p>'];
      appendSanitizedHtml(para, htmlBuf);
      htmlBuf.push('</p>');
      const text = blockInnerText(para);
      para = [];
      if (text) blocks.push({ kind: 'para', html: htmlBuf.join(''), text });
    };
    for (const child of (doc.children as unknown as DomNode[]) ?? []) {
      if (!child || typeof child !== 'object') continue;
      if (child.type === 'text') {
        if (typeof child.data === 'string' && child.data.trim()) para.push(child);
        continue;
      }
      if (child.type !== 'tag') continue;
      const name = typeof child.name === 'string' ? child.name.toLowerCase() : '';
      if (name === 'br') {
        para.push(child);
        continue;
      }
      if (HTML_BLOCK_TAGS.has(name)) {
        flushPara();
        if (name === 'hr') {
          blocks.push({ kind: 'hr', html: '<hr>', text: '' });
          continue;
        }
        const htmlBuf: string[] = [];
        appendSanitizedHtml([child], htmlBuf);
        const text = blockInnerText([child]);
        if (!text) continue;
        const kind: SanitizedReleaseBlock['kind'] =
          name === 'p' ? 'para' : /^h[1-6]$/.test(name) ? 'heading' : (BLOCK_TAG_KIND[name] ?? 'other');
        blocks.push({ kind, html: htmlBuf.join(''), text });
        continue;
      }
      // Inline-level top node (link, code span, image, span): fold into paragraph.
      para.push(child);
    }
    flushPara();
    return blocks;
  } catch {
    return [];
  }
}

const PREVIEW_MIN_WORDS = 4;

/**
 * First substantive block text: skip headings, rules, and code dumps, and
 * skip short preamble one-liners ("Release schedule: Planning/11.1.").
 * Falls back to all blocks joined when nothing qualifies, so short notes
 * still preview in full.
 */
export function pickPreviewText(blocks: SanitizedReleaseBlock[]): string {
  for (const b of blocks) {
    if (b.kind === 'heading' || b.kind === 'hr' || b.kind === 'code') continue;
    if (!b.text) continue;
    if (b.text.split(/\s+/).filter(Boolean).length >= PREVIEW_MIN_WORDS) return b.text;
  }
  return blocks
    .map((b) => b.text)
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function escapeXml(s: string | null | undefined): string {
  return sanitizeText(String(s ?? ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
