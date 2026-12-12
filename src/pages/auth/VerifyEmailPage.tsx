import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, MailCheck } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/api';
import { AuthSplitLayout } from '../../components/auth/AuthSplitLayout';

export default function VerifyEmailPage() {
  const { user, refreshMe } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state as { codePreview?: string } | null) || null;
  const [verifying, setVerifying] = React.useState(false);

  const handleConfirm = async () => {
    setVerifying(true);
    try {
      await apiFetch('/api/auth/verify-email', { method: 'POST' });
      await refreshMe();
      navigate('/app/chats');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <AuthSplitLayout
      title="Email verification"
      subtitle={
        user?.email
          ? `Account ${user.email} is ready for private messaging.`
          : 'Confirm your email address to activate your SPIME workspace.'
      }
    >
      <div className="space-y-5 text-center">
        <div className="h-12 w-12 rounded-2xl bg-[#8B5CF6]/12 border border-[#8B5CF6]/25 text-[#7C3AED] dark:text-[#C4B5FD] flex items-center justify-center mx-auto">
          {user?.email_verified ? <CheckCircle2 className="h-6 w-6" /> : <MailCheck className="h-6 w-6" />}
        </div>

        {state?.codePreview && (
          <div className="p-3.5 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-xs">
            Verification code:{' '}
            <span className="font-mono font-semibold text-[#7C3AED] dark:text-[#C4B5FD]">{state.codePreview}</span>
          </div>
        )}

        {user ? (
          <Button onClick={handleConfirm} loading={verifying} className="w-full" size="lg">
            Continue to SPIME
          </Button>
        ) : (
          <Link to="/login">
            <Button className="w-full" size="lg">Sign in to verify</Button>
          </Link>
        )}
      </div>
    </AuthSplitLayout>
  );
}
