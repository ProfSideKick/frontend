// GPT-Live transcript deltas can split words ("photos" + "ynthesis", "chloroplast" + "s").
// The avatar's text-to-viseme step treats each chunk as words, so only whole words may go to it.
// push() returns the complete words so far; the unfinished tail waits for the next delta or flush().

export class WordAssembler {
  private tail = "";

  push(delta: string): string {
    const combined = this.tail + (delta || "");
    const cut = combined.search(/\s\S*$/); // start of the last (possibly unfinished) word
    if (cut > 0) {
      this.tail = combined.slice(cut);
      return combined.slice(0, cut);
    }
    this.tail = combined;
    return "";
  }

  /** Whatever is pending (call after a pause: the last word is complete by then). */
  flush(): string {
    const t = this.tail;
    this.tail = "";
    return t;
  }

  get pending(): boolean {
    return this.tail.trim().length > 0;
  }

  reset(): void {
    this.tail = "";
  }
}
