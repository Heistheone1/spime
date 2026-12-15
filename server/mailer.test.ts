import test from 'node:test';
import assert from 'node:assert/strict';
import { isSmtpConfigured } from './mailer';

test('SMTP is only considered configured when host, user, and password are all present', () => {
  assert.equal(isSmtpConfigured({}), false);
  assert.equal(isSmtpConfigured({ SMTP_HOST: 'smtp.example.test' }), false);
  assert.equal(
    isSmtpConfigured({ SMTP_HOST: 'smtp.example.test', SMTP_USER: 'mailer' }),
    false,
    'a missing password would make delivery fail while registration proceeded'
  );
  assert.equal(
    isSmtpConfigured({
      SMTP_HOST: 'smtp.example.test',
      SMTP_USER: 'mailer',
      SMTP_PASS: 'secret',
    }),
    true
  );
});
