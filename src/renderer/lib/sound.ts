/**
 * Subtle, zero-asset Web Audio tactile sound synthesizer for Canto.
 * Designed around quiet hardware-inspired acoustics (muted by default unless enabled).
 */

export type SoundKind = 'tick' | 'send' | 'success' | 'roll' | 'error';

let audioCtx: AudioContext | null = null;
let soundEnabled = false;

export function setSoundEnabled(enabled: boolean): void {
  soundEnabled = enabled;
}

export function isSoundEnabled(): boolean {
  return soundEnabled;
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  duration: number,
  options: { type?: OscillatorType; gain?: number; delay?: number; endFreq?: number } = {},
) {
  const start = ctx.currentTime + (options.delay ?? 0);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = options.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, start);
  if (options.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, options.endFreq), start + duration);
  }
  const peak = options.gain ?? 0.045;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + Math.min(0.012, duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

export function playUiSound(kind: SoundKind, force = false): void {
  if (!soundEnabled && !force) return;
  const ctx = getContext();
  if (!ctx) return;

  switch (kind) {
    case 'tick':
      playTone(ctx, 640, 0.045, { type: 'triangle', gain: 0.028, endFreq: 480 });
      break;
    case 'send':
      playTone(ctx, 420, 0.09, { type: 'sine', gain: 0.038, endFreq: 760 });
      playTone(ctx, 840, 0.11, { type: 'sine', gain: 0.028, delay: 0.055, endFreq: 980 });
      break;
    case 'success':
      playTone(ctx, 523.25, 0.14, { type: 'sine', gain: 0.04 });
      playTone(ctx, 659.25, 0.16, { type: 'sine', gain: 0.036, delay: 0.07 });
      playTone(ctx, 783.99, 0.22, { type: 'sine', gain: 0.032, delay: 0.14 });
      break;
    case 'roll':
      [440, 554.37, 659.25, 880].forEach((f, idx) => {
        playTone(ctx, f, 0.085, { type: 'triangle', gain: 0.032, delay: idx * 0.055 });
      });
      break;
    case 'error':
      playTone(ctx, 240, 0.14, { type: 'triangle', gain: 0.045, endFreq: 160 });
      break;
  }
}
