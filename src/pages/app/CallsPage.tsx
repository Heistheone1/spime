import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Phone, PhoneMissed, Sparkles, Video, Sliders, Users } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { CallRecord, ConversationSummary } from '../../lib/types';
import { formatDuration } from '../../lib/messagingLogic';
import {
  DEFAULT_CAMERA_EFFECTS,
  LiveCameraEffectsProcessor,
  type BackgroundEffectId,
  type CameraEffectConfig,
  type ColorFilterId,
  type FaceOverlayId,
} from '../../lib/cameraEffects';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { useRealtime } from '../../context/RealtimeContext';
import { useToast } from '../../components/ui/Toast';
import { cn } from '../../lib/utils';

export default function CallsPage() {
  const { setActiveCall } = useRealtime();
  const { toast } = useToast();
  const [studioOpen, setStudioOpen] = React.useState(false);
  const [historyFilter, setHistoryFilter] = React.useState<'all' | 'missed' | 'video' | 'audio'>('all');
  const [effectConfig, setEffectConfig] = React.useState<CameraEffectConfig>(DEFAULT_CAMERA_EFFECTS);
  const [syntheticNotice, setSyntheticNotice] = React.useState(false);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const processorRef = React.useRef<LiveCameraEffectsProcessor | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);

  const callsQuery = useQuery({
    queryKey: ['calls'],
    queryFn: () => apiFetch<{ calls: CallRecord[] }>('/api/calls'),
  });

  const convsQuery = useQuery({
    queryKey: ['conversations'],
    queryFn: () => apiFetch<{ conversations: ConversationSummary[] }>('/api/conversations'),
  });

  React.useEffect(() => {
    processorRef.current?.updateConfig(effectConfig);
  }, [effectConfig]);

  React.useEffect(() => {
    if (!studioOpen) {
      processorRef.current?.stop();
      processorRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      return;
    }

    let cancelled = false;
    async function bootPreview() {
      let stream: MediaStream | null = null;
      try {
        if (navigator.mediaDevices?.getUserMedia) {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
      } catch {
        stream = null;
      }
      if (cancelled) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      if (canvasRef.current) {
        const proc = new LiveCameraEffectsProcessor(canvasRef.current, effectConfig);
        processorRef.current = proc;
        const { isSynthetic } = await proc.start(stream);
        setSyntheticNotice(isSynthetic);
      }
    }
    void bootPreview();

    return () => {
      cancelled = true;
      processorRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [studioOpen]);

  const startNewCall = async (call: CallRecord) => {
    const peerId = call.direction === 'outgoing' ? call.callee_id : call.caller_id;
    try {
      const res = await apiFetch<{ call: { id: string; room_name: string } }>('/api/calls/initiate', {
        method: 'POST',
        json: {
          conversationId: call.conversation_id,
          calleeId: peerId,
          callType: call.call_type,
        },
      });
      setActiveCall({
        callId: res.call.id,
        conversationId: call.conversation_id,
        roomName: res.call.room_name,
        callType: call.call_type,
        peerId: peerId || '',
        peerName: call.peer_name,
        peerAvatar: call.peer_avatar,
        direction: 'outgoing',
        status: 'ringing',
      });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to start call' });
    }
  };

  const quickStartWithConv = async (conv: ConversationSummary, type: 'audio' | 'video') => {
    const peerId = conv.peer_user?.user_id || null;
    try {
      const res = await apiFetch<{ call: { id: string; room_name: string } }>('/api/calls/initiate', {
        method: 'POST',
        json: { conversationId: conv.id, calleeId: peerId, callType: type },
      });
      setActiveCall({
        callId: res.call.id,
        conversationId: conv.id,
        roomName: res.call.room_name,
        callType: type,
        peerId: peerId || '',
        peerName: conv.name,
        peerAvatar: conv.avatar_url,
        direction: 'outgoing',
        status: 'ringing',
      });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to initiate call' });
    }
  };

  const allCalls = callsQuery.data?.calls || [];
  const filteredCalls = React.useMemo(() => {
    if (historyFilter === 'all') return allCalls;
    if (historyFilter === 'missed') return allCalls.filter((c) => c.status === 'missed' || c.status === 'rejected');
    return allCalls.filter((c) => c.call_type === historyFilter);
  }, [allCalls, historyFilter]);

  return (
    <div className="h-full overflow-y-auto bg-[#F6F6FA] dark:bg-[#09090D]">
      {/* Sticky Studio Header */}
      <header className="sticky top-0 z-10 bg-white/90 dark:bg-[#101016]/90 backdrop-blur-md border-b border-[#11111B]/8 dark:border-white/[0.08]">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA]">
                Calls & Video Studio
              </h1>
              <span className="font-mono text-[11px] tabular-nums text-[#7C3AED] dark:text-[#C4B5FD]">
                {allCalls.length} logged
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
              Private voice and video sessions via LiveKit / WebRTC with background blur, lighting, and in-call chat.
            </p>
          </div>

          <Button
            variant={studioOpen ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setStudioOpen((v) => !v)}
          >
            <Sparkles className="h-4 w-4" />
            {studioOpen ? 'Close studio preview' : 'Camera effects studio'}
          </Button>
        </div>
      </header>

      <div className="max-w-6xl mx-auto p-4 sm:p-8 space-y-6">
        {/* Camera Effects Studio Preview */}
        {studioOpen && (
          <section className="rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/8 dark:border-white/[0.08] overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-[#11111B]/8 dark:border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA]">
                <Sliders className="h-3.5 w-3.5 text-[#8B5CF6]" />
                <span>Local Camera Studio</span>
              </div>
              <button
                type="button"
                onClick={() => setEffectConfig(DEFAULT_CAMERA_EFFECTS)}
                className="text-xs font-medium text-[#71718A] hover:text-[#7C3AED] dark:hover:text-[#C4B5FD] cursor-pointer"
              >
                Reset defaults
              </button>
            </div>

            <div className="p-5 grid lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7">
                <div className="relative aspect-video rounded-xl overflow-hidden bg-[#09090D] border border-[#11111B]/10 dark:border-white/10">
                  <canvas ref={canvasRef} width={640} height={360} className="w-full h-full object-cover" />
                  {syntheticNotice && (
                    <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-[#09090D]/80 backdrop-blur-xs text-[11px] text-[#F5F5FA] border border-white/10">
                      Camera hardware unavailable — rendering live studio portrait stream
                    </div>
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 space-y-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184] mb-2">
                    Background effects
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['none', 'Off'],
                        ['blur-bg', 'Background Blur'],
                        ['studio-vignette', 'Studio Vignette'],
                        ['soft-halo', 'Violet Halo'],
                      ] as Array<[BackgroundEffectId, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setEffectConfig((p) => ({ ...p, backgroundEffect: id }))}
                        className={cn(
                          'px-3 py-1.5 rounded-lg text-xs border cursor-pointer transition-colors',
                          effectConfig.backgroundEffect === id
                            ? 'border-[#8B5CF6] bg-[#8B5CF6]/14 text-[#7C3AED] dark:text-[#C4B5FD] font-medium'
                            : 'border-[#11111B]/10 dark:border-white/10 text-[#52526B] dark:text-[#A1A1B5] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184] mb-2">
                    Color filters
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['none', 'Natural'],
                        ['noir', 'Noir'],
                        ['warm-film', 'Warm Film'],
                        ['nordic', 'Nordic'],
                        ['contrast', 'Contrast'],
                      ] as Array<[ColorFilterId, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setEffectConfig((p) => ({ ...p, colorFilter: id }))}
                        className={cn(
                          'px-3 py-1.5 rounded-lg text-xs border cursor-pointer transition-colors',
                          effectConfig.colorFilter === id
                            ? 'border-[#8B5CF6] bg-[#8B5CF6]/14 text-[#7C3AED] dark:text-[#C4B5FD] font-medium'
                            : 'border-[#11111B]/10 dark:border-white/10 text-[#52526B] dark:text-[#A1A1B5] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184] mb-2">
                    Face overlays
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['none', 'None'],
                        ['glasses', 'Glasses'],
                        ['cat', 'Cat Ears'],
                        ['visor', 'Visor'],
                        ['crown', 'Crown'],
                      ] as Array<[FaceOverlayId, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setEffectConfig((p) => ({ ...p, overlay: id }))}
                        className={cn(
                          'px-3 py-1.5 rounded-lg text-xs border cursor-pointer transition-colors',
                          effectConfig.overlay === id
                            ? 'border-[#8B5CF6] bg-[#8B5CF6]/14 text-[#7C3AED] dark:text-[#C4B5FD] font-medium'
                            : 'border-[#11111B]/10 dark:border-white/10 text-[#52526B] dark:text-[#A1A1B5] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-1">
                  <div className="flex justify-between text-xs text-[#52526B] dark:text-[#A1A1B5] mb-1.5">
                    <span>Beauty tone smoothing</span>
                    <span className="font-mono tabular-nums">{effectConfig.beautySmoothing}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={effectConfig.beautySmoothing}
                    onChange={(e) => setEffectConfig((p) => ({ ...p, beautySmoothing: Number(e.target.value) }))}
                    className="w-full accent-[#8B5CF6]"
                  />
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Quick Call Launcher across Direct & Group Conversations */}
        {(convsQuery.data?.conversations.length || 0) > 0 && (
          <section className="rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/8 dark:border-white/[0.08] p-5">
            <div className="flex items-center justify-between mb-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
                Start a call
              </p>
              <span className="text-[11px] text-[#71718A] dark:text-[#717184]">One-tap voice or video with any thread</span>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(convsQuery.data?.conversations || []).slice(0, 6).map((c) => (
                <div
                  key={c.id}
                  className="p-3 rounded-xl bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.06] flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      src={c.avatar_url}
                      name={c.name}
                      size="sm"
                      shape={c.type === 'group' ? 'squircle' : 'circle'}
                    />
                    <div className="min-w-0">
                      <span className="block text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">
                        {c.name}
                      </span>
                      <span className="flex items-center gap-1 text-[11px] text-[#71718A] dark:text-[#717184] truncate">
                        {c.type === 'group' ? (
                          <>
                            <Users className="h-3 w-3 shrink-0" />
                            {c.members.length} members
                          </>
                        ) : (
                          `@${c.peer_user?.username || 'peer'}`
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void quickStartWithConv(c, 'audio')}
                      aria-label={`Audio call ${c.name}`}
                      className="h-8 w-8 rounded-lg flex items-center justify-center bg-white dark:bg-[#1D1D28] border border-[#11111B]/10 dark:border-white/[0.08] hover:border-[#8B5CF6]/55 text-[#7C3AED] dark:text-[#C4B5FD] cursor-pointer transition-colors"
                    >
                      <Phone className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void quickStartWithConv(c, 'video')}
                      aria-label={`Video call ${c.name}`}
                      className="h-8 w-8 rounded-lg flex items-center justify-center bg-white dark:bg-[#1D1D28] border border-[#11111B]/10 dark:border-white/[0.08] hover:border-[#8B5CF6]/55 text-[#7C3AED] dark:text-[#C4B5FD] cursor-pointer transition-colors"
                    >
                      <Video className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Call History */}
        <section className="bg-white dark:bg-[#101016] border border-[#11111B]/8 dark:border-white/[0.08] rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#11111B]/8 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
              Call history
            </span>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E]">
              {(
                [
                  ['all', 'All'],
                  ['missed', 'Missed'],
                  ['video', 'Video'],
                  ['audio', 'Voice'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setHistoryFilter(id)}
                  className={cn(
                    'px-2.5 py-1 text-[11px] font-medium rounded-lg cursor-pointer transition-colors',
                    historyFilter === id
                      ? 'bg-white dark:bg-[#1D1D28] text-[#11111B] dark:text-[#F5F5FA] shadow-xs'
                      : 'text-[#52526B] dark:text-[#A1A1B5]'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {callsQuery.isLoading && <LoadingState label="Loading call history..." />}
          {callsQuery.isError && <ErrorState onRetry={() => void callsQuery.refetch()} />}
          {!callsQuery.isLoading && !callsQuery.isError && filteredCalls.length === 0 && (
            <EmptyState
              icon={<Phone className="h-5 w-5" />}
              title="No matching calls"
              description="Audio and video calls you initiate or receive appear here."
            />
          )}

          <ul className="divide-y divide-[#11111B]/6 dark:divide-white/[0.06]">
            {filteredCalls.map((call) => {
              const isMissed = call.status === 'missed' || call.status === 'rejected';
              return (
                <li
                  key={call.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#F6F6FA] dark:hover:bg-[#15151E]/60 transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <Avatar src={call.peer_avatar} name={call.peer_name} size="md" />
                    <div className="min-w-0">
                      <p className={cn('text-sm font-semibold truncate', isMissed ? 'text-[#EF4444]' : 'text-[#11111B] dark:text-[#F5F5FA]')}>
                        {call.peer_name}
                      </p>
                      <div className="flex items-center gap-2 text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                        {isMissed ? (
                          <PhoneMissed className="h-3.5 w-3.5 text-[#EF4444]" />
                        ) : call.direction === 'incoming' ? (
                          <ArrowDownLeft className="h-3.5 w-3.5 text-[#22C55E]" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5 text-[#8B5CF6]" />
                        )}
                        <span>{call.call_type === 'video' ? 'Video' : 'Audio'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] tabular-nums">
                          {isMissed ? call.status : formatDuration(call.duration_seconds)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] tabular-nums">
                          {new Date(call.created_at).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void startNewCall(call)}
                    aria-label={`Call ${call.peer_name} back`}
                  >
                    {call.call_type === 'video' ? <Video className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />}
                    Call back
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
