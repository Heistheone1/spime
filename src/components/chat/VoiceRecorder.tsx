import React from 'react';
import { Mic, Pause, Play, Send, Trash2 } from 'lucide-react';
import { formatDuration } from '../../lib/messagingLogic';
import { Button } from '../ui/Button';

interface VoiceRecorderProps {
  onSendVoice: (blob: Blob, durationSeconds: number, waveform: number[]) => Promise<void>;
  onCancel: () => void;
}

export function VoiceRecorder({ onSendVoice, onCancel }: VoiceRecorderProps) {
  const [status, setStatus] = React.useState<'requesting' | 'recording' | 'paused' | 'error'>('requesting');
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [seconds, setSeconds] = React.useState(0);
  const [sending, setSending] = React.useState(false);
  const [levels, setLevels] = React.useState<number[]>(Array(22).fill(0.25));

  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const waveformSamplesRef = React.useRef<number[]>([]);
  const timerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const analyserRef = React.useRef<AnalyserNode | null>(null);
  const audioCtxRef = React.useRef<AudioContext | null>(null);

  const cleanup = React.useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {});
    }
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
          throw new Error('Microphone recording is not supported in this browser.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const audioCtx = new AudioContext();
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        analyserRef.current = analyser;

        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';

        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        recorderRef.current = recorder;
        chunksRef.current = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        recorder.start(250);
        setStatus('recording');

        const freqData = new Uint8Array(analyser.frequencyBinCount);
        timerRef.current = setInterval(() => {
          if (recorder.state === 'recording') {
            setSeconds((s) => s + 1);
            analyser.getByteFrequencyData(freqData);
            const avg = freqData.reduce((a, b) => a + b, 0) / Math.max(1, freqData.length);
            const norm = Math.max(0.15, Math.min(1, avg / 128));
            waveformSamplesRef.current.push(Number(norm.toFixed(2)));
            setLevels((prev) => [...prev.slice(1), norm]);
          }
        }, 1000);
      } catch (err) {
        setStatus('error');
        setErrorMsg(err instanceof Error ? err.message : 'Microphone permission denied.');
      }
    }

    void init();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [cleanup]);

  const togglePause = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      setStatus('paused');
    } else if (rec.state === 'paused') {
      rec.resume();
      setStatus('recording');
    }
  };

  const handleFinishAndSend = async () => {
    const rec = recorderRef.current;
    if (!rec) return;
    setSending(true);
    try {
      const blob = await new Promise<Blob>((resolve) => {
        rec.onstop = () => {
          resolve(new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' }));
        };
        rec.stop();
      });
      cleanup();
      const samples = waveformSamplesRef.current;
      const condensed =
        samples.length > 0
          ? Array.from({ length: 18 }, (_, i) => samples[Math.floor((i / 18) * samples.length)] || 0.4)
          : [0.4, 0.7, 0.5, 0.8, 0.6, 0.9, 0.5, 0.4, 0.7, 0.6, 0.8, 0.5, 0.4, 0.6, 0.5, 0.7, 0.4, 0.3];
      await onSendVoice(blob, Math.max(1, seconds), condensed);
    } finally {
      setSending(false);
    }
  };

  if (status === 'error') {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-[#EF4444]/10 border border-[#EF4444]/25 text-xs text-[#EF4444]">
        <span>{errorMsg}</span>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Dismiss
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 px-4 py-2 rounded-2xl bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08]">
      <div className="flex items-center gap-2 shrink-0">
        <Mic className={`h-4 w-4 ${status === 'recording' ? 'text-[#EF4444]' : 'text-[#71718A]'}`} />
        <span className="font-mono text-xs font-medium tabular-nums text-[#11111B] dark:text-[#F5F5FA]">
          {formatDuration(seconds)}
        </span>
      </div>

      <div className="flex-1 flex items-center gap-1 h-7 px-2">
        {levels.map((lvl, idx) => (
          <div
            key={idx}
            style={{ height: `${Math.round(lvl * 100)}%` }}
            className="flex-1 rounded-full bg-[#8B5CF6]/85 transition-all duration-150"
          />
        ))}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            cleanup();
            onCancel();
          }}
          aria-label="Cancel voice recording"
        >
          <Trash2 className="h-4 w-4 text-[#EF4444]" />
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={togglePause}
          aria-label={status === 'paused' ? 'Resume recording' : 'Pause recording'}
        >
          {status === 'paused' ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
        </Button>
        <Button
          size="sm"
          onClick={handleFinishAndSend}
          loading={sending}
          disabled={seconds === 0 && status === 'requesting'}
          aria-label="Send voice message"
        >
          <Send className="h-3.5 w-3.5" />
          Send
        </Button>
      </div>
    </div>
  );
}
