/** A late event from a stopped request must never mutate the replacement stream. */
export function belongsToActiveStream(
  active: { requestId: string } | null | undefined,
  event: { requestId: string }
): boolean {
  return !!active && active.requestId === event.requestId
}
