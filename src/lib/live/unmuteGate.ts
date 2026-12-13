// Phase 4 unmute rule for a manual slide change on GPT-Live (pure; tests: tests/liveEngine.test.mjs).
//
//  1. start(eventId): muted. The caller mutes <audio>, clears visemes, ignores output deltas.
//  2. The caller sends session.instructions.append (event_id = eventId) + thinking.append.
//  3. Unmute when BOTH: the session.instructions.appended ack for eventId arrived, AND the
//     remote audio has been silent >= silenceMs (counted from when the silence began, which
//     may be before the ack: the old utterance usually stops before the ack arrives).
//  4. Fallback: unmute after fallbackMs anyway (reported as "fallback").
//  5. While muted (and for stale deltas after), output deltas with start_ms < the ack's end_ms
//     are dropped. A hint only: start_ms/end_ms describe the session timeline, not playback.
// A new start() during a cycle restarts it; only the latest instruction's ack counts.

export type UnmuteReason = "ack+silence" | "fallback" | "cancelled";

export interface UnmuteGateOptions {
  silenceMs: number;
  fallbackMs: number;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  onUnmute: (reason: UnmuteReason, info: { mutedMs: number; ackAfterMs: number | null }) => void;
}

export class UnmuteGate {
  private readonly o: UnmuteGateOptions;
  private active = false;
  private eventId: string | null = null;
  private startedAt = 0;
  private ackAt: number | null = null;
  private ackEndMs: number | null = null;
  private speaking = false;
  private silentSince: number | null = null;
  private timer: unknown = null;
  private staleBeforeMs: number | null = null;

  constructor(options: UnmuteGateOptions) {
    this.o = options;
  }

  get muted(): boolean {
    return this.active;
  }

  get pendingEventId(): string | null {
    return this.active ? this.eventId : null;
  }

  start(eventId: string, speakingNow: boolean): void {
    if (this.timer !== null) this.o.clearTimer(this.timer);
    this.active = true;
    this.eventId = eventId;
    this.startedAt = this.o.now();
    this.ackAt = null;
    this.ackEndMs = null;
    this.speaking = speakingNow;
    this.silentSince = speakingNow ? null : this.startedAt;
    this.timer = this.o.setTimer(() => this.finish("fallback"), this.o.fallbackMs);
  }

  /** session.instructions.appended (client_event_id, end_ms). */
  onAck(clientEventId: string | undefined, endMs: number | undefined): void {
    if (!this.active || clientEventId !== this.eventId) return;
    this.ackAt = this.o.now();
    if (typeof endMs === "number") {
      this.ackEndMs = endMs;
      this.staleBeforeMs = endMs;
    }
    this.check();
  }

  /** From the speaking detector (remote audio). */
  onSpeaking(speaking: boolean): void {
    this.speaking = speaking;
    if (speaking) this.silentSince = null;
    else if (this.silentSince === null) this.silentSince = this.o.now();
    this.check();
  }

  /** Call regularly (e.g. every analyser poll) so silence durations are noticed. */
  tick(): void {
    this.check();
  }

  /** True if an output transcript delta should be dropped (stale speech). */
  shouldDropOutput(startMs: number | undefined): boolean {
    if (this.active) return true;
    return typeof startMs === "number" && this.staleBeforeMs !== null && startMs < this.staleBeforeMs;
  }

  cancel(): void {
    if (this.active) this.finish("cancelled");
  }

  private check(): void {
    if (!this.active || this.ackAt === null || this.speaking || this.silentSince === null) return;
    // Silence counts from when it began, even if that was before the ack. Live test 1
    // (2026-12-13): the old speech stopped 0.6 s BEFORE the ack and the new answer began
    // 0.2 s after it, so "silence after the ack" would have cut the first words.
    if (this.o.now() - this.silentSince >= this.o.silenceMs) this.finish("ack+silence");
  }

  private finish(reason: UnmuteReason): void {
    if (!this.active) return;
    if (this.timer !== null) this.o.clearTimer(this.timer);
    this.timer = null;
    this.active = false;
    const now = this.o.now();
    this.o.onUnmute(reason, {
      mutedMs: Math.round(now - this.startedAt),
      ackAfterMs: this.ackAt === null ? null : Math.round(this.ackAt - this.startedAt),
    });
  }
}
