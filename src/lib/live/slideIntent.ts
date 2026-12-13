// GPT-Live slide intent matchers (no model involved).
//  A: student commands in session.input_transcript.delta ("next slide", "go to slide 3")
//  B: the assistant's fixed cue phrases in session.output_transcript.delta
//     ("Let's move to the next slide.")
// Pure module: no React, no DOM. Tests: tests/liveSlideIntent.test.mjs

export type SlideIntent =
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "goto"; slide: number }; // 1-indexed, as spoken

export interface IntentMatch {
  intent: SlideIntent;
  rule: string;
  matched: string;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};

const ORDINAL_WORDS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16,
  seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20,
};

/** "4", "four", "4th", "fourth" -> 4 */
export function parseSlideNumber(token: string): number | null {
  if (/^\d{1,3}$/.test(token)) return parseInt(token, 10);
  const ord = /^(\d{1,3})(?:st|nd|rd|th)$/.exec(token);
  if (ord) return parseInt(ord[1], 10);
  return NUMBER_WORDS[token] ?? ORDINAL_WORDS[token] ?? null;
}

const ORDINAL = "(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|\\d{1,3}(?:st|nd|rd|th))";
const ASK = "(?:go|jump|skip|move|switch|take me|back|show me|show|see|open|bring up|pull up|look at|put up)";

/** Lowercase, drop apostrophes ("let's" -> "lets"), punctuation -> space, collapse spaces. */
export function normalizeTranscript(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface Rule {
  name: string;
  re: RegExp; // run on normalized text; group 1 = slide number for goto rules
  kind: SlideIntent["kind"];
}

// Matcher A. Deliberately narrow: false moves are worse than a missed command,
// because the student can always say it again or press the button.
const STUDENT_RULES: Rule[] = [
  { name: "goto", kind: "goto", re: new RegExp(`\\b${ASK}(?: back)?(?: to| at)? (?:the )?slide (?:number )?([a-z0-9]+)\\b`) },
  // "show me the fourth slide", "go to the 4th slide" (live test 3: the model delegated this one)
  { name: "goto-ordinal", kind: "goto", re: new RegExp(`\\b${ASK}(?: back)?(?: to| at)? (?:the )?(${ORDINAL}) (?:slide|one)\\b`) },
  { name: "next", kind: "next", re: /\b(?:next|following) slide\b/ },
  { name: "forward", kind: "next", re: /\b(?:go|move|slide) forward\b/ },
  { name: "previous", kind: "previous", re: /\b(?:previous|prior) slide\b/ },
  { name: "back-one", kind: "previous", re: /\bgo back (?:a|one) slide\b/ },
];

// "dont go to the next slide", "what was on the previous slide" -> not a command
const NEGATION_BEFORE = /\b(?:dont|do not|not|no|never|wait|stop)(?: \w+){0,3} $/;
const REFERENCE_BEFORE = /\b(?:on|in|from|about|of) (?:the|that|this)? ?$/;

export const DEFAULT_CUES = {
  next: ["lets move to the next slide", "lets move on to the next slide"],
  previous: ["lets go back to the previous slide"],
  goto: ["lets jump to slide {n}"],
};
export type CueConfig = typeof DEFAULT_CUES;

function cueRules(cues: CueConfig): Rule[] {
  const esc = (s: string) => normalizeTranscript(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rules: Rule[] = [];
  for (const kind of ["goto", "next", "previous"] as const) {
    for (const cue of cues[kind]) {
      const body = esc(cue.replace("{n}", "NUMTOKEN")).replace("numtoken", "([a-z0-9]+)");
      rules.push({ name: `cue:${cue}`, kind, re: new RegExp(`\\b${body}\\b`) });
    }
  }
  return rules;
}

export interface MatchOptions {
  /** true when no more text is coming (utterance pause). A number at the very end of
   *  the buffer is only trusted then: "slide 1" may still become "slide 12". */
  final?: boolean;
  guards?: boolean; // negation/reference guards (matcher A only)
}

export function matchRules(text: string, rules: Rule[], opt: MatchOptions = {}): IntentMatch | null {
  const norm = normalizeTranscript(text);
  let best: { m: RegExpExecArray; rule: Rule } | null = null;
  for (const rule of rules) {
    const m = rule.re.exec(norm);
    if (!m) continue;
    if (opt.guards) {
      const before = norm.slice(0, m.index);
      if (NEGATION_BEFORE.test(before) || REFERENCE_BEFORE.test(before)) continue;
    }
    if (!best || m.index < best.m.index) best = { m, rule };
  }
  if (!best) return null;
  const { m, rule } = best;
  if (rule.kind === "goto") {
    const atEnd = m.index + m[0].length >= norm.length;
    // Trailing punctuation or whitespace in the raw text means the number is complete.
    const rawClosed = /[\s.!?,;:]$/.test(text);
    if (atEnd && !opt.final && !rawClosed) return null; // wait: the number may continue
    const n = parseSlideNumber(m[1]);
    if (n === null) return null;
    return { intent: { kind: "goto", slide: n }, rule: rule.name, matched: m[0] };
  }
  return { intent: { kind: rule.kind } as SlideIntent, rule: rule.name, matched: m[0] };
}

export function matchStudentCommand(text: string, opt: MatchOptions = {}): IntentMatch | null {
  return matchRules(text, STUDENT_RULES, { ...opt, guards: true });
}

// Looser rules, used only when GPT-Live delegates a request to the app: the model has already
// decided the student wants something from the app, so a bare "the fourth slide" is enough.
const DELEGATED_RULES: Rule[] = [
  ...STUDENT_RULES,
  { name: "slide-n", kind: "goto", re: /\bslide (?:number )?([a-z0-9]+)\b/ },
  { name: "ordinal-slide", kind: "goto", re: new RegExp(`\\b(${ORDINAL}) slide\\b`) },
  { name: "next-one", kind: "next", re: /\bnext one\b/ },
  { name: "previous-one", kind: "previous", re: /\b(?:previous|last) one\b/ },
];

/** Slide intent in the student's recent words, for a client delegation. Takes the LAST match. */
export function matchDelegatedSlideRequest(text: string): IntentMatch | null {
  let best: IntentMatch | null = null;
  let bestAt = -1;
  const norm = normalizeTranscript(text);
  for (const rule of DELEGATED_RULES) {
    const re = new RegExp(rule.re.source, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(norm))) {
      const before = norm.slice(0, m.index);
      if (NEGATION_BEFORE.test(before)) continue;
      if (m.index < bestAt) continue;
      if (rule.kind === "goto") {
        const n = parseSlideNumber(m[1]);
        if (n === null) continue;
        best = { intent: { kind: "goto", slide: n }, rule: rule.name, matched: m[0] };
      } else {
        best = { intent: { kind: rule.kind } as SlideIntent, rule: rule.name, matched: m[0] };
      }
      bestAt = m.index;
    }
  }
  return best;
}

export function matchAssistantCue(text: string, cues: CueConfig = DEFAULT_CUES, opt: MatchOptions = {}): IntentMatch | null {
  return matchRules(text, cueRules(cues), { ...opt, guards: false });
}

/** Accumulates transcript deltas and fires at most once per match. */
export class TranscriptIntentBuffer {
  private buf = "";
  private readonly match: (text: string, opt: MatchOptions) => IntentMatch | null;
  private readonly maxChars: number;
  constructor(match: (text: string, opt: MatchOptions) => IntentMatch | null, maxChars = 300) {
    this.match = match;
    this.maxChars = maxChars;
  }

  push(delta: string): IntentMatch | null {
    this.buf = (this.buf + delta).slice(-this.maxChars);
    return this.check(false);
  }

  /** Call after a pause in deltas (e.g. 400 ms) so a trailing slide number can resolve. */
  flush(): IntentMatch | null {
    const hit = this.check(true);
    if (!hit) this.buf = this.buf.slice(-60); // keep a little context across pauses
    return hit;
  }

  reset(): void {
    this.buf = "";
  }

  private check(final: boolean): IntentMatch | null {
    const hit = this.match(this.buf, { final });
    if (hit) this.buf = "";
    return hit;
  }
}

/** Resolve an intent against the deck. Returns the new 0-indexed slide, or null if no move. */
export function resolveSlide(intent: SlideIntent, current: number, total: number): number | null {
  let target: number;
  if (intent.kind === "next") target = current + 1;
  else if (intent.kind === "previous") target = current - 1;
  else target = intent.slide - 1;
  if (target < 0 || target >= total || target === current) return null;
  return target;
}
