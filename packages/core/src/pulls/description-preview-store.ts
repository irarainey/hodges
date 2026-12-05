// Both the host and the browser retain only bounded, in-memory data URLs.
export class DescriptionPreviewStore<
  T extends { repository: string; preview: string },
> {
  private readonly entries = new Map<string, T>();
  private size = 0;

  get(key: string) {
    return this.entries.get(key);
  }

  set(key: string, value: T) {
    this.delete(key);
    this.entries.set(key, value);
    this.size += value.preview.length;
    while (this.size > 16 * 1024 * 1024 || this.entries.size > 32) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.delete(oldest.value);
    }
  }

  delete(key: string) {
    const entry = this.entries.get(key);
    if (entry) {
      this.size -= entry.preview.length;
      this.entries.delete(key);
    }
  }

  clear(repository?: string) {
    for (const [key, entry] of this.entries)
      if (repository === undefined || entry.repository === repository)
        this.delete(key);
  }
}
