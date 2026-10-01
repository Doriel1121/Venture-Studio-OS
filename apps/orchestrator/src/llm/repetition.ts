/**
 * Detects a model stuck in a loop while its answer streams in (e.g. the same JSON fragment emitted until the output
 * limit). Stopping early saves minutes and the cost of tens of thousands of useless tokens; the gateway then retries
 * once asking for a compact answer. Conservative on purpose: legitimate JSON repeats keys and short values, never a
 * long identical stretch many times in a row.
 */
export class RepetitionGuard {
  private checkedAt = 0;

  constructor(
    private readonly window = 4_000,
    private readonly probe = 160,
    private readonly maxRepeats = 8,
    private readonly every = 1_000,
  ) {}

  /** True when the tail of `text` shows a loop. Cheap: checks at most once per `every` new characters. */
  looping(text: string): boolean {
    if (text.length - this.checkedAt < this.every || text.length < this.probe * this.maxRepeats) return false;
    this.checkedAt = text.length;
    const tail = text.slice(-this.window);
    const needle = tail.slice(-this.probe);
    let count = 0;
    for (let i = tail.indexOf(needle); i !== -1; i = tail.indexOf(needle, i + 1)) if (++count >= this.maxRepeats) return true;
    return false;
  }
}
