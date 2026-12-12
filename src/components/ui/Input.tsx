import React from 'react';
import { cn } from '../../lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, hint, id, ...props }, ref) => {
    const generatedId = React.useId();
    const inputId = id || generatedId;
    return (
      <div className="w-full space-y-1.5">
        {label && (
          <label htmlFor={inputId} className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          className={cn(
            'w-full h-11 px-3.5 rounded-xl text-sm bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.09] text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]/55 focus-visible:border-[#8B5CF6] focus-visible:bg-white dark:focus-visible:bg-[#101016]',
            error && 'border-[#EF4444] focus-visible:ring-[#EF4444]',
            className
          )}
          {...props}
        />
        {error && <p className="text-xs text-[#EF4444]">{error}</p>}
        {!error && hint && <p className="text-xs text-[#71718A] dark:text-[#717184]">{hint}</p>}
      </div>
    );
  }
);
Input.displayName = 'Input';
