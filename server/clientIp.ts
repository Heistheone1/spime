import type { Request } from 'express';

/**
 * Client IP resolution for rate limiting and audit columns.
 *
 * Render puts exactly one managed proxy hop in front of a web service: the
 * edge load balancer terminates TLS and forwards HTTP to the instance. Its
 * `X-Forwarded-For` header is therefore only trustworthy when Express is told
 * that exactly that hop is trusted. We never parse the header ourselves:
 * Express (via `proxy-addr`) walks it from the right, so a client-supplied
 * leftmost value can never become the rate-limit key.
 *
 * Defaults:
 *   - On Render (`RENDER=true`): 1 hop.
 *   - Anywhere else: 0 hops (headers ignored).
 *
 * Deployments with an additional proxy in front of Render (for example a
 * Cloudflare proxied CNAME) must set TRUST_PROXY_HOPS to the verified number
 * of hops. Setting it too high would trust attacker-controlled entries.
 */
const DEFAULT_RENDER_HOPS = 1;
const MAX_TRUST_PROXY_HOPS = 5;

export function resolveTrustProxyHops(
  env: NodeJS.ProcessEnv = process.env
): number | false {
  const raw = env.TRUST_PROXY_HOPS?.trim();
  if (raw !== undefined && raw !== '') {
    if (raw === '0' || raw.toLowerCase() === 'false') return false;
    if (!/^\d+$/.test(raw)) {
      throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 5');
    }
    const hops = Number(raw);
    if (!Number.isInteger(hops) || hops < 0 || hops > MAX_TRUST_PROXY_HOPS) {
      throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 5');
    }
    return hops === 0 ? false : hops;
  }

  return env.RENDER === 'true' ? DEFAULT_RENDER_HOPS : false;
}

/** Normalize IPv4-mapped IPv6 addresses so one client cannot occupy two keys. */
export function normalizeClientIp(ip: string | undefined | null): string {
  const value = (ip || '').trim();
  if (!value) return 'unknown';
  if (value.startsWith('::ffff:') && value.includes('.')) {
    const mapped = value.slice('::ffff:'.length);
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mapped)) return mapped;
  }
  return value;
}

/**
 * Return the IP computed by Express from the trusted proxy chain.
 * Do not read `x-forwarded-for` directly: the leftmost entry is client-supplied.
 */
export function getClientIp(req: Request): string {
  return normalizeClientIp(req.ip || req.socket.remoteAddress);
}
