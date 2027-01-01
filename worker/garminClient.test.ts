// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { garminGet, GarminError, loadLink, readLink, saveLink, type StoredLink } from './garminClient';
import { linkKeyFor } from './garminTokens';
import { seal, unseal } from './linkCrypto';
import { fakeKV } from './testing/fakeKV';

const CODE = 'fc_client-test-code';
const FRESH = 4_000_000_000;
const EXPIRED = 1_000;

const jwt = (exp: number, id = 'a') => `h.${btoa(JSON.stringify({ exp, id }))}.s`;
const link = (exp: number, refresh = 'refresh-1'): StoredLink => ({
  tokens: { di_token: jwt(exp), di_refresh_token: refresh, di_client_id: 'C' },
  createdAt: '2026-01-01',
  label: 'laptop',
});

let kv: ReturnType<typeof fakeKV>;
let garmin: ReturnType<typeof vi.fn>;
beforeEach(() => {
  kv = fakeKV();
  garmin = vi.fn();
  vi.stubGlobal('fetch', garmin);
});
afterEach(() => vi.unstubAllGlobals());

describe('linkCrypto', () => {
  it('round-trips, with a fresh IV each time', async () => {
    const [a, b] = [await seal(CODE, 'k', { x: 1 }), await seal(CODE, 'k', { x: 1 })];
    expect(await unseal(CODE, 'k', a)).toEqual({ x: 1 });
    expect(a.iv).not.toBe(b.iv);
    expect(a.data).not.toBe(b.data);
  });

  it('refuses the wrong code, another KV key, and altered data', async () => {
    const sealed = await seal(CODE, 'k', { x: 1 });
    const flipped = (sealed.data[0] === 'A' ? 'B' : 'A') + sealed.data.slice(1);
    await expect(unseal('fc_other', 'k', sealed)).rejects.toThrow();
    await expect(unseal(CODE, 'other-key', sealed)).rejects.toThrow();
    await expect(unseal(CODE, 'k', { ...sealed, data: flipped })).rejects.toThrow();
  });

  it('still opens a record written by the first release', async () => {
    // A fixed record: if this fails, every stored link has just become
    // unreadable. Add a new version instead of changing v2.
    const v2 = {
      v: 2 as const,
      iv: 'Zml4dHVyZS1pdi0x',
      data: '2MZMjF04mdEq0qLW+FDYg5szQFGPa1NWoNNVC9WG4qM+',
    };
    expect(await unseal('fc_fixture-code', 'fixture-key', v2)).toEqual({ hello: 'world' });
  });
});

describe('loadLink', () => {
  it('does not call Garmin while the token is fresh', async () => {
    await saveLink(kv, CODE, link(FRESH));
    expect(await loadLink(kv, CODE)).toEqual(link(FRESH));
    expect(garmin).not.toHaveBeenCalled();
  });

  it('keeps a refreshed token encrypted and the other fields intact', async () => {
    await saveLink(kv, CODE, link(EXPIRED));
    garmin.mockResolvedValueOnce(
      Response.json({ access_token: jwt(FRESH), refresh_token: 'refresh-2' }),
    );
    await loadLink(kv, CODE);
    expect(kv.store.get(await linkKeyFor(CODE))).not.toContain('refresh-2');
    expect(await readLink(kv, CODE)).toEqual(link(FRESH, 'refresh-2'));
  });

  it('uses the token another request just saved when its own refresh loses the race', async () => {
    await saveLink(kv, CODE, link(EXPIRED));
    garmin.mockImplementationOnce(async () => {
      await saveLink(kv, CODE, link(FRESH, 'refresh-winner'));
      return new Response('', { status: 400 });
    });
    expect((await loadLink(kv, CODE))?.tokens.di_refresh_token).toBe('refresh-winner');
  });

  it('restarts the idle expiry on every save', async () => {
    const put = vi.spyOn(kv, 'put');
    await saveLink(kv, CODE, link(FRESH));
    expect(put.mock.calls[0][2]).toEqual({ expirationTtl: 180 * 86_400 });
  });

  it('returns undefined for an unknown code', async () => {
    expect(await loadLink(kv, 'fc_unknown')).toBeUndefined();
  });
});

describe('garminGet', () => {
  it.each([
    [401, 401, 'garmin_unauthorized'],
    [403, 401, 'garmin_unauthorized'],
    [429, 429, 'garmin_rate_limited'],
    [404, 502, 'garmin_not_found'],
    [500, 502, 'garmin_error'],
  ])('maps Garmin %i to %i %s', async (upstream, status, code) => {
    garmin.mockResolvedValueOnce(new Response('', { status: upstream }));
    const error = await garminGet(link(FRESH).tokens, '/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GarminError);
    expect(error).toMatchObject({ status, code });
  });
});
