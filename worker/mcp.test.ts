// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { escapeHtml } from './consentPage';
import { readLink, saveLink } from './garminClient';
import { toFitness, toRecoveryDays } from './garminHealth';
import { linkKeyFor } from './garminTokens';
import worker, { type Env } from './index';
import { pacePerKm, summarizeWeeks, toLaps, toRun } from './mcpTools';
import { isAllowedRedirect } from './oauth';
import { fakeKV } from './testing/fakeKV';

const ORIGIN = 'https://coach.example';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const MISTRAL = 'https://callback.mistral.ai/v1/integrations_auth/oauth2_callback';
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

async function register(redirect = CALLBACK, authMethod = 'none'): Promise<Response> {
  return send('/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: '<script>alert(1)</script>',
      redirect_uris: [redirect],
      token_endpoint_auth_method: authMethod,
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

async function signIn(linkCode = CODE, callback = CALLBACK): Promise<string> {
  const { client_id } = (await (await register(callback)).json()) as { client_id: string };
  const url = await authorizeUrl({ client_id, redirect_uri: callback });
  const res = await submit(url, { decision: 'approve', linkCode });
  expect(res.status).toBe(302);
  const redirect = new URL(res.headers.get('Location')!);
  expect(redirect.origin + redirect.pathname).toBe(callback);
  const token = await send('/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: redirect.searchParams.get('code')!,
      redirect_uri: callback,
      client_id,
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
    [MISTRAL, true],
    ['https://callback.mistral.ai/elsewhere', false],
    [`${MISTRAL}/../../steal`, false],
    [MISTRAL.replace('https', 'http'), false],
    [MISTRAL.replace('mistral.ai', 'mistral.ai.evil.example'), false],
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

describe('Mistral', () => {
  it('can sign in and use the tools', async () => {
    const token = await signIn(CODE, MISTRAL);
    const headers = { Origin: 'https://chat.mistral.ai' };
    expect((await mcp(token, 'tools/list', {}, headers)).status).toBe(200);
  });

  it('lets the browser follow the redirect from its callback to its app', async () => {
    const csp = async (redirect: string) => {
      const { client_id } = (await (await register(redirect)).json()) as { client_id: string };
      const page = await send(await authorizeUrl({ client_id, redirect_uri: redirect }));
      return page.headers.get('Content-Security-Policy');
    };
    expect(await csp(MISTRAL)).toContain("form-action 'self' https://*.mistral.ai;");
    expect(await csp(CALLBACK)).toContain("form-action 'self' https://claude.ai;");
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

  it('refuses sign-in without PKCE, even from a client that holds a secret', async () => {
    const withoutPkce = (url: string) => url.replace(/&code_challenge[^&]*/g, '');
    const open = await send(withoutPkce(await authorizeUrl()));
    expect(open.headers.get('Location')).toContain('error=invalid_request');

    const reg = await register(CALLBACK, 'client_secret_post');
    const { client_id } = (await reg.json()) as { client_id: string };
    const secret = await send(withoutPkce(await authorizeUrl({ client_id })));
    expect(secret.status).toBe(400);
    expect(await secret.text()).toContain('PKCE');
  });

  it('never redirects to a site the client did not register', async () => {
    const res = await send(await authorizeUrl({ redirect_uri: 'https://evil.example/cb' }));
    expect(res.status).toBe(400);
    expect(res.headers.get('Location')).toBeNull();
  });

  it('rechecks the allowlist for a client that is already stored', async () => {
    // As if it was registered before the allowlist was tightened.
    const { client_id } = (await (await register()).json()) as { client_id: string };
    const key = `client:${client_id}`;
    const evil = 'https://evil.example/cb';
    env.OAUTH_KV.store.set(key, env.OAUTH_KV.store.get(key)!.replaceAll(CALLBACK, evil));
    for (const response_type of ['code', 'token']) {
      const res = await send(await authorizeUrl({ client_id, redirect_uri: evil, response_type }));
      expect(res.status).toBe(400);
      expect(res.headers.get('Location')).toBeNull();
    }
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
    for (const name of ['list_runs', 'get_run', 'get_training_summary', 'get_recovery', 'get_fitness', 'get_shoes'])
      expect(res).toContain(name);
    expect(res).not.toContain('"readOnlyHint":false');
  });

  it('never opens the app API with an MCP token', async () => {
    const res = await send('/api/garmin/activity/1.tcx', {
      headers: { Authorization: `Bearer ${await signIn()}` },
    });
    expect(res.status).toBe(401);
    expect(garmin).not.toHaveBeenCalled();
  });

  it('will not swap a stolen login code for a token', async () => {
    const url = await authorizeUrl();
    const res = await submit(url, { decision: 'approve', linkCode: CODE });
    const token = await send('/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: new URL(res.headers.get('Location')!).searchParams.get('code')!,
        redirect_uri: CALLBACK,
        client_id: new URLSearchParams(url.split('?')[1]).get('client_id')!,
        code_verifier: 'the-thief-does-not-know-the-verifier-0123456789',
      }),
    });
    expect(token.status).toBe(400);
  });

  it("keeps users apart: each token reads only its owner's Garmin", async () => {
    const other = 'fc_second-user-code-0123456789';
    const otherToken = `h.${btoa(JSON.stringify({ exp: 4_000_000_001 }))}.s`;
    await saveLink(env.GARMIN_LINKS, other, {
      ...link,
      tokens: { ...link.tokens, di_token: otherToken },
    });
    const [mine, theirs] = [await signIn(), await signIn(other)];
    garmin.mockImplementation(async () => Response.json([]));
    const args = { from: '2026-07-01', to: '2026-07-02' };
    await callTool(mine, 'list_runs', args);
    await callTool(theirs, 'list_runs', args);
    const sent = garmin.mock.calls.map(([, init]) => init.headers.Authorization);
    expect(sent).toEqual([`Bearer ${jwt}`, `Bearer ${otherToken}`]);

    // One user disconnecting must not sign the other out.
    await send('/api/garmin/link', { method: 'DELETE', headers: { Authorization: `Bearer ${other}` } });
    expect((await mcp(theirs, 'tools/list')).status).toBe(401);
    expect((await mcp(mine, 'tools/list')).status).toBe(200);
  });

  it('reports 503 instead of crashing when the deployment is not configured', async () => {
    delete env.PUBLIC_ORIGIN;
    expect((await send('/mcp', { method: 'POST', body: '{}' })).status).toBe(503);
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

  it('get_run refuses an activity that is not a run', async () => {
    const token = await signIn();
    garmin.mockImplementation(async () =>
      Response.json({ activityId: 7, activityTypeDTO: { typeKey: 'cycling' }, summaryDTO: {} }),
    );
    const result = await callTool(token, 'get_run', { activityId: '7' });
    expect(result).toMatchObject({ isError: true, content: [{ text: 'That activity is not a run.' }] });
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

/** Answer Garmin calls by path. Unlisted paths fail; a number is an error status. */
function garminAnswers(routes: Record<string, unknown>) {
  garmin.mockImplementation(async (url: string) => {
    const path = Object.keys(routes).find((p) => url.includes(p));
    const body = path === undefined ? 500 : routes[path];
    return typeof body === 'number'
      ? new Response(body === 204 ? null : '', { status: body })
      : Response.json(body);
  });
}

describe('run extras', () => {
  const base = {
    '/splits': { lapDTOs: [] },
    '/hrTimeInZones': [
      { zoneNumber: 1, secsInZone: 0, zoneLowBoundary: 100 },
      { zoneNumber: 2, secsInZone: 900.4, zoneLowBoundary: 130 },
    ],
    '/weather': {
      temp: 14,
      apparentTemp: 5,
      relativeHumidity: 60,
      windSpeed: 10,
      latitude: 32.1,
      weatherStationDTO: { name: 'Home town airport' },
      weatherTypeDTO: { desc: 'Cloudy' },
    },
    '/filterGear': [{ uuid: 'gear-secret', displayName: 'Blue shoes' }],
    '/activity-service/activity/7': {
      activityId: 7,
      activityTypeDTO: { typeKey: 'running' },
      summaryDTO: { distance: 5000, duration: 1500, trainingEffect: 3.24, activityTrainingLoad: 120.4 },
    },
  };
  const getRun = async () => (await callTool(await signIn(), 'get_run', { activityId: '7' })).content[0].text;

  it('adds zones, weather and shoes, without where the run took place', async () => {
    garminAnswers(base);
    const text = await getRun();
    expect(JSON.parse(text)).toMatchObject({
      aerobicTrainingEffect: 3.2,
      trainingLoad: 120,
      timeInHeartRateZones: [
        { zone: 1, fromBpm: 100, seconds: 0 },
        { zone: 2, fromBpm: 130, seconds: 900 },
      ],
      weather: { temperatureC: -10, feelsLikeC: -15, humidityPercent: 60, windKmh: 16, conditions: 'Cloudy' },
      gear: ['Blue shoes'],
    });
    expect(text).not.toMatch(/32\.1|Home town|gear-secret|unavailable/);
  });

  it('still returns the run when extras fail, and tells failed from not recorded', async () => {
    garminAnswers({ ...base, '/hrTimeInZones': 500, '/weather': 404, '/filterGear': 204 });
    const run = JSON.parse(await getRun());
    expect(run).toMatchObject({ distanceKm: 5, unavailable: ['heartRateZones'] });
    expect(run).not.toHaveProperty('weather');
    expect(run).not.toHaveProperty('gear');

    garminAnswers({ ...base, '/hrTimeInZones': 429, '/weather': 429, '/filterGear': 429 });
    expect(JSON.parse(await getRun())).toMatchObject({
      distanceKm: 5,
      unavailable: ['heartRateZones', 'weather', 'gear'],
    });
  });
});

describe('recovery and fitness', () => {
  const week = { from: '2026-07-01', to: '2026-07-07' };
  const profile = { '/socialProfile': { displayName: 'some/one', fullName: 'Private Person' } };

  it('are named on the consent page', async () => {
    const body = await (await send(await authorizeUrl())).text();
    for (const item of ['sleep', 'heart rate variability', 'stress', 'personal records']) {
      expect(body).toContain(item);
    }
  });

  it('get_recovery merges every source by day', async () => {
    garminAnswers({
      ...profile,
      '/sleep-service/': {
        individualStats: [
          { calendarDate: '2026-07-02', values: { sleepScore: 80, totalSleepTimeInSeconds: 27000 } },
        ],
      },
      '/hrv-service/': {
        hrvSummaries: [
          {
            calendarDate: '2026-07-01',
            lastNightAvg: 55,
            status: 'BALANCED',
            baseline: { balancedLow: 50, balancedUpper: 70 },
            userProfilePK: 987654,
          },
        ],
      },
      '/userstats-service/': {
        allMetrics: {
          metricsMap: { WELLNESS_RESTING_HEART_RATE: [{ calendarDate: '2026-07-01', value: 48 }] },
        },
      },
      '/stats/stress/': [{ calendarDate: '2026-07-01', values: { overallStressLevel: 30 } }],
      '/bodyBattery/': [
        { date: '2026-07-01', charged: 60, drained: 50, bodyBatteryValuesArray: [[1, 20], [2, 85], [3, null]] },
      ],
      '/trainingreadiness/': [
        { calendarDate: '2026-07-01', score: 40, inputContext: 'AFTER_POST_EXERCISE_RESET' },
        { calendarDate: '2026-07-01', score: 75, level: 'HIGH', recoveryTime: 90, inputContext: 'AFTER_WAKEUP_RESET' },
        { calendarDate: '2026-07-02', score: 90, recoveryTime: 600, recoveryTimeChangePhrase: 'REACHED_ZERO' },
      ],
    });
    const { text } = (await callTool(await signIn(), 'get_recovery', week)).content[0];
    expect(JSON.parse(text)).toEqual({
      days: [
        {
          date: '2026-07-01',
          hrv: { lastNightAvgMs: 55, baselineLowMs: 50, baselineHighMs: 70, status: 'BALANCED' },
          restingHeartRate: 48,
          stress: 30,
          bodyBattery: { charged: 60, drained: 50, highest: 85, lowest: 20 },
          trainingReadiness: { score: 75, level: 'HIGH', recoveryHours: 1.5 },
        },
        {
          date: '2026-07-02',
          sleep: { score: 80, totalSeconds: 27000 },
          trainingReadiness: { score: 90, recoveryHours: 0 },
        },
      ],
    });
    const urls = garmin.mock.calls.map(([url]) => url as string);
    expect(urls.find((u) => u.includes('userstats'))).toContain('/daily/some%2Fone?');
  });

  it('get_recovery names what failed, and fails outright only when everything did', async () => {
    const token = await signIn();
    garminAnswers({ '/stats/stress/': [{ calendarDate: '2026-07-01', values: { overallStressLevel: 30 } }] });
    expect(JSON.parse((await callTool(token, 'get_recovery', week)).content[0].text)).toEqual({
      days: [{ date: '2026-07-01', stress: 30 }],
      unavailable: ['sleep', 'hrv', 'restingHeartRate', 'bodyBattery', 'trainingReadiness'],
    });
    garmin.mockImplementation(async () => new Response('', { status: 429 }));
    const limited = await callTool(token, 'get_recovery', week);
    expect(limited).toMatchObject({ isError: true });
    expect(limited.content[0].text).toMatch(/rate limiting/i);
  });

  it('get_recovery allows 28 days and no more', async () => {
    const token = await signIn();
    garmin.mockImplementation(async () => Response.json([]));
    const ask = (to: string) => callTool(token, 'get_recovery', { from: '2026-07-01', to });
    expect((await ask('2026-07-28')).isError).toBeFalsy();
    garmin.mockClear();
    expect((await ask('2026-07-29')).isError).toBe(true);
    expect(garmin).not.toHaveBeenCalled();
  });

  it('get_fitness keeps running data only', async () => {
    garminAnswers({
      ...profile,
      '/trainingstatus/': {
        mostRecentVO2Max: { generic: { vo2MaxPreciseValue: 51.26 } },
        mostRecentTrainingStatus: {
          latestTrainingStatusData: {
            111: { trainingStatusFeedbackPhrase: 'DETRAINING' },
            222: {
              primaryTrainingDevice: true,
              trainingStatusFeedbackPhrase: 'PRODUCTIVE_3',
              acuteTrainingLoadDTO: { dailyTrainingLoadAcute: 400, acwrStatus: 'OPTIMAL' },
            },
          },
        },
      },
      '/racepredictions/': { time5K: 1300, timeMarathon: 13000, userId: 987654 },
      '/heartRateZones': [
        { sport: 'CYCLING', zone1Floor: 90 },
        { sport: 'RUNNING', zone1Floor: 100, maxHeartRateUsed: 188 },
      ],
      '/personalrecord/': [
        { typeId: 3, value: 1290.4, prStartTimeGmt: Date.UTC(2026, 4, 1) },
        { typeId: 7, value: 30120 },
        { typeId: 12, value: 40000 },
      ],
    });
    const { text } = (await callTool(await signIn(), 'get_fitness', {})).content[0];
    expect(JSON.parse(text)).toEqual({
      vo2Max: 51.3,
      trainingStatus: { status: 'PRODUCTIVE_3', acuteLoad: 400, loadRatioStatus: 'OPTIMAL' },
      racePredictionSeconds: { '5k': 1300, marathon: 13000 },
      heartRateZones: { zone1From: 100, maxHeartRate: 188 },
      personalRecords: [
        { type: '5 km', timeSeconds: 1290, date: '2026-05-01' },
        { type: 'longest run', distanceKm: 30.12 },
      ],
    });
  });

  it('survives unexpected shapes', () => {
    for (const junk of [null, 'x', 5, [null, 1], { individualStats: 'x' }]) {
      expect(toRecoveryDays({ sleep: junk, hrv: junk, stress: junk, bodyBattery: junk })).toEqual([]);
      expect(JSON.stringify(toFitness({ trainingStatus: junk, personalRecords: junk }))).toBe('{}');
    }
  });
});

describe('get_shoes', () => {
  const uuid = 'a'.repeat(32);
  const pair = {
    uuid,
    displayName: 'Blue shoes',
    gearTypeName: 'Shoes',
    gearStatusName: 'active',
    maximumMeters: 600000,
    dateBegin: '2026-03-01T00:00:00.0',
    userProfilePk: 987654,
  };
  const ask = async () => callTool(await signIn(), 'get_shoes', {});
  const routes = {
    '/socialProfile': { profileId: 987654 },
    [`/stats/${uuid}`]: { totalDistance: 450250, totalActivities: 52 },
  };

  it('reports the wear of pairs in use, leaving out retired ones and bikes', async () => {
    garminAnswers({
      ...routes,
      '/filterGear?userProfilePk=987654': [
        pair,
        { ...pair, displayName: 'Old', gearStatusName: 'retired' },
        { ...pair, displayName: 'Bike', gearTypeName: 'Bike' },
      ],
    });
    expect(JSON.parse((await ask()).content[0].text)).toEqual({
      shoes: [
        {
          name: 'Blue shoes',
          usedSince: '2026-03-01',
          distanceKm: 450.3,
          activities: 52,
          limitKm: 600,
          remainingKm: 149.8,
          percentUsed: 75,
        },
      ],
    });
  });

  it('leaves out what is left when no limit is set', async () => {
    garminAnswers({ ...routes, '/filterGear': [{ ...pair, maximumMeters: 0 }] });
    const [shoe] = JSON.parse((await ask()).content[0].text).shoes;
    expect(shoe.distanceKm).toBe(450.3);
    expect(shoe).not.toHaveProperty('remainingKm');
    expect(shoe).not.toHaveProperty('limitKm');
  });

  it('says when the distance could not be fetched, and never requests an odd id', async () => {
    garminAnswers({ '/socialProfile': { profileId: 987654 }, '/filterGear': [{ ...pair, uuid: '../x' }] });
    const result = JSON.parse((await ask()).content[0].text);
    expect(result.unavailable).toEqual(['distanceKm']);
    expect(result.shoes[0]).not.toHaveProperty('distanceKm');
    expect(garmin.mock.calls.some(([url]) => (url as string).includes('/stats/'))).toBe(false);
  });
});

describe('fetching a long range', () => {
  const page = (n: number) => Array.from({ length: n }, (_, i) => rawRun({ activityId: i }));
  const list = async () => {
    const result = await callTool(await signIn(), 'list_runs', { from: '2026-01-01', to: '2026-12-31' });
    return JSON.parse(result.content[0].text) as { runs: unknown[]; truncated: boolean };
  };

  it('follows pages until a short one', async () => {
    garmin.mockResolvedValueOnce(Response.json(page(200))).mockResolvedValueOnce(Response.json(page(3)));
    const { runs, truncated } = await list();
    expect([runs.length, truncated]).toEqual([203, false]);
    expect(garmin.mock.calls.map(([url]) => /start=(\d+)/.exec(url)![1])).toEqual(['0', '200']);
  });

  it('stops at five pages and says the list is cut short', async () => {
    garmin.mockImplementation(async () => Response.json(page(200)));
    const { runs, truncated } = await list();
    expect([runs.length, truncated]).toEqual([1000, true]);
    expect(garmin).toHaveBeenCalledTimes(5);
  });
});

describe('shaping Garmin data', () => {
  it('lets through only these fields (adding one is a privacy decision)', () => {
    const everything = {
      ...rawRun(),
      maxHR: 170,
      averageRunCadence: 175,
      avgPower: 250,
      elevationGain: 40,
      elevationLoss: 38,
      locationName: 'Home town',
      startLongitude: 34.8,
      endLatitude: 32.1,
      ownerDisplayName: 'someone',
      userRoles: ['x'],
    };
    const metrics = [
      'ascentMeters',
      'avgCadenceSpm',
      'avgHeartRate',
      'avgPowerWatts',
      'descentMeters',
      'distanceKm',
      'durationSeconds',
      'groundContactMs',
      'maxHeartRate',
      'pacePerKm',
      'strideLengthCm',
      'verticalOscillationCm',
    ];
    const wholeRun = [
      'aerobicTrainingEffect',
      'anaerobicTrainingEffect',
      'trainingEffectLabel',
      'trainingLoad',
      'vo2Max',
    ];
    expect(Object.keys(toLaps({ lapDTOs: [everything] })[0]).sort()).toEqual([...metrics, 'lap'].sort());
    expect(Object.keys(toRun(everything)!).sort()).toEqual(
      [...metrics, ...wholeRun, 'activityId', 'name', 'startTimeLocal', 'type'].sort(),
    );
  });

  it('cleans up run names', () => {
    expect(toRun(rawRun({ activityName: 'Easy\n\u0007run' }))?.name).toBe('Easy  run');
    expect(toRun(rawRun({ activityName: 'x'.repeat(500) }))?.name).toHaveLength(100);
  });

  it('weights the weekly pace by distance and honours a Monday start', () => {
    const run = (day: string, distance: number, duration: number) =>
      toRun(rawRun({ startTimeLocal: `${day} 08:00:00`, distance, duration }))!;
    // Sunday 5 July and Monday 6 July 2026.
    const runs = [run('2026-07-05', 1000, 600), run('2026-07-06', 9000, 2700)];
    expect(summarizeWeeks(runs, 'sunday')).toMatchObject([
      { weekStarting: '2026-07-05', runs: 2, distanceKm: 10, avgPacePerKm: '5:30', longestRunKm: 9 },
    ]);
    expect(summarizeWeeks(runs, 'monday').map((w) => w.weekStarting)).toEqual(['2026-06-29', '2026-07-06']);
  });

  it('omits missing or zero metrics and leaves a walking cadence alone', () => {
    const run = JSON.parse(JSON.stringify(toRun(rawRun({ averageHR: 0, averageRunCadence: 118 }))));
    expect(run).not.toHaveProperty('avgHeartRate');
    expect(run).not.toHaveProperty('avgPowerWatts');
    expect(run.avgCadenceSpm).toBe(118);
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
