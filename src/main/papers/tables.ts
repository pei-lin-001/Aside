/**
 * MinerU returns table HTML, not a semantic table model. The only cells we
 * translate are the first row's words: data cells, model names, datasets and
 * numbers stay exactly as extracted.
 */

const KNOWN_NAMES = [
  'A+', 'A +', 'NLRTATV', 'TLSR', 'SSPSR', 'ERCSR', 'Bi-3DQRNN', 'DLGNN',
  'TSBSR', 'SwinIR', 'NMF', 'PT', 'Eigen', 'ISR', 'PSNR', 'SSIM', 'SAM',
  'NRQMS', 'LoRA', 'IPT', 'CAVE', 'ARAD', 'Pavia', 'WDC', 'Salinas', 'KSC',
  'Botswana', 'Houston', 'DC Mall', 'Chikusei', 'RESISC45', 'Harvard',
  'Specim IQ', 'Apogee', 'ROSIS', 'Hydice', 'HH-VNIR-C', 'RGB', 'HSI', 'SR',
  'SOTA', 'CNN', 'SVD', 'IPT', 'DHSP', 'SFCSR', 'RFSR', 'MSDformer', 'ESSAformer'
]

const HEADER_ZH = new Map([
  ['dataset', '数据集'],
  ['datasets', '数据集'],
  ['method', '方法'],
  ['methods', '方法'],
  ['scale', '缩放'],
  ['scale factors', '缩放因子'],
  ['kernel', '核'],
  ['kernels', '核'],
  ['metric', '指标'],
  ['metrics', '指标'],
  ['sensor', '传感器'],
  ['wavelength', '波长'],
  ['size', '尺寸'],
  ['position', '位置'],
  ['type', '类型'],
  ['type #test/train', '类型 #测试/训练'],
  ['setting (explanation)', '设置（说明）'],
  ['how to fine-tune', '微调方式'],
  ['time', '时间'],
  ['time(s)', '时间（秒）'],
  ['params.', '参数量'],
  ['#trainable params. (m)', '可训练参数量（M）']
])

export function stripTags(html: unknown): string {
  return String(html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

function rows(html: unknown): string[] {
  return [...String(html ?? '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) => match[1])
}

export function tableHeaderTexts(html: unknown): string[] {
  const first = rows(html)[0] ?? ''
  return [...first.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((match) => stripTags(match[2]))
    .filter(Boolean)
}

export function shouldTranslateHeader(text: string): boolean {
  const value = stripTags(text)
  if (!value || /[\u4e00-\u9fff]/.test(value)) return false
  const lower = value.toLowerCase()
  if (HEADER_ZH.has(lower)) return true
  if (/^[\d\s.,%×↑↓√+\-]+$/.test(value)) return false
  if (KNOWN_NAMES.some((name) => lower === name.toLowerCase() || lower.startsWith(`${name.toLowerCase()} `)))
    return false
  if (/^[A-Z0-9+#./()\-\s]+$/.test(value)) return false
  return /[a-z]/.test(value)
}

export function headerTranslation(text: string): string | null {
  const value = stripTags(text)
  return HEADER_ZH.get(value.toLowerCase()) ?? null
}

export function replaceFirstRow(html: unknown, replacements: Map<string, string>): string {
  const source = String(html ?? '')
  const first = source.match(/<tr\b[^>]*>([\s\S]*?)<\/tr>/i)
  if (!first) return source
  const row = first[0]
  const updated = row.replace(
    /(<(td|th)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi,
    (match, open: string, _tag: string, inner: string, close: string) => {
      const key = stripTags(inner)
      return replacements.has(key) ? `${open}${replacements.get(key)}${close}` : match
    }
  )
  return source.replace(row, updated)
}
