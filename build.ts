import { build } from 'vite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function buildProduction(): Promise<void> {
  // Single canonical site publication timestamp, shared by the SSR bundle
  // (Step 1) and the client bundle (Step 2) so markup can never drift
  // across a minute boundary and cause a hydration mismatch.
  const siteBuiltAt = process.env.SITE_BUILT_AT ?? new Date().toISOString();
  process.env.SITE_BUILT_AT = siteBuiltAt;
  const siteDefine = { __SITE_BUILT_AT__: JSON.stringify(siteBuiltAt) };

  console.log('Step 1: Building SSR bundle...');

  // First, build the SSR bundle
  await build({
    define: siteDefine,
    build: {
      ssr: true,
      outDir: 'dist-ssr',
      rollupOptions: {
        // Point the SSR build at the shared SSR entry module.
        input: './src/main-ssr.tsx',
      },
    },
  });

  console.log('Step 2: Building client bundle...');

  // Build the client
  await build({
    configFile: './vite.config.ts',
    define: siteDefine,
    build: {
      outDir: 'dist',
      emptyOutDir: true,
    }
  });

  console.log('Step 3: Injecting React SSR content into production HTML...');

  // Import the freshly built SSR bundle and render the app to an HTML string.
  // Non-literal specifier: the file only exists after the SSR build above,
  // so it must not be statically resolved by tsc.
  const ssrEntry = './dist-ssr/main-ssr.js';
  const { renderSSRToHTML, buildMetaTags } = (await import(ssrEntry)) as {
    renderSSRToHTML: () => string;
    buildMetaTags: () => string;
  };

  // Read the built index.html
  const indexPath = join(__dirname, 'dist', 'index.html');
  let html = readFileSync(indexPath, 'utf-8');

  // Inject meta tags from appConfig
  const metaTags = buildMetaTags();

  html = html.replace('</head>', `${metaTags}\n  </head>`);

  // Inject the SSR content
  const projectsHTML = renderSSRToHTML();
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root">${projectsHTML}</div>`
  );

  // Inline hashed CSS generated during the client build so styles work without JS
  const cssLinkRegex = /<link rel="stylesheet"[^>]*href="([^"]+\.css)"[^>]*>/g;
  let cssMatch: RegExpExecArray | null;
  const inlineChunks: string[] = [];

  while ((cssMatch = cssLinkRegex.exec(html)) !== null) {
    const href = cssMatch[1];

    // Only inline the compiled asset CSS; leave other linked stylesheets alone
    if (!href.startsWith('/assets/')) {
      continue;
    }

    const cssFilePath = join(__dirname, 'dist', href.replace(/^\//, ''));
    if (!existsSync(cssFilePath)) {
      continue;
    }

    const cssContent = readFileSync(cssFilePath, 'utf-8');
    inlineChunks.push(cssContent);
    html = html.replace(cssMatch[0], '');
  }

  if (inlineChunks.length > 0) {
    const inlineTag = `<style data-ssr-inline>${inlineChunks.join('\n')}</style>`;
    html = html.replace('</head>', `  ${inlineTag}\n  </head>`);
  }

  // Write back the modified HTML
  writeFileSync(indexPath, html);

  console.log('✓ Production build complete with SSR content!');
}

buildProduction().catch(console.error);
