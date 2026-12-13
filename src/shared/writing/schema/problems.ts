/**
 * A validation problem as the reader's page says it.
 *
 * The validator's messages are written for the code that raises them — node
 * names, positions, asset paths. They are still the truth, but the page shows
 * them to someone who is writing a proposal, so the ones with a plain Chinese
 * sentence get one; the rest fall back to the message and the caller keeps the
 * path out of sight (`title` on the row).
 */
export interface ValidationProblem {
  path: string
  message: string
}

const NAMES: Record<string, string> = {
  heading: '标题',
  figure: '图',
  table_block: '表格',
  math_display: '公式',
  footnote: '脚注'
}

export function problemText(problem: ValidationProblem): string {
  const message = problem.message
  const missing = /^([a-z_]+) has no id, so it cannot be cross-referenced$/.exec(message)
  if (missing) return `${NAMES[missing[1]] ?? '对象'}缺少编号，交叉引用不可用`
  if (message === 'heading has no id') return '标题缺少编号'
  const duplicate = /^duplicate id "(.+)" \(also at .+\)$/.exec(message)
  if (duplicate) return `编号「${duplicate[1]}」重复`
  const citation = /^citation references missing item "(.+)"$/.exec(message)
  if (citation) return `引文指向的文献不存在：${citation[1]}`
  if (message === 'cross_ref has no target' || /^cross_ref points at missing id /.test(message))
    return '交叉引用没有目标'
  const image = /^image src "(.+)" is not in assets\/$/.exec(message)
  if (image) return `图片文件不在文稿里：${image[1]}`
  if (message.startsWith('table_block must be caption then table')) return '表格的题注必须在表格上方'
  if (message === 'footnote is empty') return '脚注是空的'
  if (message === 'a document has at most one table of contents') return '目录只能有一个'
  return message
}
