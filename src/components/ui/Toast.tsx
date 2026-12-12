import React from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { cn } from '../../lib/utils';

interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}

interface ToastContextValue {
  toast: (item: Omit<ToastItem, 'id'>) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<ToastItem[]>([]);

  const toast = React.useCallback((item: Omit<ToastItem, 'id'>) => {
    const id = Math.random().toString(36).slice(2);
    setItems((prev) => [...prev.slice(-3), { ...item, id }]);
    setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div
        className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
        aria-live="polite"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={cn(
              'pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl border shadow-xl bg-white dark:bg-[#15151E] text-[#11111B] dark:text-[#F5F5FA]',
              item.type === 'error'
                ? 'border-[#EF4444]/40'
                : item.type === 'success'
                  ? 'border-[#8B5CF6]/45'
                  : 'border-[#11111B]/10 dark:border-white/10'
            )}
          >
            {item.type === 'success' && <CheckCircle2 className="h-4 w-4 text-[#8B5CF6] shrink-0 mt-0.5" />}
            {item.type === 'error' && <AlertCircle className="h-4 w-4 text-[#EF4444] shrink-0 mt-0.5" />}
            {item.type === 'info' && <Info className="h-4 w-4 text-[#C4B5FD] shrink-0 mt-0.5" />}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium leading-tight">{item.title}</p>
              {item.description && <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-1">{item.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => setItems((prev) => prev.filter((t) => t.id !== item.id))}
              aria-label="Dismiss notification"
              className="text-[#71718A] hover:text-[#11111B] dark:text-[#717184] dark:hover:text-[#F5F5FA] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = React.useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
