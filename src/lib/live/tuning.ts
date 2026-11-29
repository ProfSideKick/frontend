// GPT-Live tuning knobs (Phases 3-5). Change here; nothing else hard-codes these.
// See docs/gpt-live-plan.md in the backend repo for what each one is for.

export interface LiveTuning {
  /** Phase 4: after the instructions ack, unmute once the remote audio was silent this long. */
  unmuteSilenceMs: number;
  /** Phase 4: unmute anyway after this long (logged as "fallback"). */
  unmuteFallbackMs: number;
  /** Phase 5: RMS (0..1) above which the remote track counts as sound. */
  rmsThreshold: number;
  /** Phase 5: sound must last this long to count as "speaking" (ignores clicks). */
  speakingOnMs: number;
  /** Phase 5: silence must last this long to count as "stopped speaking" (ignores breaths/gaps). */
  speakingOffMs: number;
  /** Phase 5: analyser poll interval. */
  analyserIntervalMs: number;
  /** Dev logging: one "volume" line per window with the RMS distribution (0 = off). */
  volumeLogMs: number;
  /** Phase 3: after a student-command (A) move, ignore the assistant cue (B) for this long, and vice versa. */
  crossSuppressMs: number;
  /** Phase 3: a pause in transcript deltas this long lets "go to slide 1" resolve (vs "slide 12"). */
  transcriptFlushMs: number;
  /** Captions: a gap this long (or the other speaker talking) starts a new caption line. */
  captionTurnGapMs: number;
  /** Phase 2: wait this long for session.closed after session.close. */
  closeTimeoutMs: number;
  /** Delegations (client mode) are answered with this silent context; it also suppresses the auto-ack. */
  delegationReply: string;
  /** Max chars of slide content sent per thinking.append (limit is 500 tokens). */
  slideContextMaxChars: number;
}

export const LIVE_TUNING: LiveTuning = {
  unmuteSilenceMs: 250,
  unmuteFallbackMs: 2000,
  rmsThreshold: 0.012,
  speakingOnMs: 60,
  speakingOffMs: 250,
  analyserIntervalMs: 20,
  volumeLogMs: 2000,
  crossSuppressMs: 4000,
  transcriptFlushMs: 400,
  captionTurnGapMs: 1500,
  closeTimeoutMs: 15000,
  delegationReply:
    "No app lookup is available in this class. Answer from the slides and your own knowledge, or tell the student you can't check that.",
  slideContextMaxChars: 1800,
};
