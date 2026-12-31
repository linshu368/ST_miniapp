/** 有界缓存：总大小满了先丢最早放进去的。 */
export class RecentMap<V> {
  private readonly items = new Map<string, { value: V; size: number }>();
  private total = 0;
  constructor(private readonly limit: number) {}
  get(key: string): V | undefined {
    return this.items.get(key)?.value;
  }
  set(key: string, value: V, size = 1): void {
    this.delete(key);
    if (size > this.limit) return;
    for (const oldest of this.items.keys()) {
      if (this.total + size <= this.limit) break;
      this.delete(oldest);
    }
    this.items.set(key, { value, size });
    this.total += size;
  }
  private delete(key: string): void {
    this.total -= this.items.get(key)?.size ?? 0;
    this.items.delete(key);
  }
}
