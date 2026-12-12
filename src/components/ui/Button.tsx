import React from 'react';
import { cn } from '../../lib/utils';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading, disabled, children, type = 'button', ...props }, ref) => {
    const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
      primary:
        'bg-[#7C3AED] hover:bg-[#6D28D9] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] dark:bg-[#8B5CF6] dark:hover:bg-[#7C3AED] dark:text-white font-semibold',
      secondary:
        'bg-[#F0EFF7] hover:bg-[#E8E6F3] text-[#11111B] border border-[#11111B]/8 dark:bg-[#15151E] dark:hover:bg-[#1D1D28] dark:text-[#F5F5FA] dark:border-white/[0.08] font-medium',
      outline:
        'border border-[#11111B]/12 dark:border-white/12 bg-white/70 dark:bg-transparent hover:bg-[#F0EFF7] dark:hover:bg-white/[0.05] text-[#11111B] dark:text-[#F5F5FA] font-medium',
      ghost:
        'bg-transparent hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] text-[#52526B] hover:text-[#11111B] dark:text-[#A1A1B5] dark:hover:text-[#F5F5FA] font-medium',
      danger:
        'bg-[#EF4444] hover:bg-red-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] font-semibold',
    };

    const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
      sm: 'h-8 px-3 text-xs rounded-lg',
      md: 'h-10 px-4 text-sm rounded-xl',
      lg: 'h-11 px-5 text-sm rounded-xl',
      icon: 'h-10 w-10 rounded-xl p-0',
    };

    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={cn(
          'inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6] focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#09090D] disabled:opacity-50 disabled:pointer-events-none cursor-pointer active:scale-[0.98]',
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {loading && (
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
        )}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';
