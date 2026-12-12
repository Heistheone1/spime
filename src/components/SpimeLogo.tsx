import React from 'react';
import { cn } from '../lib/utils';

export function SpimeLogo({
  className,
  showWordmark = true,
  size = 'md',
}: {
  className?: string;
  showWordmark?: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  const iconDims = size === 'sm' ? 24 : size === 'lg' ? 36 : 30;
  return (
    <span className={cn('inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0', className)}>
      <svg
        width={iconDims}
        height={iconDims}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id="spime-mark-grad" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
            <stop stopColor="#8B5CF6" />
            <stop offset="1" stopColor="#6D28D9" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="9" fill="url(#spime-mark-grad)" />
        <rect
          x="0.75"
          y="0.75"
          width="30.5"
          height="30.5"
          rx="8.25"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="1"
        />
        <path
          d="M10.2 12.1C10.2 10.3879 11.5879 9 13.3 9H19.4C20.8359 9 22 10.1641 22 11.6C22 13.0359 20.8359 14.2 19.4 14.2H12.6C11.1641 14.2 10 15.3641 10 16.8C10 18.2359 11.1641 19.4 12.6 19.4H18.7C20.4121 19.4 21.8 20.7879 21.8 22.5"
          stroke="#FFFFFF"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <circle cx="21.8" cy="22.5" r="2" fill="#C4B5FD" />
      </svg>
      {showWordmark && (
        <span className="font-display font-extrabold tracking-[-0.03em] text-lg text-[#11111B] dark:text-[#F5F5FA]">
          SPIME
        </span>
      )}
    </span>
  );
}
