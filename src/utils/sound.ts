let audioCtx: AudioContext | null = null;
let unlockRegistered = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxCtor) return null;
  if (!audioCtx) {
    audioCtx = new AudioCtxCtor();
  }
  return audioCtx;
}

export function initBoardSoundUnlock(): void {
  if (typeof window === 'undefined' || unlockRegistered) return;
  unlockRegistered = true;
  const unlock = () => {
    try {
      const ctx = getAudioContext();
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // ignore autoplay / audio errors
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true, once: true });
  window.addEventListener('keydown', unlock, { passive: true, once: true });
}

function playToneSequence(
  notes: Array<{ freq: number; start: number; dur: number; type?: OscillatorType; gain?: number }>
): void {
  try {
    initBoardSoundUnlock();
    const ctx = getAudioContext();
    if (!ctx) return;
    const schedule = () => {
      const base = ctx.currentTime + 0.01;
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        osc.type = n.type ?? 'sine';
        osc.frequency.setValueAtTime(n.freq, base + n.start);

        const peak = n.gain ?? 0.12;
        amp.gain.setValueAtTime(0.0001, base + n.start);
        amp.gain.exponentialRampToValueAtTime(peak, base + n.start + 0.015);
        amp.gain.exponentialRampToValueAtTime(0.0001, base + n.start + n.dur);

        osc.connect(amp);
        amp.connect(ctx.destination);
        osc.start(base + n.start);
        osc.stop(base + n.start + n.dur + 0.02);
      }
    };
    if (ctx.state === 'suspended') {
      void ctx.resume().then(schedule).catch(() => {});
    } else {
      schedule();
    }
  } catch {
    // silently ignore audio errors on restricted devices
  }
}

export function playBoardConnectedSound(): void {
  playToneSequence([
    { freq: 523.25, start: 0.0, dur: 0.11, type: 'sine', gain: 0.12 },
    { freq: 659.25, start: 0.09, dur: 0.11, type: 'sine', gain: 0.12 },
    { freq: 783.99, start: 0.18, dur: 0.22, type: 'sine', gain: 0.14 },
  ]);
}

export function playBoardDisconnectedSound(): void {
  playToneSequence([
    { freq: 659.25, start: 0.0, dur: 0.12, type: 'triangle', gain: 0.1 },
    { freq: 493.88, start: 0.11, dur: 0.12, type: 'triangle', gain: 0.1 },
    { freq: 392.0, start: 0.22, dur: 0.24, type: 'triangle', gain: 0.11 },
  ]);
}
