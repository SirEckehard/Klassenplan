// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/// <reference types="vitest" />
/// <reference types="vite/client" />
import { defineConfig } from 'vitest/config';
import type { PreRenderedChunk, PreRenderedAsset } from 'rolldown';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import viteCompression from 'vite-plugin-compression';
import path from 'path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Alias, PluginOption } from 'vite';
import {
  LEGAL_PAGE_URL_TOKENS,
  readLegalPageUrls,
} from './src/config/legalPageUrls.ts';
import { readContactEmail } from './src/config/contactEmail.ts';
import { thirdPartyLicenses } from './scripts/utils/thirdPartyLicenses.ts';
import { iconWeightsPlugin } from './scripts/utils/iconWeights.ts';
import {
  BACKUP_FILE_EXTENSION,
  BACKUP_FILE_MEDIA_TYPE,
} from './src/config/backupFile.ts';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

// Read from the manifest rather than from `npm_package_version`, which only
// npm scripts set: `npx vite build` would ship "0.0.0" as the version, and
// the update check and the changelog badge compare against it.
const appVersion = (
  JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
    version: string;
  }
).version;

// The operator's own legal pages (IMPRINT_URL / PRIVACY_URL, decision 0012).
// Validated here, so a typo fails the build instead of shipping the pages of
// klassenplan.de on somebody else's instance.
const legalPageUrls = readLegalPageUrls(process.env);
const contactEmail = readContactEmail(process.env);

/**
 * In a build with its own legal pages, the klassenplan.de page modules are
 * swapped for forwarding pages. Aliasing the modules — rather than branching at
 * runtime — keeps their texts out of the bundle entirely.
 */
const legalPageAliases: Alias[] = [
  ...(legalPageUrls['/impressum']
    ? [
        {
          find: /^@\/pages\/Impressum$/,
          replacement: path.resolve(
            rootDir,
            'src/pages/legal/ImprintForward.tsx',
          ),
        },
      ]
    : []),
  ...(legalPageUrls['/datenschutz']
    ? [
        {
          find: /^@\/pages\/Datenschutz$/,
          replacement: path.resolve(
            rootDir,
            'src/pages/legal/PrivacyForward.tsx',
          ),
        },
      ]
    : []),
];

const SINGLE_QUOTE = String.fromCharCode(39);
const wrapInSingleQuotes = (value: string) =>
  SINGLE_QUOTE + value + SINGLE_QUOTE;

/**
 * Loads the Tailwind plugin, and fails the build saying why when it is missing
 * or broken: an inert stub in its place would produce a *successful* build of
 * a completely unstyled app, noticed only after deployment.
 */
const resolveTailwindcssPlugin = async (): Promise<PluginOption> => {
  let module: typeof import('@tailwindcss/vite');

  try {
    module = await import('@tailwindcss/vite');
  } catch (error) {
    throw new Error(
      'Failed to load @tailwindcss/vite. Without it the build emits no ' +
        'stylesheet at all. Run `npm install` and retry.',
      { cause: error },
    );
  }

  const pluginFactory = module?.default;

  if (typeof pluginFactory !== 'function') {
    throw new Error(
      '@tailwindcss/vite resolved but has no default export — the installed ' +
        'version is incompatible. Check the dependency in package.json.',
    );
  }

  return pluginFactory();
};
const tailwindcss = await resolveTailwindcssPlugin();

/**
 * Preloads the Latin subset of Atkinson Hyperlegible Next, the only font file a German or English
 * page needs. The stylesheet reveals it only once the CSS has been downloaded
 * and parsed, which queued the font behind the stylesheet (PageSpeed Insights:
 * network dependency tree) and let the swap land after the first paint. The
 * filename carries a content hash, so the link is written after bundling.
 */
const preloadPrimaryFont = (): PluginOption => ({
  name: 'klassenplan:preload-primary-font',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(_html, ctx) {
      const font = Object.keys(ctx.bundle ?? {}).find((fileName) =>
        /^assets\/atkinson-hyperlegible-next-latin-wght-normal-[^/]+\.woff2$/.test(
          fileName,
        ),
      );
      if (!font) {
        throw new Error(
          'The Atkinson Hyperlegible Next Latin font is missing from the bundle; update ' +
            'preloadPrimaryFont in vite.config.ts to the new file name.',
        );
      }
      return [
        {
          tag: 'link',
          attrs: {
            rel: 'preload',
            href: `/${font}`,
            as: 'font',
            type: 'font/woff2',
            crossorigin: true,
          },
          injectTo: 'head',
        },
      ];
    },
  },
});
/**
 * Lists every file the app may ask for once it has loaded — the chunks, the
 * workers, the stylesheet, the fonts — in `offline-files.json`. Where no
 * service worker can precache them (an origin without HTTPS, a private
 * window), `warmOfflineFiles` (`src/utils/performance/offlineWarmup.ts`)
 * loads them into the browser's cache instead, so the whole app works offline
 * there too. Written after bundling, since the names carry content hashes.
 */
const offlineFileList = (): PluginOption => ({
  name: 'klassenplan:offline-file-list',
  apply: 'build',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle)
      .filter((fileName) => /\.(js|css|woff2)$/.test(fileName))
      .sort();
    this.emitFile({
      type: 'asset',
      fileName: 'offline-files.json',
      source: JSON.stringify(files),
    });
  },
});

// The licence texts of the bundled packages, `dist/third-party-licenses.txt`.
const licenses = thirdPartyLicenses(rootDir);

const isProductionBuild = process.env.NODE_ENV === 'production';

export default defineConfig({
  plugins: [
    tailwindcss,
    react(),
    preloadPrimaryFont(),
    // Only the icon weights the app draws go into the bundle.
    iconWeightsPlugin(),
    offlineFileList(),
    licenses.plugin,
    VitePWA({
      registerType: 'prompt',
      includeAssets: [
        'brand/master/klassenplan-mark.svg',
        'brand/master/klassenplan-mark-dark.svg',
        'brand/favicon/favicon-32.png',
        'brand/favicon/favicon-16.png',
        'brand/favicon/favicon.ico',
        'brand/favicon/favicon-16-dark.png',
        'brand/favicon/favicon-32-dark.png',
        'brand/favicon/favicon-48-dark.png',
        'brand/ios/apple-touch-icon-180.png',
        'brand/ios/apple-touch-icon-180-dark.png',
        'brand/android/android-chrome-maskable-192.png',
        'brand/android/android-chrome-maskable-512.png',
        'brand/android/android-chrome-maskable-192-dark.png',
        'brand/android/android-chrome-maskable-512-dark.png',
        'brand/app-store/app-store-1024-dark.png',
        // German start page screenshots for offline use, in the two sizes the
        // carousel picks on phones and desktops — its slides alone, whose
        // names begin with their number. Everything else under /preview/,
        // the close-ups beside the sections included, which only a large
        // screen shows, is cached at runtime once it has been shown.
        'preview/0*_de_*-{480,960}.avif',
      ],
      manifest: {
        id: '/',
        name: 'Klassenplan',
        short_name: 'Klassenplan',
        description:
          'Intelligente Sitzpläne für Schulen - effizient und datenschutzkonform',
        // Paper, as the app's own surface (`--surface-page`): the installed
        // app's title bar and its splash screen open on what the page shows,
        // not on the dark brand tile.
        theme_color: '#fcfbf8',
        background_color: '#fcfbf8',
        display: 'standalone',
        orientation: 'any',
        // The installed app is the workspace: it opens on the open class, not
        // on the start page that introduces it. The id keeps it the same app.
        start_url: '/generator',
        scope: '/',
        lang: 'de',
        dir: 'ltr',
        categories: ['education', 'productivity'],
        // A double-click on a backup opens it in the installed app (Chrome and
        // Edge on the desktop), which restores it (`useBackupFileLaunch`).
        file_handlers: [
          {
            action: '/generator',
            accept: { [BACKUP_FILE_MEDIA_TYPE]: [BACKUP_FILE_EXTENSION] },
          },
        ],
        // In the window that is already open rather than a second one: two
        // windows would write the same storage side by side.
        launch_handler: { client_mode: ['focus-existing', 'auto'] },
        shortcuts: [
          {
            name: 'Bibliothek',
            short_name: 'Bibliothek',
            description: 'Klassen, Räume und Sitzpläne',
            url: '/bibliothek',
            icons: [
              {
                src: 'brand/android/android-chrome-maskable-192.png',
                sizes: '192x192',
                type: 'image/png',
              },
            ],
          },
          {
            name: 'Exportieren',
            short_name: 'Exportieren',
            description: 'Den Sitzplan drucken oder als PDF speichern',
            url: '/export',
            icons: [
              {
                src: 'brand/android/android-chrome-maskable-192.png',
                sizes: '192x192',
                type: 'image/png',
              },
            ],
          },
        ],
        // AVIF: the browsers that show these (Chrome, Edge) all read it, and
        // the start page keeps no full-size WebP (generate-preview-images).
        screenshots: [
          {
            src: 'preview/03_sitzplan_de_light.avif',
            sizes: '2880x1920',
            type: 'image/avif',
            form_factor: 'wide',
            label: 'Sitzplan mit Kriterien im Inspektor',
          },
          {
            src: 'preview/02_editor_de_light.avif',
            sizes: '2880x1920',
            type: 'image/avif',
            form_factor: 'wide',
            label: 'Klassenraum-Editor mit Tischen und Raumelementen',
          },
          {
            src: 'preview/05_praesentation_de_light.avif',
            sizes: '1424x2236',
            type: 'image/avif',
            form_factor: 'narrow',
            label: 'Präsentationsmodus für die digitale Tafel und das Tablet',
          },
        ],
        icons: [
          {
            src: 'brand/favicon/favicon-32.png',
            sizes: '32x32',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'brand/android/android-chrome-maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'brand/android/android-chrome-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'brand/android/android-chrome-maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'brand/android/android-chrome-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'brand/master/klassenplan-mark.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          {
            src: 'brand/android/android-chrome-maskable-192-dark.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'brand/android/android-chrome-maskable-512-dark.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Use production mode for optimized bundles; fall back to dev mode locally
        mode: isProductionBuild ? 'production' : 'development',
        // registerType is 'prompt': the new service worker must wait until the
        // user confirms via ReloadPrompt (updateServiceWorker(true) sends
        // SKIP_WAITING). skipWaiting would activate it instantly and
        // contradict that model.
        skipWaiting: false,
        // clientsClaim only reaches pages no worker controls yet — a page that
        // already has one moves to the new worker when it activates, claim or
        // not. Without it the first visit stayed uncontrolled until a reload:
        // offline, every chunk it had not fetched yet failed although the
        // precache held it (decision 0009).
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // The start page screenshots are left to the runtime cache below; the
        // ones meant for offline use are listed in `includeAssets`.
        globIgnores: ['**/node_modules/**/*', 'preview/**'],
        // The carousel asks for its screenshots with the set's version
        // appended (`?v=…`, see HeroMockup). Ignoring it lets the precached
        // German ones above answer those requests; they are replaced together
        // with the rest of the precache, so they always match the page that
        // asks for them. The first two are Workbox's defaults.
        ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],
        // Every other navigation gets the app's shell from the precache, which
        // answered /robots.txt, /sitemap.xml or /.well-known/security.txt with
        // the app's 404 page. A path whose last segment has an extension is a
        // file, never a route.
        navigateFallbackDenylist: [/^[^?]*\/[^/?]+\.[a-z0-9]+(?:\?.*)?$/i],
        runtimeCaching: [
          {
            urlPattern: ({ request, url }) =>
              request.destination === 'font' &&
              url.pathname.startsWith('/fonts/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'local-fonts-cache-v1',
              expiration: {
                maxEntries: 16,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Cache-first is safe only because the URLs are versioned: a new
            // set of screenshots never shares a URL with the old one.
            urlPattern: ({ request, url }) =>
              request.destination === 'image' &&
              url.pathname.startsWith('/preview/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'preview-images-cache-v1',
              expiration: {
                maxEntries: 48,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: !isProductionBuild,
        type: 'module',
        // The dev server builds nothing into dev-dist, so the glob matches no
        // file and workbox-build warns on every start
        suppressWarnings: true,
      },
    }),
    viteCompression({
      algorithm: 'brotliCompress',
      ext: '.br',
      threshold: 1024,
      // HTML is deliberately excluded: scripts/prerender.mjs rewrites every
      // HTML file after the build, so a precompressed copy made here would go
      // stale and nginx (brotli_static on) would serve the pre-prerender shell
      // instead. nginx compresses HTML on the fly via `brotli on`.
      filter: /\.(js|mjs|json|css|svg)$/i,
    }),
  ],
  resolve: {
    // Order matters: the exact legal page aliases must win over the `@` prefix.
    alias: [
      ...legalPageAliases,
      { find: '@', replacement: path.resolve(rootDir, './src') },
    ],
  },
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    // Canonical origin, baked in at build time. Deriving it from
    // window.location.origin emits localhost URLs while prerendering and
    // staging-host URLs on preview deploys. The same SITE_URL variable drives
    // the sitemap and IndexNow scripts.
    'import.meta.env.VITE_SITE_URL': JSON.stringify(
      (process.env.SITE_URL ?? 'https://klassenplan.de').replace(/\/$/, ''),
    ),
    // Read by src/config/legalPages.ts. Unset, a placeholder that means
    // "the bundled page" and that the published image's start script can
    // replace (decision 0048).
    'import.meta.env.VITE_IMPRINT_URL': JSON.stringify(
      legalPageUrls['/impressum'] ?? LEGAL_PAGE_URL_TOKENS['/impressum'],
    ),
    'import.meta.env.VITE_PRIVACY_URL': JSON.stringify(
      legalPageUrls['/datenschutz'] ?? LEGAL_PAGE_URL_TOKENS['/datenschutz'],
    ),
    // Read by src/config/links.ts; empty keeps the maintainer's address.
    'import.meta.env.VITE_CONTACT_EMAIL': JSON.stringify(contactEmail),
  },
  server: {
    port: 3000,
    open: true,
    headers: {
      'Content-Security-Policy': [
        'default-src ' + wrapInSingleQuotes('self'),
        'script-src ' +
          wrapInSingleQuotes('self') +
          ' ' +
          wrapInSingleQuotes('unsafe-inline'),
        'style-src ' +
          wrapInSingleQuotes('self') +
          ' ' +
          wrapInSingleQuotes('unsafe-inline'),
        'font-src ' + wrapInSingleQuotes('self') + ' data:',
        'img-src ' + wrapInSingleQuotes('self') + ' data: blob:',
        'connect-src ' + wrapInSingleQuotes('self') + ' ws: wss:',
        'worker-src ' + wrapInSingleQuotes('self') + ' blob:',
        'frame-ancestors ' + wrapInSingleQuotes('none'),
        'base-uri ' + wrapInSingleQuotes('self'),
        'form-action ' + wrapInSingleQuotes('self'),
        'object-src ' + wrapInSingleQuotes('none'),
      ].join('; '),
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    },
  },
  build: {
    target: 'esnext',
    minify: 'oxc',
    sourcemap: false,
    // @ts-expect-error -- 'oxc' is supported by rolldown-vite at runtime but not yet in typedefs
    cssMinify: 'oxc',
    modulePreload: true,
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // No manualChunks: forcing group names made Rolldown merge the shared
        // app core into a "pdf-utils" chunk and created a vendor -> pdf-vendor
        // edge that pulled jspdf into every page load. Automatic splitting
        // keeps the lazily imported code (jspdf, routes) out of the entry graph.
        chunkFileNames: (chunkInfo: PreRenderedChunk) => {
          if (chunkInfo.facadeModuleId?.includes('node_modules')) {
            return 'vendor/[name]-[hash].js';
          }
          return 'chunks/[name]-[hash].js';
        },
        assetFileNames: (assetInfo: PreRenderedAsset) => {
          const fileName =
            typeof assetInfo.name === 'string'
              ? assetInfo.name
              : (assetInfo as { names?: string[] }).names?.[0] || 'asset';

          if (fileName.endsWith('.css')) {
            return 'css/[name]-[hash].css';
          }
          return 'assets/[name]-[hash][extname]';
        },
        entryFileNames: 'entry/[name]-[hash].js',
      },
      // These are aggressive. `moduleSideEffects: false` in particular tells
      // Rolldown that no module does anything on import, which is not true for
      // this app: `src/index.tsx` imports `@/hooks/useInstallPrompt` purely for
      // its `beforeinstallprompt` listener, and the i18n entry initialises
      // i18next at module scope. Both survive today only because other named
      // imports from the same modules keep them in the graph.
      //
      // Consequence for future work: a module whose *only* purpose is a
      // top-level side effect can be dropped silently — the build stays green
      // and the feature disappears. When adding one, either export something
      // the importer actually uses, or move the side effect into a function
      // that gets called. `npm run check:bundle` catches the size half of this;
      // it cannot catch a missing listener.
      treeshake: {
        moduleSideEffects: false,
        propertyReadSideEffects: false,
        unknownGlobalSideEffects: false,
      },
    },
    chunkSizeWarningLimit: 400,
    assetsInlineLimit: 4096,
    reportCompressedSize: true,
    cssCodeSplit: true,
  },
  worker: {
    format: 'es',
    plugins: () => [licenses.workerPlugin()],
    rolldownOptions: {
      output: {
        entryFileNames: 'workers/[name]-[hash].js',
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/setupTests.ts',
    // e2e/ holds Playwright specs, which must not run under Vitest.
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      // Opt-in via `npm run test:coverage` — measuring on every run would slow
      // the normal feedback loop down for no benefit.
      reporter: ['text-summary', 'html', 'lcov'],
      reportsDirectory: './coverage',
      // Listing every source file (not just the ones a test imports) makes
      // untested modules show up as 0 % instead of disappearing from the report.
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/__tests__/**',
        'src/**/*.d.ts',
        'src/setupTests.ts',
        'src/vite-env.d.ts',
        // Pure re-export barrels have no logic to cover.
        'src/**/index.ts',
        // Translation resources.
        'src/i18n/locales/**',
      ],
      // No thresholds yet: the first job is to make coverage visible, not to
      // gate CI on a number nobody has calibrated.
    },
  },
});
