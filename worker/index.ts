/**
 * FAIN Coach Worker — Garmin import proxy (dev plan §15.1 stage B).
 *
 * ## Why this exists
 *
 * Garmin's LOGIN needs Python + curl_cffi (CAPTCHA, MFA, TLS impersonation,
 * 429 retries) and cannot run here. But every call *after* login — listing
 * activities, downloading a TCX, refreshing the token — is a plain bearer-token
 * HTTPS request, measured working over ordinary TLS on 2026-07-31. So the split
 * is: the user mints tokens once on their own machine, and this Worker does the
 * routine work from then on.
 *
 * **The user's Garmin password never reaches this Worker.** Only the tokens
 * their own machine minted.
 *
 * ## Authentication
 *
 * A random *link code* returned when the helper uploads tokens. It is a bearer
 * credential, so KV is keyed by its SHA-256 rather than the code itself — a KV
 * listing must not yield working codes. The tokens are encrypted with a key
 * derived from the code (linkCrypto.ts), so KV alone cannot reveal those either.
 *
 * Deliberately NOT tied to a Dexie Cloud identity: Dexie Cloud publishes no
 * documented way for a third-party server to verify one of its tokens, and
 * building on undocumented internals is how integrations rot. The side benefit
 * is that this works on the free tier too, which has no account at all.
 *
 * ## MCP server
 *
 * `/mcp` lets Claude read the same data through OAuth — see oauth.ts and
 * mcpTools.ts. A link code is never accepted there directly.
 *
 * ## Everything else
 *
 * All other requests fall through to the static assets binding, so adding this
 * Worker does not change how the app itself is served.
 */

import { clientIp, isLimited, type Env } from './env';
import { garminGet, GarminError, loadLink, saveLink } from './garminClient';
import {
  generateLinkCode,
  isGarminTokens,
  isRunning,
  linkKeyFor,
  toActivitySummary,
} from './garminTokens';
import { handleMcpRequest, isMcpPath, revokeMcpGrants } from './oauth';

export type { Env };

/** Real token blobs are a few kB; anything bigger is not one. */
const MAX_LINK_BODY_BYTES = 32 * 1024;

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

function json(body: unknown, status = 200, extra: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...extra },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
  return json({ error: code, message }, status);
}

/**
 * CORS. The app is served from the same origin in production, but the helper
 * posts from a script and local development runs on :5173, so preflight has to
 * work. Only the routes below are exposed, and every one of them still requires
 * the link code.
 */
function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': origin ?? '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}

function bearer(request: Request): string | undefined {
  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1];
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const kv = env.GARMIN_LINKS;
  if (!kv) {
    return errorResponse(
      503,
      'not_configured',
      'This deployment has no GARMIN_LINKS KV namespace bound. See docs/garmin-worker-setup.md.',
    );
  }

  // --- Link creation: the helper uploads tokens it minted locally. ----------
  if (url.pathname === '/api/garmin/link' && request.method === 'POST') {
    // The one route with no credential, so the one that needs a limit.
    if (await isLimited(env.AUTH_LIMITER, `link:${clientIp(request)}`)) {
      return errorResponse(429, 'rate_limited', 'Too many attempts. Wait a minute and try again.');
    }
    if (Number(request.headers.get('Content-Length') ?? 0) > MAX_LINK_BODY_BYTES) {
      return errorResponse(413, 'too_large', 'Body is too large.');
    }
    let body: unknown;
    try {
      const text = await request.text();
      if (text.length > MAX_LINK_BODY_BYTES) {
        return errorResponse(413, 'too_large', 'Body is too large.');
      }
      body = JSON.parse(text);
    } catch {
      return errorResponse(400, 'bad_json', 'Body was not valid JSON.');
    }
    const { tokens, label } = (body ?? {}) as { tokens?: unknown; label?: unknown };
    if (!isGarminTokens(tokens)) {
      return errorResponse(
        400,
        'bad_tokens',
        'Expected { tokens: { di_token, di_refresh_token, di_client_id } }.',
      );
    }
    const linkCode = generateLinkCode();
    await saveLink(kv, linkCode, {
      tokens,
      createdAt: new Date().toISOString(),
      ...(typeof label === 'string' && label ? { label: label.slice(0, 100) } : {}),
    });
    return json({ linkCode });
  }

  // Everything below needs the link code.
  const code = bearer(request);
  if (!code) {
    return errorResponse(401, 'no_link', 'Missing link code.');
  }

  // --- Disconnect (FR-9.6): revoke here; imported runs stay in the app. -----
  // Before loadLink, so an expired Garmin session can still be disconnected.
  if (url.pathname === '/api/garmin/link' && request.method === 'DELETE') {
    const key = await linkKeyFor(code);
    if ((await kv.get(key)) === null) {
      return errorResponse(401, 'unknown_link', 'That link code is not recognised.');
    }
    await kv.delete(key);
    await revokeMcpGrants(env, code);
    return json({ disconnected: true });
  }

  const link = await loadLink(kv, code);
  if (!link) {
    return errorResponse(401, 'unknown_link', 'That link code is not recognised.');
  }

  // --- Activity list --------------------------------------------------------
  if (url.pathname === '/api/garmin/activities' && request.method === 'GET') {
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!from || !to) {
      return errorResponse(400, 'bad_range', 'Both from and to are required (YYYY-MM-DD).');
    }
    const res = await garminGet(
      link.tokens,
      `/activitylist-service/activities/search/activities?startDate=${encodeURIComponent(from)}&endDate=${encodeURIComponent(to)}&limit=200`,
    );
    const raw = (await res.json()) as unknown[];
    const all = (Array.isArray(raw) ? raw : [])
      .map(toActivitySummary)
      .filter((a): a is NonNullable<typeof a> => a !== undefined);
    const activities = url.searchParams.get('all') === '1' ? all : all.filter(isRunning);
    return json({ activities });
  }

  // --- TCX download ---------------------------------------------------------
  const tcxMatch = /^\/api\/garmin\/activity\/(\d+)\.tcx$/.exec(url.pathname);
  if (tcxMatch && request.method === 'GET') {
    const res = await garminGet(
      link.tokens,
      `/download-service/export/tcx/activity/${tcxMatch[1]}`,
    );
    return new Response(res.body, {
      headers: { 'content-type': 'application/vnd.garmin.tcx+xml' },
    });
  }

  return errorResponse(404, 'not_found', 'No such endpoint.');
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (isMcpPath(url.pathname)) return handleMcpRequest(request, env, ctx);

    if (!url.pathname.startsWith('/api/')) {
      // Not ours — hand back to static assets exactly as before this Worker
      // existed. If the binding is somehow absent, say so rather than 500.
      return (
        env.ASSETS?.fetch(request) ??
        new Response('No ASSETS binding configured.', { status: 500 })
      );
    }

    const cors = corsHeaders(request);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    try {
      const res = await handleApi(request, env, url);
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    } catch (e) {
      const known = e instanceof GarminError;
      return json(
        {
          error: known ? e.code : 'internal',
          message: known ? e.message : 'Unexpected error talking to Garmin.',
        },
        known ? e.status : 500,
        cors,
      );
    }
  },
};
