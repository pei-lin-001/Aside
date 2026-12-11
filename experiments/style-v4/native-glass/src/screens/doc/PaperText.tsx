// Paper copy uses plain `d_k` / `d_v` / `d_model`; the page needs real subscripts, not underscores.
const SUBSCRIPT = /(d_(?:model|k|v))/g

export function PaperText({ text }: { text: string }) {
  return (
    <>
      {text.split(SUBSCRIPT).map((part, index) => {
        const match = /^d_(model|k|v)$/.exec(part)
        if (!match) return <span key={index}>{part}</span>
        return (
          <span key={index}>
            <i>d</i>
            <sub>{match[1]}</sub>
          </span>
        )
      })}
    </>
  )
}
