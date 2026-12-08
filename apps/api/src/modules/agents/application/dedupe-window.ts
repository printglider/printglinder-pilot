/**
 * The last N message ids seen on one connection (D-098). A reliable message resent with the same id is
 * recognised and only re-acked. Older duplicates (after N messages, or on another connection) are still
 * harmless: the order and job state machines ignore repeated events.
 */
export class DedupeWindow {
  private readonly ids = new Set<string>();
  private readonly order: string[] = [];
  private readonly capacity: number;

  constructor(capacity = 1000) {
    this.capacity = capacity;
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  add(id: string): void {
    if (this.ids.has(id)) return;
    this.ids.add(id);
    this.order.push(id);
    if (this.order.length > this.capacity) this.ids.delete(this.order.shift()!);
  }
}
