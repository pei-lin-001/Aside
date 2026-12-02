/**
 * 改写 and 问 on a manuscript selection.
 *
 * The layer a reader meets after selecting text on the page: two chips under the
 * words — 改写 asks the model for a new version of the passage as suggestions,
 * 问 quotes it into the conversation. It is one component rather than a piece of
 * `ManuscriptView` because everything here is about a *selection that can move*:
 * the chips follow the words while the model thinks, and every state of the
 * request is drawn where the passage is, not in a dialog elsewhere.
 *
 * The editor stays the only writer of the document. This layer sends text out,
 * parses what comes back, plans the change and hands the steps to
 * `editor.land()`, which writes suggestions — never replacements.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createAnchor, resolveAnchor, type TextAnchor } from '../../../shared/writing/anchor/index'
import { manuscriptContext } from '../../../shared/writing/context/index'
import {
  parseModelFragment,
  planRewrite,
  type SuggestionStep
} from '../../../shared/writing/rewrite/index'
import { describeError } from '../../../shared/errors'
import type { Provider } from '../../../shared/types'
import { Icon } from '../icons/Icon'
import { PickChip } from '../PickChip'
import { Presence } from '../Presence'
import { Spinner } from '../Spinner'
import { resolvePreset } from '../presets'
import { releasePick, watchSelection, type PickedPassage } from '../selection'
import { selectionMarkdown } from '../selectionMarkdown'
import { useChat } from '../store'
import { escapeTaken } from '../transient'
import type { WritingEditor } from './editor/api'
import { planRange } from './rewriteLanding'

/** The selection the chips hang off, in document positions. */
interface Pick {
  from: number
  to: number
  text: string
  /** The chip's anchor, held while it is shown; `right` is the selection's own edge. */
  at: { x: number; y: number; right: number; top: number }
}

/** One rewrite, from the press to its suggestions (or its failure). */
interface Run {
  requestId: string
  anchor: TextAnchor
  /** The passage as it was when the request started, for the retry. */
  text: string
  instruction: string
  phase: 'running' | 'failed' | 'done'
  /** A state, an error or a count; drawn at the passage. */
  message: string
  /** Where the passage is now; null once the words it named are gone. */
  at: { x: number; y: number; right: number; top: number } | null
}

/** 润色 / 精简 / 译成英文 / 译成中文: the four the reader is most likely to want. */
const PRESETS: Array<{ label: string; instruction: string }> = [
  { label: '润色', instruction: '润色：改顺、改准，保留原意和全部信息。' },
  { label: '精简', instruction: '精简：删掉冗余和套话，句子更短，信息一条不丢。' },
  { label: '译成英文', instruction: '译成英文：学术书面英语，引用、公式等标记原样保留。' },
  { label: '译成中文', instruction: '译成中文：学术书面中文，引用、公式等标记原样保留。' }
]

/**
 * Where a chip hangs, inside the window.
 *
 * The action chips go under the passage, where the reader's eye lands after
 * selecting. A status chip goes *above* it instead: it stays while the reader
 * reads on, and words already read are a better thing to cover than the sentence
 * being read next.
 */
function chipAt(
  box: { top: number; bottom: number; right: number } | null,
  where: 'below' | 'above' = 'below'
): { x: number; y: number; right: number; top: number } | null {
  if (!box) return null
  return {
    x: Math.max(16, Math.min(box.right, window.innerWidth - 120)),
    right: box.right,
    top: box.top,
    y:
      where === 'above'
        ? Math.max(8, box.top - 34)
        : Math.min(box.bottom + 6, window.innerHeight - 44)
  }
}

export function ManuscriptActions({
  mount,
  editor,
  projectId,
  folder,
  revision
}: {
  /** The editor's own element: the layer watches selections inside it. */
  mount: HTMLElement | null
  /** The current editor; null while the manuscript is being read or rebuilt. */
  editor: WritingEditor | null
  projectId: string
  folder: string
  /** Bumped on every editor change, so a running rewrite follows the words. */
  revision: number
}) {
  const quoteDoc = useChat((s) => s.quoteDoc)
  const notifyError = useChat((s) => s.notifyError)
  const session = useChat((s) => s.session)
  const settings = useChat((s) => s.settings)
  const [pick, setPick] = useState<Pick | null>(null)
  /** Held while the chip leaves, so its exit starts where it was. */
  const [pickAt, setPickAt] = useState<{ x: number; y: number; right: number; top: number } | null>(
    null
  )
  const [asking, setAsking] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [run, setRun] = useState<Run | null>(null)
  const runRef = useRef<Run | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  /** The row's own width, measured: its left edge is chosen to keep it inside. */
  const [barWidth, setBarWidth] = useState(0)
  /**
   * True while a surface of this layer owns the selection: the request row has
   * the keyboard and ProseMirror has let go of it, so the browser's selection is
   * collapsed even though the reader's passage is still the one the row is
   * about. The watcher must not read that collapse as "nothing selected".
   */
  const holding = useRef(false)
  holding.current = asking || run?.phase === 'running'

  const remember = useCallback((next: Run | null) => {
    runRef.current = next
    setRun(next)
  }, [])

  // One document-level watcher for every pane; this registers the page.
  useEffect(() => {
    if (!mount || !editor) return
    return watchSelection(mount, (picked: PickedPassage | null) => {
      if (holding.current) return
      if (!picked) {
        setPick(null)
        return
      }
      // The reader moved to another passage: a count or a failure about the old
      // one has done its job and must not hang over the new words.
      if (runRef.current && runRef.current.phase !== 'running') remember(null)
      const selection = editor.selection()
      const at = selection ? chipAt(editor.boxOf(selection.from, selection.to)) : null
      if (!selection || !selection.text.trim() || !at) {
        setPick(null)
        return
      }
      setPick({ from: selection.from, to: selection.to, text: selection.text, at })
      setPickAt(at)
      // A new selection is not the one the last request was about.
      setAsking(false)
    })
  }, [mount, editor])

  // A running rewrite follows the passage: the reader keeps typing while the
  // model thinks, and the chip must stay on the words it is about (or leave,
  // when those words are gone — the failure is reported when the answer lands).
  useEffect(() => {
    const current = runRef.current
    if (!editor || current?.phase !== 'running') return
    const found = resolveAnchor(editor.getManuscript().doc, current.anchor)
    const at = found ? chipAt(editor.boxOf(found.from, found.to), 'above') : null
    if (!at) return
    remember({ ...current, at })
    // `revision` is the dependency: it changes exactly when the document does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, editor, remember])

  // The row is wider than a chip, so its x is decided from its measured width:
  // centred under the passage, never past either edge of the window.
  useLayoutEffect(() => {
    if (!asking) return
    setBarWidth(barRef.current?.offsetWidth ?? 0)
  }, [asking])

  // The row grows left from the passage's right edge: it stays on the sheet the
  // reader is writing on, instead of running off it towards the conversation.
  const barLeft = ((): number => {
    const edge = pickAt?.right ?? pickAt?.x ?? 0
    if (!barWidth) return Math.max(16, edge - 460)
    return Math.max(16, Math.min(edge - barWidth, window.innerWidth - barWidth - 16))
  })()

  // A count is read once. It leaves by itself, so 处建议 never becomes furniture
  // over the text; a failure stays, because it is the only place 重试 exists.
  useEffect(() => {
    if (run?.phase !== 'done') return
    const timer = window.setTimeout(() => remember(null), 4000)
    return () => window.clearTimeout(timer)
  }, [run, remember])

  const cancel = useCallback(() => {
    const current = runRef.current
    if (!current || current.phase !== 'running') return
    window.api.writing.cancelRewrite(current.requestId)
    remember(null)
  }, [remember])

  // A press outside the request row closes it. Not `onBlur`: pressing a preset
  // moves focus to that button, and a blur-driven close would unmount the row
  // under the pointer before the click landed.
  useEffect(() => {
    if (!asking) return
    const onDown = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Element && target.closest('.rewrite-bar')) return
      setAsking(false)
      setInstruction('')
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [asking])

  // Leaving the page — a switch, a close — cancels: the answer belongs to a
  // passage nobody is looking at anymore.
  useEffect(() => () => cancel(), [cancel])

  // Escape backs out of whatever is open, unless something above already took
  // the key.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (escapeTaken()) return
      const current = runRef.current
      if (current?.phase === 'running') {
        event.preventDefault()
        cancel()
        return
      }
      if (current?.phase === 'failed') {
        event.preventDefault()
        remember(null)
        return
      }
      if (current?.phase === 'done') {
        event.preventDefault()
        remember(null)
        return
      }
      if (asking) {
        event.preventDefault()
        // The row closes and the chips come back: the selection is still there.
        setAsking(false)
        setInstruction('')
        return
      }
      if (pick) {
        event.preventDefault()
        releasePick()
        setPick(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [asking, cancel, pick, remember])

  /** The passage as markdown, read from the live DOM range. */
  function pickMarkdown(): string {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || !selection.rangeCount) return ''
    return selectionMarkdown(selection.getRangeAt(0))
  }

  const ask = (chosen: Pick): void => {
    if (!editor) return
    const held = editor.getManuscript()
    const anchor = createAnchor(held.doc, chosen.from, chosen.to)
    // The passage as the reader sees it: a formula stays `$…$`, a markdown block
    // keeps its shape, which is what the answer should talk about.
    const text = pickMarkdown().trim() || chosen.text
    releasePick()
    setPick(null)
    window.getSelection()?.removeAllRanges()
    if (!text) return
    quoteDoc({ kind: 'manuscript', projectId, folder }, { kind: 'manuscriptText', anchor }, text)
  }

  /**
   * Sends one rewrite. Every way in — a preset, the input, 重试 — passes through
   * here, so the rules (one at a time, the conversation's own provider) live in
   * one place.
   */
  const rewrite = async (chosen: {
    anchor: TextAnchor
    text: string
    instruction: string
    /** Where the passage was, so a failure before the request still shows. */
    at?: { x: number; y: number; right: number; top: number } | null
  }): Promise<void> => {
    if (!editor) return
    if (runRef.current?.phase === 'running') return
    if (!session || !settings) return
    const preset = resolvePreset(session, settings, session.mainThreadId)
    const provider: Provider | undefined =
      preset && settings.providers.find((item) => item.id === preset.providerId)
    if (!preset || !provider) {
      notifyError(new Error('先在设置里选一个模型'), { what: '改写' })
      return
    }
    const held = editor.getManuscript()
    const found = resolveAnchor(held.doc, chosen.anchor)
    if (!found) {
      remember({
        requestId: `rewrite:${Date.now()}`,
        anchor: chosen.anchor,
        text: chosen.text,
        instruction: chosen.instruction,
        phase: 'failed',
        message: '原文已改动',
        at: chosen.at ?? null
      })
      return
    }
    const requestId = `rewrite:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const at = chipAt(editor.boxOf(found.from, found.to), 'above')
    remember({
      requestId,
      anchor: chosen.anchor,
      text: chosen.text,
      instruction: chosen.instruction,
      phase: 'running',
      message: '改写中',
      at
    })
    setAsking(false)
    setInstruction('')
    let reply: Awaited<ReturnType<typeof window.api.writing.rewrite>>
    try {
      // The chapter around the passage travels with it: a sentence rewritten
      // without its neighbours cannot know what 「这个方法」 refers to.
      const context = manuscriptContext(held.doc, held.references, { from: found.from, to: found.to })
      reply = await window.api.writing.rewrite({
        requestId,
        provider,
        model: preset.model,
        context: context.markdown,
        instruction: chosen.instruction
      })
    } catch (error) {
      const current = runRef.current
      if (!current || current.requestId !== requestId) return
      // One short Chinese line: what happened, not Electron's wrapper around it.
      remember({
        ...current,
        phase: 'failed',
        message: describeError(error, { what: '改写' }).text
      })
      return
    }
    if (!runRef.current || runRef.current.requestId !== requestId) return
    if (reply.status === 'canceled') {
      remember(null)
      return
    }
    landRun(requestId, reply.text)
  }

  /** The reply, planned against the page as it is *now*, becomes suggestions. */
  function landRun(requestId: string, reply: string): void {
    const current = runRef.current
    if (!current || !editor) return
    const held = editor.getManuscript()
    const found = resolveAnchor(held.doc, current.anchor)
    // An approximate match is not the passage the model was shown: editing it
    // would replace words the reader did not select.
    if (!found || !found.exact) {
      // The chip stays where the passage was: a failure with no anchor must
      // still be readable, and the reader knows which words it was about.
      remember({ ...current, phase: 'failed', message: '原文已改动', at: current.at ?? null })
      return
    }
    const parsed = parseModelFragment(reply, { doc: held.doc, references: held.references })
    // `planRange` decides whether the reply rewrote the passage or the paragraph
    // it sits in; planning the wrong one would double the sentence on accept.
    const range = planRange(held.doc, found, parsed.blocks)
    const steps: SuggestionStep[] = planRewrite(held.doc, range, parsed.blocks)
    if (!steps.length) {
      remember({ ...current, phase: 'done', message: '没有要改的地方', at: current.at })
      return
    }
    const count = editor.land(steps)
    const left = parsed.warnings.length
    remember({
      ...current,
      phase: 'done',
      message: left ? `${count} 处建议 · ${left} 处保留原文` : `${count} 处建议`,
      at: chipAt(editor.boxOf(found.from, found.to), 'above')
    })
  }

  const start = (chosenInstruction: string): void => {
    if (!pick || !editor) return
    const chosen = pick
    const anchor = createAnchor(editor.getManuscript().doc, chosen.from, chosen.to)
    setPick(null)
    void rewrite({ anchor, text: chosen.text, instruction: chosenInstruction, at: chosen.at })
  }

  return (
    <>
      {createPortal(
        <PickChip open={Boolean(pick) && !asking && !run} at={pickAt}>
          <div className="pick-acts">
            <button
              type="button"
              className="fork-pick quote-pick"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setAsking(true)
                // The row is the next surface; the chips step aside for it.
                requestAnimationFrame(() => inputRef.current?.focus())
              }}
            >
              改写
            </button>
            <button
              type="button"
              className="fork-pick"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick && ask(pick)}
            >
              <Icon name="quote" size="sm" /> 问
            </button>
          </div>
        </PickChip>,
        document.body
      )}

      {createPortal(
        <Presence
          open={asking}
          kind="pop"
          ref={barRef}
          className="rewrite-bar"
          initial
          // Above the passage, not below it: the row is the surface the reader
          // types in, and the lines under a selection are the ones still to read.
          style={{ left: barLeft, top: Math.max(8, (pickAt?.top ?? 0) - 46) }}
        >
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="rewrite-preset"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => start(preset.instruction)}
            >
              {preset.label}
            </button>
          ))}
          <input
            ref={inputRef}
            className="rewrite-input"
            value={instruction}
            placeholder="改写要求"
            aria-label="改写要求"
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              const text = instruction.trim()
              if (text) start(text)
            }}
          />
        </Presence>,
        document.body
      )}

      {createPortal(
        <PickChip open={Boolean(run) && (run?.phase !== 'failed' || Boolean(run.at))} at={run?.at ?? pickAt}>
          {/* Grown left from the passage's right edge: a message and its 重试
              must not run off the sheet towards the conversation. */}
          <div className="rewrite-status-row">
            {run?.phase === 'running' ? (
              <button type="button" className="fork-pick rewrite-run" onClick={cancel}>
                <Spinner label="改写中" /> 改写中
              </button>
            ) : run?.phase === 'failed' ? (
              <>
                <span className="rewrite-state is-failed">{run.message}</span>
                <button
                  type="button"
                  className="fork-pick quote-pick"
                  onClick={() => {
                    if (!editor) return
                    remember(null)
                    void rewrite({
                      anchor: run.anchor,
                      text: run.text,
                      instruction: run.instruction,
                      at: run.at
                    })
                  }}
                >
                  重试
                </button>
              </>
            ) : run ? (
              <button type="button" className="rewrite-state" onClick={() => remember(null)}>
                {run.message}
              </button>
            ) : null}
          </div>
        </PickChip>,
        document.body
      )}
    </>
  )
}
