import { createTransport, type Transporter } from 'nodemailer';

/**
 * Outbound email delivery for account verification and password reset.
 *
 * SMTP is configured through the environment:
 *   SMTP_HOST   (required to enable delivery)
 *   SMTP_USER   (required to enable delivery)
 *   SMTP_PASS   (required: the transport always sends auth when a user is set)
 *   SMTP_PORT   (defaults to 587)
 *   SMTP_SECURE ("true"/"false"; defaults to true for port 465)
 *   SMTP_FROM   (optional From header; defaults to SMTP_USER)
 *   APP_URL     (optional absolute site origin used in emailed links)
 *
 * When SMTP is not fully configured the API falls back to returning the
 * verification code / reset token as a local preview in development only,
 * so development without an email provider still works.
 */

export function isSmtpConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.SMTP_HOST?.trim() && env.SMTP_USER?.trim() && env.SMTP_PASS);
}

export function siteOrigin(): string {
  const configured = process.env.APP_URL || process.env.SITE_URL;
  if (configured) return configured.replace(/\/+$/, '');
  return 'http://localhost:3000';
}

type MailOptions = {
  to: string;
  subject: string;
  text: string;
};

let cachedKey = '';
let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  const host = process.env.SMTP_HOST || '';
  const user = process.env.SMTP_USER || '';
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = (process.env.SMTP_SECURE ?? (port === 465 ? 'true' : 'false')) === 'true';
  const key = [host, user, port, secure, process.env.SMTP_PASS || ''].join('|');
  if (!transporter || cachedKey !== key) {
    transporter = createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass: process.env.SMTP_PASS || '' } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    cachedKey = key;
  }
  return transporter;
}

/**
 * Send an email. Never throws: delivery failures are logged and reported as
 * `false` so an unavailable mail provider cannot break registration or reset.
 */
export async function sendMail(options: MailOptions): Promise<boolean> {
  if (!isSmtpConfigured()) return false;
  try {
    await getTransporter().sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER!,
      to: options.to,
      subject: options.subject,
      text: options.text,
    });
    return true;
  } catch (err) {
    console.error('[mail] delivery failed:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function sendVerificationCode(email: string, code: string): Promise<boolean> {
  return sendMail({
    to: email,
    subject: 'Your SPIME verification code',
    text: [
      `Enter this code to verify ${email}:`,
      '',
      `  ${code}`,
      '',
      'The code expires in 24 hours. If you did not create a SPIME account,',
      'you can safely ignore this email.',
    ].join('\n'),
  });
}

export async function sendPasswordReset(email: string, token: string): Promise<boolean> {
  const link = `${siteOrigin()}/reset-password?token=${encodeURIComponent(token)}`;
  return sendMail({
    to: email,
    subject: 'Reset your SPIME password',
    text: [
      'A password reset was requested for your SPIME account.',
      '',
      link,
      '',
      `Reset token: ${token}`,
      '',
      'The link expires in 1 hour. If you did not request this, you can',
      'ignore this email — your password will not change.',
    ].join('\n'),
  });
}
