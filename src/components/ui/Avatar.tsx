import React from 'react';
import { cn } from '../../lib/utils';
import type { OnlineStatus } from '../../lib/types';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'circle' | 'squircle';
  status?: OnlineStatus;
  showStatus?: boolean;
  className?: string;
}

export function Avatar({
  src,
  name,
  size = 'md',
  shape = 'circle',
  status,
  showStatus = false,
  className,
}: AvatarProps) {
  const [imgError, setImgError] = React.useState(false);

  const sizes = {
    xs: 'h-7 w-7 text-[11px]',
    sm: 'h-9 w-9 text-xs',
    md: 'h-11 w-11 text-sm',
    lg: 'h-12 w-12 text-base',
    xl: 'h-16 w-16 text-xl',
  };

  const radiusClass =
    shape === 'squircle'
      ? size === 'xs'
        ? 'rounded-lg'
        : size === 'xl'
          ? 'rounded-2xl'
          : 'rounded-xl'
      : 'rounded-full';

  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || 'S';

  const statusColor =
    status === 'online'
      ? 'bg-[#22C55E]'
      : status === 'away'
        ? 'bg-[#F59E0B]'
        : 'bg-[#71718A] dark:bg-[#717184]';

  return (
    <div className={cn('relative inline-flex shrink-0 select-none', className)}>
      {src && !imgError ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={cn(
            sizes[size],
            radiusClass,
            'object-cover bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/10'
          )}
        />
      ) : (
        <div
          aria-label={name}
          className={cn(
            sizes[size],
            radiusClass,
            'flex items-center justify-center font-display font-semibold bg-gradient-to-br from-[#8B5CF6] to-[#4C1D95] text-white border border-white/10'
          )}
        >
          {initials}
        </div>
      )}
      {showStatus && status && status !== 'offline' && (
        <span
          aria-label={`Status: ${status}`}
          className={cn(
            'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-white dark:ring-[#101016]',
            statusColor
          )}
        />
      )}
    </div>
  );
}
