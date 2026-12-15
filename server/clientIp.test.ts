import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { getClientIp, normalizeClientIp, resolveTrustProxyHops } from './clientIp';
import { rateLimitMiddleware } from './security';

interface Harness {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startApp(trustProxy: number | false, limit = 3): Promise<Harness> {
  const app = express();
  app.set('trust proxy', trustProxy);
  app.use(rateLimitMiddleware({ limit, windowMs: 60_000 }));
  app.get('/', (req, res) => {
    res.json({ ip: getClientIp(req) });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function request(
  harness: Harness,
  forwardedFor: string
): Promise<{ status: number; ip?: string }> {
  const response = await fetch(`${harness.baseUrl}/`, {
    headers: { 'X-Forwarded-For': forwardedFor },
  });
  const body = (await response.json()) as { ip?: string };
  return { status: response.status, ip: body.ip };
}

test('spoofed leftmost X-Forwarded-For values cannot bypass the rate limit', async () => {
  const harness = await startApp(1);
  try {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const result = await request(harness, `10.0.0.${attempt}, 198.51.100.10`);
      assert.equal(result.status, 200);
      assert.equal(result.ip, '198.51.100.10');
    }
    const blocked = await request(harness, '10.0.0.4, 198.51.100.10');
    assert.equal(blocked.status, 429, 'rotating a spoofed leftmost value must not create a new bucket');
  } finally {
    await harness.close();
  }
});

test('a legitimate single-hop proxied request uses the forwarded client address', async () => {
  const harness = await startApp(1);
  try {
    const result = await request(harness, '198.51.100.11');
    assert.equal(result.status, 200);
    assert.equal(result.ip, '198.51.100.11');
  } finally {
    await harness.close();
  }
});

test('different real clients behind the same proxy get independent buckets', async () => {
  const harness = await startApp(1);
  try {
    const first = await request(harness, '203.0.113.99, 198.51.100.12');
    assert.equal(first.status, 200);
    assert.equal(first.ip, '198.51.100.12');

    const second = await request(harness, '203.0.113.99, 198.51.100.14');
    assert.equal(second.status, 200);
    assert.equal(second.ip, '198.51.100.14');
    assert.notEqual(first.ip, second.ip);
  } finally {
    await harness.close();
  }
});

test('two trusted proxy hops resolve the address added by the outer proxy', async () => {
  const harness = await startApp(2);
  try {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const result = await request(
        harness,
        `10.1.1.${attempt}, 198.51.100.13, 192.0.2.44`
      );
      assert.equal(result.status, 200);
      assert.equal(result.ip, '198.51.100.13');
    }
    const blocked = await request(harness, '10.1.1.4, 198.51.100.13, 192.0.2.44');
    assert.equal(blocked.status, 429);
  } finally {
    await harness.close();
  }
});

test('with no trusted proxy, forwarded headers are ignored', async () => {
  const harness = await startApp(false);
  try {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const result = await request(harness, `203.0.113.${attempt}`);
      assert.equal(result.status, 200);
      assert.equal(result.ip, '127.0.0.1');
    }
    const blocked = await request(harness, '203.0.113.4');
    assert.equal(blocked.status, 429);
  } finally {
    await harness.close();
  }
});

test('trust proxy defaults to one hop only on Render', () => {
  assert.equal(resolveTrustProxyHops({ RENDER: 'true' }), 1);
  assert.equal(resolveTrustProxyHops({}), false);
  assert.equal(resolveTrustProxyHops({ RENDER: 'false' }), false);
});

test('TRUST_PROXY_HOPS overrides the default and rejects invalid values', () => {
  assert.equal(resolveTrustProxyHops({ RENDER: 'true', TRUST_PROXY_HOPS: '2' }), 2);
  assert.equal(resolveTrustProxyHops({ RENDER: 'true', TRUST_PROXY_HOPS: '0' }), false);
  assert.equal(resolveTrustProxyHops({ RENDER: 'true', TRUST_PROXY_HOPS: 'false' }), false);
  assert.throws(
    () => resolveTrustProxyHops({ TRUST_PROXY_HOPS: '1.5' }),
    /TRUST_PROXY_HOPS/
  );
  assert.throws(
    () => resolveTrustProxyHops({ TRUST_PROXY_HOPS: '9' }),
    /TRUST_PROXY_HOPS/
  );
});

test('IPv4-mapped IPv6 addresses are normalized to one rate-limit key', () => {
  assert.equal(normalizeClientIp('::ffff:198.51.100.20'), '198.51.100.20');
  assert.equal(normalizeClientIp('2001:db8::1'), '2001:db8::1');
  assert.equal(normalizeClientIp(undefined), 'unknown');
});
