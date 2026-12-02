/**
 * Whether a background autofill may still edit its reference.
 *
 * The citation is inserted first and the metadata arrives later, so two things
 * can happen in between: the reader edits that very entry in the reference
 * sheet, or another citation of the same paper starts its own autofill. The
 * reader wins: once an entry has been edited, no automatic answer may replace
 * it. Otherwise the newest fill is as good as the first — both come from the
 * same DOI — and either may land.
 *
 * Pure; the sheet and the view share it.
 */
export class ReferenceFillGuard {
  private versions = new Map<string, number>()
  private edited = new Set<string>()

  /** The version a fill starts from; hand it back with `mayApply`. */
  begin(id: string): number {
    return this.versions.get(id) ?? 0
  }

  /** The reader changed this entry by hand: every pending and future fill loses. */
  changed(id: string): void {
    this.edited.add(id)
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1)
  }

  mayApply(id: string, version: number): boolean {
    return !this.edited.has(id) && (this.versions.get(id) ?? 0) === version
  }

  /** Only a test needs this: one guard for one screen's lifetime. */
  reset(): void {
    this.versions.clear()
    this.edited.clear()
  }
}

let sequence = 0

/** One id per autofill; the main process cancels by it when the page leaves. */
export function referenceRequestId(): string {
  sequence += 1
  return `fill-${Date.now().toString(36)}-${sequence}`
}
