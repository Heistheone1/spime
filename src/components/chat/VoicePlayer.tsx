import React from 'react';
import { Play, Pause, Download } from 'lucide-react';
import { formatDuration } from '../../lib/messagingLogic';
import { cn } from '../../lib/utils';

interface VoicePlayerProps {
  url: string;
  durationSeconds: number | null;
  waveform: number[] | null;
  fileName: string;
  isOwn: boolean;
}

export function VoicePlayer({ url, durationSeconds, waveform, fileName, isOwn }: VoicePlayerProps) {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [totalTime, setTotalTime] = React.useState(durationSeconds || 0);
  const [speed, setSpeed] = React.useState<1 | 1.5 | 2>(1);

  const bars =
    waveform && waveform.length > 0
      ? waveform
      : [0.3, 0.6, 0.9, 0.5, 0.8, 0.4, 0.7, 0.95, 0.6, 0.4, 0.75, 0.5, 0.85, 0.6, 0.45, 0.7, 0.5, 0.35];

  React.useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = speed;
  }, [speed]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      void audio.play();
      setPlaying(true);
    }
  };

  const cycleSpeed = () => {
    setSpeed((prev) => (prev === 1 ? 1.5 : prev === 1.5 ? 2 : 1));
  };

  return (
    <div className="flex items-center gap-3 min-w-[235px] max-w-[300px] py-1">
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setTotalTime(Math.round(d));
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          setCurrentTime(Math.floor(el.currentTime));
          if (el.duration > 0) setProgress((el.currentTime / el.duration) * 100);
        }}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
          setCurrentTime(0);
        }}
      />

      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={cn(
          'h-9 w-9 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer',
          isOwn ? 'bg-white/20 hover:bg-white/30 text-white' : 'bg-[#7C3AED] hover:bg-[#6D28D9] dark:bg-[#8B5CF6] text-white'
        )}
      >
        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
      </button>

      <div className="flex-1 min-w-0">
        <div
          className="flex items-center gap-0.5 h-6 cursor-pointer"
          onClick={(e) => {
            const audio = audioRef.current;
            if (!audio || !audio.duration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
            audio.currentTime = ratio * audio.duration;
          }}
        >
          {bars.map((amp, i) => {
            const pct = ((i + 1) / bars.length) * 100;
            const active = pct <= progress;
            return (
              <div
                key={i}
                style={{ height: `${Math.max(20, Math.min(100, amp * 100))}%` }}
                className={cn(
                  'flex-1 rounded-full transition-colors',
                  active
                    ? isOwn
                      ? 'bg-white'
                      : 'bg-[#8B5CF6]'
                    : isOwn
                      ? 'bg-white/35'
                      : 'bg-[#11111B]/15 dark:bg-white/20'
                )}
              />
            );
          })}
        </div>
        <div className="flex items-center justify-between font-mono text-[10.5px] tabular-nums opacity-85 mt-0.5">
          <span>{formatDuration(playing ? currentTime : totalTime)}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={cycleSpeed}
              className="font-mono font-semibold hover:underline cursor-pointer"
              aria-label={`Playback speed ${speed}x`}
            >
              {speed}x
            </button>
            <a href={url} download={fileName} aria-label="Download voice message" className="opacity-75 hover:opacity-100">
              <Download className="h-3 w-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
