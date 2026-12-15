import React from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { apiFetch } from '../../lib/api';
import { AuthSplitLayout } from '../../components/auth/AuthSplitLayout';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
});

export function ForgotPasswordPage() {
  const [submittedMessage, setSubmittedMessage] = React.useState<string | null>(null);
  const [tokenPreview, setTokenPreview] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  const onSubmit = async (values: z.infer<typeof schema>) => {
    setError(null);
    try {
      const res = await apiFetch<{ message: string; resetTokenPreview?: string; emailSent?: boolean }>('/api/auth/forgot-password', {
        method: 'POST',
        json: values,
      });
      if (res.emailSent === false) {
        setError('The reset email could not be delivered. Please try again later.');
        return;
      }
      setSubmittedMessage(res.message);
      setTokenPreview(res.resetTokenPreview || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process request');
    }
  };

  return (
    <AuthSplitLayout
      title="Recover password"
      subtitle="Enter your account email to issue a password reset token."
      footer={
        <Link to="/login" className="text-xs text-[#7C3AED] dark:text-[#C4B5FD] font-medium hover:underline">
          Back to sign in
        </Link>
      }
    >
      {error && <div className="mb-4 p-3 rounded-xl bg-[#EF4444]/10 text-xs text-[#EF4444]">{error}</div>}
      {submittedMessage ? (
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-[#8B5CF6]/12 border border-[#8B5CF6]/25 text-xs text-[#7C3AED] dark:text-[#C4B5FD]">
            {submittedMessage}
          </div>
          {tokenPreview && (
            <div className="p-3.5 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-xs space-y-2">
              <p className="font-medium text-[#11111B] dark:text-[#F5F5FA]">Recovery token:</p>
              <code className="block break-all font-mono text-[11px] text-[#7C3AED] dark:text-[#C4B5FD]">{tokenPreview}</code>
              <Link
                to={`/reset-password?token=${encodeURIComponent(tokenPreview)}`}
                className="inline-block text-[#7C3AED] dark:text-[#C4B5FD] font-semibold hover:underline pt-1"
              >
                Continue to reset password →
              </Link>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <Input label="Email address" type="email" placeholder="alex@spime.app" error={errors.email?.message} {...register('email')} />
          <Button type="submit" loading={isSubmitting} className="w-full" size="lg">
            Send reset instructions
          </Button>
        </form>
      )}
    </AuthSplitLayout>
  );
}

const resetSchema = z
  .object({
    token: z.string().trim().min(1, 'Reset token is required'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Include at least one uppercase letter')
      .regex(/[0-9]/, 'Include at least one number'),
    confirm_password: z.string(),
  })
  .refine((d) => d.password === d.confirm_password, {
    path: ['confirm_password'],
    message: 'Passwords do not match',
  });

export function ResetPasswordPage() {
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const params = new URLSearchParams(window.location.search);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof resetSchema>>({
    resolver: zodResolver(resetSchema),
    defaultValues: { token: params.get('token') || '', password: '', confirm_password: '' },
  });

  const onSubmit = async (values: z.infer<typeof resetSchema>) => {
    setError(null);
    try {
      await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        json: { token: values.token, password: values.password },
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password');
    }
  };

  return (
    <AuthSplitLayout
      title="Reset password"
      subtitle="Choose a strong new password for your SPIME account."
    >
      {error && <div className="mb-4 p-3 rounded-xl bg-[#EF4444]/10 text-xs text-[#EF4444]">{error}</div>}
      {done ? (
        <div className="space-y-4">
          <p className="text-sm text-[#22C55E]">Your password has been updated.</p>
          <Link to="/login">
            <Button className="w-full" size="lg">Sign in with new password</Button>
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <Input label="Reset token" error={errors.token?.message} {...register('token')} />
          <Input label="New password" type="password" error={errors.password?.message} {...register('password')} />
          <Input label="Confirm new password" type="password" error={errors.confirm_password?.message} {...register('confirm_password')} />
          <Button type="submit" loading={isSubmitting} className="w-full" size="lg">
            Update password
          </Button>
        </form>
      )}
    </AuthSplitLayout>
  );
}
