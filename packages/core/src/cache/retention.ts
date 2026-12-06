export function retain<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size <= limit) return;
  const oldest = map.entries().next().value;
  if (!oldest) return;
  map.delete(oldest[0]);
  return oldest[1];
}

// Keep active review writers attached under capacity pressure. Explicit
// revocation and revision changes still invalidate them immediately.
export class ReviewSlots<T> extends Map<string, T> {
  constructor(protected readonly running: (key: string) => boolean) {
    super();
  }
  touch(key: string, value: T) {
    this.delete(key);
    this.set(key, value);
    this.trim(key);
  }
  trim(keep?: string) {
    for (const key of this.keys()) {
      if (this.size <= 24) break;
      if (key !== keep && !this.running(key)) this.delete(key);
    }
  }
}
