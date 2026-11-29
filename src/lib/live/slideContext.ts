// Slide context for session.thinking.append (limit 500 tokens per append).
// Current slide (truncated) + a short preview of the next one (D: prefetch).

export interface SlideLike {
  title?: string | null;
  content?: string | null;
}

export type MoveSource = "start" | "resume" | "button" | "student" | "assistant";

const SOURCE_TEXT: Record<MoveSource, string> = {
  start: "the class started",
  resume: "the class resumed",
  button: "the student pressed a slide button",
  student: "the student asked",
  assistant: "you announced it",
};

const clip = (text: string, max: number): string => {
  const t = (text || "").replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
};

export function buildSlideContext(
  slides: SlideLike[],
  index: number,
  previous: number | null,
  source: MoveSource,
  maxChars = 1800,
): string {
  const total = slides.length;
  const cur = slides[index] ?? {};
  const title = clip(cur.title || "Untitled", 160);
  const change = previous === null || previous === index
    ? ` (${SOURCE_TEXT[source]})`
    : ` (changed from slide ${previous + 1} because ${SOURCE_TEXT[source]})`;
  const head = `Current slide: ${index + 1} of ${total}${change}. Title: "${title}".`;
  const next = slides[index + 1];
  const tail = next
    ? ` Next slide ${index + 2}: "${clip(next.title || "Untitled", 120)}": ${clip(next.content || "", 240)}`
    : " This is the last slide.";
  const budget = Math.max(0, maxChars - head.length - tail.length - 10);
  const body = cur.content ? ` Content: ${clip(cur.content, budget)}` : "";
  return head + body + tail;
}

export function buildSlideChangeInstruction(slides: SlideLike[], index: number): string {
  const title = clip(slides[index]?.title || "Untitled", 160);
  return `Stop. The student moved to slide ${index + 1}: "${title}". Stop the current thought, acknowledge the change in a few words, and continue with this slide.`;
}
