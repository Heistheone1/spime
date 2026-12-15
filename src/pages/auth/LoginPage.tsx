import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../components/ui/Toast';
import { AuthSplitLayout } from '../../components/auth/AuthSplitLayout';

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or username is required'),
  password: z.string().min(1, 'Password is required'),
  remember: z.boolean(),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const { login } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = React.useState(false);
  const [serverError, setServerError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: '', password: '', remember: true },
  });

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    try {
      const signedIn = await login(values.identifier, values.password, values.remember);
      toast({ type: 'success', title: 'Signed in to SPIME' });
      navigate(signedIn.email_verified ? '/app/chats' : '/verify-email');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to sign in');
    }
  };

  const handleDemoSignIn = async () => {
    setServerError(null);
    setValue('identifier', 'alex@spime.app');
    setValue('password', 'SpimeDemo!2026');
    try {
      const signedIn = await login('alex@spime.app', 'SpimeDemo!2026', true);
      toast({ type: 'success', title: 'Signed in as Alex Mercer' });
      navigate(signedIn.email_verified ? '/app/chats' : '/verify-email');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to sign in');
    }
  };

  return (
    <AuthSplitLayout
      title="Sign in to SPIME"
      subtitle="Enter your email or username to resume private threads."
      footer={
        <p className="text-xs text-[#52526B] dark:text-[#A1A1B5]">
          New to SPIME?{' '}
          <Link to="/register" className="text-[#7C3AED] dark:text-[#C4B5FD] font-semibold hover:underline">
            Create an account
          </Link>
        </p>
      }
    >
      {serverError && (
        <div className="mb-4 p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/25 text-xs text-[#EF4444]" role="alert">
          {serverError}
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <Input
          label="Email or username"
          placeholder="alex@spime.app or alex"
          autoComplete="username"
          error={errors.identifier?.message}
          {...register('identifier')}
        />

        <div className="relative">
          <Input
            label="Password"
            type={showPassword ? 'text' : 'password'}
            placeholder="Enter your password"
            autoComplete="current-password"
            error={errors.password?.message}
            className="pr-10"
            {...register('password')}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="absolute right-2.5 top-[32px] h-7 w-7 flex items-center justify-center rounded-md text-[#71718A] hover:text-[#11111B] dark:hover:text-[#F5F5FA] cursor-pointer"
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>

        <div className="flex items-center justify-between text-xs pt-0.5">
          <label className="inline-flex items-center gap-2 text-[#52526B] dark:text-[#A1A1B5] cursor-pointer">
            <input
              type="checkbox"
              className="rounded border-[#11111B]/20 dark:border-white/20 accent-[#8B5CF6]"
              {...register('remember')}
            />
            Remember session
          </label>
          <Link to="/forgot-password" className="text-[#7C3AED] dark:text-[#C4B5FD] hover:underline font-medium">
            Forgot password?
          </Link>
        </div>

        <Button type="submit" loading={isSubmitting} className="w-full" size="lg">
          Sign in
        </Button>
      </form>

      <div className="mt-5 pt-5 border-t border-[#11111B]/10 dark:border-white/[0.08]">
        <Button type="button" variant="secondary" className="w-full" onClick={handleDemoSignIn}>
          Continue with demo account (Alex Mercer)
        </Button>
      </div>
    </AuthSplitLayout>
  );
}
