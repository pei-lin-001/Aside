/**
 * The rail's visible order, published by the rail itself.
 *
 * The list depends on state the rail owns (which sections and projects are
 * folded, both local and localStorage-backed), so the keyboard must not keep a
 * second copy. The rail writes the ids it is drawing here on every change and
 * the shortcut reads the current value.
 */
let visibleIds: string[] = []

export function publishRailOrder(ids: string[]): void {
  visibleIds = ids
}

export function railOrder(): string[] {
  return visibleIds
}
