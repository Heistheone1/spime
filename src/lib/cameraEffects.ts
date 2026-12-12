export type ColorFilterId = 'none' | 'noir' | 'warm-film' | 'nordic' | 'contrast';
export type FaceOverlayId = 'none' | 'glasses' | 'cat' | 'visor' | 'crown';
export type BackgroundEffectId = 'none' | 'blur-bg' | 'studio-vignette' | 'soft-halo';

export interface CameraEffectConfig {
  colorFilter: ColorFilterId;
  overlay: FaceOverlayId;
  backgroundEffect: BackgroundEffectId;
  beautySmoothing: number; // 0..100
  mirror: boolean;
}

export const DEFAULT_CAMERA_EFFECTS: CameraEffectConfig = {
  colorFilter: 'none',
  overlay: 'none',
  backgroundEffect: 'none',
  beautySmoothing: 20,
  mirror: true,
};

interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface FaceDetectorInstance {
  detect: (source: CanvasImageSource) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
}

export class LiveCameraEffectsProcessor {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private videoEl: HTMLVideoElement;
  private rafId: number | null = null;
  private config: CameraEffectConfig;
  private syntheticPhase = 0;
  private useSynthetic = false;
  private faceDetector: FaceDetectorInstance | null = null;
  private lastFaceBox: FaceBox | null = null;
  private frameCounter = 0;

  constructor(canvas: HTMLCanvasElement, initialConfig: CameraEffectConfig = DEFAULT_CAMERA_EFFECTS) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.config = { ...initialConfig };
    this.videoEl = document.createElement('video');
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;

    const win = window as unknown as { FaceDetector?: new (opts: { fastMode: boolean; maxDetectedFaces: number }) => FaceDetectorInstance };
    if (win.FaceDetector) {
      try {
        this.faceDetector = new win.FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
      } catch {
        this.faceDetector = null;
      }
    }
  }

  public updateConfig(next: Partial<CameraEffectConfig>): void {
    this.config = { ...this.config, ...next };
  }

  public async start(stream: MediaStream | null): Promise<{ isSynthetic: boolean }> {
    this.stopLoop();
    if (stream && stream.getVideoTracks().length > 0) {
      this.useSynthetic = false;
      this.videoEl.srcObject = stream;
      await this.videoEl.play().catch(() => {});
    } else {
      this.useSynthetic = true;
    }
    this.loop();
    return { isSynthetic: this.useSynthetic };
  }

  public getProcessedStream(fps = 30): MediaStream | null {
    if (typeof this.canvas.captureStream === 'function') {
      return this.canvas.captureStream(fps);
    }
    return null;
  }

  public stop(): void {
    this.stopLoop();
    this.videoEl.srcObject = null;
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private getCssFilterString(): string {
    const parts: string[] = [];
    if (this.config.beautySmoothing > 0) {
      const bright = 1 + (this.config.beautySmoothing / 100) * 0.08;
      parts.push(`brightness(${bright.toFixed(2)})`);
    }
    switch (this.config.colorFilter) {
      case 'noir':
        parts.push('grayscale(100%) contrast(118%)');
        break;
      case 'warm-film':
        parts.push('sepia(24%) saturate(118%) contrast(104%)');
        break;
      case 'nordic':
        parts.push('saturate(82%) hue-rotate(8deg) contrast(106%)');
        break;
      case 'contrast':
        parts.push('contrast(128%) saturate(115%)');
        break;
      default:
        break;
    }
    return parts.length > 0 ? parts.join(' ') : 'none';
  }

  private loop = (): void => {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;

    ctx.save();
    ctx.clearRect(0, 0, w, h);

    if (this.config.mirror) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }

    ctx.filter = this.getCssFilterString();

    if (!this.useSynthetic && this.videoEl.readyState >= 2) {
      // Cover-fit video inside canvas
      const vw = this.videoEl.videoWidth || w;
      const vh = this.videoEl.videoHeight || h;
      const scale = Math.max(w / vw, h / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      ctx.drawImage(this.videoEl, (w - dw) / 2, (h - dh) / 2, dw, dh);
    } else {
      this.drawSyntheticStudioFeed(ctx, w, h);
    }

    // Beauty soft-focus bloom pass
    if (this.config.beautySmoothing > 15) {
      ctx.save();
      ctx.globalAlpha = (this.config.beautySmoothing / 100) * 0.22;
      ctx.filter = 'blur(6px) brightness(1.08)';
      ctx.drawImage(this.canvas, 0, 0, w, h);
      ctx.restore();
    }

    ctx.restore();
    ctx.filter = 'none';

    // Background blur & lighting effects
    if (this.config.backgroundEffect === 'blur-bg') {
      // Soft radial periphery blur preserving crisp center portrait zone
      ctx.save();
      ctx.filter = 'blur(12px)';
      ctx.globalAlpha = 0.72;
      ctx.drawImage(this.canvas, 0, 0, w, h);
      ctx.restore();

      const focusMask = ctx.createRadialGradient(w * 0.5, h * 0.45, w * 0.14, w * 0.5, h * 0.48, w * 0.45);
      focusMask.addColorStop(0, 'rgba(9,9,13,0)');
      focusMask.addColorStop(1, 'rgba(9,9,13,0.45)');
      ctx.fillStyle = focusMask;
      ctx.fillRect(0, 0, w, h);
    } else if (this.config.backgroundEffect === 'studio-vignette') {
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.45, w * 0.18, w * 0.5, h * 0.5, w * 0.65);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(9,9,13,0.78)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    } else if (this.config.backgroundEffect === 'soft-halo') {
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.42, w * 0.15, w * 0.5, h * 0.42, w * 0.55);
      grad.addColorStop(0, 'rgba(139,92,246,0.0)');
      grad.addColorStop(1, 'rgba(124,58,237,0.32)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // Periodic face detection when native FaceDetector is available
    this.frameCounter++;
    if (this.faceDetector && !this.useSynthetic && this.frameCounter % 6 === 0 && this.videoEl.readyState >= 2) {
      this.faceDetector
        .detect(this.videoEl)
        .then((faces) => {
          if (faces.length > 0) {
            const b = faces[0].boundingBox;
            const vw = this.videoEl.videoWidth || w;
            const vh = this.videoEl.videoHeight || h;
            const scale = Math.max(w / vw, h / vh);
            const ox = (w - vw * scale) / 2;
            const oy = (h - vh * scale) / 2;
            const fx = ox + b.x * scale;
            const fw = b.width * scale;
            this.lastFaceBox = {
              x: this.config.mirror ? w - fx - fw : fx,
              y: oy + b.y * scale,
              width: fw,
              height: b.height * scale,
            };
          }
        })
        .catch(() => {});
    }

    const faceBox: FaceBox = this.lastFaceBox || {
      x: w * 0.34,
      y: h * 0.24,
      width: w * 0.32,
      height: h * 0.44,
    };

    if (this.config.overlay !== 'none') {
      this.drawOverlay(ctx, faceBox, this.config.overlay);
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  private drawSyntheticStudioFeed(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    this.syntheticPhase += 0.025;
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0d0d13');
    bg.addColorStop(1, '#15151e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle moving architectural light beam
    const cx = w * 0.5 + Math.sin(this.syntheticPhase * 0.5) * 18;
    const cy = h * 0.46 + Math.cos(this.syntheticPhase * 0.4) * 6;
    const glow = ctx.createRadialGradient(cx, cy, 20, cx, cy, w * 0.42);
    glow.addColorStop(0, 'rgba(139, 92, 246, 0.2)');
    glow.addColorStop(1, 'rgba(139, 92, 246, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Stylized silhouette head + shoulders for live filter preview when hardware webcam is absent
    ctx.fillStyle = '#26303d';
    ctx.beginPath();
    ctx.ellipse(cx, h * 0.92, w * 0.28, h * 0.26, 0, Math.PI, 0);
    ctx.fill();

    ctx.fillStyle = '#d6b39b';
    ctx.beginPath();
    ctx.ellipse(cx, cy, w * 0.145, h * 0.21, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx - w * 0.052, cy - h * 0.02, 5.5, 0, Math.PI * 2);
    ctx.arc(cx + w * 0.052, cy - h * 0.02, 5.5, 0, Math.PI * 2);
    ctx.fill();

    // Subtle smile
    ctx.strokeStyle = '#7c4d3a';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy + h * 0.045, w * 0.042, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    this.lastFaceBox = {
      x: cx - w * 0.16,
      y: cy - h * 0.22,
      width: w * 0.32,
      height: h * 0.44,
    };
  }

  private drawOverlay(ctx: CanvasRenderingContext2D, box: FaceBox, overlay: FaceOverlayId): void {
    const cx = box.x + box.width / 2;
    const eyeY = box.y + box.height * 0.4;
    const eyeSpan = box.width * 0.23;

    ctx.save();
    if (overlay === 'glasses') {
      ctx.strokeStyle = '#09090d';
      ctx.fillStyle = 'rgba(139, 92, 246, 0.24)';
      ctx.lineWidth = 4;
      const lensW = box.width * 0.32;
      const lensH = box.height * 0.18;
      ctx.beginPath();
      ctx.roundRect(cx - eyeSpan - lensW / 2, eyeY - lensH / 2, lensW, lensH, 10);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(cx + eyeSpan - lensW / 2, eyeY - lensH / 2, lensW, lensH, 10);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - eyeSpan + lensW / 2, eyeY);
      ctx.lineTo(cx + eyeSpan - lensW / 2, eyeY);
      ctx.stroke();
    } else if (overlay === 'visor') {
      const grad = ctx.createLinearGradient(cx - box.width * 0.45, eyeY, cx + box.width * 0.45, eyeY);
      grad.addColorStop(0, 'rgba(139, 92, 246, 0.82)');
      grad.addColorStop(1, 'rgba(196, 181, 253, 0.78)');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#f5f5fa';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(cx - box.width * 0.42, eyeY - box.height * 0.1, box.width * 0.84, box.height * 0.2, 16);
      ctx.fill();
      ctx.stroke();
    } else if (overlay === 'cat') {
      ctx.fillStyle = '#f43f5e';
      // Left ear
      ctx.beginPath();
      ctx.moveTo(box.x + box.width * 0.12, box.y + box.height * 0.08);
      ctx.lineTo(box.x + box.width * 0.24, box.y - box.height * 0.18);
      ctx.lineTo(box.x + box.width * 0.38, box.y + box.height * 0.04);
      ctx.closePath();
      ctx.fill();
      // Right ear
      ctx.beginPath();
      ctx.moveTo(box.x + box.width * 0.88, box.y + box.height * 0.08);
      ctx.lineTo(box.x + box.width * 0.76, box.y - box.height * 0.18);
      ctx.lineTo(box.x + box.width * 0.62, box.y + box.height * 0.04);
      ctx.closePath();
      ctx.fill();
      // Whiskers
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.5;
      const cheekY = box.y + box.height * 0.64;
      for (const side of [-1, 1]) {
        for (const angle of [-0.15, 0, 0.15]) {
          ctx.beginPath();
          ctx.moveTo(cx + side * box.width * 0.16, cheekY);
          ctx.lineTo(cx + side * box.width * 0.44, cheekY + angle * 45);
          ctx.stroke();
        }
      }
    } else if (overlay === 'crown') {
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 2;
      const topY = box.y - box.height * 0.04;
      const cw = box.width * 0.56;
      const ch = box.height * 0.22;
      ctx.beginPath();
      ctx.moveTo(cx - cw / 2, topY);
      ctx.lineTo(cx - cw * 0.48, topY - ch);
      ctx.lineTo(cx - cw * 0.2, topY - ch * 0.45);
      ctx.lineTo(cx, topY - ch * 1.15);
      ctx.lineTo(cx + cw * 0.2, topY - ch * 0.45);
      ctx.lineTo(cx + cw * 0.48, topY - ch);
      ctx.lineTo(cx + cw / 2, topY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}
