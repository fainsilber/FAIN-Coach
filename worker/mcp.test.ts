// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { escapeHtml } from './consentPage';
import { readLink, saveLink } from './garminClient';
import { linkKeyFor } from './garminTokens';
import worker, { type Env } from './index';
import { pacePerKm, toLaps, toRun } from './mcpTools';
import { isAllowedRedirect } from './oauth';
import { fakeKV } from './testing/fakeKV';

const ORIGIN = 'https://coach.example';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const CODE = 'fc_test-link-code-0123456789';
const VERIFIER = 'verifier-0123456789-0123456789-0123456789-xyz';
const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

const jwt = `h.${btoa(JSON.stringify({ exp: 4_000_000_000 }))}.s`;
const link = {
  tokens: { di_token: jwt, di_refresh_token: 'refresh-secret', di_client_id: 'C' },
  createdAt: '2026-01-01',
};

let env: Env & { GARMIN_LINKS: ReturnType<typeof fakeKV>; OAUTH_KV: ReturnType<typeof fakeKV> };
let garmin: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  env = { GARMIN_LINKS: fakeKV(), OAUTH_KV: fakeKV(), PUBLIC_ORIGIN: ORIGIN };
  garmin = vi.fn();
  vi.stubGlobal('fetch', garmin);
  await saveLink(env.GARMIN_LINKS, CODE, link);
});
afterEach(() => vi.unstubAllGlobals());

const send = (path: string, init?: RequestInit) =>
  worker.fetch(new Request(`${ORIGIN}${path}`, { redirect: 'manual', ...init }), env, ctx);

async function register(redirect = CALLBACK): Promise<Response> {
  return send('/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: '<script>alert(1)</script>',
      redirect_uris: [redirect],
      token_endpoint_auth_method: 'none',
    }),
  });
}

async function authorizeUrl(extra: Record<string, string> = {}): Promise<string> {
  const { client_id } = (await (await register()).json()) as { client_id: string };
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(VERIFIER));
  const params = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: CALLBACK,
    scope: 'runs:read',
    state: 's',
    code_challenge: Buffer.from(digest).toString('base64url'),
    code_challenge_method: 'S256',
    ...extra,
  });
  return `/authorize?${params}`;
}

async function submit(url: string, fields: Record<string, string>): Promise<Response> {
  const page = await send(url);
  const handle = /name="handle" value="([^"]+)"/.exec(await page.text())![1];
  return send(url, {
    method: 'POST',
    headers: { Cookie: page.headers.get('Set-Cookie')!.split(';')[0] },
    body: new URLSearchParams({ handle, ...fields }),
  });
}

async function signIn(): Promise<string> {
  const url = await authorizeUrl();
  const res = await submit(url, { decision: 'approve', linkCode: CODE });
  expect(res.status).toBe(302);
  const redirect = new URL(res.headers.get('Location')!);
  expect(redirect.origin + redirect.pathname).toBe(CALLBACK);
  const token = await send('/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: redirect.searchParams.get('code')!,
      redirect_uri: CALLBACK,
      client_id: new URLSearchParams(url.split('?')[1]).get('client_id')!,
      code_verifier: VERIFIER,
    }),
  });
  return ((await token.json()) as { access_token: string }).access_token;
}

const mcp = (token: string, method: string, params: object = {}, headers = {}) =>
  send('/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });

async function callTool(token: string, name: string, args: object) {
  const text = await (await mcp(token, 'tools/call', { name, arguments: args })).text();
  const json = text.startsWith('{') ? text : /^data: (\{.*)$/m.exec(text)![1];
  return JSON.parse(json).result as { isError?: boolean; content: [{ text: string }] };
}

const rawRun = (over: object = {}) => ({
  activityId: 7,
  activityName: 'Long run',
  activityType: { typeKey: 'running' },
  startTimeLocal: '2026-07-05 08:00:00',
  distance: 10000,
  duration: 3000,
  averageHR: 150,
  startLatitude: 32.1,
  ownerFullName: 'Private Person',
  ...over,
});

describe('encryption at rest', () => {
  it('stores nothing readable, and only the right code opens it', async () => {
    const stored = env.GARMIN_LINKS.store.get(await linkKeyFor(CODE))!;
    expect(stored).not.toContain('refresh-secret');
    expect((await readLink(env.GARMIN_LINKS, CODE))?.tokens).toEqual(link.tokens);

    // The same bytes filed under another code must not open.
    env.GARMIN_LINKS.store.set(await linkKeyFor('fc_other'), stored);
    await expect(readLink(env.GARMIN_LINKS, 'fc_other')).rejects.toThrow();
  });

  it('encrypts a link saved before encryption existed, on first use', async () => {
    const key = await linkKeyFor('fc_old');
    env.GARMIN_LINKS.store.set(key, JSON.stringify(link));
    expect(await readLink(env.GARMIN_LINKS, 'fc_old')).toEqual(link);
    expect(env.GARMIN_LINKS.store.get(key)).not.toContain('refresh-secret');
    expect(await readLink(env.GARMIN_LINKS, 'fc_old')).toEqual(link);
  });
});

describe('who may connect', () => {
  it.each([
    ['https://claude.ai/api/mcp/auth_callback', true],
    ['https://claude.com/api/mcp/auth_callback', true],
    ['http://localhost:4321/callback', true],
    ['http://127.0.0.1:9/callback', true],
    ['https://claude.ai.evil.example/api/mcp/auth_callback', false],
    ['https://claude.ai/elsewhere', false],
    ['http://localhost.evil.example/callback', false],
    ['http://localhost@evil.example/callback', false],
    ['https://localhost/callback', false],
    ['nonsense', false],
  ])('%s → %s', (uri, allowed) => expect(isAllowedRedirect(uri)).toBe(allowed));

  it('refuses to register any other app', async () => {
    expect((await register('https://evil.example/cb')).status).toBe(400);
  });
});

describe('consent page', () => {
  it('escapes the client name and cannot be framed', async () => {
    const res = await send(await authorizeUrl());
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).not.toContain('<script>');
    expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(escapeHtml(`"'<&>`)).not.toMatch(/["'<>]/);
  });

  it('refuses a wrong link code, and issues nothing', async () => {
    const res = await submit(await authorizeUrl(), { decision: 'approve', linkCode: 'fc_wrong' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('not recognised');
    expect([...env.OAUTH_KV.store.keys()].some((k) => k.startsWith('grant:'))).toBe(false);
  });

  it('refuses a form without its browser cookie (forged submit)', async () => {
    const url = await authorizeUrl();
    const handle = /name="handle" value="([^"]+)"/.exec(await (await send(url)).text())![1];
    const res = await send(url, {
      method: 'POST',
      body: new URLSearchParams({ handle, decision: 'approve', linkCode: CODE }),
    });
    expect(res.status).toBe(400);
  });

  it('sends the user back when they cancel', async () => {
    const res = await submit(await authorizeUrl(), { decision: 'deny' });
    expect(res.headers.get('Location')).toContain('error=access_denied');
  });

  it('refuses sign-in without PKCE', async () => {
    const res = await send((await authorizeUrl()).replace(/&code_challenge[^&]*/g, ''));
    expect(res.headers.get('Location') ?? (await res.text())).toMatch(/error|PKCE/);
  });

  it('is rate limited', async () => {
    env.AUTH_LIMITER = { limit: async () => ({ success: false }) } as unknown as RateLimit;
    expect((await send('/authorize?x=1')).status).toBe(429);
    expect((await send('/api/garmin/link', { method: 'POST', body: '{}' })).status).toBe(429);
  });
});

describe('/mcp access', () => {
  it('refuses no token, a made-up token, and a raw link code', async () => {
    const res = await send('/mcp', { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain('oauth-protected-resource');
    expect((await mcp('nope', 'tools/list')).status).toBe(401);
    expect((await mcp(CODE, 'tools/list')).status).toBe(401);
  });

  it('gives a signed-in client read-only tools', async () => {
    const res = await (await mcp(await signIn(), 'tools/list')).text();
    for (const name of ['list_runs', 'get_run', 'get_training_summary']) expect(res).toContain(name);
    expect(res).not.toContain('"readOnlyHint":false');
  });

  it('never opens the app API with an MCP token', async () => {
    const res = await send('/api/garmin/activity/1.tcx', {
      headers: { Authorization: `Bearer ${await signIn()}` },
    });
    expect(res.status).toBe(401);
    expect(garmin).not.toHaveBeenCalled();
  });

  it('keeps the link code out of storage in readable form', async () => {
    await signIn();
    const everything = [...env.OAUTH_KV.store, ...env.GARMIN_LINKS.store].flat().join('\n');
    expect(everything).not.toContain(CODE);
  });

  it('refuses other websites and enforces the per-user limit', async () => {
    const token = await signIn();
    expect((await mcp(token, 'tools/list', {}, { Origin: 'https://evil.example' })).status).toBe(403);
    env.MCP_LIMITER = { limit: async () => ({ success: false }) } as unknown as RateLimit;
    expect((await mcp(token, 'tools/list')).status).toBe(429);
  });

  it('stops working as soon as Garmin is disconnected', async () => {
    const token = await signIn();
    const res = await send('/api/garmin/link', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${CODE}` },
    });
    expect(res.status).toBe(200);
    expect((await mcp(token, 'tools/list')).status).toBe(401);
  });

  it('answers unknown discovery paths with 404, not the app', async () => {
    expect((await send('/.well-known/openid-configuration')).status).toBe(404);
    expect((await send('/.well-known/oauth-protected-resource/mcp')).status).toBe(200);
  });
});

describe('tools', () => {
  it('list_runs returns runs only, without location or profile data', async () => {
    const token = await signIn();
    garmin.mockResolvedValueOnce(
      Response.json([rawRun(), rawRun({ activityId: 8, activityType: { typeKey: 'cycling' } })]),
    );
    const result = await callTool(token, 'list_runs', { from: '2026-07-01', to: '2026-07-31' });
    const { runs } = JSON.parse(result.content[0].text);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ activityId: '7', distanceKm: 10, pacePerKm: '5:00', avgHeartRate: 150 });
    expect(result.content[0].text).not.toMatch(/32\.1|Private/);
  });

  it('get_run combines the summary and laps', async () => {
    const token = await signIn();
    garmin.mockImplementation(async (url: string) =>
      Response.json(
        url.endsWith('/splits')
          ? { lapDTOs: [{ distance: 1000, duration: 290, averageHR: 148, startLatitude: 32.1 }] }
          : {
              activityId: 7,
              activityName: 'Tempo',
              activityTypeDTO: { typeKey: 'running' },
              summaryDTO: { distance: 5000, duration: 1500, startTimeLocal: '2026-07-05T08:00:00.0' },
            },
      ),
    );
    const result = await callTool(token, 'get_run', { activityId: '7' });
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      name: 'Tempo',
      distanceKm: 5,
      laps: [{ lap: 1, pacePerKm: '4:50', avgHeartRate: 148 }],
    });
    expect(result.content[0].text).not.toContain('32.1');
  });

  it('get_training_summary starts weeks on Sunday by default', async () => {
    const token = await signIn();
    garmin.mockResolvedValueOnce(
      Response.json([
        rawRun({ startTimeLocal: '2026-07-04 08:00:00' }), // Saturday
        rawRun({ startTimeLocal: '2026-07-05 08:00:00' }), // Sunday
      ]),
    );
    const result = await callTool(token, 'get_training_summary', { from: '2026-07-01', to: '2026-07-31' });
    expect(JSON.parse(result.content[0].text).weeks.map((w: any) => w.weekStarting)).toEqual([
      '2026-06-28',
      '2026-07-05',
    ]);
  });

  it('rejects bad input before calling Garmin, and explains rate limits', async () => {
    const token = await signIn();
    for (const args of [
      { from: '2020-01-01', to: '2026-01-01' },
      { from: '2026-02-01', to: '2026-01-01' },
    ]) {
      expect((await callTool(token, 'list_runs', args)).isError).toBe(true);
    }
    await mcp(token, 'tools/call', { name: 'get_run', arguments: { activityId: '1/../../x' } });
    expect(garmin).not.toHaveBeenCalled();

    garmin.mockResolvedValueOnce(new Response('', { status: 429 }));
    const limited = await callTool(token, 'list_runs', { from: '2026-07-01', to: '2026-07-02' });
    expect(limited.isError).toBe(true);
    expect(limited.content[0].text).toMatch(/rate limiting/i);
  });
});

describe('shaping Garmin data', () => {
  it('omits missing or zero metrics and doubles single-leg cadence', () => {
    const run = JSON.parse(JSON.stringify(toRun(rawRun({ averageHR: 0, averageRunCadence: 85 }))));
    expect(run).not.toHaveProperty('avgHeartRate');
    expect(run).not.toHaveProperty('avgPowerWatts');
    expect(run.avgCadenceSpm).toBe(170);
  });

  it('survives unexpected shapes', () => {
    expect(toRun(null)).toBeUndefined();
    expect(toLaps({})).toEqual([]);
    expect(pacePerKm(0, 100)).toBeUndefined();
    expect(pacePerKm(1000, 299.7)).toBe('5:00');
  });
});

it('the address shown in the app matches the deployed one', () => {
  const config = readFileSync('wrangler.jsonc', 'utf-8');
  // Read as text: importing it would open the app's database.
  const app = readFileSync('src/lib/garminLink.ts', 'utf-8');
  const origin = /"PUBLIC_ORIGIN": "([^"]+)"/.exec(config)![1];
  expect(app).toContain(`MCP_SERVER_URL = '${origin}/mcp'`);
});
