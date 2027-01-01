/**
 * Sign-in for the MCP server (OAuth 2.1).
 *
 * The assistant (Claude or Mistral) never sees the link code. The user types it on
 * OUR consent page; the assistant gets a separate, short-lived token that opens only `/mcp`, only for reading.
 * The library encrypts the link code inside that token's record with a key only
 * the token holder has, so KV alone cannot reveal it.
 */

import {
  AuthorizationError,
  CimdFetchError,
  getOAuthApi,
  insufficientScope,
  OAuthProvider,
  type OAuthHelpers,
  type OAuthProviderOptions,
} from '@cloudflare/workers-oauth-provider';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { consentPage, errorPage } from './consentPage';
import { clientIp, isLimited, type Env } from './env';
import { readLink } from './garminClient';
import { linkKeyFor } from './garminTokens';
import { createGarminMcpServer } from './mcpTools';

const SCOPE = 'runs:read';
const THIRTY_DAYS = 30 * 86_400;

interface GrantProps {
  linkCode: string;
  /** Opted in to sharing recovery and fitness data. Absent on grants made before
   * the choice existed: those users agreed to runs only. */
  health?: boolean;
}

/**
 * Where access may be sent: an assistant's own callback, or an app on the user's
 * machine (Claude Code). Anyone may register an OAuth client, so without this
 * list a stranger could register "Claude" and phish for access to their site.
 * Match callbacks exactly; to support another assistant, add its callback here.
 */
const MISTRAL_CALLBACK = 'https://callback.mistral.ai/v1/integrations_auth/oauth2_callback';
const ASSISTANT_CALLBACKS = new Set([
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  MISTRAL_CALLBACK,
]);
const ASSISTANT_ORIGINS = ['https://claude.ai', 'https://claude.com', 'https://chat.mistral.ai'];
const SUPPORTED = 'Claude and Mistral';

export function isAllowedRedirect(uri: string): boolean {
  if (ASSISTANT_CALLBACKS.has(uri)) return true;
  try {
    const url = new URL(uri);
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

/** OAuth user id. Kept distinct from the KV key, as it is part of issued tokens. */
const userIdFor = (linkCode: string) => linkKeyFor(`mcp-user:${linkCode}`);

/** Mistral's callback is on a different subdomain from its app, and browsers check
 * every hop, so naming only the callback would block the last one. */
const formActionFor = (redirectUri: string) =>
  redirectUri === MISTRAL_CALLBACK ? 'https://*.mistral.ai' : new URL(redirectUri).origin;

function html(body: string, status = 200, headers = new Headers(), redirectUri?: string): Response {
  // Browsers apply form-action to the redirect after a submit as well, so the
  // (already allow-listed) callback has to be named here.
  const formAction = redirectUri ? `'self' ${formActionFor(redirectUri)}` : "'none'";
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; base-uri 'none'; frame-ancestors 'none'`,
  );
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('Cache-Control', 'no-store');
  return new Response(body, { status, headers });
}

async function showConsent(request: Request, oauth: OAuthHelpers, error?: string) {
  const auth = await oauth.parseAuthRequest(request);
  if (!isAllowedRedirect(auth.redirectUri)) {
    return html(errorPage(`This app is not allowed to connect. Only ${SUPPORTED} are supported.`), 400);
  }
  // The library lets clients that hold a secret skip PKCE. We don't.
  if (!auth.codeChallenge) {
    return html(errorPage('This app did not use a secure sign-in request (PKCE).'), 400);
  }
  const details = await oauth.describeConsent(auth);
  const consent = await oauth.beginConsent(auth);
  return html(
    consentPage(details, consent.handle, error),
    error ? 400 : 200,
    consent.headers,
    auth.redirectUri,
  );
}

async function submitConsent(request: Request, env: Env, oauth: OAuthHelpers) {
  const form = await request.formData();
  const handle = String(form.get('handle') ?? '');
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }

  const linkCode = String(form.get('linkCode') ?? '').trim();
  if (!env.GARMIN_LINKS || !(await readLink(env.GARMIN_LINKS, linkCode))) {
    return showConsent(
      new Request(request.url, { headers: request.headers }),
      oauth,
      'That link code is not recognised. Check it and try again.',
    );
  }

  const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] });
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: await userIdFor(linkCode),
    metadata: {},
    scope: [SCOPE],
    props: { linkCode, health: form.get('health') === 'yes' } satisfies GrantProps,
  });
  approved.headers.set('Location', redirectTo);
  return new Response(null, { status: 302, headers: approved.headers });
}

async function authorize(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  }
  if (await isLimited(env.AUTH_LIMITER, `authorize:${clientIp(request)}`)) {
    return html(errorPage('Too many attempts. Wait a minute and try again.'), 429);
  }
  const oauth = getOAuthApi(providerOptions(env.PUBLIC_ORIGIN!), env);
  try {
    return request.method === 'GET'
      ? await showConsent(request, oauth)
      : await submitConsent(request, env, oauth);
  } catch (e) {
    if (e instanceof AuthorizationError) {
      if (e.redirectTo && e.redirectUri && isAllowedRedirect(e.redirectUri)) {
        return Response.redirect(e.redirectTo, 302);
      }
      return html(errorPage(`${e.description} Start connecting again from your AI assistant.`), 400);
    }
    if (e instanceof CimdFetchError) {
      return html(errorPage('This app could not be verified. Try again in a minute.'), 400);
    }
    throw e;
  }
}

const mcpHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // Set by the library, only after it has verified the access token.
    const { props, auth } = ctx as unknown as {
      props: GrantProps;
      auth: Parameters<typeof insufficientScope>[0] & { userId: string };
    };
    if (!auth.scope.includes(SCOPE)) return insufficientScope(auth, [SCOPE]);

    // Browsers send Origin; the assistants' servers and Claude Code don't need to.
    const origin = request.headers.get('Origin');
    if (origin && ![...ASSISTANT_ORIGINS, env.PUBLIC_ORIGIN].includes(origin)) {
      return Response.json({ error: 'forbidden_origin' }, { status: 403 });
    }
    if (await isLimited(env.MCP_LIMITER, `mcp:${auth.userId}`)) {
      return Response.json(
        { error: 'rate_limited' },
        { status: 429, headers: { 'Retry-After': '60' } },
      );
    }
    return createMcpHandler(
      () => createGarminMcpServer(env.GARMIN_LINKS!, props.linkCode, props.health === true),
      { maxRequestBodySize: 64 * 1024 },
    ).fetch(request);
  },
};

function providerOptions(origin: string): OAuthProviderOptions<Env> {
  return {
    apiRoute: '/mcp',
    apiHandler: mcpHandler,
    defaultHandler: {
      fetch: (request, env) =>
        new URL(request.url).pathname === '/authorize'
          ? authorize(request, env)
          : new Response('Not found', { status: 404 }),
    },
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [SCOPE, 'offline_access'],
    requiredScopes: [SCOPE],
    resourceMetadata: {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      resource_name: 'FAIN Coach — Garmin runs',
    },
    accessTokenTTL: 3600,
    // Unused for 30 days → sign in again.
    refreshTokenTTL: THIRTY_DAYS,
    refreshTokenIdleTTL: THIRTY_DAYS,
    clientRegistrationCallback: ({ clientMetadata }) => {
      const uris = clientMetadata.redirect_uris;
      if (Array.isArray(uris) && uris.every((u) => typeof u === 'string' && isAllowedRedirect(u))) {
        return;
      }
      return { code: 'invalid_redirect_uri', description: `Only ${SUPPORTED} can connect to this server.` };
    },
  };
}

export function isMcpPath(pathname: string): boolean {
  return (
    pathname === '/mcp' ||
    pathname === '/authorize' ||
    pathname.startsWith('/oauth/') ||
    pathname.startsWith('/.well-known/')
  );
}

export async function handleMcpRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  if (!env.PUBLIC_ORIGIN || !env.OAUTH_KV || !env.GARMIN_LINKS) {
    return Response.json({ error: 'not_configured' }, { status: 503 });
  }
  const { pathname } = new URL(request.url);
  // Clients probe other discovery paths. Say 404 rather than serve the app's HTML.
  if (pathname.startsWith('/.well-known/') && !pathname.startsWith('/.well-known/oauth-')) {
    return new Response('Not found', { status: 404 });
  }
  if (
    pathname.startsWith('/oauth/') &&
    (await isLimited(env.MCP_LIMITER, `oauth:${clientIp(request)}`))
  ) {
    return Response.json({ error: 'temporarily_unavailable' }, { status: 429 });
  }
  return new OAuthProvider(providerOptions(env.PUBLIC_ORIGIN)).fetch(request, env, ctx);
}

/** Disconnecting Garmin also signs the assistant out, rather than leaving dead grants. */
export async function revokeMcpGrants(env: Env, linkCode: string): Promise<void> {
  if (!env.PUBLIC_ORIGIN || !env.OAUTH_KV) return;
  const oauth = getOAuthApi(providerOptions(env.PUBLIC_ORIGIN), env);
  const userId = await userIdFor(linkCode);
  let cursor: string | undefined;
  do {
    const page = await oauth.listUserGrants(userId, { cursor });
    await Promise.all(page.items.map((g) => oauth.revokeGrant(g.id, userId)));
    cursor = page.cursor;
  } while (cursor);
}
