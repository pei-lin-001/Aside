import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type DragEvent,
  type SetStateAction
} from 'react'
import { quotePath, quotePlace } from '../../shared/messageQuotes'
import type { AttachmentRef, Provider } from '../../shared/types'
import { attachmentBlocked, attachmentGate, attachmentRefusal } from '../../shared/attachments'
import {
  AttachmentChip,
  AttachmentReading,
  AttachmentThumb,
  AttachmentViewer,
  type PendingAttachment,
  openAttachment
} from './attachmentView'
import {
  clearDraft,
  clearQuotes,
  draftKey,
  messageQuotes,
  readDraft,
  readQuotes,
  removeQuote,
  restoreQuotes,
  subscribeQuotes,
  takeQuoteFocus,
  writeDraft
} from './composerDraft'
import { AnimatePresence } from 'motion/react'
import { EmptyLine } from './EmptyLine'
import { beginSendFlight } from './sendFlight'
import { Icon } from './icons/Icon'
import { Row } from './Row'
import { PresenceList } from './PresenceList'
import { QuoteCard } from './QuoteCard'
import { Select } from './Select'
import { StatsLine } from './StatsLine'
import { SwapIcon } from './SwapIcon'
import { ThinkSelect } from './ThinkSelect'
import { choosePicks, type PicksFit } from './composerPicks'
import { permissionFor } from './permission'
import { PERMISSION_LABELS, PERMISSION_MODES } from '../../shared/permissions'
import { presetFor, usesMainPreset } from './presets'
import { activeRunForThread } from './streamRuns'
import { useChat } from './store'

interface Props {
  threadId: string
  voice: 'page' | 'margin'
  placeholder: string
  /** The column is still empty: the composer is the page, not its foot. */
  empty?: boolean
  attachments: PendingAttachment[]
  setAttachments: Dispatch<SetStateAction<PendingAttachment[]>>
  /** Dropped, pasted or picked files go through the pane's one intake. */
  onFiles: (files: File[]) => void
}

/** Only a real file drag opens the surface; selecting text must not. */
function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files')
}

export function Composer({
  threadId,
  voice,
  placeholder,
  empty = false,
  attachments,
  setAttachments,
  onFiles
}: Props) {
  // The composer needs one thread's preset row and the session's identity, not
  // the session: a streamed delta replaces it every frame.
  const sessionId = useChat((s) => s.session?.id)
  // One composer is one session and thread. The same instance may be handed a
  // different one (another conversation, a focused aside) without being
  // unmounted, so the key is also where the words are saved and loaded.
  const composerKey = draftKey(sessionId, threadId)
  const [text, setText] = useState(() => readDraft(composerKey))
  // The file passages attached to this draft. They live beside the words so a
  // view switch keeps both, and they are read through a subscription because a
  // selection in a file can add one while this composer is already mounted.
  const quotes = useSyncExternalStore(subscribeQuotes, () => readQuotes(composerKey))
  const [dropping, setDropping] = useState(false)
  const [viewing, setViewing] = useState<{ images: AttachmentRef[]; index: number } | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  // The foot's three chips give way from the least important end as the column
  // narrows (the branch pane is 330px whatever the window is). Measured, not
  // guessed: the row is laid out in each mode and the width that fits wins.
  const picks = useRef<HTMLDivElement>(null)
  const [picksFit, setPicksFit] = useState<PicksFit>('full')
  const fitRef = useRef<PicksFit>(picksFit)
  fitRef.current = picksFit
  const ownerRef = useRef('')
  // The text as of the last render: a refused send puts its words back only if
  // the reader has not typed something newer in the meantime.
  const textRef = useRef(text)
  textRef.current = text
  const send = useChat((s) => s.send)
  const stop = useChat((s) => s.stop)
  // This composer's own run: another conversation, or another column of this
  // one, may be generating without this box turning into a stop button.
  const streaming = useChat(
    (s) => activeRunForThread(s.runs, s.session?.id, threadId) !== undefined
  )
  const mainThreadId = useChat((s) => s.session?.mainThreadId)
  const thread = useChat((s) => s.session?.threads[threadId])
  ownerRef.current = composerKey
  const settings = useChat((s) => s.settings)
  // The conversation, for the one thing in this foot that belongs to it rather
  // than to the thread: its permission mode. Subscribed narrowly, so a streamed
  // delta does not re-render the picker.
  // The three fields the mode is read from, subscribed one by one so a streamed
  // delta (which replaces the session object) does not re-render this picker.
  const sessionPermission = useChat((s) => s.session?.permission)
  const sessionProjectId = useChat((s) => s.session?.projectId)
  const mainThreadPermission = useChat(
    (s) => s.session?.threads[s.session.mainThreadId]?.permission
  )
  const threadPermission = useChat((s) => s.session?.threads[threadId]?.permission)
  const defaultPermission = useChat((s) => s.settings?.preferences?.permission)
  const hasSession = useChat((s) => Boolean(s.session))
  const setPermission = useChat((s) => s.setPermission)
  const setPreset = useChat((s) => s.setPreset)
  const setThinking = useChat((s) => s.setThinking)
  const ensureModelMeta = useChat((s) => s.ensureModelMeta)
  const openSettings = useChat((s) => s.setSettingsOpen)
  const notify = useChat((s) => s.notify)

  const preset =
    settings && mainThreadId
      ? presetFor(thread, usesMainPreset(threadId, mainThreadId), settings)
      : undefined
  const thinking = thread?.thinking ?? preset?.thinking ?? ''
  // A conversation without a project has no tools, so it has no mode to pick.
  const permission = permissionFor({
    source: hasSession
      ? {
          ...(sessionPermission ? { session: sessionPermission } : {}),
          ...(mainThreadPermission ? { main: mainThreadPermission } : {}),
          ...(threadPermission ? { thread: threadPermission } : {})
        }
      : null,
    settings: defaultPermission ? { preferences: { permission: defaultPermission } } : null
  })
  const showPermission = Boolean(sessionProjectId)
  // Measured, not guessed from the window: lay the row out in each mode and read
  // its own width. `choosePicks` keeps the current mode unless a better one fits
  // with slack, so dragging a column does not make the words flicker.
  useEffect(() => {
    const el = picks.current
    if (!el) return
    let frame = 0
    const measure = () => {
      const available = el.clientWidth
      if (!available) return
      const widthAt = (mode: PicksFit) => {
        el.dataset.picks = mode
        return el.scrollWidth
      }
      const full = widthAt('full')
      const permission = widthAt('permission')
      const icons = widthAt('icons')
      // Put the live mode back before React renders again; the reads above are
      // all synchronous, so nothing is painted in between.
      el.dataset.picks = fitRef.current
      const next = choosePicks({
        available,
        full,
        permission,
        icons,
        current: fitRef.current
      })
      if (next !== fitRef.current) setPicksFit(next)
    }
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(el)
    measure()
    return () => {
      observer.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [settings?.presets, permission, thinking, showPermission])
  const provider: Provider | undefined = settings?.providers.find(
    (item) => item.id === preset?.providerId
  )
  // null means the endpoint said nothing; undefined means the answer is still
  // in flight. Both are "unknown", which lets the server decide.
  const meta = useChat((s) =>
    preset ? s.modelMeta[`${preset.providerId}:${preset.model}`] : undefined
  )
  const gate = preset && provider ? attachmentGate(provider, preset.model, meta?.vision) : undefined
  const refs = attachments.flatMap((item) => (item.ref ? [item.ref] : []))
  // A file still being read is not on disk yet: it is visible in the tray but
  // cannot be sent, and the Send disc waits for it.
  const reading = attachments.length > refs.length
  const images = refs.filter((ref) => ref.kind === 'image')
  const blocked = new Set(
    gate ? refs.filter((ref) => attachmentBlocked(ref, gate)).map((ref) => ref.id) : []
  )

  // What the model can take is only known after asking; the catalog answers at
  // once, Ollama and a custom endpoint after a short request.
  useEffect(() => {
    if (!preset || !attachments.length) return
    void ensureModelMeta(preset.providerId, preset.model)
  }, [preset?.providerId, preset?.model, attachments.length, ensureModelMeta])

  // The words belong to the composer, not to the instance: switching thread
  // (a focused aside, another conversation) shows that composer's draft, and
  // the one left behind keeps its own.
  useEffect(() => {
    setText(readDraft(composerKey))
  }, [composerKey])

  // A quote added from a file opens the conversation layer first; once that
  // composer is on screen, this is the moment it takes the keyboard.
  useEffect(() => {
    if (!takeQuoteFocus(composerKey)) return
    area.current?.focus()
  }, [composerKey, quotes])

  // A viewer belongs to the thread that opened it.
  useEffect(() => {
    setViewing(null)
  }, [threadId, sessionId])

  // Switching the preset with a file in the tray must say so right away, not
  // only when Send is pressed. The gate key includes what is known about
  // vision, so the notice lands when the answer arrives, not before it; the
  // same sentence is never shown twice for one tray.
  const gateKey = gate
    ? [
        preset?.id ?? '',
        preset?.providerId ?? '',
        preset?.model ?? '',
        gate.kind,
        gate.catalogId ?? '',
        typeof gate.vision === 'boolean' ? gate.vision : 'unknown'
      ].join(':')
    : ''
  const refsKey = refs.map((ref) => ref.id).join(',')
  const lastRefusal = useRef<string | null>(null)
  useEffect(() => {
    const refusal = gate && attachments.length ? attachmentRefusal(refs, gate) : undefined
    const previous = lastRefusal.current
    if (!refusal) {
      // The cause is gone (a file removed, a model that can see now): take the
      // sentence back, unless something newer has taken the notice line.
      if (previous && useChat.getState().notice?.text === previous)
        useChat.setState({ notice: null })
      lastRefusal.current = null
      return
    }
    if (refusal !== previous) notify(refusal, { kind: 'error' })
    lastRefusal.current = refusal
    // `refsKey`/`gateKey` are the stable forms of the arrays and the gate.
  }, [refsKey, gateKey])

  const grow = () => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }

  // The box is as tall as what it holds: a keystroke, a restored draft and the
  // empty box after a send all go through here instead of each caller resizing.
  useLayoutEffect(() => {
    grow()
  }, [text])

  const remove = (key: string) =>
    setAttachments((current) => current.filter((item) => item.key !== key))

  const openImage = (image: AttachmentRef) => {
    const index = images.findIndex((ref) => ref.id === image.id)
    setViewing({ images, index: Math.max(0, index) })
  }

  const pick = async () => {
    const owner = ownerRef.current
    try {
      const picked = await window.api.pickAttachments()
      if (!picked.length || ownerRef.current !== owner) return
      onFiles(
        picked.map(
          (file) =>
            new File([new Uint8Array(file.bytes)], file.name, {
              type: file.mime || 'application/octet-stream'
            })
        )
      )
    } catch (error) {
      if (ownerRef.current === owner) useChat.getState().notifyError(error, { what: '选择附件' })
    }
  }

  const submit = () => {
    // Pending attachments cannot be sent yet (their bytes are not read), while
    // a tray of quotes alone is a question the model can answer.
    if (streaming || reading || (!text.trim() && !refs.length && !quotes.length)) return
    // The refusal is checked here, not by disabling the button: the reader
    // should be told what to change, not left with a dead disc.
    const refusal = gate ? attachmentRefusal(refs, gate) : undefined
    if (refusal) {
      notify(refusal, { kind: 'error' })
      return
    }
    // The draft is cleared now, not when the answer finishes: `send` resolves
    // only at the end of the stream, and clearing then would wipe whatever the
    // reader typed while watching it arrive. The composer's own memory goes with
    // it, so coming back to this thread does not bring the sent question up.
    const draft = text
    const draftAttachments = attachments
    const draftQuotes = [...quotes]
    const owner = ownerRef.current
    // The page is about to replace this box with the thread: remember where the
    // words were, so the question can be seen leaving them for its own bubble.
    // Only the first question of an empty conversation flies; every later one
    // is already a page apart from where it was typed.
    if (empty && draft.trim() && area.current) {
      beginSendFlight(threadId, area.current.getBoundingClientRect())
    }
    setText('')
    clearDraft(owner)
    clearQuotes(owner)
    setAttachments([])
    void send(threadId, draft, refs, messageQuotes(draftQuotes)).then((sent) => {
      // Refused (no preset, model without vision, deleted provider): put the
      // words, the files and the passages back, unless the reader has moved to
      // another conversation or thread, or newer ones have taken their place.
      if (sent || ownerRef.current !== owner) return
      if (!textRef.current) {
        setText(draft)
        writeDraft(owner, draft)
      }
      setAttachments((current) => (current.length ? current : draftAttachments))
      restoreQuotes(owner, draftQuotes)
    })
  }

  return (
    <div className={`composer composer-${voice}${empty ? ' is-empty' : ''}`}>
      <div
        className={`composer-box ${dropping ? 'is-dropping' : ''}`}
        onDragOver={(event) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          setDropping(true)
        }}
        onDragLeave={(event) => {
          const related = event.relatedTarget
          if (related instanceof Node && event.currentTarget.contains(related)) return
          setDropping(false)
        }}
        onDrop={(event) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          event.stopPropagation()
          setDropping(false)
          onFiles(Array.from(event.dataTransfer.files))
        }}
      >
        {/* A sentence above the box while there is nothing on the page yet.
            It is the box's own decoration: the reader's typing neither pauses
            nor restarts it, and it leaves only when the conversation does.
            Keyed by the composer: another conversation is another line, with
            its own random start and no timer left running from this one. */}
        <EmptyLine key={composerKey} active={empty} />
        {/* A passage added is a row added: it opens its height and pushes the
            words down; removing it gives that height back. */}
        <AnimatePresence initial={false}>
          {quotes.length > 0 && (
            <Row key="quotes" className="quote-tray">
              <PresenceList>
                {quotes.map((quote) => (
                  <Row key={quote.id} className="quote-slot">
                    <QuoteCard
                      text={quote.text}
                      path={quotePath(quote.doc)}
                      place={quotePlace(quote.locator)}
                      scope={`${composerKey}-${quote.id}`}
                      voice="composer"
                      onRemove={() => removeQuote(composerKey, quote.id)}
                    />
                  </Row>
                ))}
              </PresenceList>
            </Row>
          )}
        </AnimatePresence>
        {/* Each item opens along its own width and closes again: the tray is a
            row, so a chip leaving gives its space back instead of the next one
            jumping into it. The list itself closes the same way. */}
        <AnimatePresence initial={false}>
          {attachments.length > 0 && (
            <Row key="tray" className="attach-tray" axis="y">
              <PresenceList>
                {attachments.map((item) => {
                  const ref = item.ref
                  return (
                    <Row key={item.key} className="attach-slot" axis="x">
                      {!ref ? (
                        <AttachmentReading item={item} onRemove={() => remove(item.key)} />
                      ) : ref.kind === 'image' ? (
                        <AttachmentThumb
                          image={ref}
                          preview={item.preview}
                          muted={blocked.has(ref.id)}
                          onRemove={() => remove(item.key)}
                          onOpen={() => openImage(ref)}
                        />
                      ) : (
                        <AttachmentChip
                          file={ref}
                          muted={blocked.has(ref.id)}
                          onRemove={() => remove(item.key)}
                          onOpen={() => openAttachment(ref)}
                        />
                      )}
                    </Row>
                  )
                })}
              </PresenceList>
            </Row>
          )}
        </AnimatePresence>
        <textarea
          ref={area}
          className="composer-input"
          rows={1}
          value={text}
          placeholder={placeholder}
          onChange={(event) => {
            setText(event.target.value)
            writeDraft(composerKey, event.target.value)
          }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData?.files ?? [])
            if (!files.length) return
            event.preventDefault()
            onFiles(files)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit()
            }
          }}
        />
        <div className="composer-foot">
          <div className="composer-left">
            <button
              type="button"
              className="attach-button"
              onClick={() => void pick()}
              aria-label="添加附件"
              data-name="添加附件"
            >
              <Icon name="attach" />
            </button>
            {settings && settings.presets.length > 0 ? (
              <div className="composer-picks" ref={picks} data-picks={picksFit}>
                <Select
                  variant="quiet"
                  className="picks-preset"
                  ariaLabel="这次回答使用哪个模型"
                  value={preset?.id ?? ''}
                  options={settings.presets.map((item) => ({
                    value: item.id,
                    // The trigger stays one word wide; the model is told apart in
                    // the open menu, where there is room for it.
                    label: item.name || item.model,
                    ...(item.model ? { hint: item.model } : {})
                  }))}
                  onChange={(id) => setPreset(threadId, id)}
                />
                <ThinkSelect
                  variant="quiet"
                  className="picks-thinking"
                  icon={<Icon name="think" size="sm" />}
                  title={`思考强度：${thinking || '默认'}`}
                  ariaLabel="思考强度"
                  hideWhenUnavailable
                  providerId={preset?.providerId ?? ''}
                  model={preset?.model ?? ''}
                  value={thinking}
                  onChange={(level) => setThinking(threadId, level)}
                />
                {showPermission && (
                  // The same quiet chip as the model and the thinking level: a
                  // label with the current choice, not a panel of switches.
                  <Select
                    variant="quiet"
                    className="picks-permission"
                    icon={<Icon name="shield" size="sm" />}
                    title={`权限模式：${PERMISSION_LABELS[permission]}`}
                    ariaLabel="权限模式"
                    value={permission}
                    options={PERMISSION_MODES.map((mode) => ({
                      value: mode,
                      label: PERMISSION_LABELS[mode]
                    }))}
                    onChange={(mode) => setPermission(mode as typeof permission)}
                  />
                )}
              </div>
            ) : (
              <button type="button" className="ghost" onClick={() => openSettings(true)}>
                配置模型
              </button>
            )}
          </div>
          {/* One disc, two states: the glyph crosses over and the colour
              follows, so a run starting looks like the same button changing
              rather than one button replacing another. */}
          <button
            type="button"
            className={`send${streaming ? ' send-stop' : ''}`}
            onClick={streaming ? () => stop(threadId) : submit}
            disabled={!streaming && (reading || (!text.trim() && !refs.length && !quotes.length))}
            aria-label={streaming ? '停止生成' : '发送'}
            data-name={streaming ? '停止生成' : '发送'}
          >
            <SwapIcon from="send" to="stop" swapped={streaming} />
          </button>
        </div>
      </div>
      <StatsLine threadId={threadId} />
      {viewing && (
        <AttachmentViewer
          images={viewing.images}
          start={viewing.index}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  )
}
