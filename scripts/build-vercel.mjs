/* global console */
// Builds a Vercel deployment with the Build Output API (https://vercel.com/docs/build-output-api):
//   .vercel/output/static/                  the built web app, served by Vercel's CDN
//   .vercel/output/functions/api/index.func the Express API bundled into one ESM file
//   .vercel/output/config.json              routing, cache and security headers
// Run by Vercel as the project's build command; also runs locally (`npm run build:vercel`).
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '.vercel', 'output');
const fnDir = path.join(out, 'functions', 'api', 'index.func');

rmSync(out, { recursive: true, force: true });

execSync('npm run build', { cwd: root, stdio: 'inherit' });
cpSync(path.join(root, 'apps', 'web', 'dist'), path.join(out, 'static'), { recursive: true });

mkdirSync(fnDir, { recursive: true });
await build({
  entryPoints: [path.join(root, 'apps', 'server', 'src', 'vercel.ts')],
  outfile: path.join(fnDir, 'index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: 'linked',
  // PGlite is only loaded without DATABASE_URL, which the function refuses to start without.
  // pg-native is an optional pg add-on that is never installed.
  external: ['@electric-sql/pglite', 'pg-native'],
  // Bundled CommonJS dependencies (express, pg) call require() for Node built-ins.
  banner: {
    js: "import { createRequire as __wpCreateRequire } from 'node:module'; const require = __wpCreateRequire(import.meta.url);",
  },
  logLevel: 'info',
});

writeFileSync(
  path.join(fnDir, '.vc-config.json'),
  JSON.stringify(
    {
      runtime: 'nodejs22.x',
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      // Express reads and parses the body itself.
      shouldAddHelpers: false,
      // Covers the Simulation Lab's held "timeout" requests (SIM_HANG_MS) with room to spare.
      maxDuration: 30,
    },
    null,
    2,
  ),
);

// The same headers helmet sets on the API, applied to the static app shell.
const securityHeaders = {
  'Content-Security-Policy':
    "default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data: blob:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Origin-Agent-Cluster': '?1',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Permitted-Cross-Domain-Policies': 'none',
};
const noCache = { 'Cache-Control': 'no-cache' };

writeFileSync(
  path.join(out, 'config.json'),
  JSON.stringify(
    {
      version: 3,
      routes: [
        // API: every /api path goes to the one function, which sees the original URL.
        { src: '^/api(?:/.*)?$', dest: '/api/index' },
        // Static files. The service worker and shell must always revalidate, or users get stuck
        // on old versions; hashed assets never change.
        { src: '^/(?!api(?:/|$)).*$', headers: securityHeaders, continue: true },
        { src: '^/(sw\\.js|index\\.html|.*\\.webmanifest)$', headers: noCache, continue: true },
        {
          src: '^/assets/.*$',
          headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
          continue: true,
        },
        { handle: 'filesystem' },
        // Client-side routes fall back to the SPA shell.
        { src: '^/(?!api(?:/|$)).*$', dest: '/index.html', headers: noCache },
      ],
    },
    null,
    2,
  ),
);

console.log(`Vercel build output written to ${path.relative(root, out)}`);
