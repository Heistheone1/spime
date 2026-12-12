import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#8B5CF6] border-t-transparent mb-3" />
      <p className="text-xs font-medium text-[#71718A] dark:text-[#A1A1B5]">{label}</p>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-6 text-center max-w-md mx-auto">
      <div className="h-12 w-12 rounded-2xl bg-white dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] shadow-xs flex items-center justify-center text-[#7C3AED] dark:text-[#C4B5FD] mb-4">
        {icon}
      </div>
      <h3 className="font-display text-base font-bold text-[#11111B] dark:text-[#F5F5FA]">{title}</h3>
      <p className="text-xs sm:text-sm text-[#52526B] dark:text-[#A1A1B5] mt-1.5 leading-relaxed">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = 'Unable to load data',
  description = 'Check your connection and try again.',
  onRetry,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-14 px-6 text-center max-w-md mx-auto">
      <div className="h-11 w-11 rounded-2xl bg-[#EF4444]/10 border border-[#EF4444]/20 flex items-center justify-center text-[#EF4444] mb-3.5">
        <AlertTriangle className="h-5 w-5" />
      </div>
      <h3 className="font-display text-sm font-bold text-[#11111B] dark:text-[#F5F5FA]">{title}</h3>
      <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-1">{description}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} className="mt-4">
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}
