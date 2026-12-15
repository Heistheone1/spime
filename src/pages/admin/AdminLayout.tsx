import React from 'react';
import { Link, Navigate, NavLink } from 'react-router-dom';
import { BarChart3, LayoutDashboard, LifeBuoy, ShieldAlert, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { cn } from '../../lib/utils';

const ADMIN_TABS = [
  { to: '/app/admin/overview', label: 'Overview', icon: LayoutDashboard },
  { to: '/app/admin/users', label: 'Users', icon: Users },
  { to: '/app/admin/support', label: 'Support', icon: LifeBuoy },
  { to: '/app/admin/analytics', label: 'Analytics', icon: BarChart3 },
];

export function AdminLayout({
  title,
  description,
  children,
  actions,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const { user } = useAuth();

  if (!user) return <Navigate to="/login" replace />;

  if (user.role !== 'admin') {
    return (
      <div className="h-full overflow-y-auto p-6">
        <div className="max-w-lg mx-auto mt-16 rounded-2xl border border-[#11111B]/8 dark:border-white/[0.08] bg-white dark:bg-[#101016] p-8 text-center">
          <div className="h-12 w-12 rounded-2xl bg-[#EF4444]/10 border border-[#EF4444]/20 text-[#EF4444] flex items-center justify-center mx-auto mb-4">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="font-display text-lg font-bold">Administrator access required</h1>
          <p className="text-sm text-[#52526B] dark:text-[#A1A1B5] mt-2">
            Your account does not have permission to view the moderation console.
          </p>
          <Link
            to="/app/chats"
            className="inline-flex mt-5 h-10 px-4 items-center rounded-xl bg-[#7C3AED] dark:bg-[#8B5CF6] text-white text-sm font-semibold"
          >
            Back to chats
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#7C3AED] dark:text-[#C4B5FD]">
              SPIME Trust & Safety
            </p>
            <h1 className="font-display text-2xl font-bold mt-1">{title}</h1>
            {description && (
              <p className="text-sm text-[#52526B] dark:text-[#A1A1B5] mt-1">{description}</p>
            )}
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </header>

        <nav className="flex gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] overflow-x-auto">
          {ADMIN_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                className={({ isActive }) =>
                  cn(
                    'inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors',
                    isActive
                      ? 'bg-white dark:bg-[#232332] text-[#11111B] dark:text-[#F5F5FA] shadow-sm'
                      : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
                  )
                }
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </NavLink>
            );
          })}
        </nav>

        {children}
      </div>
    </div>
  );
}
