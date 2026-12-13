// GPT-Live teaching controller: everything engine-specific between the data channel and the
// teaching UI. DOM-free (tests: tests/liveEngine.test.mjs). TeachingInterface supplies hooks.
//
// Events in (data channel): session.started, session.input/output_transcript.delta,
// session.{instructions,thinking,commentary}.appended, session.delegation.created, error,
// session.closed, session.usage.updated. Events out: session.{instructions,thinking}.append,
// session.close. No Responses delegation, no second model.

import {
  DEFAULT_CUES, TranscriptIntentBuffer, matchAssistantCue, matchDelegatedSlideRequest, matchStudentCommand,
  resolveSlide, type IntentMatch, type SlideIntent,
} from "./slideIntent.ts";
import { UnmuteGate, type UnmuteReason } from "./unmuteGate.ts";
import { SpeakingGate } from "./speaking.ts";
import { buildSlideChangeInstruction, buildSlideContext, type MoveSource, type SlideLike } from "./slideContext.ts";
import { LIVE_TUNING, type LiveTuning } from "./tuning.ts";

export type LiveEvent = Record<string, any>;
export type AppendTransport = "datachannel" | "sideband";

export interface SidebandResult {
  acked: boolean;
  error?: { code?: string; message?: string } | null;
  events?: LiveEvent[];
}

export interface LiveControllerHooks {
  sendDataChannel(event: LiveEvent): boolean;
  sendSideband(event: LiveEvent): Promise<SidebandResult>;
  slides(): SlideLike[];
  currentSlide(): number;
  /** Show the target slide (state + ref). The controller notifies GPT-Live itself. */
  applySlide(target: number, source: MoveSource): void;
  /** Mute/unmute the assistant's audio for the unmute rule (combine with the user's own toggle). */
  setOutputMuted(muted: boolean): void;
  /** Stop the avatar's mouth and drop queued visemes/buffered lip-sync text. */
  stopAvatar(): void;
  assistantCaption(delta: string, turnId: string, isNewTurn: boolean): void;
  userCaption(delta: string, turnId: string, isNewTurn: boolean): void;
  /** Lip-sync text, released only while the assistant is audibly speaking. */
  assistantLipsync(delta: string): void;
  speakingChanged(who: "assistant" | "user", speaking: boolean): void;
  sessionStarted(info: { id?: string; model?: string; expiresAt?: number }): void;
  sessionClosed(info: { reason?: string; usage?: unknown; requested: boolean }): void;
  error(message: string, event?: LiveEvent): void;
  log(message: string, data?: unknown): void;
}

interface Pending {
  event: LiveEvent;
  sentAt: number;
  via: AppendTransport;
  retried: boolean;
}

type MatchSource = "A" | "B";

export class LiveTeachingController {
  readonly tuning: LiveTuning;
  private readonly h: LiveControllerHooks;
  private readonly now: () => number;
  private transport: AppendTransport = "datachannel";
  private started = false;
  private closed = false;
  private closeRequested = false;
  private queue: LiveEvent[] = [];
  private pending = new Map<string, Pending>();
  private seq = 0;
  private readonly inputBuf = new TranscriptIntentBuffer(matchStudentCommand);
  private readonly outputBuf = new TranscriptIntentBuffer((t, o) => matchAssistantCue(t, DEFAULT_CUES, o));
  private inputFlush: ReturnType<typeof setTimeout> | null = null;
  private outputFlush: ReturnType<typeof setTimeout> | null = null;
  private lastMove: { source: MatchSource | "button"; at: number } | null = null;
  private readonly gate: UnmuteGate;
  private readonly speakingGate: SpeakingGate;
  private detectorActive = false;
  private assistantSpeaking = false;
  private lipsyncHold: string[] = [];
  private lipsyncHoldTimer: ReturnType<typeof setTimeout> | null = null;
  private userSpeaking = false;
  private userSpeakingTimer: ReturnType<typeof setTimeout> | null = null;
  // Fix 3 (live test 2): output deltas that arrive while muted for a slide change are held,
  // then released on unmute if they arrived after the old speech went silent.
  private mutedDeltas: Array<{ ev: LiveEvent; at: number }> = [];
  private silentAfterClickAt: number | null = null;
  // Fix 2: the UI's speaking indicator rides through short pauses.
  private indicatorShown = false;
  private indicatorTimer: ReturnType<typeof setTimeout> | null = null;
  // Fix 1: nudge the assistant if a silence drags on (it waits for answers indefinitely).
  private nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  private nudged = false;
  // The student's recent words (for slide requests that arrive as a delegation).
  private recentInput: Array<{ text: string; at: number }> = [];
  private turn = { who: "" as "" | "assistant" | "user", n: 0, lastAt: { assistant: -Infinity, user: -Infinity } };
  private closeWaiters: Array<(ok: boolean) => void> = [];
  private lastSessionInfo: { reason?: string; usage?: unknown } = {};

  constructor(hooks: LiveControllerHooks, tuning: Partial<LiveTuning> = {}, now: () => number = () => Date.now()) {
    this.h = hooks;
    this.tuning = { ...LIVE_TUNING, ...tuning };
    this.now = now;
    this.gate = new UnmuteGate({
      silenceMs: this.tuning.unmuteSilenceMs,
      fallbackMs: this.tuning.unmuteFallbackMs,
      now,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
      onUnmute: (reason, info) => this.onUnmute(reason, info),
    });
    this.speakingGate = new SpeakingGate({
      threshold: this.tuning.rmsThreshold, onMs: this.tuning.speakingOnMs, offMs: this.tuning.speakingOffMs,
    });
  }

  get appendTransport(): AppendTransport {
    return this.transport;
  }

  get isStarted(): boolean {
    return this.started;
  }

  get isMutedForSlideChange(): boolean {
    return this.gate.muted;
  }

  // ------------------------------------------------------------------ incoming events

  handleEvent(ev: LiveEvent): void {
    const type: string = ev?.type ?? "";
    switch (type) {
      case "session.started": return this.onStarted(ev);
      case "session.input_transcript.delta": return this.onInputDelta(ev);
      case "session.output_transcript.delta": return this.onOutputDelta(ev);
      case "session.instructions.appended":
      case "session.thinking.appended":
      case "session.commentary.appended": return this.onAck(ev);
      case "session.delegation.created": return this.onDelegation(ev);
      case "error": return this.onError(ev);
      case "session.closed": return this.onClosed(ev);
      case "session.usage.updated":
        this.h.log("usage", { usage: ev.usage, context_window: ev.context_window });
        return;
      case "response.event":
        // Only happens with Responses delegation, which we never configure.
        this.h.log(`unexpected response.event (${ev.event?.type})`, ev);
        return;
      default:
        this.h.log(`event ${type}`, ev);
    }
  }

  private onStarted(ev: LiveEvent): void {
    const s = ev.session ?? {};
    this.started = true;
    this.h.sessionStarted({ id: s.id, model: s.model, expiresAt: s.expires_at });
    const minutes = typeof s.expires_at === "number" ? Math.round((s.expires_at * 1000 - Date.now()) / 60000) : null;
    this.h.log(`session.started id=${s.id} model=${s.model} expires_at=${s.expires_at} (~${minutes} min)`, s);
    const queued = this.queue;
    this.queue = [];
    this.sendContext(this.h.currentSlide(), null, "start");
    for (const q of queued) this.dispatch(q);
  }

  private nextTurn(who: "assistant" | "user"): { id: string; isNew: boolean } {
    const t = this.now();
    const isNew = this.turn.who !== who || t - this.turn.lastAt[who] > this.tuning.captionTurnGapMs;
    if (isNew) this.turn.n += 1;
    this.turn.who = who;
    this.turn.lastAt[who] = t;
    return { id: `live-${who}-${this.turn.n}`, isNew };
  }

  private onInputDelta(ev: LiveEvent): void {
    const delta: string = ev.delta ?? "";
    if (!delta) return;
    this.clearNudge();
    this.nudged = false;
    this.rememberInput(delta);
    const turn = this.nextTurn("user");
    this.h.userCaption(delta, turn.id, turn.isNew);
    if (!this.userSpeaking) {
      this.userSpeaking = true;
      this.h.speakingChanged("user", true);
    }
    if (this.userSpeakingTimer) clearTimeout(this.userSpeakingTimer);
    this.userSpeakingTimer = setTimeout(() => {
      this.userSpeaking = false;
      this.h.speakingChanged("user", false);
    }, 900);

    const detectedAt = this.now();
    const hit = this.inputBuf.push(delta);
    if (hit) this.applyIntent(hit, "A", detectedAt);
    if (this.inputFlush) clearTimeout(this.inputFlush);
    this.inputFlush = setTimeout(() => {
      const late = this.inputBuf.flush();
      if (late) this.applyIntent(late, "A", this.now());
    }, this.tuning.transcriptFlushMs);
  }

  private onOutputDelta(ev: LiveEvent): void {
    const delta: string = ev.delta ?? "";
    if (!delta) return;
    if (this.gate.muted) {
      this.mutedDeltas.push({ ev, at: this.now() });
      return;
    }
    if (!this.detectorActive) this.armNudge(); // no audio signal: silence = no new deltas
    const turn = this.nextTurn("assistant");
    this.h.assistantCaption(delta, turn.id, turn.isNew);
    this.queueLipsync(delta);

    const detectedAt = this.now();
    const hit = this.outputBuf.push(delta);
    if (hit) this.applyIntent(hit, "B", detectedAt);
    if (this.outputFlush) clearTimeout(this.outputFlush);
    this.outputFlush = setTimeout(() => {
      const late = this.outputBuf.flush();
      if (late) this.applyIntent(late, "B", this.now());
    }, this.tuning.transcriptFlushMs);
  }

  private onAck(ev: LiveEvent): void {
    const id: string | undefined = ev.client_event_id;
    const p = id ? this.pending.get(id) : undefined;
    if (id) this.pending.delete(id);
    this.h.log(`${ev.type} ${id ?? "?"}${p ? ` rtt=${Math.round(this.now() - p.sentAt)}ms via ${p.via}` : ""} start_ms=${ev.start_ms} end_ms=${ev.end_ms}`);
    if (ev.type === "session.instructions.appended") this.gate.onAck(id, ev.end_ms);
  }

  private rememberInput(delta: string): void {
    const now = this.now();
    this.recentInput.push({ text: delta, at: now });
    this.recentInput = this.recentInput.filter((x) => now - x.at <= this.tuning.delegationLookbackMs);
  }

  private onDelegation(ev: LiveEvent): void {
    const d = ev.delegation ?? {};
    this.h.log(`delegation ${d.id} target=${d.target} offset_ms=${ev.offset_ms}`, ev);
    if (d.target !== "client" || !d.id) return;
    // One silent append both suppresses the automatic acknowledgment and resolves the request.
    this.append("session.thinking.append", d.id, this.delegationReply());
  }

  /** Live test 3: the model delegates slide requests that matcher A missed. Handle them here. */
  private delegationReply(): string {
    const now = this.now();
    const words = this.recentInput.filter((x) => now - x.at <= this.tuning.delegationLookbackMs).map((x) => x.text).join("");
    const hit = words ? matchDelegatedSlideRequest(words) : null;
    const slides = this.h.slides();
    const current = this.h.currentSlide();
    const title = (i: number) => slides[i]?.title || "Untitled";
    if (!hit) return this.tuning.delegationReply;
    const last = this.lastMove;
    if (last && last.source === "A" && now - last.at < this.tuning.crossSuppressMs) {
      this.h.log(`delegation: slide request "${hit.matched}" already handled by matcher A`);
      return `Done: the app already moved to slide ${current + 1} ("${title(current)}"). Continue teaching it.`;
    }
    const target = resolveSlide(hit.intent, current, slides.length);
    if (target === null) {
      const n = hit.intent.kind === "goto" ? hit.intent.slide : null;
      if (n === current + 1) return `The student is already on slide ${n} ("${title(current)}"). Continue with it.`;
      return `That slide doesn't exist: the deck has ${slides.length} slides and the student is on slide ${current + 1}. Tell the student briefly.`;
    }
    this.lastMove = { source: "A", at: now };
    this.h.applySlide(target, "student");
    this.h.log(`slide ${current + 1} -> ${target + 1} by delegation ("${hit.matched}")`);
    this.sendContext(target, current, "student");
    return `Done: the app moved to slide ${target + 1} ("${title(target)}"). Continue teaching it.`;
  }

  private onError(ev: LiveEvent): void {
    const err = ev.error ?? {};
    const id: string | undefined = ev.client_event_id ?? err.client_event_id;
    const p = id ? this.pending.get(id) : undefined;
    const text = `${err.code ?? "error"}: ${err.message ?? "unknown error"}`;
    if (p && p.via === "datachannel" && !p.retried && p.event.type !== "session.close") {
      // The data channel may not accept this event: switch to the backend sideband for the rest of the session.
      this.pending.delete(id!);
      this.transport = "sideband";
      this.h.log(`data channel rejected ${p.event.type} (${text}); switching appends to the sideband`);
      this.dispatch(p.event, true);
      return;
    }
    if (p) this.pending.delete(id!);
    this.h.error(text, ev);
  }

  private onClosed(ev: LiveEvent): void {
    this.closed = true;
    this.lastSessionInfo = { reason: ev.reason, usage: ev.usage };
    this.h.log(`session.closed reason=${ev.reason}`, ev.usage);
    this.h.sessionClosed({ reason: ev.reason, usage: ev.usage, requested: this.closeRequested });
    const waiters = this.closeWaiters;
    this.closeWaiters = [];
    waiters.forEach((w) => w(true));
    this.dispose();
  }

  // ------------------------------------------------------------------ speaking + lip-sync

  /** One RMS sample of the assistant's audio (from createAnalyserDetector). */
  onRemoteRms(rms: number, now: number): void {
    this.detectorActive = true;
    const changed = this.speakingGate.feed(rms, now);
    if (changed !== null) this.setAssistantSpeaking(changed);
    this.gate.tick();
    this.recordVolume(rms, now);
  }

  // Volume report for tuning rmsThreshold: every volumeLogMs, one log line with the RMS
  // distribution of the window and how much of it was above the threshold.
  private volume = { start: -1, samples: [] as number[], speakingSamples: 0 };

  private recordVolume(rms: number, now: number): void {
    if (this.tuning.volumeLogMs <= 0) return;
    const v = this.volume;
    if (v.start < 0) v.start = now;
    v.samples.push(rms);
    if (this.assistantSpeaking) v.speakingSamples += 1;
    if (now - v.start < this.tuning.volumeLogMs) return;
    const sorted = [...v.samples].sort((a, b) => a - b);
    const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
    const avg = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    const above = sorted.filter((x) => x >= this.tuning.rmsThreshold).length;
    const f = (x: number) => x.toFixed(4);
    this.h.log(
      `volume ${Math.round(now - v.start)}ms: n=${sorted.length} min=${f(sorted[0])} p10=${f(pick(0.1))} ` +
      `median=${f(pick(0.5))} p90=${f(pick(0.9))} max=${f(sorted[sorted.length - 1])} avg=${f(avg)} ` +
      `threshold=${this.tuning.rmsThreshold} above=${Math.round((100 * above) / sorted.length)}% ` +
      `speaking=${Math.round((100 * v.speakingSamples) / sorted.length)}% ` +
      `muted=${this.gate.muted ? "yes" : "no"}`,
    );
    this.volume = { start: now, samples: [], speakingSamples: 0 };
  }

  /** Call if no analyser could be created: lip-sync then passes through ungated. */
  markDetectorUnavailable(): void {
    this.detectorActive = false;
    this.flushLipsync();
  }

  private setAssistantSpeaking(speaking: boolean): void {
    this.assistantSpeaking = speaking;
    this.showIndicator(speaking);
    this.gate.onSpeaking(speaking);
    if (speaking) {
      this.flushLipsync();
      this.clearNudge();
      this.nudged = false;
    } else {
      this.h.stopAvatar();
      // The gate reports silence offMs after it began; date it from when it actually began.
      if (this.gate.muted && this.silentAfterClickAt === null) {
        this.silentAfterClickAt = this.now() - this.tuning.speakingOffMs;
      }
      this.armNudge();
    }
  }

  private showIndicator(speaking: boolean): void {
    if (speaking) {
      if (this.indicatorTimer) clearTimeout(this.indicatorTimer);
      this.indicatorTimer = null;
      if (!this.indicatorShown) {
        this.indicatorShown = true;
        this.h.speakingChanged("assistant", true);
      }
      return;
    }
    if (!this.indicatorShown || this.indicatorTimer) return;
    // The fast signal already waited speakingOffMs; wait the rest of indicatorHoldMs.
    this.indicatorTimer = setTimeout(() => {
      this.indicatorTimer = null;
      this.indicatorShown = false;
      this.h.speakingChanged("assistant", false);
    }, Math.max(0, this.tuning.indicatorHoldMs - this.tuning.speakingOffMs));
  }

  private armNudge(): void {
    if (this.tuning.idleNudgeMs <= 0 || !this.started || this.closed || this.nudged) return;
    this.clearNudge();
    this.nudgeTimer = setTimeout(() => {
      this.nudgeTimer = null;
      if (this.closed || this.gate.muted || this.assistantSpeaking || this.userSpeaking) return;
      this.nudged = true;
      this.h.log(`idle nudge after ${this.tuning.idleNudgeMs}ms of silence`);
      this.append("session.instructions.append", null, this.tuning.idleNudgeText);
    }, this.tuning.idleNudgeMs);
  }

  private clearNudge(): void {
    if (this.nudgeTimer) clearTimeout(this.nudgeTimer);
    this.nudgeTimer = null;
  }

  private queueLipsync(delta: string): void {
    if (!this.detectorActive || this.assistantSpeaking) {
      this.h.assistantLipsync(delta);
      return;
    }
    // Transcript can run ahead of the audio: hold it until the speech is audible.
    this.lipsyncHold.push(delta);
    if (!this.lipsyncHoldTimer) {
      this.lipsyncHoldTimer = setTimeout(() => this.flushLipsync(), 1500);
    }
  }

  private flushLipsync(): void {
    if (this.lipsyncHoldTimer) clearTimeout(this.lipsyncHoldTimer);
    this.lipsyncHoldTimer = null;
    const held = this.lipsyncHold;
    this.lipsyncHold = [];
    if (!this.gate.muted) held.forEach((d) => this.h.assistantLipsync(d));
  }

  // ------------------------------------------------------------------ slides

  /** The UI moved the slide itself (buttons, resume). Applies the Phase 4 unmute rule. */
  manualSlideChange(target: number, previous: number, source: "button" | "resume" = "button"): void {
    this.lastMove = { source: "button", at: this.now() };
    if (!this.started) {
      this.h.log(`slide ${target + 1} (${source}) before session.started; context will be sent on start`);
      return;
    }
    if (source === "resume") {
      // Nothing was interrupted: just tell the model where the class is.
      this.sendContext(target, previous, "resume");
      return;
    }
    const eventId = this.nextId("instr");
    this.gate.start(eventId, this.assistantSpeaking);
    this.mutedDeltas = [];
    this.silentAfterClickAt = this.assistantSpeaking ? null : this.now();
    this.clearNudge();
    this.h.setOutputMuted(true);
    this.h.stopAvatar();
    this.lipsyncHold = [];
    this.inputBuf.reset();
    this.outputBuf.reset();
    this.append("session.instructions.append", null, buildSlideChangeInstruction(this.h.slides(), target), eventId);
    this.sendContext(target, previous, source);
  }

  private applyIntent(hit: IntentMatch, source: MatchSource, detectedAt: number): void {
    if (this.gate.muted && source === "B") return; // stale speech
    const last = this.lastMove;
    if (last && last.source !== source && last.source !== "button" && this.now() - last.at < this.tuning.crossSuppressMs) {
      this.h.log(`${source} "${hit.matched}" suppressed (${last.source} moved ${Math.round(this.now() - last.at)}ms ago)`);
      return;
    }
    this.moveBy(hit.intent, source, detectedAt, hit.matched);
  }

  private moveBy(intent: SlideIntent, source: MatchSource, detectedAt: number, why: string): void {
    const previous = this.h.currentSlide();
    const target = resolveSlide(intent, previous, this.h.slides().length);
    if (target === null) {
      this.h.log(`${source} "${why}" -> no move from slide ${previous + 1}`);
      return;
    }
    this.lastMove = { source, at: this.now() };
    const moveSource: MoveSource = source === "A" ? "student" : "assistant";
    this.h.applySlide(target, moveSource);
    this.h.log(`slide ${previous + 1} -> ${target + 1} by ${source} ("${why}") ${Math.round(this.now() - detectedAt)}ms after detection`);
    this.sendContext(target, previous, moveSource);
  }

  private sendContext(index: number, previous: number | null, source: MoveSource): void {
    const text = buildSlideContext(this.h.slides(), index, previous, source, this.tuning.slideContextMaxChars);
    this.append("session.thinking.append", null, text);
  }

  // ------------------------------------------------------------------ sending

  private nextId(prefix: string): string {
    this.seq += 1;
    return `ps_${prefix}_${this.seq}_${Math.random().toString(36).slice(2, 7)}`;
  }

  append(type: "session.thinking.append" | "session.instructions.append" | "session.commentary.append",
    delegationId: string | null, content: string, eventId?: string): string {
    const event = { type, event_id: eventId ?? this.nextId(type.split(".")[1]), delegation_id: delegationId, content };
    if (!this.started) this.queue.push(event);
    else this.dispatch(event);
    return event.event_id;
  }

  private dispatch(event: LiveEvent, retried = false): void {
    if (this.closed) return;
    const via: AppendTransport = this.transport;
    this.pending.set(event.event_id, { event, sentAt: this.now(), via, retried });
    if (via === "datachannel") {
      if (this.h.sendDataChannel(event)) return;
      this.h.log(`data channel not open; sending ${event.type} via sideband`);
      this.pending.set(event.event_id, { event, sentAt: this.now(), via: "sideband", retried });
    }
    void this.h.sendSideband(event).then((res) => {
      for (const e of res.events ?? []) this.handleEvent(e);
      if (res.error) {
        this.pending.delete(event.event_id);
        this.h.error(`${res.error.code ?? "sideband"}: ${res.error.message ?? "rejected"}`, { event, res });
      } else if (!res.acked) {
        this.h.log(`no ack for ${event.type} ${event.event_id} via sideband`);
      }
    }).catch((e: unknown) => {
      this.pending.delete(event.event_id);
      this.h.error(`Could not send ${event.type}: ${String(e)}`);
    });
  }

  // ------------------------------------------------------------------ closing

  /** session.close, then wait for session.closed (or the timeout). */
  close(): Promise<{ closed: boolean; reason?: string; usage?: unknown }> {
    if (this.closed) return Promise.resolve({ closed: true, ...this.lastSessionInfo });
    this.closeRequested = true;
    this.gate.cancel();
    const done = new Promise<boolean>((resolve) => {
      this.closeWaiters.push(resolve);
      setTimeout(() => resolve(false), this.tuning.closeTimeoutMs);
    });
    this.dispatch({ type: "session.close", event_id: this.nextId("close") });
    return done.then((ok) => ({ closed: ok, ...this.lastSessionInfo }));
  }

  private onUnmute(reason: UnmuteReason, info: { mutedMs: number; ackAfterMs: number | null }): void {
    this.h.setOutputMuted(false); // also on "cancelled", so a later reconnect isn't left muted
    const msg = `unmute (${reason}) after ${info.mutedMs}ms; ack after ${info.ackAfterMs ?? "-"}ms`;
    if (reason === "fallback") this.h.log(`unmute fallback fired: ${msg}`);
    else this.h.log(msg);
    const held = this.mutedDeltas;
    const cutoff = this.silentAfterClickAt;
    this.mutedDeltas = [];
    this.silentAfterClickAt = null;
    if (reason === "cancelled" || held.length === 0) return;
    // Words that arrived after the old speech went silent belong to the new answer.
    const keep = cutoff === null ? [] : held.filter((d) => d.at >= cutoff);
    this.h.log(`after unmute: released ${keep.length}, discarded ${held.length - keep.length} held output deltas`);
    keep.forEach((d) => this.onOutputDelta(d.ev));
  }

  dispose(): void {
    for (const t of [this.inputFlush, this.outputFlush, this.lipsyncHoldTimer, this.userSpeakingTimer,
      this.indicatorTimer, this.nudgeTimer]) {
      if (t) clearTimeout(t);
    }
    this.inputFlush = this.outputFlush = this.lipsyncHoldTimer = this.userSpeakingTimer = null;
    this.indicatorTimer = this.nudgeTimer = null;
    this.gate.cancel();
    this.speakingGate.reset();
  }
}
