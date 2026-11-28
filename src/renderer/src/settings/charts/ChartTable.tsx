/**
 * The table twin of a chart: every number the chart draws, reachable without a
 * pointer. A <details> so it costs nothing until opened and works from the keyboard.
 */
export function ChartTable({
  caption,
  head,
  rows
}: {
  caption: string
  head: string[]
  rows: (string | number)[][]
}) {
  return (
    <details className="chart-table">
      <summary>查看表格</summary>
      <div className="chart-table-scroll">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              {head.map((cell, index) => (
                <th key={cell} scope="col" className={index === 0 ? undefined : 'is-num'}>
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row[0]}`}>
                {row.map((cell, index) => (
                  <td key={index} className={index === 0 ? undefined : 'is-num'}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
