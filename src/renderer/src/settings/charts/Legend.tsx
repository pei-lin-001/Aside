/** Swatches mirror the mark (a square for bars, a line for lines). A single series needs none. */
export function Legend({
  items,
  shape = 'box'
}: {
  items: { label: string; color: string }[]
  shape?: 'box' | 'line'
}) {
  return (
    <ul className="chart-legend" aria-label="图例">
      {items.map((item) => (
        <li key={item.label}>
          <span className={`chart-swatch is-${shape}`} style={{ background: item.color }} aria-hidden="true" />
          {item.label}
        </li>
      ))}
    </ul>
  )
}
