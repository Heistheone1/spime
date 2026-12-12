import React from 'react';
import { Mic, MicOff, Volume2, Globe, Sparkles, Radio, Languages, StopCircle, Play } from 'lucide-react';
import { Button } from './Button';
import { cn } from '../../lib/utils';

interface LiveVoiceTranslatePanelProps {
  channelName: string;
}

const LANGUAGES = [
  { code: 'es', label: 'Spanish (Español)' },
  { code: 'fr', label: 'French (Français)' },
  { code: 'de', label: 'German (Deutsch)' },
  { code: 'ja', label: 'Japanese (日本語)' },
  { code: 'zh', label: 'Mandarin Chinese (中文)' },
  { code: 'it', label: 'Italian (Italiano)' },
  { code: 'pt', label: 'Portuguese (Português)' },
  { code: 'ko', label: 'Korean (한국어)' },
  { code: 'ru', label: 'Russian (Русский)' },
  { code: 'ar', label: 'Arabic (العربية)' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'nl', label: 'Dutch (Nederlands)' },
  { code: 'pl', label: 'Polish (Polski)' },
  { code: 'tr', label: 'Turkish (Türkçe)' },
  { code: 'vi', label: 'Vietnamese (Tiếng Việt)' },
];

function pcmToBase64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / (int16[i] < 0 ? 0x8000 : 0x7fff);
  }
  return float32;
}

export function LiveVoiceTranslatePanel({ channelName }: LiveVoiceTranslatePanelProps) {
  const [isActive, setIsActive] = React.useState(false);
  const [targetLang, setTargetLang] = React.useState('es');
  const [isMuted, setIsMuted] = React.useState(false);
  const [statusText, setStatusText] = React.useState('Ready to translate speech in real time');
  const [transcripts, setTranscripts] = React.useState<Array<{ speaker: string; text: string; time: string }>>([]);

  const wsRef = React.useRef<WebSocket | null>(null);
  const inputAudioCtxRef = React.useRef<AudioContext | null>(null);
  const outputAudioCtxRef = React.useRef<AudioContext | null>(null);
  const mediaStreamRef = React.useRef<MediaStream | null>(null);
  const processorRef = React.useRef<ScriptProcessorNode | null>(null);
  const sourceRef = React.useRef<MediaStreamAudioSourceNode | null>(null);
  const nextStartTimeRef = React.useRef<number>(0);

  const playAudioChunk = (base64: string) => {
    const ctx = outputAudioCtxRef.current;
    if (!ctx) return;
    try {
      const float32 = base64ToFloat32(base64);
      const buffer = ctx.createBuffer(1, float32.length, 24000);
      buffer.copyToChannel(float32 as any, 0);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      const now = ctx.currentTime;
      if (nextStartTimeRef.current < now) {
        nextStartTimeRef.current = now;
      }
      source.start(nextStartTimeRef.current);
      nextStartTimeRef.current += buffer.duration;
    } catch (err) {
      console.error('Audio playback error:', err);
    }
  };

  const startLiveTranslate = async () => {
    try {
      setStatusText('Connecting to Gemini Live Translate...');
      inputAudioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      outputAudioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws/translate?lang=${targetLang}`);
      wsRef.current = ws;

      ws.onopen = () => {
        setStatusText(`Connected! Translating voice to ${LANGUAGES.find(l => l.code === targetLang)?.label || targetLang}`);
        setIsActive(true);

        const ctx = inputAudioCtxRef.current;
        if (!ctx) return;
        const source = ctx.createMediaStreamSource(stream);
        sourceRef.current = source;
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        source.connect(processor);
        processor.connect(ctx.destination);

        processor.onaudioprocess = (e) => {
          if (isMuted || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
          const inputData = e.inputBuffer.getChannelData(0);
          const base64 = pcmToBase64(inputData);
          wsRef.current.send(JSON.stringify({ audio: base64 }));
        };
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'audio' && data.audio) {
            playAudioChunk(data.audio);
          } else if (data.type === 'inputTranscript' && data.text) {
            setTranscripts(prev => [...prev.slice(-30), { speaker: 'You (Spoken)', text: data.text, time: new Date().toLocaleTimeString() }]);
          } else if (data.type === 'outputTranscript' && data.text) {
            setTranscripts(prev => [...prev.slice(-30), { speaker: `Translation (${targetLang.toUpperCase()})`, text: data.text, time: new Date().toLocaleTimeString() }]);
          } else if (data.type === 'error') {
            setStatusText(`Error: ${data.message}`);
          }
        } catch (err) {
          console.error('WS message parse error:', err);
        }
      };

      ws.onerror = () => {
        setStatusText('WebSocket connection error.');
      };

      ws.onclose = () => {
        setStatusText('Live translation session ended.');
        setIsActive(false);
      };
    } catch (err) {
      console.error('Failed to start Live Translate:', err);
      setStatusText('Microphone permission denied or unsupported.');
      setIsActive(false);
    }
  };

  const stopLiveTranslate = () => {
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (sourceRef.current) {
      sourceRef.current.disconnect();
      sourceRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      inputAudioCtxRef.current.close();
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      outputAudioCtxRef.current.close();
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setIsActive(false);
    setStatusText('Live translation stopped.');
  };

  const handleLanguageChange = (newLang: string) => {
    setTargetLang(newLang);
    if (isActive && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'setLanguage', lang: newLang }));
      setStatusText(`Switched target language to ${LANGUAGES.find(l => l.code === newLang)?.label || newLang}`);
    }
  };

  React.useEffect(() => {
    return () => {
      stopLiveTranslate();
    };
  }, []);

  return (
    <div className="flex flex-col h-full bg-[#101016] text-[#F5F5FA] p-6 rounded-2xl border border-white/10 shadow-2xl">
      <div className="flex items-center justify-between pb-4 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-purple-600/20 text-purple-400 flex items-center justify-center">
            <Globe className="h-5 w-5 animate-pulse" />
          </div>
          <div>
            <h3 className="font-display font-bold text-base flex items-center gap-2">
              Gemini Live Speech Translation
              <span className="text-[10px] font-semibold bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-full">v1beta</span>
            </h3>
            <p className="text-xs text-[#A1A1B5]">Voice Channel: #{channelName}</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <select
            value={targetLang}
            onChange={(e) => handleLanguageChange(e.target.value)}
            disabled={isActive}
            className="h-10 px-3 rounded-xl bg-[#1D1D28] border border-white/10 text-sm font-medium text-white focus:outline-none focus:border-purple-500 cursor-pointer disabled:opacity-60"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                Translate to: {l.label}
              </option>
            ))}
          </select>

          {!isActive ? (
            <Button onClick={() => void startLiveTranslate()} className="bg-purple-600 hover:bg-purple-500 text-white gap-2">
              <Play className="h-4 w-4 fill-current" />
              Start Live Translate
            </Button>
          ) : (
            <Button onClick={stopLiveTranslate} variant="secondary" className="bg-red-500/20 text-red-400 hover:bg-red-500/30 gap-2 border-red-500/30">
              <StopCircle className="h-4 w-4" />
              Stop Translation
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between py-3 px-4 bg-[#15151E] rounded-xl my-4 border border-white/5">
        <div className="flex items-center gap-2.5">
          <span className={cn('h-2.5 w-2.5 rounded-full', isActive ? 'bg-green-500 animate-ping' : 'bg-gray-500')} />
          <span className="text-xs font-medium text-[#D1D1E0]">{statusText}</span>
        </div>

        {isActive && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsMuted(!isMuted)}
              className={cn(
                'h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer',
                isMuted ? 'bg-red-500/20 text-red-400' : 'bg-white/10 text-white hover:bg-white/20'
              )}
            >
              {isMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {isMuted ? 'Muted' : 'Mic Active'}
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 min-h-[280px] max-h-[400px] overflow-y-auto space-y-3 p-4 bg-[#0A0A0E] rounded-xl border border-white/5 font-mono text-xs">
        {transcripts.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-[#71718A] py-12">
            <Languages className="h-8 w-8 mb-2 opacity-50" />
            <p>Speak in any language during the voice call.</p>
            <p className="text-[11px] opacity-75 mt-1">Gemini Live Translate will instantly translate your speech into your selected language.</p>
          </div>
        ) : (
          transcripts.map((t, idx) => (
            <div key={idx} className="p-2.5 rounded-lg bg-[#15151E] border border-white/5 space-y-1">
              <div className="flex items-center justify-between text-[10px] text-[#8E8EA0]">
                <span className="font-semibold text-purple-400">{t.speaker}</span>
                <span>{t.time}</span>
              </div>
              <p className="text-white text-sm font-sans">{t.text}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
