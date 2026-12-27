export interface Env {
  /** Link → encrypted Garmin tokens. See docs/garmin-worker-setup.md. */
  GARMIN_LINKS?: KVNamespace;
  /** OAuth clients, grants and tokens for the MCP server (name fixed by the library). */
  OAUTH_KV?: KVNamespace;
  /** Static assets binding, provided by Cloudflare's assets config. */
  ASSETS?: { fetch(request: Request): Promise<Response> };
  /** Canonical origin; OAuth tokens are only valid for `<origin>/mcp`. */
  PUBLIC_ORIGIN?: string;
  /** Per IP: creating links and submitting the consent page. */
  AUTH_LIMITER?: RateLimit;
  /** Per user for MCP calls; per IP for the OAuth endpoints. */
  MCP_LIMITER?: RateLimit;
}

/** True when the caller is over the limit. No binding (tests) means no limit. */
export async function isLimited(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  return limiter ? !(await limiter.limit({ key })).success : false;
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? 'unknown';
}
