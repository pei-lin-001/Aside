import {
  createContext,
  isValidElement,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type ReactNode
} from 'react'
import Markdown, { type Components } from 'react-markdown'
import katex from 'katex'
import { codeToHtml } from 'shiki'
import { WidgetFigure } from './Figure'
import { Icon } from './icons/Icon'
import { advanceSplit, emptySplit, hasDefinitions, type SplitState } from './markdownBlocks'
import { REMARK_PLUGINS, rehypePlugins } from './markdownPlugins'
import { katexTrust, mathSource, normalizeMath, renderMath } from './mathRender'
import { useProjectPaths } from './projectPaths'
import { openNoteHref } from './noteLinks'
import { prefersReducedMotion } from './motion.ts'
import { copySelection } from './selectionMarkdown'
import { useChat } from './store'

/**
 * Copying rendered prose: the selection is written back as markdown, so a
 * formula, a fence or a table arrives readable instead of as the DOM's own
 * duplication. A nested prose (a message's process fold) lets its own handler
 * do the work; the outer one then sees the event already handled.
 */
function onCopy(event: ClipboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented) return
  copySelection(event, event.currentTarget)
}

const LANGS: Record<string, string> = { tsx: 'tsx', jsx: 'jsx', sh: 'bash', zsh: 'bash', py: 'python' }

/** Models fence formulas as often as they inline them; a fence is still a formula. */
const MATH_LANGS = new Set(['latex', 'tex', 'math', 'katex', 'amsmath'])

// The policy lives with the renderer; re-exported because this is where a rule
// about a formula is expected to be found.
export { katexTrust }

function MathBlock({ tex }: { tex: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(mathSource(tex), {
        displayMode: true,
        throwOnError: false,
        trust: katexTrust,
        strict: false
      })
    } catch {
      return null
    }
  }, [tex])
  // A formula that will not parse is more useful shown verbatim than dropped.
  if (!html) return <CodeBlock code={tex} lang="tex" live={false} />
  return <div className="prose-math" dangerouslySetInnerHTML={{ __html: html }} />
}

/** How often a growing block may be highlighted again while it streams. */
const LIVE_HIGHLIGHT_MS = 150
/** Past this size a block that is still arriving waits for the end: a whole
 *  re-highlight every 150 ms would cost more than the colour is worth. */
const LIVE_HIGHLIGHT_MAX = 6000

function CodeBlock({
  code,
  lang,
  live,
  dataSrc,
  dataAside
}: {
  code: string
  lang: string
  live?: boolean
  /** Set only for a document: the fence body's offsets in the file. */
  dataSrc?: string
  /** Set only for a document: the asides covering this fence. */
  dataAside?: string
}) {
  const [html, setHtml] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [near, setNear] = useState(false)
  const figure = useRef<HTMLElement>(null)
  // One reading preference for every code surface: the answer's blocks and the
  // file view's sheet both read it (SourceCode takes the same flag).
  const wrap = useChat((s) => s.settings?.preferences?.codeWrap === true)
  const settings = useChat((s) => s.settings)
  const update = useChat((s) => s.updateSettings)
  // Whether the block is scrolled to the end of its longest line. The fade at the
  // right edge is only honest while there is more to the right of the cut.
  const [atEnd, setAtEnd] = useState(true)
  const measureEnd = useCallback(() => {
    const element = figure.current?.querySelector<HTMLElement>('.code-body')
    if (!element) return
    const rest = element.scrollWidth - element.scrollLeft - element.clientWidth
    setAtEnd(rest <= 1)
  }, [])

  // Highlighting is invisible until the block is looked at, and Shiki costs a
  // few milliseconds per block (152 ms for the first one, which loads the
  // engine): at open, a long conversation has hundreds of blocks and none of
  // them is being read. Wait until the block is within a screen of the pane's
  // viewport, then keep it: a highlighted block never goes back to plain. Copy
  // works from the plain `<pre>` in the meantime, and Shiki still loads a
  // language on demand when the highlight starts.
  //
  // A block inside a message that content-visibility has skipped has no box
  // while skipped, and Chromium does not report an intersection for a target
  // first observed there. The message's own state change is the cue to observe
  // the block again, once it has a real box.
  useEffect(() => {
    if (near) return
    const element = figure.current
    if (!element) return
    if (typeof IntersectionObserver !== 'function') {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setNear(true)
        observer.disconnect()
      },
      // The pane is the scroller: a rootMargin on the window would stop at the
      // pane's own clip and highlight only what is actually in view.
      { root: element.closest<HTMLElement>('.pane-scroll'), rootMargin: '100% 0px' }
    )
    const observe = () => {
      observer.unobserve(element)
      observer.observe(element)
    }
    observe()
    const message = element.closest<HTMLElement>('.msg')
    message?.addEventListener('contentvisibilityautostatechange', observe)
    return () => {
      observer.disconnect()
      message?.removeEventListener('contentvisibilityautostatechange', observe)
    }
  }, [near])

  // Which rendering of the block the reader sees. A block that has settled is
  // highlighted once and kept. One that is still arriving gets highlighted too:
  // a code block should look like a code block while the model is writing it,
  // not switch shape at the end. Shiki costs a few milliseconds and would run on
  // every frame, so a growing block is highlighted at most every 150 ms — the
  // plain text is underneath in between, at the same width, so it reads as the
  // block it will be.
  const [liveHtml, setLiveHtml] = useState<string | null>(null)
  const lastLive = useRef(0)
  const liveTimer = useRef<number | null>(null)
  // Every frame has newer text than the frame that scheduled the highlight, so
  // the timer reads the text it is about to colour rather than closing over an
  // old copy — and a run of frames must not keep resetting the timer, or a fast
  // stream would never be highlighted at all.
  const latest = useRef({ code, lang })
  latest.current = { code, lang }
  const liveSeq = useRef(0)
  useEffect(() => {
    if (!live || !near || code.length > LIVE_HIGHLIGHT_MAX) return
    const seq = ++liveSeq.current
    const render = () => {
      liveTimer.current = null
      lastLive.current = Date.now()
      const now = latest.current
      codeToHtml(now.code, {
        lang: LANGS[now.lang] ?? (now.lang || 'text'),
        themes: { light: 'github-light', dark: 'github-dark-default' },
        defaultColor: false
      })
        .then((value) => seq === liveSeq.current && setLiveHtml(value))
        .catch(() => seq === liveSeq.current && setLiveHtml(null))
    }
    if (liveTimer.current === null) {
      const wait = LIVE_HIGHLIGHT_MS - (Date.now() - lastLive.current)
      if (wait <= 0) render()
      else liveTimer.current = window.setTimeout(render, wait)
    }
  }, [code, lang, live, near])

  // The block went away (or settled): a highlight still scheduled is noise.
  useEffect(
    () => () => {
      liveSeq.current += 1
      if (liveTimer.current !== null) {
        window.clearTimeout(liveTimer.current)
        liveTimer.current = null
      }
    },
    []
  )

  useEffect(() => {
    if (live || !near) return
    let alive = true
    codeToHtml(code, {
      lang: LANGS[lang] ?? (lang || 'text'),
      // Both themes ship in the markup as CSS variables; styles.css picks one
      // from <html data-theme>. Shiki's own backgrounds are not used: the block
      // keeps the page's surface, so a theme flip can never paint a box.
      themes: { light: 'github-light', dark: 'github-dark-default' },
      defaultColor: false
    })
      .then((value) => alive && setHtml(value))
      .catch(() => alive && setHtml(null))
    return () => {
      alive = false
    }
  }, [code, lang, live, near])

  const copy = () => {
    void navigator.clipboard.writeText(code)
    setCopied(true)
    window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopied(false), 1400)
  }
  // The timer outlives a re-render and dies with the block.
  const copyTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  // Every new rendering of the text changes what is to the right of the edge;
  // the fade follows it. A block that fits has `rest <= 1` and no fade.
  useEffect(() => {
    measureEnd()
  }, [html, liveHtml, wrap, measureEnd])
  useEffect(() => {
    if (typeof ResizeObserver !== 'function') return
    const element = figure.current?.querySelector<HTMLElement>('.code-body')
    if (!element) return
    const observer = new ResizeObserver(measureEnd)
    observer.observe(element)
    return () => observer.disconnect()
  }, [html, liveHtml, wrap, measureEnd])

  return (
    <figure
      className="code"
      ref={figure}
      data-src={dataSrc}
      data-aside={dataAside}
      data-wrap={wrap ? 'true' : undefined}
      data-end={atEnd ? 'true' : undefined}
    >
      <figcaption className="code-bar">
        <span className="code-lang">{lang || 'text'}</span>
        <span className="code-bar-acts">
          <button
            className="code-wrap"
            onClick={() =>
              void update({
                preferences: { ...settings?.preferences, codeWrap: !wrap }
              })
            }
            type="button"
            aria-pressed={wrap}
            aria-label="换行"
            data-name="换行"
            title={wrap ? '取消换行' : '换行'}
          >
            <Icon name="wrap" size="sm" />
          </button>
          <button
            className="code-copy"
            onClick={copy}
            type="button"
            aria-label={copied ? '已复制' : '复制'}
            data-name={copied ? '已复制' : '复制'}
          >
            <Icon name={copied ? 'check' : 'copy'} size="sm" />
          </button>
        </span>
      </figcaption>
      {html || liveHtml ? (
        <div
          className="code-body"
          onScroll={measureEnd}
          dangerouslySetInnerHTML={{ __html: html ?? liveHtml ?? '' }}
        />
      ) : (
        <pre className="code-body" onScroll={measureEnd}>
          <code>{code}</code>
        </pre>
      )}
    </figure>
  )
}
// Shared by both component sets: only `pre` depends on `live`. If these differed
// too, the switch from live to settled at the end of a stream would remount
// every table and link, restarting any animation inside a figure.
const Table: Components['table'] = ({ children }) => (
  <div className="table-wrap">
    <table>{children}</table>
  </div>
)

// A scheme or a protocol-relative `//host` leaves the app; anything else is a
// path inside the reader's own project.
const ABSOLUTE = /^[a-z][a-z0-9+.-]*:/i

/**
 * A link in prose. Three destinations, decided by the address alone: a place in
 * this answer (`#id`), a page the system browser opens, and a path in the
 * project the conversation lives in.
 */
const Link: Components['a'] = ({ href, children, className }) => {
  const project = useProjectPaths()
  // `docPaths` marks what it made; every other anchor is a plain link, whatever
  // a model wrote around it.
  const path = typeof className === 'string' && className.split(/\s+/).includes('doc-path')
  return (
    <a
      href={href}
      className={path ? 'doc-path' : 'link'}
      onClick={(event) => {
        event.preventDefault()
        if (!href) return
        // A note's link back to an answer is the app's own address: the window
        // follows it, never the system browser, and never a navigation.
        if (openNoteHref(href)) return
        if (href.startsWith('#')) {
          // In-page: an anchor inside a figure points at an element of that
          // answer. Changing `location.hash` would fight the app's own state.
          const name = href.slice(1)
          const scope = event.currentTarget.closest('.prose') ?? document
          const hit =
            scope.querySelector(`[id="${name.replace(/["\\]/g, '\\$&')}"]`) ?? document.getElementById(name)
          hit?.scrollIntoView({
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            block: 'center'
          })
          return
        }
        if (!ABSOLUTE.test(href) && !href.startsWith('//')) {
          // The main process answers whether it is a file, a folder or gone;
          // without a project there is nothing a relative path could open.
          project?.open(href)
          return
        }
        // Main decides what leaves: the URL is not loaded here, and this window
        // never navigates away from the answer being read.
        window.api.openLink(href)
      }}
    >
      {children}
    </a>
  )
}

/**
 * A formula, rendered once. The plugin leaves a `math-node` carrying the source;
 * this turns it into KaTeX's markup, lazily and cached by the formula's text. The
 * comparison ignores `node` — react-markdown hands over a fresh one every frame,
 * and including it would defeat the memo and re-render every formula per frame.
 */
const MathNode = memo(
  function MathNode({
    'data-tex': tex,
    'data-display': display,
    'data-src': src,
    'data-aside': aside
  }: {
    'data-tex'?: string
    'data-display'?: string
    /** Only a document carries these: the formula's `$…$` and the asides on it. */
    'data-src'?: string
    'data-aside'?: string
  }) {
    return (
      <span
        data-src={src}
        data-aside={aside}
        // The source of the formula, before KaTeX turned it into markup: a
        // clipboard copy or a quote can keep the whole formula even when the
        // selection only covered part of it.
        data-tex={tex}
        data-display={display === 'true' ? 'true' : undefined}
        dangerouslySetInnerHTML={{
          __html: renderMath(tex ?? '', display === 'true')
        }}
      />
    )
  },
  (a, b) =>
    a['data-tex'] === b['data-tex'] &&
    a['data-display'] === b['data-display'] &&
    a['data-src'] === b['data-src'] &&
    a['data-aside'] === b['data-aside']
)

/** `math-node` is not an intrinsic element, so Components cannot name it. */
type ComponentsWithMath = Components & { 'math-node'?: typeof MathNode }

/**
 * Whether the message is still arriving. It is a context, not a prop: a code
 * block has to learn that highlighting may start when the stream settles, but
 * the markdown around it does not, so the answer is not parsed again for it.
 */
const LiveContext = createContext(false)

/**
 * One set for both modes, at module level. react-markdown treats a new component
 * function as a new element type, so components created inside render would
 * unmount and remount every block on every streamed frame. `DocMarkdown` shares
 * this set: the same answer and document markup is what the source spans were
 * measured against.
 */
export const COMPONENTS: ComponentsWithMath = {
  pre: ({ children, ...rest }) => {
    const live = useContext(LiveContext)
    const child = Array.isArray(children) ? children[0] : children
    // A bare `<pre>` written inside a figure has no `<code>` child; it is
    // markup, not a fenced block, so it keeps its own contents.
    if (!isValidElement(child) || child.type !== 'code') return <pre>{children}</pre>
    const codeProps = (child.props ?? {}) as {
      className?: string
      children?: unknown
      'data-src'?: string
      'data-aside'?: string
    }
    // The language comes from the fence's own opening line, which the parser
    // reads as soon as it sees it — a fence still arriving is no different.
    const lang = /language-([\w+-]+)/.exec(codeProps.className ?? '')?.[1] ?? ''
    const code = String(codeProps.children ?? '').replace(/\n$/, '')
    // A document marks the fence body on the `code` element (the range the
    // reader can quote); the element itself only knows the whole fence. None of
    // this exists in an answer, so its markup is unchanged.
    const pre = rest as { 'data-src'?: string; 'data-aside'?: string }
    const src = codeProps['data-src'] ?? pre['data-src']
    const aside = pre['data-aside'] ?? codeProps['data-aside']
    // A widget runs script and owns a frame; it only exists once it has fully
    // arrived, since re-mounting it per frame would restart it. `html`/`svg`
    // fences never reach here: `figureFence` already turned them into DOM.
    if (lang === 'widget') return live ? null : <WidgetFigure html={code} />
    if (MATH_LANGS.has(lang)) return <MathBlock tex={code} />
    return <CodeBlock code={code} lang={lang} live={live} dataSrc={src} dataAside={aside} />
  },
  table: Table,
  a: Link,
  'math-node': MathNode
}

/**
 * The markdown itself, with no wrapper element: a whole message and each block
 * of a streaming one are siblings inside the same `.prose`, so paragraph
 * margins, `:first-child` and `container-type` behave as they did when the
 * answer was parsed in one piece.
 */
const MarkdownBody = memo(function MarkdownBody({
  content,
  scope,
  figures
}: {
  content: string
  scope: string
  /** False only for the block still arriving: a half-parsed figure flickers. */
  figures: boolean
}) {
  // A project is what makes a path in an answer worth a link; without one the
  // chain below is byte for byte what it always was.
  const project = useProjectPaths() !== null
  return (
    <Markdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={rehypePlugins({ figures, scope, project })}
      components={COMPONENTS}
    >
      {normalizeMath(content)}
    </Markdown>
  )
})

/**
 * Settled messages keep the same props, so memo is what stops every frame of a
 * stream from re-parsing the entire history.
 */
export const MarkdownView = memo(function MarkdownView({
  content,
  live,
  scope = 'md',
  findable = false
}: {
  content: string
  live?: boolean
  /** Distinguishes this block's figures from every other block's on the page. */
  scope?: string
  /** Conversation answers are page text for find; notes, quotes and samples are not. */
  findable?: boolean
}) {
  return (
    <div className="prose" data-findable={findable ? '' : undefined} onCopy={onCopy}>
      <LiveContext.Provider value={live === true}>
        <MarkdownBody content={content} scope={scope} figures={live !== true} />
      </LiveContext.Provider>
    </div>
  )
})

/**
 * The blocks a streaming answer has already finished, plus the live tail. Only
 * an answer that has actually streamed is split: a settled one is parsed as one
 * body, so opening a long conversation does not pay a parser per block.
 */
function useAnswerSplit(content: string, streaming: boolean): SplitState {
  const ref = useRef<SplitState>(emptySplit())
  if (!streaming) return { source: content, blocks: [], tail: content, tailAt: 0 }
  const next = advanceSplit(ref.current, content)
  if (next !== ref.current) ref.current = next
  return next
}

/**
 * A streaming answer is parsed as the blocks that have finished plus the block
 * that is still growing, so a frame costs the tail instead of the whole answer.
 *
 * The tail is just the last entry of the same indexed list, so when a block
 * completes its component — and the DOM of any figure inside it — stays in
 * place: only its text stops changing. Every finished block parses as settled
 * (a finished figure needs no half-arrival guard), so settling the message
 * re-renders the tail alone instead of the whole answer.
 *
 * A reference definition can change how an *earlier* block parses, so an answer
 * that has any (rare) is rendered in one piece on settle, exactly as before.
 */
export function LiveMarkdown({
  content,
  live,
  scope = 'md',
  tail
}: {
  content: string
  live?: boolean
  scope?: string
  /** Rendered inside the last block, after its text: the caret of a live answer. */
  tail?: ReactNode
}) {
  // A message that has streamed keeps its blocks after settling (nothing is
  // parsed again); one that is already settled renders as a single body.
  const streamed = useRef(live === true)
  if (live === true) streamed.current = true
  const split = useAnswerSplit(content, streamed.current)
  const settled = live !== true
  if (!streamed.current || (settled && hasDefinitions(content))) {
    return <MarkdownView content={content} scope={scope} findable />
  }
  const complete = split.blocks.length
  const pieces = [...split.blocks, split.tail]
  return (
    <div className="prose" data-findable="" onCopy={onCopy}>
      <LiveContext.Provider value={!settled}>
        {pieces.map((piece, index) => (
          <MarkdownBody
            key={index}
            content={piece}
            scope={`${scope}-b${index}`}
            figures={index < complete || settled}
          />
        ))}
        {tail}
      </LiveContext.Provider>
    </div>
  )
}
