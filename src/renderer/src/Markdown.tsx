import { memo, useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { codeToHtml } from 'shiki'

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

function CodeBlock({ code, lang, live }: { code: string; lang: string; live?: boolean }) {
  const [html, setHtml] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    // Shiki is the pricey part; while the block is still arriving it would
    // re-highlight on every frame, so hold the plain text until the stream ends.
    if (live) return
    let alive = true
    codeToHtml(code, { lang: LANGS[lang] ?? (lang || 'text'), theme: 'github-light' })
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
        <button className="code-copy" onClick={copy} type="button">
          {copied ? '已复制' : '复制'}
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
/**
 * Settled messages keep the same two props, so memo is what stops every frame of
 * a stream from re-parsing the entire history.
 */
export const MarkdownView = memo(function MarkdownView({
  content,
  live
}: {
  content: string
  live?: boolean
}) {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          pre: ({ children }) => {
            const child = Array.isArray(children) ? children[0] : children
            const props = ((child as { props?: Record<string, unknown> })?.props ?? {}) as {
              className?: string
              children?: unknown
            }
            const lang = /language-([\w+-]+)/.exec(props.className ?? '')?.[1] ?? ''
            const code = String(props.children ?? '').replace(/\n$/, '')
            return <CodeBlock code={code} lang={lang} live={live} />
          },
          table: ({ children }) => (
            <div className="table-wrap">
              <table>{children}</table>
            </div>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              className="link"
              onClick={(event) => {
                event.preventDefault()
                if (href) window.open(href, '_blank')
              }}
            >
              {children}
            </a>
          )
        }}
      >
        {normalizeMath(content)}
      </Markdown>
    </div>
  )
})
