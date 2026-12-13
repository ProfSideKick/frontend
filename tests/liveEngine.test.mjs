// Run: node --test tests/liveEngine.test.mjs  (Node >= 23.6: TS type stripping)
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { UnmuteGate } from "../src/lib/live/unmuteGate.ts";
import { SpeakingGate, rmsOf } from "../src/lib/live/speaking.ts";
import { buildSlideContext, buildSlideChangeInstruction } from "../src/lib/live/slideContext.ts";
import { LiveTeachingController } from "../src/lib/live/liveController.ts";

// ---------------------------------------------------------------- fake clock + timers
function clock() {
  mock.timers.enable({ apis: ["setTimeout"] });
  const c = { t: 1000 };
  c.now = () => c.t;
  c.advance = (ms) => { c.t += ms; mock.timers.tick(ms); };
  return c;
}
test.afterEach(() => mock.timers.reset());

// ---------------------------------------------------------------- UnmuteGate
function gate(c, events) {
  return new UnmuteGate({
    silenceMs: 250, fallbackMs: 2000, now: c.now,
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h),
    onUnmute: (reason, info) => events.push({ reason, ...info }),
  });
}

test("unmute needs the ack AND 250 ms of silence (silence may start before the ack)", () => {
  const c = clock(); const ev = []; const g = gate(c, ev);
  g.start("e1", true);               // assistant was speaking
  assert.equal(g.muted, true);
  c.advance(300); g.onSpeaking(false); // old utterance stops
  c.advance(300); g.tick();
  assert.equal(ev.length, 0, "silent long enough, but no ack yet");
  g.onAck("other", 50); assert.equal(ev.length, 0, "ack for another event is ignored");
  g.onAck("e1", 900);                 // silent for 300 ms already: unmute right at the ack
  assert.deepEqual(ev.map((e) => e.reason), ["ack+silence"]);
  assert.equal(g.muted, false);
});

test("live test 1 timeline: unmutes at the ack, before the new answer starts", () => {
  // old speech flips to silent at 38.25 s (gate off-time), ack at 38.61 s, new speech 38.81 s
  const c = clock(); const ev = []; const g = gate(c, ev);
  c.t = 37830; g.start("e1", true);
  c.advance(420); g.onSpeaking(false);   // 38.25
  c.advance(360); g.onAck("e1", 30200);  // 38.61
  assert.equal(ev.length, 1);
  assert.equal(ev[0].mutedMs, 780);
});

test("ack while still speaking waits for 250 ms of silence", () => {
  const c = clock(); const ev = []; const g = gate(c, ev);
  g.start("e1", true);
  g.onAck("e1", 10);
  c.advance(100); g.onSpeaking(false);
  c.advance(200); g.tick(); assert.equal(ev.length, 0);
  c.advance(60); g.tick();
  assert.equal(ev[0].reason, "ack+silence");
});

test("sound after the ack restarts the silence wait", () => {
  const c = clock(); const ev = []; const g = gate(c, ev);
  g.start("e1", false);
  g.onAck("e1", 10);
  c.advance(100); g.onSpeaking(true);   // still the old utterance
  c.advance(400); g.tick(); assert.equal(ev.length, 0);
  g.onSpeaking(false);
  c.advance(260); g.tick();
  assert.equal(ev[0].reason, "ack+silence");
});

test("fallback unmutes after 2000 ms and is reported", () => {
  const c = clock(); const ev = []; const g = gate(c, ev);
  g.start("e1", true);
  c.advance(1999); assert.equal(ev.length, 0);
  c.advance(1);
  assert.equal(ev[0].reason, "fallback");
  assert.equal(ev[0].ackAfterMs, null);
});

test("a new slide change restarts the cycle; only the latest ack counts", () => {
  const c = clock(); const ev = []; const g = gate(c, ev);
  g.start("e1", false);
  c.advance(500); g.start("e2", false);
  g.onAck("e1", 5); c.advance(300); g.tick();
  assert.equal(ev.length, 0);
  g.onAck("e2", 6); c.advance(260); g.tick();
  assert.equal(ev.length, 1);
  c.advance(3000); assert.equal(ev.length, 1, "old fallback timer was cleared");
});


// ---------------------------------------------------------------- SpeakingGate
test("speaking gate ignores clicks and short gaps", () => {
  const s = new SpeakingGate({ threshold: 0.01, onMs: 60, offMs: 250 });
  assert.equal(s.feed(0.05, 0), null);
  assert.equal(s.feed(0.0, 20), null);        // 20 ms click
  assert.equal(s.feed(0.05, 40), null);
  assert.equal(s.feed(0.05, 100), true);      // 60 ms of sound
  assert.equal(s.feed(0.0, 120), null);
  assert.equal(s.feed(0.05, 200), null);      // 80 ms gap: still speaking
  assert.equal(s.feed(0.0, 220), null);
  assert.equal(s.feed(0.0, 470), false);      // 250 ms silence
});

test("rmsOf", () => {
  assert.equal(rmsOf(new Float32Array([0, 0])), 0);
  assert.ok(Math.abs(rmsOf(new Float32Array([0.5, -0.5])) - 0.5) < 1e-9);
});

// ---------------------------------------------------------------- slide context
const SLIDES = [
  { title: "Intro", content: "Plants make food. ".repeat(300) },
  { title: "Chloroplasts", content: "Where it happens." },
  { title: "Light reactions", content: "ATP and NADPH." },
];

test("slide context stays under the cap and previews the next slide", () => {
  const s = buildSlideContext(SLIDES, 0, null, "start", 1800);
  assert.ok(s.length <= 1800, String(s.length));
  assert.match(s, /^Current slide: 1 of 3 \(the class started\)\. Title: "Intro"\./);
  assert.match(s, /Next slide 2: "Chloroplasts": Where it happens\./);
  const last = buildSlideContext(SLIDES, 2, 1, "assistant");
  assert.match(last, /changed from slide 2 because you announced it/);
  assert.match(last, /This is the last slide\.$/);
  assert.match(buildSlideChangeInstruction(SLIDES, 1), /^Stop\. The student moved to slide 2: "Chloroplasts"/);
});

// ---------------------------------------------------------------- controller
function harness(c, tuning = {}) {
  const h = {
    sent: [], sideband: [], slide: 0, applied: [], muted: [], stops: 0, lips: [], caps: [],
    errors: [], logs: [], speaking: [], started: null, closed: null, dcOpen: true, sidebandResult: null,
  };
  const hooks = {
    sendDataChannel: (e) => { if (!h.dcOpen) return false; h.sent.push(e); return true; },
    sendSideband: async (e) => { h.sideband.push(e); return h.sidebandResult ?? { acked: true, events: [] }; },
    slides: () => SLIDES,
    currentSlide: () => h.slide,
    applySlide: (t, src) => { h.applied.push([t, src]); h.slide = t; },
    setOutputMuted: (m) => h.muted.push(m),
    stopAvatar: () => { h.stops += 1; },
    assistantCaption: (d, id, isNew) => h.caps.push(["a", d, id, isNew]),
    userCaption: (d, id, isNew) => h.caps.push(["u", d, id, isNew]),
    assistantLipsync: (d) => h.lips.push(d),
    speakingChanged: (who, s) => h.speaking.push([who, s]),
    sessionStarted: (i) => { h.started = i; },
    sessionClosed: (i) => { h.closed = i; },
    error: (m) => h.errors.push(m),
    log: (m) => h.logs.push(m),
  };
  h.ctl = new LiveTeachingController(hooks, tuning, c.now);
  h.start = () => h.ctl.handleEvent({ type: "session.started", session: { id: "live_1", model: "gpt-live-1.1", expires_at: 2e9 } });
  h.types = () => h.sent.map((e) => e.type);
  return h;
}

test("appends wait for session.started, then the start context goes first", () => {
  const c = clock(); const h = harness(c);
  h.ctl.append("session.thinking.append", null, "early");
  assert.equal(h.sent.length, 0);
  h.start();
  assert.equal(h.started.id, "live_1");
  assert.deepEqual(h.types(), ["session.thinking.append", "session.thinking.append"]);
  assert.match(h.sent[0].content, /^Current slide: 1 of 3/);
  assert.equal(h.sent[1].content, "early");
  for (const e of h.sent) { assert.equal(e.delegation_id, null); assert.ok(e.event_id); }
});

test("matcher A moves the slide locally and sends context (no instructions, no mute)", () => {
  const c = clock(); const h = harness(c); h.start(); h.sent.length = 0;
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: "can we go to the next slide", start_ms: 1, end_ms: 2 });
  assert.deepEqual(h.applied, [[1, "student"]]);
  assert.deepEqual(h.types(), ["session.thinking.append"]);
  assert.match(h.sent[0].content, /changed from slide 1 because the student asked/);
  assert.deepEqual(h.muted, []);
});

test("assistant cue B moves; the cue right after a student command is suppressed", () => {
  const c = clock(); const h = harness(c); h.start();
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: "next slide please" });
  c.advance(1000);
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: "Sure! Let's move to the next slide.", start_ms: 10 });
  assert.deepEqual(h.applied, [[1, "student"]], "no double move");
  c.advance(5000);
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: " Great. Let's move to the next slide.", start_ms: 20 });
  assert.deepEqual(h.applied, [[1, "student"], [2, "assistant"]]);
});

test("goto with a trailing number resolves on the flush pause", () => {
  const c = clock(); const h = harness(c); h.start();
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: "go to slide 3" });
  assert.deepEqual(h.applied, []);
  c.advance(400);
  assert.deepEqual(h.applied, [[2, "student"]]);
});

test("manual slide change: mute, stop avatar, instructions + context, unmute on ack+silence", () => {
  const c = clock(); const h = harness(c); h.start(); h.sent.length = 0;
  h.ctl.onRemoteRms(0.2, 0); h.ctl.onRemoteRms(0.2, 100);       // assistant speaking
  assert.deepEqual(h.speaking.at(-1), ["assistant", true]);
  h.ctl.manualSlideChange(1, 0, "button");
  assert.deepEqual(h.muted, [true]);
  assert.ok(h.stops >= 1);
  assert.deepEqual(h.types(), ["session.instructions.append", "session.thinking.append"]);
  assert.match(h.sent[0].content, /^Stop\. The student moved to slide 2/);
  // stale speech is dropped and never moves slides
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: "Let's move to the next slide.", start_ms: 50 });
  assert.equal(h.caps.length, 0);
  assert.deepEqual(h.applied, []);
  // ack, then silence >= 250 ms after it
  h.ctl.handleEvent({ type: "session.instructions.appended", client_event_id: h.sent[0].event_id, start_ms: 100, end_ms: 400 });
  h.ctl.onRemoteRms(0, 200); c.advance(100); h.ctl.onRemoteRms(0, 460);  // speaking -> false (250 ms)
  c.advance(260); h.ctl.onRemoteRms(0, 720);
  assert.deepEqual(h.muted, [true, false]);
  assert.ok(h.logs.some((l) => l.startsWith("unmute (ack+silence)")), h.logs.join("\n"));
});

test("manual slide change falls back to unmute after 2000 ms", () => {
  const c = clock(); const h = harness(c); h.start();
  h.ctl.manualSlideChange(1, 0);
  c.advance(2000);
  assert.deepEqual(h.muted, [true, false]);
  assert.ok(h.logs.some((l) => l.startsWith("unmute fallback fired")));
});

test("client delegation is answered with one silent append carrying its id", () => {
  const c = clock(); const h = harness(c); h.start(); h.sent.length = 0;
  h.ctl.handleEvent({ type: "session.delegation.created", offset_ms: 5, delegation: { id: "del_1", type: "delegation", target: "client" } });
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].type, "session.thinking.append");
  assert.equal(h.sent[0].delegation_id, "del_1");
  assert.match(h.sent[0].content, /No app lookup/);
});

test("a data-channel rejection switches appends to the sideband and resends once", async () => {
  const c = clock(); const h = harness(c); h.start();
  const first = h.sent[0];
  h.ctl.handleEvent({ type: "error", error: { code: "event_not_allowed", message: "nope", client_event_id: first.event_id } });
  assert.equal(h.ctl.appendTransport, "sideband");
  assert.equal(h.sideband.length, 1);
  assert.equal(h.sideband[0].event_id, first.event_id);
  h.ctl.append("session.thinking.append", null, "later");
  assert.equal(h.sideband.length, 2, "later appends go to the sideband");
  assert.equal(h.errors.length, 0);
});

test("errors not tied to an append are surfaced", () => {
  const c = clock(); const h = harness(c); h.start();
  h.ctl.handleEvent({ type: "error", error: { code: "immutable_field_update", message: "no" } });
  assert.deepEqual(h.errors, ["immutable_field_update: no"]);
});

test("lip-sync waits for audible speech, captions don't", () => {
  const c = clock(); const h = harness(c); h.start();
  h.ctl.onRemoteRms(0, 0);                         // detector active, silent
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: "Hello there", start_ms: 1 });
  assert.equal(h.caps.length, 1);
  assert.deepEqual(h.lips, []);
  h.ctl.onRemoteRms(0.3, 10); h.ctl.onRemoteRms(0.3, 80);
  assert.deepEqual(h.lips, ["Hello there"]);
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: " again", start_ms: 2 });
  assert.deepEqual(h.lips, ["Hello there", " again"]);
});

test("without a detector, lip-sync passes straight through", () => {
  const c = clock(); const h = harness(c); h.start();
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: "Hi", start_ms: 1 });
  assert.deepEqual(h.lips, ["Hi"]);
});

test("caption turns: new line on speaker change or long gap", () => {
  const c = clock(); const h = harness(c); h.start();
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: "A", start_ms: 1 });
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: "B", start_ms: 2 });
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: "C" });
  c.advance(2000);
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: "D" });
  const ids = h.caps.map((x) => [x[2], x[3]]);
  assert.equal(ids[0][1], true); assert.equal(ids[1][1], false); assert.equal(ids[0][0], ids[1][0]);
  assert.equal(ids[2][1], true); assert.equal(ids[3][1], true); assert.notEqual(ids[2][0], ids[3][0]);
});

test("close sends session.close and resolves on session.closed", async () => {
  const c = clock(); const h = harness(c); h.start();
  const p = h.ctl.close();
  assert.equal(h.sent.at(-1).type, "session.close");
  h.ctl.handleEvent({ type: "session.closed", reason: "close_requested", usage: { seconds: 42 } });
  const r = await p;
  assert.deepEqual(r, { closed: true, reason: "close_requested", usage: { seconds: 42 } });
  assert.deepEqual(h.closed, { reason: "close_requested", usage: { seconds: 42 }, requested: true });
});

test("close times out after 15 s without session.closed", async () => {
  const c = clock(); const h = harness(c); h.start();
  const p = h.ctl.close();
  c.advance(15000);
  const r = await p;
  assert.equal(r.closed, false);
});

test("volume log: one line per window with the RMS distribution", () => {
  const c = clock(); const h = harness(c); h.start();
  for (let t = 0; t <= 2000; t += 20) h.ctl.onRemoteRms(t < 1000 ? 0.002 : 0.05, t);
  const lines = h.logs.filter((l) => l.startsWith("volume "));
  assert.equal(lines.length, 1, h.logs.join("\n"));
  assert.match(lines[0], /^volume 2000ms: n=101 min=0\.0020 .* max=0\.0500 .* threshold=0\.012 above=50% speaking=\d+% muted=no$/);
});

test("volume log can be turned off", () => {
  const c = clock(); const h = harness(c, { volumeLogMs: 0 }); h.start();
  for (let t = 0; t <= 4000; t += 20) h.ctl.onRemoteRms(0.05, t);
  assert.equal(h.logs.filter((l) => l.startsWith("volume ")).length, 0);
});

// ---------------------------------------------------------------- live test 2 fixes
test("fix 3: words of the new answer that arrive while muted are kept; old speech is discarded", () => {
  const c = clock(); const h = harness(c, { idleNudgeMs: 0 }); h.start();
  h.ctl.onRemoteRms(0.2, 0); h.ctl.onRemoteRms(0.2, 100);          // old answer audible
  h.ctl.manualSlideChange(1, 0);
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: "and so the", start_ms: 1 }); // old speech
  c.advance(500); h.ctl.onRemoteRms(0, 600); c.advance(250); h.ctl.onRemoteRms(0, 850); // silent -> flips at 850
  c.advance(100);
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: "Okay", start_ms: 2 });      // new answer, still muted
  h.ctl.handleEvent({ type: "session.output_transcript.delta", delta: ", switching", start_ms: 3 });
  assert.equal(h.caps.length, 0, "nothing shown while muted");
  h.ctl.handleEvent({ type: "session.instructions.appended", client_event_id: h.sent.find((e) => e.type === "session.instructions.append").event_id, start_ms: 4, end_ms: 5 });
  c.advance(200); h.ctl.onRemoteRms(0, 1100);                          // 300 ms of silence -> unmute
  assert.deepEqual(h.muted, [true, false]);
  assert.deepEqual(h.caps.map((x) => x[1]), ["Okay", ", switching"]);
  assert.ok(h.logs.some((l) => l === "after unmute: released 2, discarded 1 held output deltas"), h.logs.join("\n"));
});

test("fix 2: the speaking indicator rides through short pauses", () => {
  const c = clock(); const h = harness(c, { idleNudgeMs: 0 }); h.start();
  const ai = () => h.speaking.filter((x) => x[0] === "assistant").map((x) => x[1]);
  h.ctl.onRemoteRms(0.2, 0); h.ctl.onRemoteRms(0.2, 100);
  assert.deepEqual(ai(), [true]);
  h.ctl.onRemoteRms(0, 200); h.ctl.onRemoteRms(0, 460);              // fast signal: silent
  c.advance(400);                                                    // short pause (< 900 ms total)
  h.ctl.onRemoteRms(0.2, 900); h.ctl.onRemoteRms(0.2, 980);          // speech again
  c.advance(2000);
  assert.deepEqual(ai(), [true], "no flicker");
  h.ctl.onRemoteRms(0, 3000); h.ctl.onRemoteRms(0, 3260);
  c.advance(700);
  assert.deepEqual(ai(), [true, false], "long pause shows Listening");
});

test("fix 1: idle nudge after 9 s of silence, once, cancelled by student speech", () => {
  const c = clock(); const h = harness(c); h.start(); h.sent.length = 0;
  h.ctl.onRemoteRms(0.2, 0); h.ctl.onRemoteRms(0.2, 100);
  h.ctl.onRemoteRms(0, 200); h.ctl.onRemoteRms(0, 460);              // assistant finished (asked a question)
  c.advance(8999); assert.equal(h.sent.length, 0);
  c.advance(1);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].type, "session.instructions.append");
  assert.match(h.sent[0].content, /quiet for a while/);
  c.advance(20000); assert.equal(h.sent.length, 1, "only once per silence");
  // after the student speaks, a later silence can nudge again; speech before 9 s cancels it
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: "yes" });
  h.ctl.onRemoteRms(0.2, 30000); h.ctl.onRemoteRms(0.2, 30100); h.ctl.onRemoteRms(0, 30200); h.ctl.onRemoteRms(0, 30460);
  c.advance(5000);
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: "um" });
  c.advance(9000);
  assert.equal(h.sent.length, 1, "student speech cancelled the pending nudge");
});

// ---------------------------------------------------------------- live test 3: slide requests arriving as delegations
import { WordAssembler } from "../src/lib/live/wordAssembler.ts";

const delegate = (h, id = "item_1") =>
  h.ctl.handleEvent({ type: "session.delegation.created", offset_ms: 1, delegation: { id, type: "delegation", target: "client" } });

test("delegation after a slide request matcher A missed: the app moves the slide and says so", () => {
  const c = clock(); const h = harness(c, { idleNudgeMs: 0 }); h.start(); h.sent.length = 0;
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: " The third slide," });
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: " please?" });
  c.advance(500);
  assert.deepEqual(h.applied, [], "matcher A alone does not move on a bare 'the third slide'");
  delegate(h);
  assert.deepEqual(h.applied, [[2, "student"]]);
  const reply = h.sent.find((e) => e.delegation_id === "item_1");
  assert.match(reply.content, /^Done: the app moved to slide 3 \("Light reactions"\)/);
  assert.ok(h.sent.some((e) => e.delegation_id === null && /^Current slide: 3 of 3/.test(e.content)), "context sent");
});

test("delegation right after matcher A moved: no second move", () => {
  const c = clock(); const h = harness(c, { idleNudgeMs: 0 }); h.start(); h.sent.length = 0;
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: " Can you show me the second slide?" });
  assert.deepEqual(h.applied, [[1, "student"]]);
  c.advance(800);
  delegate(h);
  assert.deepEqual(h.applied, [[1, "student"]]);
  assert.match(h.sent.find((e) => e.delegation_id === "item_1").content, /already moved to slide 2/);
});

test("delegation: slide that doesn't exist, and a request that isn't about slides", () => {
  const c = clock(); const h = harness(c, { idleNudgeMs: 0 }); h.start(); h.sent.length = 0;
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: " the ninth slide please" });
  delegate(h, "d1");
  assert.match(h.sent.find((e) => e.delegation_id === "d1").content, /doesn't exist: the deck has 3 slides/);
  c.advance(15000); // older words fall out of the 12 s lookback
  h.ctl.handleEvent({ type: "session.input_transcript.delta", delta: " what's the weather" });
  delegate(h, "d2");
  const r = h.sent.find((e) => e.delegation_id === "d2").content;
  assert.match(r, /No app lookup/);
  assert.match(r, /never ask them to change the slide themselves/);
  assert.deepEqual(h.applied, []);
});

test("WordAssembler keeps split words together", () => {
  const w = new WordAssembler();
  const out = [];
  for (const d of [" So,", " photos", "ynthesis", " happens", " in", " chloroplast", "s", "."]) out.push(w.push(d));
  out.push(w.flush());
  assert.equal(out.join(""), " So, photosynthesis happens in chloroplasts.");
  assert.ok(!out.some((x) => x === " photos"), "never emits half a word");
  assert.deepEqual(out.filter(Boolean), [" So,", " photosynthesis", " happens", " in", " chloroplasts."]);
});
