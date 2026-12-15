import React from 'react';
import { Room, RoomEvent } from 'livekit-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Phone,
  PhoneOff,
  PictureInPicture2,
  RefreshCw,
  Send,
  Sliders,
  Sparkles,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useRealtime } from '../../context/RealtimeContext';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/api';
import type { ConversationSummary, MessageItem } from '../../lib/types';
import { formatDuration } from '../../lib/messagingLogic';
import {
  DEFAULT_CAMERA_EFFECTS,
  LiveCameraEffectsProcessor,
  type BackgroundEffectId,
  type CameraEffectConfig,
  type ColorFilterId,
  type FaceOverlayId,
} from '../../lib/cameraEffects';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { cn } from '../../lib/utils';

type RightDrawerTab = 'participants' | 'chat' | 'effects';

// Development-only LiveKit diagnostics (never exposed in production).
// Gated by import.meta.env.DEV so it is stripped from production builds.
interface CallDiagnostics {
  micPermission: 'granted' | 'denied' | 'prompt' | 'unknown';
  micPermissionTimestamp: number | null;
  localAudioTrack: 'none' | 'publishing' | 'published' | 'failed';
  localAudioEnabled: boolean | null;
  localAudioMuted: boolean | null;
  remoteAudioTracks: number;
  remoteAudioSubscribed: number;
  remoteAudioPlaying: number;
  audioErrors: string[];
  reconnectionCount: number;
  roomState: 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'unknown';
  lastEvent: string | null;
}

export function CallOverlay() {
  const { user } = useAuth();
  const { incomingCall, setIncomingCall, activeCall, setActiveCall, sendSignal, subscribe } = useRealtime();
  const queryClient = useQueryClient();

  const [micMuted, setMicMuted] = React.useState(false);
  const [camOff, setCamOff] = React.useState(false);
  const [screenSharing, setScreenSharing] = React.useState(false);
  const [layoutMode, setLayoutMode] = React.useState<'speaker' | 'grid'>('speaker');
  const [drawerOpen, setDrawerOpen] = React.useState(true);
  const [drawerTab, setDrawerTab] = React.useState<RightDrawerTab>('participants');
  const [facingMode, setFacingMode] = React.useState<'user' | 'environment'>('user');
  const [fullscreen, setFullscreen] = React.useState(false);
  const [elapsed, setElapsed] = React.useState(0);
  const [connectionLabel, setConnectionLabel] = React.useState('Initializing media...');
  const [effectConfig, setEffectConfig] = React.useState<CameraEffectConfig>(DEFAULT_CAMERA_EFFECTS);
  const [isSyntheticCam, setIsSyntheticCam] = React.useState(false);
  const [devices, setDevices] = React.useState<{ mics: MediaDeviceInfo[]; cams: MediaDeviceInfo[] }>({
    mics: [],
    cams: [],
  });
  const [selectedMicId, setSelectedMicId] = React.useState('');
  const [selectedCamId, setSelectedCamId] = React.useState('');
  const [chatText, setChatText] = React.useState('');
  const [sendingChat, setSendingChat] = React.useState(false);

  // Development-only call diagnostics
  const [callDiagnostics, setCallDiagnostics] = React.useState<CallDiagnostics>({
    micPermission: 'unknown',
    micPermissionTimestamp: null,
    localAudioTrack: 'none',
    localAudioEnabled: null,
    localAudioMuted: null,
    remoteAudioTracks: 0,
    remoteAudioSubscribed: 0,
    remoteAudioPlaying: 0,
    audioErrors: [],
    reconnectionCount: 0,
    roomState: 'disconnected',
    lastEvent: null,
  });

  const isDev = import.meta.env.DEV;

  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const remoteVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const processorRef = React.useRef<LiveCameraEffectsProcessor | null>(null);
  const rawStreamRef = React.useRef<MediaStream | null>(null);
  const screenStreamRef = React.useRef<MediaStream | null>(null);
  const peerConnRef = React.useRef<RTCPeerConnection | null>(null);
  const livekitRoomRef = React.useRef<Room | null>(null);

  const { data: convsData } = useQuery({
    queryKey: ['conversations'],
    queryFn: () => apiFetch<{ conversations: ConversationSummary[] }>('/api/conversations'),
    enabled: Boolean(activeCall?.conversationId),
  });

  const activeConversation = React.useMemo(
    () => (convsData?.conversations || []).find((c) => c.id === activeCall?.conversationId) || null,
    [convsData, activeCall?.conversationId]
  );

  const { data: inCallMessagesData } = useQuery({
    queryKey: ['call-chat', activeCall?.conversationId],
    queryFn: () =>
      apiFetch<{ messages: MessageItem[] }>(`/api/conversations/${activeCall!.conversationId}/messages?limit=30`),
    enabled: Boolean(activeCall?.conversationId) && drawerOpen && drawerTab === 'chat',
    refetchInterval: 4000,
  });

  // Authoritative call timer: elapsed time computed from server-set startedAt,
  // never reset by reconnects or component rerenders. Only counts while status is 'connected'.
  React.useEffect(() => {
    if (!activeCall) {
      setElapsed(0);
      setScreenSharing(false);
      return;
    }

    // Only count time once both participants have connected
    if (activeCall.status !== 'connected') {
      setElapsed(0);
      return;
    }

    const started = activeCall.startedAt ? new Date(activeCall.startedAt).getTime() : null;
    if (!started) {
      setElapsed(0);
      return;
    }

    const id = setInterval(() => {
      const nowMs = Date.now();
      const elapsedSeconds = Math.max(0, Math.floor((nowMs - started) / 1000));
      setElapsed(elapsedSeconds);
    }, 1000);

    // Initial calculation
    const initialElapsed = Math.max(0, Math.floor((Date.now() - started) / 1000));
    setElapsed(initialElapsed);

    return () => clearInterval(id);
  }, [activeCall]);

  React.useEffect(() => {
    processorRef.current?.updateConfig(effectConfig);
  }, [effectConfig]);

  // Enumerate hardware audio/video devices when call opens
  React.useEffect(() => {
    if (!activeCall || !navigator.mediaDevices?.enumerateDevices) return;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((list) => {
        setDevices({
          mics: list.filter((d) => d.kind === 'audioinput'),
          cams: list.filter((d) => d.kind === 'videoinput'),
        });
      })
      .catch(() => {});

    // Check microphone permission (development diagnostics only)
    if (isDev && navigator.permissions) {
      void navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          setCallDiagnostics((prev) => ({
            ...prev,
            micPermission: status.state as CallDiagnostics['micPermission'],
            micPermissionTimestamp: Date.now(),
          }));
          status.onchange = () => {
            setCallDiagnostics((prev) => ({
              ...prev,
              micPermission: status.state as CallDiagnostics['micPermission'],
              micPermissionTimestamp: Date.now(),
            }));
          };
        })
        .catch(() => {});
    }
  }, [activeCall?.callId, isDev]);

  // Initialize media + LiveKit/WebRTC signaling
  React.useEffect(() => {
    if (!activeCall) return;
    let cancelled = false;

    async function setupCall() {
      if (!activeCall) return;
      setConnectionLabel(activeCall.status === 'ringing' ? 'Ringing...' : 'Connecting...');

      let rawStream: MediaStream | null = null;
      try {
        if (navigator.mediaDevices?.getUserMedia) {
          rawStream = await navigator.mediaDevices.getUserMedia({
            audio: selectedMicId ? { deviceId: { exact: selectedMicId } } : true,
            video:
              activeCall.callType === 'video'
                ? selectedCamId
                  ? { deviceId: { exact: selectedCamId } }
                  : { facingMode }
                : false,
          });
        }
      } catch {
        rawStream = null;
      }

      if (cancelled) {
        rawStream?.getTracks().forEach((t) => t.stop());
        return;
      }
      rawStreamRef.current = rawStream;

      let outboundStream: MediaStream | null = rawStream;

      if (activeCall.callType === 'video' && canvasRef.current) {
        const proc = new LiveCameraEffectsProcessor(canvasRef.current, effectConfig);
        processorRef.current = proc;
        const { isSynthetic } = await proc.start(rawStream);
        setIsSyntheticCam(isSynthetic);
        const processed = proc.getProcessedStream(30);
        if (processed) {
          if (rawStream) {
            rawStream.getAudioTracks().forEach((t) => processed.addTrack(t));
          }
          outboundStream = processed;
        }
      }

      try {
        const tokenRes = await apiFetch<{
          mode: 'livekit' | 'webrtc';
          livekitConfigured: boolean;
          url?: string;
          token?: string;
          iceServers?: RTCIceServer[];
        }>('/api/calls/token', {
          method: 'POST',
          json: { roomName: activeCall.roomName, conversationId: activeCall.conversationId },
        });

        if (cancelled) return;

        if (tokenRes.mode === 'livekit' && tokenRes.url && tokenRes.token) {
          const room = new Room();
          livekitRoomRef.current = room;
          room.on(RoomEvent.Connected, () => {
            setConnectionLabel('LiveKit encrypted media connected');
            if (isDev) {
              setCallDiagnostics((prev) => ({
                ...prev,
                roomState: 'connected',
                lastEvent: 'RoomEvent.Connected',
              }));
            }
          });
          room.on(RoomEvent.Reconnecting, () => {
            setConnectionLabel('Reconnecting...');
            if (isDev) {
              setCallDiagnostics((prev) => ({
                ...prev,
                roomState: 'reconnecting',
                reconnectionCount: prev.reconnectionCount + 1,
                lastEvent: 'RoomEvent.Reconnecting',
              }));
            }
          });
          room.on(RoomEvent.Reconnected, () => {
            setConnectionLabel('LiveKit media reconnected');
            if (isDev) {
              setCallDiagnostics((prev) => ({
                ...prev,
                roomState: 'connected',
                lastEvent: 'RoomEvent.Reconnected',
              }));
            }
          });
          room.on(RoomEvent.Disconnected, () => {
            setConnectionLabel('LiveKit media disconnected');
            if (isDev) {
              setCallDiagnostics((prev) => ({
                ...prev,
                roomState: 'disconnected',
                lastEvent: 'RoomEvent.Disconnected',
              }));
            }
          });
          room.on(RoomEvent.TrackPublished, (publication) => {
            const track = publication.track;
            if (!track || track.kind !== 'audio') return;
            if (isDev) {
              setCallDiagnostics((prev) => ({
                ...prev,
                localAudioTrack: 'published',
                localAudioMuted: track.isMuted ?? null,
                lastEvent: `RoomEvent.TrackPublished:${track.sid}`,
              }));
              // Monitor track mute changes
              track.addListener('muted', () => {
                setCallDiagnostics((prev) => ({
                  ...prev,
                  localAudioMuted: true,
                  lastEvent: 'audio.track.muted',
                }));
              });
              track.addListener('unmuted', () => {
                setCallDiagnostics((prev) => ({
                  ...prev,
                  localAudioMuted: false,
                  lastEvent: 'audio.track.unmuted',
                }));
              });
            }
          });
          room.on(RoomEvent.TrackUnpublished, (publication) => {
            const track = publication.track;
            if (!track || track.kind !== 'audio') return;
            if (isDev) {
              setCallDiagnostics((prev) => ({
                ...prev,
                localAudioTrack: 'none',
                localAudioMuted: null,
                lastEvent: `RoomEvent.TrackUnpublished:${track.sid}`,
              }));
            }
          });
          room.on(RoomEvent.TrackUnpublished, (publication) => {
            const track = publication.track;
            if (!track || track.kind !== 'audio') return;
            if (isDev) {
              setCallDiagnostics((prev) => ({
                ...prev,
                localAudioTrack: 'none',
                localAudioEnabled: null,
                localAudioMuted: null,
                lastEvent: `RoomEvent.TrackUnpublished:${track.sid}`,
              }));
            }
          });
          room.on(RoomEvent.TrackSubscribed, (track) => {
            if (track.kind === 'audio') {
              if (isDev) {
                setCallDiagnostics((prev) => ({
                  ...prev,
                  remoteAudioSubscribed: prev.remoteAudioSubscribed + 1,
                  lastEvent: `RoomEvent.TrackSubscribed:${track.sid}`,
                }));
              }
              if (remoteVideoRef.current) {
                track.attach(remoteVideoRef.current);
              }
            }
          });
          room.on(RoomEvent.TrackUnsubscribed, (track) => {
            if (track.kind === 'audio' && isDev) {
              setCallDiagnostics((prev) => ({
                ...prev,
                remoteAudioSubscribed: Math.max(0, prev.remoteAudioSubscribed - 1),
                lastEvent: `RoomEvent.TrackUnsubscribed:${track.sid}`,
              }));
            }
          });
          room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
            if (isDev) {
              setCallDiagnostics((prev) => ({
                ...prev,
                lastEvent: `ActiveSpeakersChanged:${speakers.join(',')}`,
              }));
            }
          });
          await room.connect(tokenRes.url, tokenRes.token);
          if (isDev) {
            setCallDiagnostics((prev) => ({
              ...prev,
              roomState: 'connecting',
              lastEvent: 'room.connect()',
            }));
          }
          if (outboundStream) {
            for (const track of outboundStream.getTracks()) {
              await room.localParticipant.publishTrack(track);
              if (isDev && track.kind === 'audio') {
                setCallDiagnostics((prev) => ({
                  ...prev,
                  localAudioTrack: 'publishing',
                  localAudioEnabled: track.enabled,
                  localAudioMuted: !track.enabled,
                  lastEvent: `localParticipant.publishTrack:${track.kind}`,
                }));
              }
            }
          }
        } else {
          const pc = new RTCPeerConnection({ iceServers: tokenRes.iceServers || [] });
          peerConnRef.current = pc;

          if (outboundStream) {
            outboundStream.getTracks().forEach((t) => pc.addTrack(t, outboundStream!));
          }

          pc.onicecandidate = (ev) => {
            if (ev.candidate) {
              sendSignal({
                targetUserId: activeCall.peerId,
                callId: activeCall.callId,
                candidate: ev.candidate,
              });
            }
          };

          pc.ontrack = (ev) => {
            if (remoteVideoRef.current && ev.streams[0]) {
              remoteVideoRef.current.srcObject = ev.streams[0];
            }
            if (isDev && ev.track?.kind === 'audio') {
              setCallDiagnostics((prev) => ({
                ...prev,
                remoteAudioTracks: prev.remoteAudioTracks + 1,
                remoteAudioPlaying: prev.remoteAudioPlaying + 1,
                lastEvent: `pc.ontrack:${ev.track.kind}`,
              }));
              ev.track.addEventListener('enabled', () => {
                setCallDiagnostics((prev) => ({
                  ...prev,
                  lastEvent: 'webrtc.remote.audio.enabled',
                }));
              });
              ev.track.addEventListener('disabled', () => {
                setCallDiagnostics((prev) => ({
                  ...prev,
                  lastEvent: 'webrtc.remote.audio.disabled',
                }));
              });
            }
          };

          pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') setConnectionLabel('WebRTC peer connected');
            else if (pc.connectionState === 'connecting') setConnectionLabel('Connecting peer...');
          };

          if (activeCall.direction === 'outgoing') {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            sendSignal({
              targetUserId: activeCall.peerId,
              callId: activeCall.callId,
              sdp: offer,
            });
            setConnectionLabel(activeCall.status === 'ringing' ? 'Ringing peer...' : 'WebRTC ready');
          } else {
            setConnectionLabel('WebRTC ready');
          }
        }
      } catch (err) {
        // A failed media connection must never look like a healthy call:
        // surface it in the console and label the state honestly.
        console.error('[call] media connection failed', err);
        setConnectionLabel('Connection failed — local preview only');
        if (isDev) {
          setCallDiagnostics((prev) => ({
            ...prev,
            audioErrors: [...prev.audioErrors, String(err ?? 'unknown error')].slice(-10),
            lastEvent: 'media.connection.failed',
          }));
        }
      }
    }

    void setupCall();

    const unsub = subscribe((event, payload) => {
      if (event !== 'webrtc:signal' || !peerConnRef.current) return;
      if (payload.callId !== activeCall.callId) return;
      const pc = peerConnRef.current;

      if (payload.sdp) {
        const desc = payload.sdp as RTCSessionDescriptionInit;
        void pc.setRemoteDescription(new RTCSessionDescription(desc)).then(async () => {
          if (desc.type === 'offer') {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendSignal({
              targetUserId: activeCall.peerId,
              callId: activeCall.callId,
              sdp: answer,
            });
          }
        });
      } else if (payload.candidate) {
        void pc.addIceCandidate(new RTCIceCandidate(payload.candidate as RTCIceCandidateInit)).catch(() => {});
      }
    });

    return () => {
      cancelled = true;
      unsub();
      processorRef.current?.stop();
      processorRef.current = null;
      rawStreamRef.current?.getTracks().forEach((t) => t.stop());
      rawStreamRef.current = null;
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      peerConnRef.current?.close();
      peerConnRef.current = null;
      void livekitRoomRef.current?.disconnect();
      livekitRoomRef.current = null;
      if (isDev) {
        setCallDiagnostics({
          micPermission: 'unknown',
          micPermissionTimestamp: null,
          localAudioTrack: 'none',
          localAudioEnabled: null,
          localAudioMuted: null,
          remoteAudioTracks: 0,
          remoteAudioSubscribed: 0,
          remoteAudioPlaying: 0,
          audioErrors: [],
          reconnectionCount: 0,
          roomState: 'disconnected',
          lastEvent: 'cleanup',
        });
      }
    };
  }, [activeCall?.callId, facingMode, selectedMicId, selectedCamId]);

  const toggleMic = () => {
    const next = !micMuted;
    setMicMuted(next);
    rawStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleCam = () => {
    const next = !camOff;
    setCamOff(next);
    rawStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleScreenShare = async () => {
    if (screenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
      setScreenSharing(false);
      return;
    }
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) return;
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      screenStreamRef.current = displayStream;
      setScreenSharing(true);
      if (screenVideoRef.current) {
        screenVideoRef.current.srcObject = displayStream;
      }
      displayStream.getVideoTracks()[0]?.addEventListener('ended', () => {
        setScreenSharing(false);
        screenStreamRef.current = null;
      });
    } catch {
      // user cancelled picker
    }
  };

  const handleSendInCallChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (!trimmed || !activeCall?.conversationId) return;
    setSendingChat(true);
    try {
      await apiFetch(`/api/conversations/${activeCall.conversationId}/messages`, {
        method: 'POST',
        json: { content: trimmed, message_type: 'text' },
      });
      setChatText('');
      void queryClient.invalidateQueries({ queryKey: ['call-chat', activeCall.conversationId] });
      void queryClient.invalidateQueries({ queryKey: ['messages', activeCall.conversationId] });
    } finally {
      setSendingChat(false);
    }
  };

  const handleAcceptIncoming = async () => {
    if (!incomingCall) return;
    await apiFetch(`/api/calls/${incomingCall.callId}/respond`, {
      method: 'POST',
      json: { action: 'accept' },
    });
    setActiveCall({
      callId: incomingCall.callId,
      conversationId: incomingCall.conversationId,
      roomName: incomingCall.roomName,
      callType: incomingCall.callType,
      peerId: incomingCall.callerId,
      peerName: incomingCall.callerName,
      peerAvatar: incomingCall.callerAvatar,
      direction: 'incoming',
      status: 'connected',
    });
    setIncomingCall(null);
  };

  const handleRejectIncoming = async () => {
    if (!incomingCall) return;
    await apiFetch(`/api/calls/${incomingCall.callId}/respond`, {
      method: 'POST',
      json: { action: 'reject' },
    });
    setIncomingCall(null);
  };

  const handleEndCall = async () => {
    if (!activeCall) return;
    await apiFetch(`/api/calls/${activeCall.callId}/end`, { method: 'POST', json: {} }).catch(() => {});
    setActiveCall(null);
  };

  const participantsList = React.useMemo(() => {
    if (activeConversation?.members?.length) {
      return activeConversation.members.map((m) => ({
        id: m.user_id,
        name: m.display_name,
        username: m.username,
        avatar: m.avatar_url,
        isSelf: m.user_id === user?.id,
      }));
    }
    if (!activeCall) return [];
    return [
      {
        id: user?.id || 'me',
        name: user?.display_name || 'You',
        username: user?.username || 'you',
        avatar: user?.avatar_url || null,
        isSelf: true,
      },
      {
        id: activeCall.peerId || 'peer',
        name: activeCall.peerName,
        username: 'participant',
        avatar: activeCall.peerAvatar,
        isSelf: false,
      },
    ];
  }, [activeConversation, activeCall, user]);

  return (
    <>
      {/* Incoming Call Notification */}
      {incomingCall && !activeCall && (
        <div
          role="dialog"
          aria-label="Incoming call"
          className="fixed top-4 right-4 z-[70] w-80 p-4 rounded-2xl bg-[#101016]/95 backdrop-blur-xl text-[#F5F5FA] border border-[#8B5CF6]/45 shadow-2xl space-y-3"
        >
          <div className="flex items-center gap-3">
            <Avatar src={incomingCall.callerAvatar} name={incomingCall.callerName} size="md" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] uppercase tracking-wider text-[#C4B5FD] font-semibold">
                Incoming {incomingCall.callType} call
              </p>
              <p className="text-sm font-semibold truncate">{incomingCall.callerName}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="danger" size="sm" className="flex-1" onClick={handleRejectIncoming}>
              <PhoneOff className="h-3.5 w-3.5" />
              Decline
            </Button>
            <Button size="sm" data-accept className="flex-1" onClick={handleAcceptIncoming}>
              <Phone className="h-3.5 w-3.5" />
              Accept
            </Button>
          </div>
        </div>
      )}

      {/* Meetlyze-Inspired Active Studio Call Stage */}
      {activeCall && (
        <div
          className={cn(
            'fixed inset-0 z-[70] bg-[#09090D] text-[#F5F5FA] flex flex-col',
            fullscreen ? '' : 'md:p-5'
          )}
        >
          <div className="flex-1 rounded-2xl bg-[#101016] border border-white/[0.08] overflow-hidden flex flex-col relative shadow-2xl">
            {/* Top Studio Header */}
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4 z-10 bg-[#0D0D13]/95 backdrop-blur-md">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  src={activeCall.peerAvatar}
                  name={activeCall.peerName}
                  size="sm"
                  shape={activeConversation?.type === 'group' ? 'squircle' : 'circle'}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-display text-sm font-bold truncate">{activeCall.peerName}</p>
                    <span className="font-mono text-[11px] text-[#C4B5FD] tabular-nums">
                      {formatDuration(elapsed)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#A1A1B5] truncate">
                    {connectionLabel} · Room <span className="font-mono">{activeCall.roomName}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {activeCall.callType === 'video' && (
                  <button
                    type="button"
                    onClick={() => setLayoutMode((m) => (m === 'speaker' ? 'grid' : 'speaker'))}
                    className={cn(
                      'h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border transition-colors',
                      layoutMode === 'grid'
                        ? 'border-[#8B5CF6]/50 bg-[#8B5CF6]/15 text-[#C4B5FD]'
                        : 'border-white/10 text-[#A1A1B5] hover:text-white hover:bg-[#1D1D28]'
                    )}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{layoutMode === 'grid' ? 'Grid' : 'Speaker'}</span>
                  </button>
                )}

                {activeCall.callType === 'video' && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(true);
                      setDrawerTab('effects');
                    }}
                    className={cn(
                      'h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border transition-colors',
                      drawerOpen && drawerTab === 'effects'
                        ? 'border-[#8B5CF6]/50 bg-[#8B5CF6]/15 text-[#C4B5FD]'
                        : 'border-white/10 text-[#A1A1B5] hover:text-white hover:bg-[#1D1D28]'
                    )}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Effects</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setDrawerOpen((v) => !v)}
                  className={cn(
                    'h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border transition-colors',
                    drawerOpen && drawerTab !== 'effects'
                      ? 'border-[#8B5CF6]/50 bg-[#8B5CF6]/15 text-[#C4B5FD]'
                      : 'border-white/10 text-[#A1A1B5] hover:text-white hover:bg-[#1D1D28]'
                  )}
                >
                  <Users className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline tabular-nums">{participantsList.length}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setFullscreen((v) => !v)}
                  aria-label="Toggle fullscreen"
                  className="h-8 w-8 rounded-lg flex items-center justify-center text-[#A1A1B5] hover:text-white hover:bg-[#1D1D28] cursor-pointer"
                >
                  {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {/* Main Meetlyze Stage + Right Side Tabbed Panel */}
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              {/* Center Video / Audio Stage */}
              <div className="flex-1 min-w-0 p-4 flex items-center justify-center overflow-hidden">
                {activeCall.callType === 'video' ? (
                  layoutMode === 'grid' ? (
                    <div className="w-full h-full grid sm:grid-cols-2 gap-3.5 auto-rows-fr">
                      {/* Local Camera Tile */}
                      <div
                        className={cn(
                          'relative rounded-2xl overflow-hidden bg-[#09090D] border-2 flex items-center justify-center',
                          !micMuted ? 'border-[#8B5CF6]/65' : 'border-white/[0.08]'
                        )}
                      >
                        <canvas
                          ref={canvasRef}
                          width={640}
                          height={360}
                          className={cn('w-full h-full object-cover', camOff && 'opacity-20')}
                        />
                        <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-[#09090D]/80 backdrop-blur-sm text-xs font-medium flex items-center gap-2 border border-white/10">
                          <span>You {isSyntheticCam ? '(Studio)' : ''}</span>
                          {micMuted && <MicOff className="h-3 w-3 text-[#EF4444]" />}
                        </div>
                      </div>

                      {/* Screen Share Tile (if active) */}
                      {screenSharing && (
                        <div className="relative rounded-2xl overflow-hidden bg-black border border-[#8B5CF6]/50">
                          <video ref={screenVideoRef} autoPlay playsInline className="w-full h-full object-contain" />
                          <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-[#09090D]/80 text-xs font-medium border border-white/10">
                            Your shared screen
                          </span>
                        </div>
                      )}

                      {/* Remote Participants Tiles */}
                      {participantsList
                        .filter((p) => !p.isSelf)
                        .map((p, i) => (
                          <div
                            key={p.id}
                            className="relative rounded-2xl overflow-hidden bg-[#15151E] border border-white/[0.08] flex flex-col items-center justify-center p-4"
                          >
                            {i === 0 && (
                              <video
                                ref={remoteVideoRef}
                                autoPlay
                                playsInline
                                className="absolute inset-0 w-full h-full object-cover"
                              />
                            )}
                            <div className="relative z-10 flex flex-col items-center">
                              <Avatar src={p.avatar} name={p.name} size="xl" />
                              <p className="mt-3 text-sm font-semibold text-[#F5F5FA]">{p.name}</p>
                              <p className="text-xs text-[#717184] mt-0.5">{connectionLabel}</p>
                            </div>
                          </div>
                        ))}
                    </div>
                  ) : (
                    <div className="relative w-full h-full min-h-[280px] rounded-2xl overflow-hidden bg-[#09090D] border border-white/10 flex items-center justify-center">
                      {screenSharing ? (
                        <video ref={screenVideoRef} autoPlay playsInline className="w-full h-full object-contain bg-black" />
                      ) : (
                        <>
                          <video ref={remoteVideoRef} autoPlay playsInline className="w-full h-full object-cover" />
                          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                            <div className="p-2 rounded-full ring-2 ring-[#8B5CF6]/45 bg-[#15151E]/60">
                              <Avatar src={activeCall.peerAvatar} name={activeCall.peerName} size="xl" />
                            </div>
                            <p className="mt-3 text-base font-display font-bold text-[#F5F5FA]">{activeCall.peerName}</p>
                            <p className="text-xs text-[#A1A1B5] mt-0.5">{connectionLabel}</p>
                          </div>
                        </>
                      )}

                      {/* Local Filtered Self-View Picture-in-Picture */}
                      <div
                        className={cn(
                          'absolute bottom-4 right-4 w-44 sm:w-56 aspect-video rounded-xl overflow-hidden shadow-2xl bg-[#15151E] border-2',
                          !micMuted ? 'border-[#8B5CF6]/70' : 'border-white/20'
                        )}
                      >
                        <canvas
                          ref={canvasRef}
                          width={640}
                          height={360}
                          className={cn('w-full h-full object-cover', camOff && 'opacity-20')}
                        />
                        <span className="absolute bottom-1.5 left-2 text-[10px] font-medium bg-[#09090D]/75 px-1.5 py-0.5 rounded border border-white/10">
                          You {isSyntheticCam ? '(Studio preview)' : ''}
                        </span>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="flex flex-col items-center justify-center text-center space-y-5 p-8 rounded-3xl bg-[#15151E] border border-white/[0.08] max-w-md w-full">
                    <div className="p-2.5 rounded-full ring-2 ring-[#8B5CF6]/45">
                      <Avatar src={activeCall.peerAvatar} name={activeCall.peerName} size="xl" />
                    </div>
                    <div>
                      <h3 className="font-display text-xl font-bold text-[#F5F5FA]">{activeCall.peerName}</h3>
                      <p className="font-mono text-sm text-[#C4B5FD] mt-1 tabular-nums">
                        Voice call · {formatDuration(elapsed)}
                      </p>
                      <p className="text-xs text-[#717184] mt-1">{connectionLabel}</p>
                    </div>
                  </div>
                )}
              </div>

              {/* Right-Side Tabbed Drawer (Participants / In-Call Chat / Camera Effects) */}
              {drawerOpen && (
                <aside className="w-full lg:w-80 shrink-0 border-t lg:border-t-0 lg:border-l border-white/[0.08] bg-[#0D0D13] flex flex-col max-h-[42vh] lg:max-h-full">
                  <div className="px-3 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 p-1 rounded-xl bg-[#15151E] flex-1">
                      <button
                        type="button"
                        onClick={() => setDrawerTab('participants')}
                        className={cn(
                          'flex-1 py-1.5 text-[11px] font-medium rounded-lg cursor-pointer transition-colors flex items-center justify-center gap-1',
                          drawerTab === 'participants' ? 'bg-[#1D1D28] text-white' : 'text-[#A1A1B5] hover:text-white'
                        )}
                      >
                        <Users className="h-3.5 w-3.5" />
                        People
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrawerTab('chat')}
                        className={cn(
                          'flex-1 py-1.5 text-[11px] font-medium rounded-lg cursor-pointer transition-colors flex items-center justify-center gap-1',
                          drawerTab === 'chat' ? 'bg-[#1D1D28] text-white' : 'text-[#A1A1B5] hover:text-white'
                        )}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Chat
                      </button>
                      {activeCall.callType === 'video' && (
                        <button
                          type="button"
                          onClick={() => setDrawerTab('effects')}
                          className={cn(
                            'flex-1 py-1.5 text-[11px] font-medium rounded-lg cursor-pointer transition-colors flex items-center justify-center gap-1',
                            drawerTab === 'effects' ? 'bg-[#1D1D28] text-white' : 'text-[#A1A1B5] hover:text-white'
                          )}
                        >
                          <Sliders className="h-3.5 w-3.5" />
                          Studio
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setDrawerOpen(false)}
                      aria-label="Close side panel"
                      className="h-7 w-7 rounded-lg flex items-center justify-center text-[#717184] hover:text-white hover:bg-[#1D1D28] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto p-3.5">
                    {drawerTab === 'participants' && (
                      <div className="space-y-4">
                        <ul className="space-y-2">
                          {participantsList.map((p) => (
                            <li
                              key={p.id}
                              className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-[#15151E] border border-white/[0.06]"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <Avatar src={p.avatar} name={p.name} size="xs" />
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-[#F5F5FA] truncate">
                                    {p.name} {p.isSelf ? '(You)' : ''}
                                  </p>
                                  <p className="font-mono text-[10px] text-[#717184] truncate">@{p.username}</p>
                                </div>
                              </div>
                              {p.isSelf && micMuted ? (
                                <MicOff className="h-3.5 w-3.5 text-[#EF4444]" />
                              ) : (
                                <Mic className="h-3.5 w-3.5 text-[#22C55E]" />
                              )}
                            </li>
                          ))}
                        </ul>

                        {(devices.mics.length > 0 || devices.cams.length > 0) && (
                          <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#717184]">
                              Audio & Video Devices
                            </p>
                            {devices.mics.length > 0 && (
                              <select
                                aria-label="Select microphone"
                                value={selectedMicId}
                                onChange={(e) => setSelectedMicId(e.target.value)}
                                className="w-full h-8 px-2.5 rounded-lg text-xs bg-[#15151E] border border-white/10 text-[#F5F5FA]"
                              >
                                <option value="">Default Microphone</option>
                                {devices.mics.map((d, idx) => (
                                  <option key={d.deviceId || idx} value={d.deviceId}>
                                    {d.label || `Microphone ${idx + 1}`}
                                  </option>
                                ))}
                              </select>
                            )}
                            {activeCall.callType === 'video' && devices.cams.length > 0 && (
                              <select
                                aria-label="Select camera"
                                value={selectedCamId}
                                onChange={(e) => setSelectedCamId(e.target.value)}
                                className="w-full h-8 px-2.5 rounded-lg text-xs bg-[#15151E] border border-white/10 text-[#F5F5FA]"
                              >
                                <option value="">Default Camera</option>
                                {devices.cams.map((d, idx) => (
                                  <option key={d.deviceId || idx} value={d.deviceId}>
                                    {d.label || `Camera ${idx + 1}`}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {drawerTab === 'chat' && (
                      <div className="flex flex-col h-full min-h-[220px]">
                        {!activeCall.conversationId ? (
                          <p className="text-xs text-[#717184] text-center my-auto px-3">
                            Start a call from a conversation to message directly inside the thread.
                          </p>
                        ) : (
                          <>
                            <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
                              {(inCallMessagesData?.messages || []).slice(-18).map((m) => (
                                <div key={m.id} className="p-2.5 rounded-xl bg-[#15151E] border border-white/[0.06] text-xs">
                                  <div className="flex items-center justify-between gap-2 mb-0.5">
                                    <span className="font-semibold text-[#C4B5FD] truncate">{m.sender_name}</span>
                                    <span className="font-mono text-[10px] text-[#717184] tabular-nums">
                                      {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  </div>
                                  <p className="text-[#F5F5FA] break-words">{m.content || 'Attachment'}</p>
                                </div>
                              ))}
                            </div>
                            <form onSubmit={handleSendInCallChat} className="mt-3 flex items-center gap-1.5">
                              <input
                                type="text"
                                value={chatText}
                                onChange={(e) => setChatText(e.target.value)}
                                placeholder="Send message to thread..."
                                className="flex-1 h-9 px-3 rounded-xl text-xs bg-[#15151E] border border-white/10 text-[#F5F5FA] placeholder:text-[#717184] focus:outline-none focus:border-[#8B5CF6]"
                              />
                              <Button
                                type="submit"
                                size="sm"
                                loading={sendingChat}
                                disabled={!chatText.trim()}
                                className="h-9 w-9 p-0"
                                aria-label="Send in-call chat"
                              >
                                <Send className="h-3.5 w-3.5" />
                              </Button>
                            </form>
                          </>
                        )}
                      </div>
                    )}

                    {drawerTab === 'effects' && activeCall.callType === 'video' && (
                      <div className="space-y-4">
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold uppercase tracking-wider text-[#717184]">
                            Background effects
                          </label>
                          <div className="grid grid-cols-2 gap-1.5">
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
                                  'px-2.5 py-1.5 rounded-lg text-xs text-left cursor-pointer border',
                                  effectConfig.backgroundEffect === id
                                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-[#C4B5FD]'
                                    : 'border-white/10 hover:bg-white/5 text-[#A1A1B5]'
                                )}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold uppercase tracking-wider text-[#717184]">
                            Color grade
                          </label>
                          <div className="grid grid-cols-2 gap-1.5">
                            {(
                              [
                                ['none', 'Natural'],
                                ['noir', 'Noir'],
                                ['warm-film', 'Warm Film'],
                                ['nordic', 'Nordic'],
                                ['contrast', 'Crisp'],
                              ] as Array<[ColorFilterId, string]>
                            ).map(([id, label]) => (
                              <button
                                key={id}
                                type="button"
                                onClick={() => setEffectConfig((p) => ({ ...p, colorFilter: id }))}
                                className={cn(
                                  'px-2.5 py-1.5 rounded-lg text-xs text-left cursor-pointer border',
                                  effectConfig.colorFilter === id
                                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-[#C4B5FD]'
                                    : 'border-white/10 hover:bg-white/5 text-[#A1A1B5]'
                                )}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold uppercase tracking-wider text-[#717184]">
                            Face-tracked overlay
                          </label>
                          <div className="grid grid-cols-2 gap-1.5">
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
                                  'px-2.5 py-1.5 rounded-lg text-xs text-left cursor-pointer border',
                                  effectConfig.overlay === id
                                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-[#C4B5FD]'
                                    : 'border-white/10 hover:bg-white/5 text-[#A1A1B5]'
                                )}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex justify-between text-xs text-[#A1A1B5]">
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

                        <label className="flex items-center justify-between text-xs text-[#A1A1B5] pt-1 cursor-pointer">
                          <span>Mirror self-view</span>
                          <input
                            type="checkbox"
                            checked={effectConfig.mirror}
                            onChange={(e) => setEffectConfig((p) => ({ ...p, mirror: e.target.checked }))}
                            className="h-4 w-4 accent-[#8B5CF6]"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </aside>
              )}
            </div>

            {/* Meetlyze Bottom Call Control Dock */}
            <div className="px-5 py-4 border-t border-white/[0.08] bg-[#09090D]/90 backdrop-blur-md flex flex-wrap items-center justify-center gap-3">
              <Button
                variant={micMuted ? 'danger' : 'secondary'}
                size="icon"
                onClick={toggleMic}
                aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                className="h-12 w-12 rounded-full"
              >
                {micMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </Button>

              {activeCall.callType === 'video' && (
                <>
                  <Button
                    variant={camOff ? 'danger' : 'secondary'}
                    size="icon"
                    onClick={toggleCam}
                    aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
                    className="h-12 w-12 rounded-full"
                  >
                    {camOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                  </Button>

                  <Button
                    variant={screenSharing ? 'primary' : 'secondary'}
                    size="icon"
                    onClick={() => void toggleScreenShare()}
                    aria-label={screenSharing ? 'Stop sharing screen' : 'Share screen'}
                    className="h-12 w-12 rounded-full"
                  >
                    <MonitorUp className="h-4 w-4" />
                  </Button>

                  <Button
                    variant="secondary"
                    size="icon"
                    onClick={() => setFacingMode((m) => (m === 'user' ? 'environment' : 'user'))}
                    aria-label="Switch camera"
                    className="h-12 w-12 rounded-full"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </Button>

                  <Button
                    variant="secondary"
                    size="icon"
                    onClick={() => {
                      if (remoteVideoRef.current && document.pictureInPictureEnabled) {
                        void remoteVideoRef.current.requestPictureInPicture().catch(() => {});
                      }
                    }}
                    aria-label="Picture in picture"
                    className="h-12 w-12 rounded-full"
                  >
                    <PictureInPicture2 className="h-4 w-4" />
                  </Button>
                </>
              )}

              <Button
                variant="danger"
                onClick={handleEndCall}
                aria-label="End call"
                className="h-12 px-6 rounded-full"
              >
                <PhoneOff className="h-4 w-4" />
                End call
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Development-only LiveKit diagnostics panel */}
      {isDev && activeCall && (
        <details className="mt-4 p-3 bg-[#0D0D13]/50 border border-[#8B5CF6]/20 rounded-lg text-xs text-[#A1A1B5]">
          <summary className="cursor-pointer font-mono text-[#C4B5FD]">LiveKit Call Diagnostics</summary>
          <div className="mt-2 space-y-1 font-mono text-[10px]">
            <div><span className="text-[#8B5CF6]">roomState:</span> {callDiagnostics.roomState}</div>
            <div><span className="text-[#8B5CF6]">micPermission:</span> {callDiagnostics.micPermission}</div>
            <div><span className="text-[#8B5CF6]">localAudioTrack:</span> {callDiagnostics.localAudioTrack}</div>
            <div><span className="text-[#8B5CF6]">localAudioEnabled:</span> {String(callDiagnostics.localAudioEnabled)}</div>
            <div><span className="text-[#8B5CF6]">localAudioMuted:</span> {String(callDiagnostics.localAudioMuted)}</div>
            <div><span className="text-[#8B5CF6]">remoteAudioTracks:</span> {callDiagnostics.remoteAudioTracks}</div>
            <div><span className="text-[#8B5CF6]">remoteAudioSubscribed:</span> {callDiagnostics.remoteAudioSubscribed}</div>
            <div><span className="text-[#8B5CF6]">reconnectionCount:</span> {callDiagnostics.reconnectionCount}</div>
            {callDiagnostics.audioErrors.length > 0 && (
              <div><span className="text-[#EF4444]">audioErrors:</span> {callDiagnostics.audioErrors.join('; ')}</div>
            )}
            <div><span className="text-[#8B5CF6]">lastEvent:</span> {callDiagnostics.lastEvent}</div>
          </div>
        </details>
      )}

    </>
  );
}
