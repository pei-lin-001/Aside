import { isValidElement, memo, useEffect, useMemo, useState } from 'react'
import Markdown, { type Components } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import katex from 'katex'
import { codeToHtml } from 'shiki'
import { WidgetFigure } from './Figure'
import { Icon } from './icons/Icon'
import { scopeCss } from './figureCss'
import { displayMath } from './displayMath'
import { figureFence } from './figureFence'
import { sanitizeFigures } from './richText'

/**
 * Models write math as `\[...\]` / `\(...\)` as often as `$$`; remark-math only
 * knows the dollar forms. Code spans keep their backslashes.
 */
const SEGMENT = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/

function normalizeMath(source: string) {
  return source
    .split(SEGMENT)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(/\\\[([\s\S]*?)\\\]/g, (_, body: string) => `\n$$\n${body.trim()}\n$$\n`)
            .replace(/\\\(([\s\S]*?)\\\)/g, (_, body: string) => `$${body.trim()}$`)
    )
    .join('')
}

const LANGS: Record<string, string> = { tsx: 'tsx', jsx: 'jsx', sh: 'bash', zsh: 'bash', py: 'python' }

/** Models fence formulas as often as they inline them; a fence is still a formula. */
const MATH_LANGS = new Set(['latex', 'tex', 'math', 'katex', 'amsmath'])

/** Strips the `$$`/`$` a model may add around an already-fenced expression. */
function mathSource(code: string) {
  return code
    .replace(/^\s*\$\$?/, '')
    .replace(/\$\$?\s*$/, '')
    .trim()
}

/**
 * Lets a formula carry `\htmlData{link=x}{…}` and `\htmlClass{t1}{…}`, which is
 * how a term in an equation joins a `data-link` or takes a tone. Nothing else
 * KaTeX marks as untrusted (`\href`, `\url`, `\includegraphics`) is allowed.
 */
export const katexTrust = (context: { command: string }) =>
  context.command === '\\htmlData' || context.command === '\\htmlClass'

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

function CodeBlock({ code, lang, live }: { code: string; lang: string; live?: boolean }) {
  const [html, setHtml] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    // Shiki is the pricey part; while the block is still arriving it would
    // re-highlight on every frame, so hold the plain text until the stream ends.
    if (live) return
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
  }, [code, lang, live])

  const copy = () => {
    void navigator.clipboard.writeText(code)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  return (
    <figure className="code">
      <figcaption className="code-bar">
        <span className="code-lang">{lang || 'text'}</span>
        <button
          className="code-copy"
          onClick={copy}
          type="button"
          aria-label={copied ? '已复制' : '复制'}
          data-name={copied ? '已复制' : '复制'}
        >
          <Icon name={copied ? 'check' : 'copy'} size="sm" />
        </button>
      </figcaption>
      {html ? (
        <div className="code-body" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="code-body">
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

const Link: Components['a'] = ({ href, children }) => (
  <a
    href={href}
    className="link"
    onClick={(event) => {
      event.preventDefault()
      if (!href) return
      if (href.startsWith('#')) {
        // In-page: an anchor inside a figure points at an element of that
        // answer. Changing `location.hash` would fight the app's own state.
        const name = href.slice(1)
        const scope = event.currentTarget.closest('.prose') ?? document
        const hit =
          scope.querySelector(`[id="${name.replace(/["\\]/g, '\\$&')}"]`) ?? document.getElementById(name)
        hit?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        return
      }
      window.open(href, '_blank')
    }}
  >
    {children}
  </a>
)

/**
 * Built once per `live` value, at module level. react-markdown treats a new
 * component function as a new element type, so components created inside render
 * would unmount and remount every block on every streamed frame.
 */
function makeComponents(live: boolean): Components {
  return {
    pre: ({ children }) => {
      const child = Array.isArray(children) ? children[0] : children
      // A bare `<pre>` written inside a figure has no `<code>` child; it is
      // markup, not a fenced block, so it keeps its own contents.
      if (!isValidElement(child) || child.type !== 'code') return <pre>{children}</pre>
      const props = (child.props ?? {}) as { className?: string; children?: unknown }
      const lang = /language-([\w+-]+)/.exec(props.className ?? '')?.[1] ?? ''
      const code = String(props.children ?? '').replace(/\n$/, '')
      // A widget runs script and owns a frame; it only exists once it has fully
      // arrived, since re-mounting it per frame would restart it. `html`/`svg`
      // fences never reach here: `figureFence` already turned them into DOM.
      if (lang === 'widget') return live ? null : <WidgetFigure html={code} />
      if (MATH_LANGS.has(lang)) return <MathBlock tex={code} />
      return <CodeBlock code={code} lang={lang} live={live} />
    },
    table: Table,
    a: Link
  }
}

const LIVE_COMPONENTS = makeComponents(true)
const SETTLED_COMPONENTS = makeComponents(false)

/**
 * Settled messages keep the same two props, so memo is what stops every frame of
 * a stream from re-parsing the entire history.
 */
export const MarkdownView = memo(function MarkdownView({
  content,
  live,
  scope = 'md'
}: {
  content: string
  live?: boolean
  /** Distinguishes this block's figures from every other block's on the page. */
  scope?: string
}) {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath]}
        // Order matters: raw first so model markup exists as nodes, then our
        // filter, then the figure fences, then KaTeX. The fence step must follow
        // the filter (which strips `style`, `class` and `data-*`) and precede
        // KaTeX (which has to see the math nodes the fence step creates).
        // Cleaning after KaTeX would mean whitelisting the hundreds of classes
        // it emits, which is no cleaning at all.
        rehypePlugins={[
          rehypeRaw,
          [sanitizeFigures, { figures: !live }],
          [figureFence, { scope, scopeCss }],
          // A formula standing alone, or written with `$$` mid-sentence, is centred.
          displayMath,
          [rehypeKatex, { trust: katexTrust }]
        ]}
        components={live ? LIVE_COMPONENTS : SETTLED_COMPONENTS}
      >
        {normalizeMath(content)}
      </Markdown>
    </div>
  )
})
