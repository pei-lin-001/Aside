import katex from 'katex'
import 'katex/dist/katex.min.css'

const TOKEN = /(\$[^$]+\$|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]*\))/g

/**
 * The sample copy is written with the same inline marks the product stores:
 * `$math$`, **strong**, `code` and [links](#). No markdown parser is needed.
 */
export function RichText({ text }: { text: string }) {
  const parts = text.split(TOKEN).filter((part) => part !== '')

  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith('$') && part.endsWith('$')) {
          const html = katex.renderToString(part.slice(1, -1), { throwOnError: false, output: 'html' })
          return <span key={index} dangerouslySetInnerHTML={{ __html: html }} />
        }
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={index}>{part.slice(2, -2)}</strong>
        }
        if (part.startsWith('`') && part.endsWith('`')) {
          return <code key={index}>{part.slice(1, -1)}</code>
        }
        const link = /^\[([^\]]+)\]\(([^)]*)\)$/.exec(part)
        if (link) {
          return (
            <a
              key={index}
              href={link[2] || '#'}
              onClick={(event) => {
                if (!link[2] || link[2] === '#') event.preventDefault()
              }}
            >
              {link[1]}
            </a>
          )
        }
        return <span key={index}>{part}</span>
      })}
    </>
  )
}

export default RichText
