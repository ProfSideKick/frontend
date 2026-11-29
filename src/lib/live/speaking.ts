// Phase 5: speaking state from the remote audio (GPT-Live has no start/stop speech events).
// SpeakingGate is pure (tests: tests/liveEngine.test.mjs); createAnalyserDetector wires Web Audio.

export interface SpeakingGateOptions {
  threshold: number; // RMS 0..1
  onMs: number;      // sound this long -> speaking
  offMs: number;     // silence this long -> not speaking
}

export class SpeakingGate {
  private readonly o: SpeakingGateOptions;
  private state = false;
  private aboveSince: number | null = null;
  private belowSince: number | null = null;

  constructor(options: SpeakingGateOptions) {
    this.o = options;
  }

  get speaking(): boolean {
    return this.state;
  }

  /** Feed one RMS sample. Returns the new state if it changed, else null. */
  feed(rms: number, now: number): boolean | null {
    if (rms >= this.o.threshold) {
      this.belowSince = null;
      if (this.aboveSince === null) this.aboveSince = now;
      if (!this.state && now - this.aboveSince >= this.o.onMs) {
        this.state = true;
        return true;
      }
    } else {
      this.aboveSince = null;
      if (this.belowSince === null) this.belowSince = now;
      if (this.state && now - this.belowSince >= this.o.offMs) {
        this.state = false;
        return false;
      }
    }
    return null;
  }

  reset(): void {
    this.state = false;
    this.aboveSince = null;
    this.belowSince = null;
  }
}

export function rmsOf(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / (samples.length || 1));
}

export interface AnalyserDetector {
  stop: () => void;
}

/**
 * Polls an AnalyserNode on the remote stream. The stream must ALSO stay attached to an
 * <audio> element (Chrome only feeds Web Audio from remote WebRTC tracks that are playing),
 * which attachRemoteAudio already does. The analyser is not connected to the destination,
 * so nothing is played twice.
 */
export function createAnalyserDetector(
  ctx: AudioContext,
  stream: MediaStream,
  intervalMs: number,
  onSample: (rms: number, now: number) => void,
): AnalyserDetector {
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  if (ctx.state !== "running") void ctx.resume().catch(() => {});
  const id = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    onSample(rmsOf(buf), performance.now());
  }, intervalMs);
  return {
    stop: () => {
      clearInterval(id);
      try { source.disconnect(); } catch { /* already disconnected */ }
    },
  };
}
