import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('a fresh production database initializes with unusable seed passwords', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'spime-seed-'));
  const previousDbPath = process.env.SPIME_DB_PATH;
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.SPIME_DB_PATH = path.join(dir, 'spime.db');
  process.env.NODE_ENV = 'production';

  try {
    const { db, initDatabase } = await import('./db');
    initDatabase();

    const rows = db
      .prepare('SELECT username, role, email_verified, password_hash FROM profiles ORDER BY username')
      .all() as Array<{
      username: string;
      role: string;
      email_verified: number;
      password_hash: string;
    }>;

    assert.equal(rows.length, 5);
    assert.equal(rows.filter((row) => row.role === 'admin').length, 0);
    for (const row of rows) {
      assert.equal(row.email_verified, 0, `${row.username} must remain unverified`);
      assert.match(row.password_hash, /^scrypt\$[0-9a-f]{32}[0-9a-f]{64}$/);
    }

    db.close();
  } finally {
    if (previousDbPath === undefined) delete process.env.SPIME_DB_PATH;
    else process.env.SPIME_DB_PATH = previousDbPath;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    rmSync(dir, { recursive: true, force: true });
  }
});
