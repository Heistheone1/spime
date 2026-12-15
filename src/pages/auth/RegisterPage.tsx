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

const registerSchema = z
  .object({
    display_name: z.string().trim().min(1, 'Display name is required').max(64, 'Max 64 characters'),
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters')
      .max(32, 'Max 32 characters')
      .regex(/^[a-zA-Z0-9_.-]+$/, 'Letters, numbers, underscores, dots, or hyphens only'),
    email: z.string().trim().email('Enter a valid email address'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Include at least one uppercase letter')
      .regex(/[0-9]/, 'Include at least one number'),
    confirm_password: z.string(),
    accept_terms: z.boolean().refine((v) => v === true, 'You must accept the terms to register'),
  })
  .refine((data) => data.password === data.confirm_password, {
    path: ['confirm_password'],
    message: 'Passwords do not match',
  });

type RegisterFormValues = z.infer<typeof registerSchema>;

export default function RegisterPage() {
  const { register: registerAccount } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = React.useState(false);
  const [serverError, setServerError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      display_name: '',
      username: '',
      email: '',
      password: '',
      confirm_password: '',
      accept_terms: false,
    },
  });

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError(null);
    try {
      const res = await registerAccount({
        display_name: values.display_name,
        username: values.username.toLowerCase(),
        email: values.email.toLowerCase(),
        password: values.password,
        accept_terms: values.accept_terms,
      });
      toast({ type: 'success', title: 'Account created' });
      navigate('/verify-email', {
        state: { codePreview: res.verificationCodePreview, deliveryFailed: res.emailSent === false },
      });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to create account');
    }
  };

  return (
    <AuthSplitLayout
      title="Create your SPIME account"
      subtitle="Start private one-to-one and group conversations."
      footer={
        <p className="text-xs text-[#52526B] dark:text-[#A1A1B5]">
          Already have an account?{' '}
          <Link to="/login" className="text-[#7C3AED] dark:text-[#C4B5FD] font-semibold hover:underline">
            Sign in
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
        <div className="grid sm:grid-cols-2 gap-3.5">
          <Input
            label="Display name"
            placeholder="Elena Rostova"
            error={errors.display_name?.message}
            {...register('display_name')}
          />
          <Input
            label="Username"
            placeholder="elena_r"
            error={errors.username?.message}
            {...register('username')}
          />
        </div>

        <Input
          label="Email"
          type="email"
          placeholder="elena@example.com"
          autoComplete="email"
          error={errors.email?.message}
          {...register('email')}
        />

        <div className="relative">
          <Input
            label="Password"
            type={showPassword ? 'text' : 'password'}
            placeholder="Min 8 chars, 1 uppercase, 1 number"
            autoComplete="new-password"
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

        <Input
          label="Confirm password"
          type={showPassword ? 'text' : 'password'}
          placeholder="Repeat your password"
          autoComplete="new-password"
          error={errors.confirm_password?.message}
          {...register('confirm_password')}
        />

        <div>
          <label className="flex items-start gap-2.5 text-xs text-[#52526B] dark:text-[#A1A1B5] cursor-pointer leading-relaxed">
            <input
              type="checkbox"
              className="mt-0.5 rounded border-[#11111B]/20 dark:border-white/20 accent-[#8B5CF6]"
              {...register('accept_terms')}
            />
            <span>
              I accept the SPIME private communication terms and acknowledge that screenshots on recipient devices cannot be blocked by software.
            </span>
          </label>
          {errors.accept_terms?.message && (
            <p className="text-xs text-[#EF4444] mt-1">{errors.accept_terms.message}</p>
          )}
        </div>

        <Button type="submit" loading={isSubmitting} className="w-full" size="lg">
          Create account
        </Button>
      </form>
    </AuthSplitLayout>
  );
}
