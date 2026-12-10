/**
 * Pre-build data preparation: fetch portfolio-graph.json ONCE and derive
 * every generated artifact from that single point-in-time snapshot, so
 * graphSnapshot.ts, llms.txt, llms-full.txt, and releases.* can never
 * reflect different upstream commits.
 *
 * Runs before `tsc -b` (see package.json "build") so the freshly written
 * src/data/graphSnapshot.ts is type-checked along with everything else.
 *
 * Offline behavior: a failed fetch degrades per-generator (snapshot
 * fallback / local-only data) for ad-hoc builds, and fails loudly under
 * CI so a degraded artifact can never deploy silently.
 */
import { fetchGraph } from './lib/build-utils.ts';
import type { PortfolioGraph } from './lib/build-utils.ts';
import { fetchGraphSnapshot } from './fetch-graph.ts';
import { generateLlms } from './generate-llms.ts';
import { generateFeeds } from './generate-feeds.ts';
import { generateSitemap } from './generate-sitemap.ts';

async function prepareData(): Promise<void> {
  console.log('Step 0: Fetching portfolio graph snapshot...');

  let graph: PortfolioGraph | null = null;
  try {
    graph = await fetchGraph();
  } catch (err) {
    if (process.env.CI) {
      throw new Error(`portfolio graph fetch failed: ${(err as Error).message}`, { cause: err });
    }
    console.warn(`[prepare] graph fetch failed (${(err as Error).message}); generators use fallbacks.`);
  }

  console.log('Step 0a: Trimming portfolio graph snapshot...');
  await fetchGraphSnapshot(graph);

  console.log('Step 0b: Generating llms.txt / llms-full.txt...');
  await generateLlms(graph);

  console.log('Step 0c: Generating releases feeds (graph releases + blog posts)...');
  const { contentDate } = await generateFeeds({ graph });

  console.log('Step 0d: Generating sitemap.xml (content-driven lastmod)...');
  generateSitemap({ lastmod: contentDate });
}

prepareData().catch((err: unknown) => {
  console.error(`[prepare] ${(err as Error).message}`);
  process.exit(1);
});
