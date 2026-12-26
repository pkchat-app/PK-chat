import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const configDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  const isCapacitorBuild = process.env.CAPACITOR_BUILD === 'true';
  const isGitHubPagesBuild = process.env.GITHUB_PAGES === 'true';
  const resolvedBase = isCapacitorBuild ? './' : isGitHubPagesBuild ? '/PK-chat/' : '/';
  return {
    base: resolvedBase,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: null,
        filename: 'pwa-workbox-sw.js',
        manifest: false,
        includeAssets: ['manifest.json', 'sw.js'],
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,jpeg,svg,woff2}'],
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/privacy/, /^\/delete-account/],
          runtimeCaching: [
            {
              urlPattern: ({url}) => url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      {
        name: 'pkchat-preview-ads-api-fallback',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const urlPath = (req.url || '').split('?')[0];
            if (req.method !== 'GET' || (urlPath !== '/api/ads/config' && urlPath !== '/api/ads/public')) {
              return next();
            }
            const fallbackConfig = {
              billingLibraryVersion: '8.0.0',
              smallAdPriceUsd: 5,
              largeAdPriceUsd: 10,
              unlimitedAdPriceUsd: 100,
              unlimitedAdDurationDays: 60,
              unlimitedAdSku: 'pk_ad_unlimited_2m_100usd',
              annualProPriceUsd: 5,
              freeTrialDays: 365,
              smallAdSku: 'pk_ad_single_5usd',
              largeAdSku: 'pk_ad_pack2_10usd',
              annualProSku: 'pk_pro_annual_5usd',
              updatedAt: new Date().toISOString(),
            };
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            if (urlPath === '/api/ads/config') {
              res.end(JSON.stringify(fallbackConfig));
              return;
            }
            res.end(
              JSON.stringify({
                ads: [],
                page: 1,
                pageSize: 10,
                total: 0,
                totalPages: 1,
                hasMore: false,
                config: fallbackConfig,
              })
            );
          });
        },
        configurePreviewServer(server) {
          server.middlewares.use((req, res, next) => {
            const urlPath = (req.url || '').split('?')[0];
            if (req.method !== 'GET' || (urlPath !== '/api/ads/config' && urlPath !== '/api/ads/public')) {
              return next();
            }
            const fallbackConfig = {
              billingLibraryVersion: '8.0.0',
              smallAdPriceUsd: 5,
              largeAdPriceUsd: 10,
              unlimitedAdPriceUsd: 100,
              unlimitedAdDurationDays: 60,
              unlimitedAdSku: 'pk_ad_unlimited_2m_100usd',
              annualProPriceUsd: 5,
              freeTrialDays: 365,
              smallAdSku: 'pk_ad_single_5usd',
              largeAdSku: 'pk_ad_pack2_10usd',
              annualProSku: 'pk_pro_annual_5usd',
              updatedAt: new Date().toISOString(),
            };
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            if (urlPath === '/api/ads/config') {
              res.end(JSON.stringify(fallbackConfig));
              return;
            }
            res.end(
              JSON.stringify({
                ads: [],
                page: 1,
                pageSize: 10,
                total: 0,
                totalPages: 1,
                hasMore: false,
                config: fallbackConfig,
              })
            );
          });
        },
      },
      {
        name: 'pkchat-github-pages-404',
        closeBundle() {
          const distDir = path.resolve(configDir, 'dist');
          const indexHtmlPath = path.join(distDir, 'index.html');
          const fallback404Path = path.join(distDir, '404.html');
          if (fs.existsSync(indexHtmlPath)) {
            fs.copyFileSync(indexHtmlPath, fallback404Path);
          }
        },
      },
    ],
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(configDir, '.'),
      },
    },
    optimizeDeps: {
      holdUntilCrawlEnd: true,
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        '@supabase/supabase-js',
        '@capacitor/core',
        '@capacitor/push-notifications',
        'jsqr',
        'leaflet',
        'qrcode',
      ],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
