import React from 'react';
import { Link } from 'react-router-dom';
import { Moon, Sun } from 'lucide-react';
import { SpimeLogo } from '../SpimeLogo';
import { useTheme } from '../../context/ThemeContext';

interface AuthSplitLayoutProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function AuthSplitLayout({ title, subtitle, children, footer }: AuthSplitLayoutProps) {
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <div className="min-h-screen bg-[#F6F6FA] dark:bg-[#09090D] text-[#11111B] dark:text-[#F5F5FA] grid lg:grid-cols-12">
      {/* Left Architectural Brand Showcase */}
      <aside className="hidden lg:flex lg:col-span-5 relative overflow-hidden bg-[#0D0D13] text-[#F5F5FA] flex-col justify-between p-10 border-r border-white/[0.08]">
        <img
          src="/src/assets/images/welcome_workspace_hero_1797032733256.jpg"
          alt="Minimalist architectural studio"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-30"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#09090D] via-[#0D0D13]/85 to-[#8B5CF6]/10" />

        <div className="relative z-10">
          <Link to="/welcome">
            <SpimeLogo className="[&_span]:text-white" />
          </Link>
        </div>

        <div className="relative z-10 space-y-6 max-w-md">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-widest text-[#C4B5FD] mb-2">
              SPIME Communication Suite
            </p>
            <h2 className="font-display text-3xl font-bold tracking-tight leading-[1.12] text-balance text-white">
              Private conversations. Elevated.
            </h2>
          </div>
          <p className="text-sm text-[#A1A1B5] leading-relaxed">
            Built exclusively for personal and team communication — direct threads, structured groups, voice notes, shared media library, and studio-grade audio/video calls without public feeds.
          </p>

          <div className="pt-5 border-t border-white/10 space-y-3 text-xs text-[#A1A1B5]">
            <div className="flex items-center justify-between">
              <span className="text-[#717184]">Lifetime preservation</span>
              <span className="font-medium text-[#F59E0B]">Keep Forever vault</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#717184]">Disappearing policies</span>
              <span className="font-mono tabular-nums text-[#C4B5FD]">10s to 30 days</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#717184]">Device verification</span>
              <span className="font-mono text-[#F5F5FA]">ECDH P-256 keys</span>
            </div>
          </div>
        </div>

        <p className="relative z-10 text-xs text-[#717184]">
          SPIME Private Messaging Platform
        </p>
      </aside>

      {/* Right Focused Auth Surface */}
      <main className="lg:col-span-7 flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between">
          <div className="lg:hidden">
            <Link to="/welcome">
              <SpimeLogo />
            </Link>
          </div>
          <div className="hidden lg:block" />
          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            aria-label="Toggle color theme"
            className="h-9 px-3 rounded-xl border border-[#11111B]/10 dark:border-white/[0.08] bg-white dark:bg-[#101016] text-xs font-medium text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA] inline-flex items-center gap-2 cursor-pointer transition-colors"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{resolvedTheme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>

        <div className="w-full max-w-[440px] mx-auto my-auto py-8">
          <div className="bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] rounded-2xl p-6 sm:p-8 shadow-sm">
            <div className="mb-6">
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA]">
                {title}
              </h1>
              <p className="text-sm text-[#52526B] dark:text-[#A1A1B5] mt-1.5 leading-relaxed">
                {subtitle}
              </p>
            </div>

            {children}
          </div>

          {footer && <div className="mt-5 text-center">{footer}</div>}
        </div>

        <div className="text-center text-xs text-[#71718A] dark:text-[#717184]">
          Private messaging · No algorithmic feeds
        </div>
      </main>
    </div>
  );
}
