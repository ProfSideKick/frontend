// GPT-Live tuning knobs (Phases 3-5). Change here; nothing else hard-codes these.
// Each field's comment says what it controls and which live test set its value.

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
  /** UI only: keep "Speaking..." through pauses up to this long (live test 2: it flickered in sentence pauses). */
  indicatorHoldMs: number;
  /** After the assistant goes quiet and nobody speaks for this long, nudge it to continue (0 = off). */
  idleNudgeMs: number;
  /** The nudge, sent as session.instructions.append. */
  idleNudgeText: string;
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
  /** Delegations (client mode) that aren't slide requests are answered with this silent context
   *  (it also suppresses the auto-ack). Slide requests are handled by the app instead. */
  delegationReply: string;
  /** How far back to look in the student's words for a slide request when a delegation arrives. */
  delegationLookbackMs: number;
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
  indicatorHoldMs: 900,
  idleNudgeMs: 9000,
  idleNudgeText:
    "The student has been quiet for a while and may not answer. Don't wait any longer: say you'll keep going and continue teaching. If you have finished the current slide, say exactly \"Let's move to the next slide.\" and continue with it.",
  volumeLogMs: 2000,
  crossSuppressMs: 4000,
  transcriptFlushMs: 400,
  captionTurnGapMs: 1500,
  closeTimeoutMs: 15000,
  delegationReply:
    "No app lookup is available in this class. Answer from the slides and your own knowledge, or tell the student you can't check that. If the student wanted a different slide, ask which slide number; never ask them to change the slide themselves.",
  delegationLookbackMs: 12000,
  slideContextMaxChars: 1800,
};
