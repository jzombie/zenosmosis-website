/**
 * Unit tests for the schema-v18 release-preview pipeline: heading
 * classifier, truncation-pointer filter, preview block accumulation,
 * leading-boilerplate budget math, trimRelease cap behavior, and the
 * feed post-quota merge. Run with `npm test` (node --test).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractReleasePreview,
  leadingBoilerplateTextLength,
  pickPreviewBlocks,
  pickPreviewText,
  renderSanitizedBlocks,
  resolveReleasePreview,
  type PortfolioGraphRelease,
} from './build-utils.ts';
import { trimRelease } from '../fetch-graph.ts';
import { mergeFeedItems } from '../generate-feeds.ts';

const release = (over: Partial<PortfolioGraphRelease>): PortfolioGraphRelease => ({
  tag_name: 'v1.0.0',
  ...over,
});

void describe('heading classifier', () => {
  void it('bracketed version heading beats install + usage boilerplate', () => {
    const got = extractReleasePreview(
      release({
        description_sections: [
          { heading: 'Install demo v1', body: 'Supported platforms: Linux, macOS, Windows.' },
          { heading: 'Usage', body: 'CLI help dump with many words and commands here now.' },
          { heading: '[0.58.0-alpha] - 2026-12-25', body: '### Added\n\n- Automatically generated Usage section in release notes (#453).' },
        ],
      }),
      220,
    );
    assert.match(got, /Automatically generated Usage section/);
  });

  void it('unbracketed version headings win tier 1 over an earlier substantial section', () => {
    for (const heading of ['v1.2.3', '1.2.3 - 2026-12-25']) {
      const got = extractReleasePreview(
        release({
          description_sections: [
            { heading: 'Notes', body: 'Earlier substantial preamble with plenty of words to pass two hundred characters easily yes indeed. '.repeat(2) },
            { heading, body: '- The actual versioned change bullet with enough words.' },
          ],
        }),
        220,
      );
      assert.match(got, /actual versioned change/, heading);
    }
  });

  void it("GitHub \"What's Changed\" beats New Contributors / Full Changelog tails", () => {
    const got = extractReleasePreview(
      release({
        description_sections: [
          { heading: "What's Changed", body: '- First real change bullet with plenty of words in it.' },
          { heading: 'New Contributors', body: '- @someone made their first contribution in this release here.' },
          { heading: 'Full Changelog', body: 'https://example.com/compare/v1...v2' },
        ],
      }),
      220,
    );
    assert.match(got, /First real change bullet/);
  });

  void it('QEMU multi-section layout previews System emulation, not the tail', () => {
    const got = extractReleasePreview(
      release({
        description_sections: [
          { heading: null, body: 'Commit preamble with several words in this paragraph here.' },
          { heading: 'Upstream QEMU 11.1.4 release notes', body: 'Source: https://wiki.qemu.org/ChangeLog/11.1 (covers series)\n\nRelease schedule: Planning/11.1.' },
          {
            heading: 'System emulation',
            body: '### Removed features\n\n- glusterfs (deprecated since v9.2) has been removed entirely now.\n' +
              '- Additional removed feature bullet with several words of detail here.\n'.repeat(6),
          },
          { heading: 'User-mode emulation', body: '- Add emulation for preadv2() and pwritev2() syscalls with more words.' },
          { heading: 'Tools and other binaries', body: '_Truncated for length — full notes: https://wiki.qemu.org/ChangeLog/11.1_' },
        ],
      }),
      280,
    );
    assert.match(got, /glusterfs/);
    assert.doesNotMatch(got, /preadv2/);
  });

  void it('upstream asset wins and reports no section heading', () => {
    const resolved = resolveReleasePreview(
      release({
        upstream_release_notes: 'Upstream changelog bullet with enough words here.',
        description_sections: [{ heading: '[1.0.0]', body: '- local bullet with enough words here too' }],
      }),
    );
    assert.equal(resolved?.heading, null);
    assert.equal(resolved?.fromSection, false);
    assert.match(resolved?.source ?? '', /Upstream changelog bullet/);
  });

  void it('anchored lone truncation pointers are skipped, longer or not', () => {
    const got = extractReleasePreview(
      release({
        description_sections: [
          { heading: 'System emulation', body: '- A substantive emulation change bullet with enough words in it.' },
          { heading: 'Tools', body: `Truncated for length — full notes: https://example.com/${'a'.repeat(300)}` },
        ],
      }),
      220,
    );
    assert.match(got, /substantive emulation change/);
  });

  void it('a changelog entry merely mentioning truncation is not dropped', () => {
    const got = extractReleasePreview(
      release({
        description_sections: [
          { heading: 'Install demo v1', body: 'Supported platforms: Linux, macOS and Windows are all supported here.' },
          { heading: '[1.0.0]', body: '### Fixed\n\n- Fixed truncated for length handling so long notes survive intact now.' },
        ],
      }),
      220,
    );
    assert.match(got, /Fixed truncated for length handling/);
  });

  void it('Source: provenance paragraph is stripped from section previews', () => {
    const got = extractReleasePreview(
      release({
        description_sections: [
          { heading: 'Upstream wimlib 1.14.5 release notes', body: 'Source: wimlib-1.14.5.tar.gz NEWS.md (pinned build source; also at https://wimlib.net/downloads/)\n\n- Fixed excessive progress messages from wimlib-imagex in this release now.' },
        ],
      }),
      220,
    );
    assert.match(got, /^Fixed excessive progress messages/);
    assert.doesNotMatch(got, /^Source:/);
  });
});

void describe('preview block accumulation', () => {
  const md = [
    '### Removed features',
    '',
    '- glusterfs bullet with several words in it.',
    '',
    '### Deprecated',
    '',
    '- low level option bullet with several words too.',
    '',
    'A closing paragraph with several more words here.',
  ].join('\n');

  void it('accumulates past short blocks and headings until maxLen', () => {
    const blocks = renderSanitizedBlocks(md);
    const picked = pickPreviewBlocks(blocks, 100);
    assert.ok(picked.length >= 2);
    const text = pickPreviewText(blocks, 100);
    assert.match(text, /glusterfs/);
    assert.match(text, /low level option/);
  });

  void it('stops after a single block that already fills the budget', () => {
    const blocks = renderSanitizedBlocks(`- ${'word '.repeat(60)}`);
    assert.equal(pickPreviewBlocks(blocks, 100).length, 1);
  });
});

void describe('leadingBoilerplateTextLength', () => {
  void it('counts leading install/usage including heading lengths', () => {
    // Bodies: "Install body words here." (24) and "Usage body words here." (22),
    // each +1 block separator, plus heading length +1 each: (24+1+9+1) + (22+1+5+1) = 64.
    const n = leadingBoilerplateTextLength(
      release({
        description_sections: [
          { heading: 'Install x', body: 'Install body words here.' },
          { heading: 'Usage', body: 'Usage body words here.' },
          { heading: '[1.0.0]', body: '- A change bullet with enough words here.' },
        ],
      }),
    );
    assert.equal(n, 64);
  });

  void it('tail boilerplate does not inflate the budget', () => {
    const n = leadingBoilerplateTextLength(
      release({
        description_sections: [
          { heading: '[1.0.0]', body: '- A change bullet with enough words here.' },
          { heading: 'Checksums', body: 'deadbeefcafe checksums for every artifact here.' },
        ],
      }),
    );
    assert.equal(n, 0);
  });

  void it('a headless preamble stops the leading run', () => {
    const n = leadingBoilerplateTextLength(
      release({
        description_sections: [
          { heading: null, body: 'Headless preamble paragraph with several words.' },
          { heading: 'Install x', body: 'Install body words here.' },
        ],
      }),
    );
    assert.equal(n, 0);
  });
});

void describe('trimRelease cap behavior', () => {
  void it('wasCapped is false when every block fits, even if total text overshoots', () => {
    const para = (word: string, marker: string): string => `${word} `.repeat(350).trim() + ` ${marker}`;
    const trimmed = trimRelease(
      release({ description: `${para('alpha', 'FIRSTEND')}\n\n${para('beta', 'SECONDEND')}` }),
    );
    assert.equal(trimmed.wasCapped, false);
    assert.match(trimmed.fullHtml ?? '', /SECONDEND/);
  });

  void it('extends the cap in order so a section preview block is never cut', () => {
    const preamble = `${'preamble '.repeat(600).trim()}`;
    const bullet = '- glusterfs bullet words here now with detail.';
    const tail = `TAILMARKER ${'tail '.repeat(20).trim()}`;
    const trimmed = trimRelease(
      release({
        description: `${preamble}\n\n## System emulation\n\n${bullet}\n\n## Tail\n\n${tail}`,
        description_sections: [
          { heading: null, body: preamble },
          { heading: 'System emulation', body: bullet },
          { heading: 'Tail', body: tail },
        ],
      }),
    );
    assert.match(trimmed.preview ?? '', /glusterfs bullet/);
    assert.match(trimmed.fullHtml ?? '', /glusterfs bullet/);
    assert.doesNotMatch(trimmed.fullHtml ?? '', /TAILMARKER/);
    assert.equal(trimmed.wasCapped, true);
  });

  void it('reference-link divergence cannot drain the cap or flip wasCapped', () => {
    // The section body parsed in isolation keeps "[the guide][ref]"
    // literal; the full document resolves it against the bottom-of-file
    // definition, so contributor text never matches a full block. The
    // extension scan must stay bounded: tail dropped, wasCapped true.
    const preamble = `${'preamble '.repeat(600).trim()}`;
    const bullet = '- See [the guide][ref] for details on this change.';
    const tail = `TAILMARKER ${'tail '.repeat(20).trim()}`;
    const trimmed = trimRelease(
      release({
        description: `${preamble}\n\n## System emulation\n\n${bullet}\n\n## Tail\n\n${tail}\n\n[ref]: https://example.com/guide`,
        description_sections: [
          { heading: null, body: preamble },
          { heading: 'System emulation', body: bullet },
          { heading: 'Tail', body: `${tail}\n\n[ref]: https://example.com/guide` },
        ],
      }),
    );
    assert.match(trimmed.preview ?? '', /the guide/);
    assert.doesNotMatch(trimmed.fullHtml ?? '', /TAILMARKER/);
    assert.equal(trimmed.wasCapped, true);
  });
});

void describe('mergeFeedItems post quota', () => {
  const item = (kind: 'release' | 'post', date: string, id: string) => ({
    kind,
    title: id,
    url: `https://example.com/${id}`,
    publishedDate: date,
    updatedDate: date,
    description: id,
    tags: [],
  });

  void it('backfills newest posts when releases would flush them out', () => {
    const releases = [5, 4, 3, 2, 1].map((d) => item('release', `2026-01-0${d}T00:00:00Z`, `r${d}`));
    const posts = [2, 1].map((d) => item('post', `2025-12-0${d}T00:00:00Z`, `p${d}`));
    const merged = mergeFeedItems(releases, posts, 5, 2);
    assert.equal(merged.length, 5);
    assert.deepEqual(
      merged.map((i) => i.title),
      ['r5', 'r4', 'r3', 'p2', 'p1'],
    );
  });

  void it('deduplicates by URL and keeps newest-first order', () => {
    const releases = [item('release', '2026-01-02T00:00:00Z', 'dup'), item('release', '2026-01-01T00:00:00Z', 'old')];
    const posts = [item('post', '2026-01-03T00:00:00Z', 'dup')];
    const merged = mergeFeedItems(releases, posts, 50, 10);
    assert.deepEqual(
      merged.map((i) => i.title),
      ['dup', 'old'],
    );
    assert.equal(new Set(merged.map((i) => i.url)).size, merged.length);
  });

  void it('never exceeds maxItems when maxItems < postMinItems', () => {
    const releases = [3, 2, 1].map((d) => item('release', `2026-01-0${d}T00:00:00Z`, `r${d}`));
    const posts = [5, 4, 3, 2, 1].map((d) => item('post', `2025-12-0${d}T00:00:00Z`, `p${d}`));
    const merged = mergeFeedItems(releases, posts, 2, 10);
    assert.equal(merged.length, 2);
  });

  void it('duplicate post URLs do not inflate the post quota', () => {
    const releases = [3, 2, 1].map((d) => item('release', `2026-01-0${d}T00:00:00Z`, `r${d}`));
    // Five entries but only two unique post URLs (p1 repeated on purpose,
    // titles remapped below so dedup is proven to key on URL, not title).
    const posts = [
      item('post', '2025-12-02T00:00:00Z', 'p2'),
      item('post', '2025-12-01T00:00:00Z', 'p1'),
      item('post', '2025-11-30T00:00:00Z', 'p1'),
      item('post', '2025-11-29T00:00:00Z', 'p1'),
      item('post', '2025-11-28T00:00:00Z', 'p1'),
    ].map((p, i) => (i === 0 ? p : { ...p, title: `p1-copy-${i}` }));
    // URLs collide on p1 (helper builds url from id), titles differ.
    const merged = mergeFeedItems(releases, posts, 5, 10);
    assert.equal(merged.length, 5);
    assert.equal(merged.filter((i) => i.kind === 'post').length, 2);
    assert.equal(new Set(merged.map((i) => i.url)).size, merged.length);
  });
});
