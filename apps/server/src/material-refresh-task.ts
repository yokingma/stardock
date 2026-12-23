export class MaterialRefreshTask {
  readonly run: number;
  private readonly seenIds: Set<string>;
  private readonly pendingIds: string[];

  constructor(run: number, ids: readonly string[]) {
    this.run = run;
    this.seenIds = new Set();
    this.pendingIds = [];
    this.add(ids);
  }

  add(ids: readonly string[]): string[] {
    const added: string[] = [];
    for (const id of ids) {
      if (this.seenIds.has(id)) continue;
      this.seenIds.add(id);
      this.pendingIds.push(id);
      added.push(id);
    }
    return added;
  }

  next(): string | undefined {
    return this.pendingIds.shift();
  }

  get size(): number {
    return this.pendingIds.length;
  }
}
