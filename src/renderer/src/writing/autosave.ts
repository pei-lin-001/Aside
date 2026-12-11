/**
 * 边写边存 for manuscripts: one debounce per open manuscript, plus the rule for
 * "the reader is leaving — write first".
 *
 * This is the one place that decides *when* a manuscript is written. The view
 * hands over a save function after each edit; leaving the view, saving the
 * window's layout or quitting flushes whatever is still queued. Nothing else
 * may call `window.api.writing.save` — two writers would race, and the loser's
 * text is the reader's.
 *
 * Pure enough to test: time and the save call are injected, so the debounce,
 * the flush and the failure path are exercised without a browser.
 */

export type SaveState =
  /** Nothing queued and nothing failed: the file matches the screen. */
  | { state: 'idle' }
  /** An edit is waiting for the debounce, or a write is in flight. */
  | { state: 'saving' }
  /** The last write failed; `retry` writes the same text again. */
  | { state: 'failed'; message: string }

/** How long the editor may go quiet before the manuscript is written. */
export const SAVE_DELAY = 800

export interface AutosaveHooks<T> {
  /**
   * Which manuscript this writer belongs to (`manuscript:<project>:<folder>`).
   *
   * A failed write is kept under this key so it survives the writer being torn
   * down on a leave; without a key there is nowhere to keep it, and a test's
   * writer needs no such place.
   */
  key?: string
  /** Writes the manuscript the reader is looking at; resolves when it is on disk. */
  save(payload: T): Promise<void>
  /** The head's state line, and anything else that mirrors it. */
  onState(state: SaveState): void
  /** Injected so tests step the clock instead of sleeping. */
  now?: () => number
  delay?: number
}

/**
 * One manuscript's writer.
 *
 * `change` is the editor's `onChange`: every keystroke replaces the queued text
 * instead of queueing another write, so a burst of typing costs one save. A
 * failed write keeps its text — `flush` on the way out retries it, because the
 * reader's words must not be lost just because a disk was momentarily busy.
 */
export class Autosave<T = unknown> {
  private readonly hooks: AutosaveHooks<T>
  private timer: ReturnType<typeof setTimeout> | null = null
  /** The manuscript waiting for the debounce; null when everything is written. */
  private pending: T | null = null
  /** One write at a time: a second save while one is in flight waits for it. */
  private writing: Promise<void> | null = null
  private disposed = false
  /**
   * The state the head was last told, so a repeat costs nothing.
   *
   * `change` announces 保存中 on every keystroke, which is already the state the
   * head is showing. Each announcement is a store write, and a store write asks
   * every subscribed component in the window — including the conversation
   * beside the sheet — for its new value. One per save, not one per character.
   */
  private announced: SaveState['state'] | null = null

  constructor(hooks: AutosaveHooks<T>) {
    this.hooks = hooks
  }

  /** Announces a state, once: the head already showing it has nothing to redraw. */
  private announce(state: SaveState): void {
    if (this.announced === state.state) return
    this.announced = state.state
    this.hooks.onState(state)
  }

  /** The editor changed; the manuscript is written once the typing stops. */
  change(payload: T): void {
    if (this.disposed) return
    this.pending = payload
    this.announce({ state: 'saving' })
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.write()
    }, this.hooks.delay ?? SAVE_DELAY)
  }

  /** Writes whatever is queued, now. Resolves once it is on disk (or failed). */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    await this.write()
  }

  /** The reader retried a failed save: the same text goes out again. */
  async retry(): Promise<void> {
    if (this.pending === null) return
    await this.write()
  }

  /** Nothing more will be written by this instance; a leave flushes first. */
  dispose(): void {
    this.disposed = true
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  /** Whether anything the reader typed is still only in memory. */
  get dirty(): boolean {
    return this.pending !== null || this.writing !== null
  }

  private async write(): Promise<void> {
    // A write in flight already carries the newest text it could see; waiting
    // for it and then checking again is cheaper than two writes per keystroke
    // burst and still writes the last one.
    while (this.writing) await this.writing.catch(() => undefined)
    const payload = this.pending
    if (payload === null) return
    this.pending = null
    this.announce({ state: 'saving' })
    const operation = this.hooks
      .save(payload)
      .then(() => {
        // The text is on disk, so any copy kept from an earlier failure is
        // older than what the file now holds.
        if (this.hooks.key) retainNothing(this.hooks.key)
      })
      .catch((error: unknown) => {
        // The manuscript goes back into the queue: a flush on the way out
        // retries it, and the head offers the retry button in the meantime.
        this.pending ??= payload
        const message = error instanceof Error ? error.message : String(error)
        // And it is kept where the queue cannot be lost: this instance is
        // disposed when the reader leaves the manuscript, and the words that
        // never reached the disk must outlive it.
        if (this.hooks.key) retainWrite(this.hooks.key, payload, this.hooks.save, message)
        this.announce({ state: 'failed', message })
        throw error
      })
    this.writing = operation
    try {
      await operation
    } catch {
      // Reported through `onState`; the caller sees the state, not a rejection.
    } finally {
      if (this.writing === operation) this.writing = null
    }
    if (this.pending === null) this.announce({ state: 'idle' })
  }
}

// ---------------------------------------------------------------------------
// The writer that is live on screen
// ---------------------------------------------------------------------------

/**
 * The one autosave the view currently mounts. The store cannot import the view,
 * and the view must not be the only thing that knows a save is pending: leaving
 * the view, hiding the window or quitting all ask here.
 */
let live: Autosave<unknown> | null = null

/** Registers the mounted writer; the returned function unregisters that one. */
export function bindAutosave<T>(writer: Autosave<T>): () => void {
  live = writer as Autosave<unknown>
  return () => {
    if (live === writer) live = null
  }
}

// ---------------------------------------------------------------------------
// Writes that outlived their writer
// ---------------------------------------------------------------------------

/**
 * One text that never reached the disk, with the call that would write it.
 *
 * `save` is the writer's own closure, so the manuscript's project and folder
 * travel with the text: retrying from here needs no view, no store and no
 * selection, which is exactly the state a leave has taken away.
 */
export interface RetainedWrite<T> {
  payload: T
  save(payload: T): Promise<void>
  /** Why the last attempt failed, for the head's 保存失败 line. */
  message: string
}

/**
 * Unsaved text by manuscript id, for as long as the window is open.
 *
 * Deliberately module state rather than a store field: it holds a promise-backed
 * write and the text it carries, and it has to be reachable from `flushAutosave`
 * at a moment when no component and no writer for that manuscript exists any
 * more.
 */
const retained = new Map<string, RetainedWrite<unknown>>()

function retainWrite<T>(
  key: string,
  payload: T,
  save: (payload: T) => Promise<void>,
  message: string
): void {
  // The newest attempt replaces the older one: the reader's later text is the
  // one worth keeping, and the queue already dropped the older payload.
  retained.set(key, { payload, save, message } as RetainedWrite<unknown>)
}

function retainNothing(key: string): void {
  retained.delete(key)
}

/**
 * The text this manuscript holds that is not on disk, if any.
 *
 * The view asks on open: the file on disk is older than what the reader typed,
 * so the page has to be built from this, and the write retried.
 */
export function retainedDraft<T>(key: string): RetainedWrite<T> | null {
  const held = retained.get(key)
  return held ? (held as RetainedWrite<T>) : null
}

/**
 * Writes what a leave kept, once. One manuscript, or all of them when the
 * window is closing. Answers whether everything landed; a failure leaves the
 * text where it is, so the next attempt (a retry, the next open, the next quit)
 * still has it.
 */
export async function flushRetained(key?: string): Promise<boolean> {
  const keys = key === undefined ? [...retained.keys()] : [key]
  let complete = true
  for (const name of keys) {
    const held = retained.get(name)
    if (!held) continue
    try {
      await held.save(held.payload)
      // Only if nothing newer was kept while this write was in flight.
      if (retained.get(name) === held) retained.delete(name)
    } catch (error) {
      complete = false
      const message = error instanceof Error ? error.message : String(error)
      retained.set(name, { ...held, message })
    }
  }
  return complete
}

/** Writes whatever the editor has queued, and whatever a leave kept. */
export async function flushAutosave(): Promise<void> {
  await live?.flush()
  await flushRetained()
}

/** Whether the screen holds text that is not on disk yet. */
export function autosaveDirty(): boolean {
  return live?.dirty ?? false
}
