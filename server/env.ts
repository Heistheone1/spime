/**
 * Single source of truth for "is this process serving production assets".
 *
 * Used by:
 *  - server.ts        (serve dist/ + SPA fallback; also: cookie Secure flag)
 *  - server/api.ts    (never disclose verification codes / reset tokens)
 *
 * Cookie `Secure` is now derived from this helper: `secure: isProductionRuntime()`
 * in server/security.ts. This means all production modes (NODE_ENV=production,
 * --prod, SPIME_SERVE_DIST=true) consistently get Secure cookies when TLS is
 * terminated at the reverse proxy. If running over plain HTTP (e.g. local dev
 * with SPIME_SERVE_DIST=true) the browser will reject Secure cookies — set
 * NODE_ENV=development or use HTTPS in that case.
 */
export function isProductionRuntime(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    process.argv.includes('--prod') ||
    process.env.SPIME_SERVE_DIST === 'true'
  );
}
