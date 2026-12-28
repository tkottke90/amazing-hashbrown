// A build-once cache that is safe to invalidate while a build is in flight: a
// value whose build started before an invalidation is returned to its caller
// but not cached, so the next call rebuilds with current inputs.
export class AgentCache<T> {
  private readonly entries = new Map<string, T>();
  private generation = 0;

  async getOrBuild(key: string, build: () => Promise<T>): Promise<T> {
    const cached = this.entries.get(key);
    if (cached !== undefined) return cached;
    const generation = this.generation;
    const value = await build();
    if (generation === this.generation) this.entries.set(key, value);
    return value;
  }

  deleteWhere(matches: (key: string) => boolean): void {
    this.generation++;
    for (const key of this.entries.keys()) {
      if (matches(key)) this.entries.delete(key);
    }
  }

  clear(): void {
    this.generation++;
    this.entries.clear();
  }
}
