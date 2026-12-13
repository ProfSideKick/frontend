// Run: node --test tests/liveSlideIntent.test.mjs  (Node >= 23.6 strips TS types natively)
import test from "node:test";
import assert from "node:assert/strict";
import {
  matchStudentCommand, matchAssistantCue, TranscriptIntentBuffer, resolveSlide, normalizeTranscript,
} from "../src/lib/live/slideIntent.ts";

const kind = (m) => (m ? (m.intent.kind === "goto" ? `goto:${m.intent.slide}` : m.intent.kind) : null);

test("normalize drops apostrophes and punctuation", () => {
  assert.equal(normalizeTranscript("Let’s move to the NEXT slide!"), "lets move to the next slide");
});

test("matcher A: commands", () => {
  const cases = {
    "Next slide please": "next",
    "can we go to the next slide": "next",
    "let's go forward": "next",
    "previous slide": "previous",
    "go back one slide": "previous",
    "go to slide 3 ": "goto:3",
    "jump to slide number twelve.": "goto:12",
    "take me back to slide two ": "goto:2",
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.equal(kind(matchStudentCommand(text, { final: true })), want, text);
  }
});

test("matcher A: non-commands stay quiet", () => {
  for (const text of [
    "don't go to the next slide yet",
    "what was on the previous slide",
    "I liked the information in the next slide",
    "can you go back and explain that",
    "the last slide was confusing",
    "slide three was confusing",
  ]) {
    assert.equal(matchStudentCommand(text, { final: true }), null, text);
  }
});

test("goto waits while the number may still continue", () => {
  assert.equal(matchStudentCommand("go to slide 1"), null);
  assert.equal(kind(matchStudentCommand("go to slide 1", { final: true })), "goto:1");
  const b = new TranscriptIntentBuffer(matchStudentCommand);
  assert.equal(b.push("go to slide 1"), null);
  assert.equal(kind(b.push("2 please")), "goto:12");
});

test("buffer fires once across split deltas", () => {
  const b = new TranscriptIntentBuffer(matchStudentCommand);
  assert.equal(b.push("can we see the ne"), null);
  assert.equal(kind(b.push("xt slide")), "next");
  assert.equal(b.push(" "), null); // buffer cleared after a hit
});

test("matcher B: cue phrases only", () => {
  assert.equal(kind(matchAssistantCue("Great work! Let's move to the next slide.")), "next");
  assert.equal(kind(matchAssistantCue("Okay, let’s go back to the previous slide")), "previous");
  assert.equal(kind(matchAssistantCue("Let's jump to slide 4.")), "goto:4");
  assert.equal(matchAssistantCue("On the next slide we will see chlorophyll"), null);
  assert.equal(matchAssistantCue("next slide"), null);
});

test("resolveSlide clamps and ignores no-ops", () => {
  assert.equal(resolveSlide({ kind: "next" }, 0, 5), 1);
  assert.equal(resolveSlide({ kind: "next" }, 4, 5), null);
  assert.equal(resolveSlide({ kind: "previous" }, 0, 5), null);
  assert.equal(resolveSlide({ kind: "goto", slide: 3 }, 0, 5), 2);
  assert.equal(resolveSlide({ kind: "goto", slide: 9 }, 0, 5), null);
  assert.equal(resolveSlide({ kind: "goto", slide: 1 }, 0, 5), null);
});

// ---------------------------------------------------------------- live test 3: ordinals + delegated requests
import { matchDelegatedSlideRequest, parseSlideNumber } from "../src/lib/live/slideIntent.ts";

test("ordinals and more phrasings for matcher A", () => {
  assert.equal(parseSlideNumber("fourth"), 4);
  assert.equal(parseSlideNumber("4th"), 4);
  assert.equal(parseSlideNumber("twelfth"), 12);
  const cases = {
    "Can you show me the fourth slide?": "goto:4",
    "go to the 4th slide please": "goto:4",
    "could we look at the second one": "goto:2",
    "show me slide 3 ": "goto:3",
    "can we switch to slide number five.": "goto:5",
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.equal(kind(matchStudentCommand(text, { final: true })), want, text);
  }
  for (const text of ["what's on the fourth slide", "the first slide was boring", "I liked the third one", "don't show me the fourth slide"]) {
    assert.equal(matchStudentCommand(text, { final: true }), null, text);
  }
});

test("delegated slide requests: looser, last mention wins, negation respected", () => {
  const k = (t) => kind(matchDelegatedSlideRequest(t));
  assert.equal(k(" The fourth slide, please?"), "goto:4");
  assert.equal(k(" What about slide number two"), "goto:2");
  assert.equal(k(" Slide two. Actually, slide three."), "goto:3");
  assert.equal(k(" Can we do the next one?"), "next");
  assert.equal(k(" not the fourth slide"), null);
  assert.equal(k(" What's the weather like?"), null);
});
