import { AccessError } from "./membership.js";

/** One allowance per app instance, shared by all member-facing coaching turns. */
export class CoachAdmission {
  private readonly active = new Set<string>();
  private readonly usage = new Map<string, { at: number; count: number }>();

  acquire(memberId: string): () => void {
    const now = Date.now();
    for (const [id, bucket] of this.usage) {
      if (now - bucket.at >= 60_000) this.usage.delete(id);
    }
    const bucket = this.usage.get(memberId) ?? { at: now, count: 0 };
    if (this.active.has(memberId) || this.active.size >= 4 || bucket.count >= 20) {
      throw new AccessError(429, "The coach is busy. Try again shortly.");
    }
    bucket.count++;
    this.usage.set(memberId, bucket);
    this.active.add(memberId);
    return () => { this.active.delete(memberId); };
  }
}
