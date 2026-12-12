import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  ArrowRight,
  BookmarkCheck,
  CheckCheck,
  Clock,
  FolderOpen,
  Lock,
  Mic,
  ShieldCheck,
  Video,
} from 'lucide-react';
import { SpimeLogo } from '../../components/SpimeLogo';
import { Button } from '../../components/ui/Button';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';

export default function WelcomePage() {
  const { user, loading } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();

  if (!loading && user) {
    return <Navigate to="/app/chats" replace />;
  }

  return (
    <div className="min-h-screen bg-[#F6F6FA] dark:bg-[#09090D] text-[#11111B] dark:text-[#F5F5FA] flex flex-col">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="border-b border-[#11111B]/10 dark:border-white/[0.08] bg-[#FAFAFD]/90 dark:bg-[#0D0D13]/90 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <Link to="/welcome" className="whitespace-nowrap shrink-0">
            <SpimeLogo />
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#52526B] dark:text-[#A1A1B5]">
            <a href="#features" className="hover:text-[#11111B] dark:hover:text-[#F5F5FA] transition-colors whitespace-nowrap shrink-0">
              Messaging
            </a>
            <a href="#lifetime" className="hover:text-[#11111B] dark:hover:text-[#F5F5FA] transition-colors whitespace-nowrap shrink-0">
              Lifetime Messages
            </a>
            <a href="#privacy" className="hover:text-[#11111B] dark:hover:text-[#F5F5FA] transition-colors whitespace-nowrap shrink-0">
              Privacy
            </a>
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              className="hover:text-[#11111B] dark:hover:text-[#F5F5FA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {resolvedTheme === 'dark' ? 'Light theme' : 'Dark theme'}
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <Link
              to="/login"
              className="text-sm font-medium text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA] px-3 py-2 whitespace-nowrap shrink-0"
            >
              Sign in
            </Link>
            <Link to="/register">
              <Button size="sm">Create account</Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Split */}
        <section className="max-w-6xl mx-auto px-6 pt-12 pb-16 lg:pt-18 lg:pb-22">
          <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-xs font-mono uppercase tracking-widest text-[#7C3AED] dark:text-[#C4B5FD] mb-3">
                Private communication platform
              </p>
              <h1 className="font-display font-bold tracking-[-0.03em] text-4xl sm:text-5xl lg:text-[54px] text-[#11111B] dark:text-[#F5F5FA] leading-[1.06] text-balance">
                Private conversations. Elevated.
              </h1>
              <p className="mt-5 text-base sm:text-[17px] text-[#52526B] dark:text-[#A1A1B5] leading-relaxed max-w-xl">
                SPIME is engineered strictly for direct messaging, voice notes, shared media organization, and studio-grade audio/video calls. No public feeds, no algorithmic timelines, and no broadcast clutter.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link to="/register">
                  <Button size="lg">
                    Get started
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link to="/login">
                  <Button variant="outline" size="lg">
                    Sign in to workspace
                  </Button>
                </Link>
              </div>

              <div className="mt-9 pt-6 border-t border-[#11111B]/10 dark:border-white/[0.08] flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#71718A] dark:text-[#717184]">
                <span>Three-column threads</span>
                <span aria-hidden="true">·</span>
                <span>Keep Forever vault</span>
                <span aria-hidden="true">·</span>
                <span>Disappearing timers</span>
                <span aria-hidden="true">·</span>
                <span>Call Studio & effects</span>
              </div>
            </div>

            {/* Right Studio Preview Stage */}
            <div className="lg:col-span-6">
              <div className="h-full min-h-[360px] lg:min-h-[450px] rounded-2xl overflow-hidden border border-[#11111B]/10 dark:border-white/[0.1] bg-[#0D0D13] relative flex flex-col justify-end p-5 sm:p-7">
                <img
                  src="/src/assets/images/welcome_workspace_hero_1797032733256.jpg"
                  alt="Quiet minimalist study desk representing distraction-free private conversations on SPIME"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover opacity-50"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#09090D] via-[#09090D]/75 to-[#8B5CF6]/15" />

                <div className="relative z-10 space-y-3">
                  <div className="flex items-center justify-between text-[11px] text-[#A1A1B5] px-1">
                    <span className="font-medium text-white">Maya Chen · Studio Architecture</span>
                    <span className="font-mono text-[#C4B5FD] tabular-nums">Timer 24h</span>
                  </div>

                  <div className="rounded-xl bg-[#15151E]/95 border border-white/10 p-3.5 text-xs text-[#F5F5FA] max-w-sm shadow-lg">
                    <p className="leading-relaxed">
                      Gate code for Thursday site walkthrough: 4819# at the north courtyard entrance.
                    </p>
                    <div className="mt-2 flex items-center gap-2 text-[10px] font-semibold text-[#F59E0B]">
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      <span>Saved forever · Exempt from 24h expiration</span>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#7C3AED] border border-[#C4B5FD]/30 p-3.5 text-xs text-white max-w-xs ml-auto shadow-lg">
                    <p className="leading-relaxed">
                      Confirmed. Uploading the acoustic panel specs into our Media Library now.
                    </p>
                    <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[10px] text-white/80 font-mono tabular-nums">
                      <span>09:54 AM</span>
                      <CheckCheck className="h-3.5 w-3.5" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Architectural Hairline Capabilities Grid */}
        <section id="features" className="border-t border-[#11111B]/10 dark:border-white/[0.08] bg-white dark:bg-[#101016]">
          <div className="max-w-6xl mx-auto px-6 py-16 lg:py-20">
            <div className="max-w-2xl mb-12">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA] text-balance">
                Designed around conversations, not feeds
              </h2>
              <p className="mt-3 text-sm sm:text-base text-[#52526B] dark:text-[#A1A1B5]">
                Every workflow serves intentional communication: low-latency threads, structured groups, indexed shared media, voice notes, and multi-participant calls.
              </p>
            </div>

            <div className="grid md:grid-cols-3 border-t border-l border-[#11111B]/10 dark:border-white/[0.08]">
              <div id="lifetime" className="p-7 border-r border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <BookmarkCheck className="h-5 w-5 text-[#F59E0B] mb-4" />
                <h3 className="font-display text-base font-bold text-[#11111B] dark:text-[#F5F5FA]">Lifetime Messages</h3>
                <p className="mt-2 text-sm text-[#52526B] dark:text-[#A1A1B5] leading-relaxed">
                  Select Keep Forever on critical notes, codes, or agreements to exempt them permanently from disappearing timers and organize them in your Saved vault.
                </p>
              </div>

              <div className="p-7 border-r border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <Clock className="h-5 w-5 text-[#8B5CF6] mb-4" />
                <h3 className="font-display text-base font-bold text-[#11111B] dark:text-[#F5F5FA]">Disappearing Policies</h3>
                <p className="mt-2 text-sm text-[#52526B] dark:text-[#A1A1B5] leading-relaxed">
                  Set per-thread timers from 10 seconds to 30 days. Background cleanup workers purge expired messages and attachments automatically.
                </p>
              </div>

              <div className="p-7 border-r border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <Video className="h-5 w-5 text-[#8B5CF6] mb-4" />
                <h3 className="font-display text-base font-bold text-[#11111B] dark:text-[#F5F5FA]">Audio, Video & Call Studio</h3>
                <p className="mt-2 text-sm text-[#52526B] dark:text-[#A1A1B5] leading-relaxed">
                  Host audio and video calls with Speaker or Grid layouts, screen sharing, in-call thread chat, background blur, and real-time color grading.
                </p>
              </div>

              <div className="p-7 border-r border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <Mic className="h-5 w-5 text-[#8B5CF6] mb-4" />
                <h3 className="font-display text-base font-bold text-[#11111B] dark:text-[#F5F5FA]">Voice Notes & View-Once</h3>
                <p className="mt-2 text-sm text-[#52526B] dark:text-[#A1A1B5] leading-relaxed">
                  Record pauseable voice notes with waveform playback at 1x, 1.5x, or 2x speed, and send view-once photographs locked after a single open.
                </p>
              </div>

              <div className="p-7 border-r border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <FolderOpen className="h-5 w-5 text-[#8B5CF6] mb-4" />
                <h3 className="font-display text-base font-bold text-[#11111B] dark:text-[#F5F5FA]">Shared Media Library</h3>
                <p className="mt-2 text-sm text-[#52526B] dark:text-[#A1A1B5] leading-relaxed">
                  Browse photos, videos, voice recordings, documents, and shared links across all your conversations with instant thread jump links.
                </p>
              </div>

              <div id="privacy" className="p-7 border-r border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <div className="flex items-center gap-2 mb-4 text-[#8B5CF6]">
                  <Lock className="h-5 w-5" />
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <h3 className="font-display text-base font-bold text-[#11111B] dark:text-[#F5F5FA]">Privacy & Device Verification</h3>
                <p className="mt-2 text-sm text-[#52526B] dark:text-[#A1A1B5] leading-relaxed">
                  Control online visibility, read receipts, active browser sessions, and verify Web Crypto ECDH identity fingerprints in any conversation.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#11111B]/10 dark:border-white/[0.08] py-6 px-6 bg-[#F6F6FA] dark:bg-[#09090D]">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#71718A] dark:text-[#717184]">
          <span>SPIME — Private conversations. Elevated.</span>
          <div className="flex items-center gap-6">
            <Link to="/login" className="hover:text-[#11111B] dark:hover:text-[#F5F5FA]">
              Sign in
            </Link>
            <Link to="/register" className="hover:text-[#11111B] dark:hover:text-[#F5F5FA]">
              Create account
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
