// @vitest-environment node
/**
 * Three places must agree on which paths belong to the Worker: `isMcpPath`,
 * `run_worker_first` in wrangler.jsonc, and the service worker's denylist in
 * vite.config.ts. Miss one and the sign-in page silently becomes the app's HTML
 * in a real browser, which no unit test of the handler would notice.
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { isMcpPath } from './oauth';

const readConfig = (file: string) =>
  ts.parseConfigFileTextToJson(file, readFileSync(file, 'utf-8')).config;
const live = readConfig('wrangler.jsonc');
const example = readConfig('wrangler.example.jsonc');

const patterns: string[] = live.assets.run_worker_first;
const runsWorkerFirst = (path: string) =>
  patterns.some((p) => (p.endsWith('*') ? path.startsWith(p.slice(0, -1)) : p === path));

const source = /navigateFallbackDenylist: \[\/(.+)\/\]/.exec(readFileSync('vite.config.ts', 'utf-8'));
const denylist = new RegExp(source![1]);

const WORKER_PATHS = [
  '/mcp',
  '/authorize',
  '/oauth/token',
  '/oauth/register',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-protected-resource/mcp',
  '/api/garmin/activities',
];
const APP_PATHS = ['/', '/upload', '/history', '/chat', '/plan', '/settings', '/shoes', '/mcpx', '/authorized'];

describe('Worker routes', () => {
  it.each(WORKER_PATHS)('%s reaches the Worker', (path) => {
    expect(isMcpPath(path) || path.startsWith('/api/')).toBe(true);
    expect(runsWorkerFirst(path)).toBe(true);
    expect(denylist.test(path)).toBe(true);
    // Workbox matches path + query string together.
    expect(denylist.test(`${path}?a=1`)).toBe(true);
  });

  it.each(APP_PATHS)('%s stays with the app', (path) => {
    expect(isMcpPath(path)).toBe(false);
    expect(runsWorkerFirst(path)).toBe(false);
    expect(denylist.test(path)).toBe(false);
  });
});

describe('wrangler config', () => {
  it('has everything the MCP server needs', () => {
    expect(live.compatibility_flags).toContain('global_fetch_strictly_public');
    expect(live.kv_namespaces.map((n: any) => n.binding)).toEqual(['GARMIN_LINKS', 'OAUTH_KV']);
    expect(live.ratelimits.map((r: any) => r.name)).toEqual(['AUTH_LIMITER', 'MCP_LIMITER']);
  });

  it('matches the example apart from the KV id', () => {
    const withoutIds = (config: any) => ({
      ...config,
      kv_namespaces: config.kv_namespaces.map((n: any) => n.binding),
    });
    expect(withoutIds(example)).toEqual(withoutIds(live));
  });
});
