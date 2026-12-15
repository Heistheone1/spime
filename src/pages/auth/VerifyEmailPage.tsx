import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, MailCheck, RefreshCw } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/api';
import { AuthSplitLayout } from '../../components/auth/AuthSplitLayout';

export default function VerifyEmailPage() {
  const { user, refreshMe } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state as { codePreview?: string; deliveryFailed?: boolean } | null) || null;
  const [code, setCode] = React.useState('');
  const [verifying, setVerifying] = React.useState(false);
  const [resending, setResending] = React.useState(false);
  const [localPreview, setLocalPreview] = React.useState<string | undefined>(state?.codePreview);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(
    state?.deliveryFailed
      ? 'Your account was created, but the verification email could not be delivered. Use “Resend code” to try again.'
      : null
  );

  const isVerified = Boolean(user?.email_verified);

  const handleConfirm = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setVerifying(true);
    setError(null);
    try {
      await apiFetch('/api/auth/verify-email', {
        method: 'POST',
        json: code.trim() ? { code: code.trim() } : {},
      });
      await refreshMe();
      navigate('/app/chats');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    setResending(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; codePreview?: string; emailSent?: boolean }>(
        '/api/auth/verify-email/resend',
        { method: 'POST' }
      );
      if (res.emailSent === false) {
        setError('The verification email could not be delivered. Please try again later.');
        return;
      }
      setLocalPreview(res.codePreview);
      setNotice(
        res.codePreview
          ? 'A new code was generated. Email delivery is not configured on this server, so the code is shown below.'
          : 'A new verification code was sent to your email.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend the verification code');
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthSplitLayout
      title={isVerified ? 'Email verified' : 'Email verification'}
      subtitle={
        user?.email
          ? isVerified
            ? `${user.email} is verified and ready for private messaging.`
            : `Enter the verification code sent to ${user.email}.`
          : 'Confirm your email address to activate your SPIME workspace.'
      }
    >
      <div className="space-y-5">
        <div className="h-12 w-12 rounded-2xl bg-[#8B5CF6]/12 border border-[#8B5CF6]/25 text-[#7C3AED] dark:text-[#C4B5FD] flex items-center justify-center mx-auto">
          {isVerified ? <CheckCircle2 className="h-6 w-6" /> : <MailCheck className="h-6 w-6" />}
        </div>

        {user ? (
          isVerified ? (
            <>
              <p className="text-center text-sm text-[#52526B] dark:text-[#A1A1B5]">
                Your email address is already confirmed.
              </p>
              <Button onClick={() => navigate('/app/chats')} className="w-full" size="lg">
                Continue to SPIME
              </Button>
            </>
          ) : (
            <form onSubmit={handleConfirm} className="space-y-4">
              {localPreview && (
                <div className="p-3.5 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-xs text-center">
                  Local verification code:{' '}
                  <span className="font-mono font-semibold tracking-[0.2em] text-[#7C3AED] dark:text-[#C4B5FD]">
                    {localPreview}
                  </span>
                </div>
              )}

              <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">
                Verification code
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\s/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  className="mt-1.5 w-full h-12 px-3.5 rounded-xl text-center font-mono text-lg tracking-[0.35em] bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]/55"
                />
              </label>

              {notice && (
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] bg-[#8B5CF6]/8 border border-[#8B5CF6]/20 rounded-xl px-3 py-2">
                  {notice}
                </p>
              )}
              {error && (
                <p className="text-xs text-[#EF4444] bg-[#EF4444]/8 border border-[#EF4444]/20 rounded-xl px-3 py-2">
                  {error}
                </p>
              )}

              <Button type="submit" loading={verifying} disabled={code.trim().length !== 6} className="w-full" size="lg">
                Verify email
              </Button>

              <div className="flex items-center justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => void handleResend()}
                  disabled={resending}
                  className="inline-flex items-center gap-1.5 font-medium text-[#7C3AED] dark:text-[#C4B5FD] hover:underline disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${resending ? 'animate-spin' : ''}`} />
                  Resend code
                </button>
              </div>

              {!localPreview && (
                <p className="text-[11px] text-center text-[#71718A] dark:text-[#717184]">
                  The code expires in 24 hours. Check your spam folder if it does not arrive.
                </p>
              )}
            </form>
          )
        ) : (
          <Link to="/login">
            <Button className="w-full" size="lg">Sign in to verify</Button>
          </Link>
        )}
      </div>
    </AuthSplitLayout>
  );
}
