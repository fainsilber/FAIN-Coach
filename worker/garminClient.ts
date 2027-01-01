/**
 * Stored links and authenticated Garmin calls, shared by the app's
 * `/api/garmin/*` routes and the MCP tools so both get the same token refresh,
 * encryption and error mapping.
 */

import {
  applyRefreshResponse,
  buildRefreshRequest,
  CONNECT_API,
  isGarminTokens,
  linkKeyFor,
  needsRefresh,
  type GarminTokens,
} from './garminTokens';
import { isSealed, seal, unseal } from './linkCrypto';

export interface StoredLink {
  tokens: GarminTokens;
  createdAt: string;
  label?: string;
}

/**
 * Forget a link nobody has used for this long. Every token refresh rewrites the
 * record and restarts the clock, so a link in regular use never expires.
 */
const LINK_IDLE_TTL_SECONDS = 180 * 86_400;

export class GarminError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function saveLink(kv: KVNamespace, linkCode: string, link: StoredLink): Promise<void> {
  const key = await linkKeyFor(linkCode);
  await kv.put(key, JSON.stringify(await seal(linkCode, key, link)), {
    expirationTtl: LINK_IDLE_TTL_SECONDS,
  });
}

/** The stored link, or undefined if the code is unknown. Never calls Garmin. */
export async function readLink(kv: KVNamespace, linkCode: string): Promise<StoredLink | undefined> {
  const key = await linkKeyFor(linkCode);
  const raw = await kv.get<unknown>(key, 'json');
  if (raw === null) return undefined;

  if (isSealed(raw)) {
    const link = await unseal<StoredLink>(linkCode, key, raw);
    return isGarminTokens(link.tokens) ? link : undefined;
  }

  // Written before encryption was added: encrypt it now, on first use.
  const legacy = raw as StoredLink;
  if (!isGarminTokens(legacy.tokens)) return undefined;
  await saveLink(kv, linkCode, legacy);
  return legacy;
}

/** Load the link, refreshing and persisting the token when it is about to expire. */
export async function loadLink(kv: KVNamespace, linkCode: string): Promise<StoredLink | undefined> {
  const stored = await readLink(kv, linkCode);
  if (!stored || !needsRefresh(stored.tokens.di_token)) return stored;

  const res = await fetch(buildRefreshRequest(stored.tokens));
  if (!res.ok) {
    // Claude runs tools in parallel, so another request may have just refreshed
    // and rotated the token under us. If so, use what it saved.
    const latest = await readLink(kv, linkCode);
    if (latest && !needsRefresh(latest.tokens.di_token)) return latest;
    // Leave the stored token alone — a transient refresh failure must not
    // destroy a working link.
    throw new GarminError(
      502,
      'garmin_refresh_failed',
      `Garmin refused to refresh the session (${res.status}). Re-run the helper with --link to reconnect.`,
    );
  }
  const link: StoredLink = {
    ...stored,
    tokens: applyRefreshResponse(stored.tokens, (await res.json()) as Record<string, unknown>),
  };
  await saveLink(kv, linkCode, link);
  return link;
}

/** A GET against Garmin's API with the link's current bearer token. */
export async function garminGet(tokens: GarminTokens, path: string): Promise<Response> {
  const res = await fetch(`${CONNECT_API}${path}`, {
    headers: {
      Authorization: `Bearer ${tokens.di_token}`,
      Accept: '*/*',
      'Di-Backend': 'connectapi.garmin.com',
    },
  });
  if (res.status === 401 || res.status === 403) {
    throw new GarminError(
      401,
      'garmin_unauthorized',
      'Garmin rejected the stored session. Re-run the helper with --link to reconnect.',
    );
  }
  // 429 is a normal, recoverable state for this API rather than a bug (FR-9.8).
  if (res.status === 429) {
    throw new GarminError(
      429,
      'garmin_rate_limited',
      'Garmin is rate limiting this account right now. Wait a few minutes and try again.',
    );
  }
  if (res.status === 404) {
    throw new GarminError(502, 'garmin_not_found', 'Garmin has no such data.');
  }
  if (!res.ok) {
    throw new GarminError(502, 'garmin_error', `Garmin returned ${res.status}.`);
  }
  return res;
}
