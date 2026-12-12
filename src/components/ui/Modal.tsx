import React from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
}

export function Modal({ open, onClose, title, description, children, maxWidth = 'md' }: ModalProps) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const widths = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-2xl',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#09090D]/75 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          'w-full rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] shadow-2xl overflow-hidden',
          widths[maxWidth]
        )}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#11111B]/8 dark:border-white/[0.08]">
          <div>
            <h2 className="font-display text-base font-bold text-[#11111B] dark:text-[#F5F5FA]">{title}</h2>
            {description && <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5 leading-relaxed">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#11111B] dark:text-[#A1A1B5] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
