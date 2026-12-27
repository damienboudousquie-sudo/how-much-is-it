/** Answers kept for a while in the open tab: coming back to a page shows it at once, where it was left. */
export class Kept<T> {
  private readonly items = new Map<string, { at: number; value: T }>();

  constructor(
    private readonly ms = 10 * 60_000,
    private readonly max = 20,
  ) {}

  get(key: string): T | null {
    const item = this.items.get(key);
    if (!item) return null;
    if (Date.now() - item.at < this.ms) return item.value;
    this.items.delete(key);
    return null;
  }

  set(key: string, value: T): void {
    this.items.delete(key);
    this.items.set(key, { at: Date.now(), value });
    if (this.items.size > this.max) this.items.delete(this.items.keys().next().value!);
  }
}
