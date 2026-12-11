/**
 * OMML → LaTeX.
 *
 * The importer's job is to recover *structure* from Word, and a formula's
 * structure is exactly what OMML stores: fractions, scripts, radicals, n-ary
 * operators, delimiters, matrices. This module translates those into the LaTeX
 * the editor and the other exporters already understand, covering the elements
 * Word writes for formulas made with its own equation editor:
 *
 * f, sSup, sSub, sSubSup, sPre, rad, nary, d, func, m, acc, bar,
 * limLow, limUpp, groupChr, eqArr, box/borderBox and plain runs.
 *
 * It is deliberately total: an unknown element is not an error, its children
 * are kept as text. Only a truly unparseable formula makes `ommlToLatex`
 * throw, and the caller then keeps the plain text with a warning.
 */
import { NS, elementChildren, kid, kids, mVal, type El } from './dom.ts'

// ---------------------------------------------------------------------------
// Characters
// ---------------------------------------------------------------------------

/** Greek letters and mathematical symbols Word stores as characters. */
const SYMBOLS: Record<string, string> = {
  'α': '\\alpha ',
  'β': '\\beta ',
  'γ': '\\gamma ',
  'δ': '\\delta ',
  'ε': '\\varepsilon ',
  'ϵ': '\\epsilon ',
  'ζ': '\\zeta ',
  'η': '\\eta ',
  'θ': '\\theta ',
  'ϑ': '\\vartheta ',
  'ι': '\\iota ',
  'κ': '\\kappa ',
  'λ': '\\lambda ',
  'μ': '\\mu ',
  'ν': '\\nu ',
  'ξ': '\\xi ',
  'ο': 'o',
  'π': '\\pi ',
  'ϖ': '\\varpi ',
  'ρ': '\\rho ',
  'ϱ': '\\varrho ',
  'σ': '\\sigma ',
  'ς': '\\varsigma ',
  'τ': '\\tau ',
  'υ': '\\upsilon ',
  'φ': '\\varphi ',
  'ϕ': '\\phi ',
  'χ': '\\chi ',
  'ψ': '\\psi ',
  'ω': '\\omega ',
  'Γ': '\\Gamma ',
  'Δ': '\\Delta ',
  'Θ': '\\Theta ',
  'Λ': '\\Lambda ',
  'Ξ': '\\Xi ',
  'Π': '\\Pi ',
  'Σ': '\\Sigma ',
  'Υ': '\\Upsilon ',
  'Φ': '\\Phi ',
  'Ψ': '\\Psi ',
  'Ω': '\\Omega ',
  '∑': '\\sum ',
  '∏': '\\prod ',
  '∐': '\\coprod ',
  '∫': '\\int ',
  '∬': '\\iint ',
  '∭': '\\iiint ',
  '∮': '\\oint ',
  '⋃': '\\bigcup ',
  '⋂': '\\bigcap ',
  '⋁': '\\bigvee ',
  '⋀': '\\bigwedge ',
  '⨁': '\\bigoplus ',
  '⨂': '\\bigotimes ',
  '⨀': '\\bigodot ',
  '⨄': '\\biguplus ',
  '⨆': '\\bigsqcup ',
  '×': '\\times ',
  '÷': '\\div ',
  '±': '\\pm ',
  '∓': '\\mp ',
  '⋅': '\\cdot ',
  '∗': '\\ast ',
  '∘': '\\circ ',
  '•': '\\bullet ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≪': '\\ll ',
  '≫': '\\gg ',
  '≠': '\\ne ',
  '≈': '\\approx ',
  '≡': '\\equiv ',
  '≅': '\\cong ',
  '≃': '\\simeq ',
  '∼': '\\sim ',
  '≍': '\\asymp ',
  '∝': '\\propto ',
  '∞': '\\infty ',
  '∂': '\\partial ',
  '∇': '\\nabla ',
  '∈': '\\in ',
  '∉': '\\notin ',
  '∋': '\\ni ',
  '⊂': '\\subset ',
  '⊃': '\\supset ',
  '⊆': '\\subseteq ',
  '⊇': '\\supseteq ',
  '∪': '\\cup ',
  '∩': '\\cap ',
  '∅': '\\emptyset ',
  '∀': '\\forall ',
  '∃': '\\exists ',
  '¬': '\\neg ',
  '∧': '\\wedge ',
  '∨': '\\vee ',
  '→': '\\to ',
  '←': '\\leftarrow ',
  '↔': '\\leftrightarrow ',
  '⇒': '\\Rightarrow ',
  '⇐': '\\Leftarrow ',
  '⇔': '\\Leftrightarrow ',
  '↦': '\\mapsto ',
  '↑': '\\uparrow ',
  '↓': '\\downarrow ',
  '⪯': '\\preceq ',
  '⪰': '\\succeq ',
  '≺': '\\prec ',
  '≻': '\\succ ',
  '∣': '\\mid ',
  '∥': '\\parallel ',
  '⊥': '\\perp ',
  '∠': '\\angle ',
  '⟨': '\\langle ',
  '⟩': '\\rangle ',
  '‖': '\\|',
  '⊕': '\\oplus ',
  '⊗': '\\otimes ',
  '⊖': '\\ominus ',
  '⊙': '\\odot ',
  '∖': '\\setminus ',
  '…': '\\ldots ',
  '⋯': '\\cdots ',
  '′': "'",
  '″': "''",
  '−': '-',
  '–': '-',
  '—': '-',
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '°': '^{\\circ}',
  'ℏ': '\\hbar ',
  'ℓ': '\\ell ',
  'ℵ': '\\aleph ',
  'ℝ': '\\mathbb{R}',
  'ℕ': '\\mathbb{N}',
  'ℤ': '\\mathbb{Z}',
  'ℚ': '\\mathbb{Q}',
  'ℂ': '\\mathbb{C}'
}

/** Formatting hints the OMML run carries for math alphabets. */
function mathAlphanumeric(ch: string): string | null {
  const code = ch.codePointAt(0) ?? 0
  // Mathematical bold digits 𝟎–𝟗, bold A–Z / a–z.
  if (code >= 0x1d7ce && code <= 0x1d7d7) return `\\mathbf{${String.fromCodePoint(code - 0x1d7ce + 0x30)}}`
  if (code >= 0x1d400 && code <= 0x1d419) return `\\mathbf{${String.fromCodePoint(code - 0x1d400 + 0x41)}}`
  if (code >= 0x1d41a && code <= 0x1d433) return `\\mathbf{${String.fromCodePoint(code - 0x1d41a + 0x61)}}`
  // Italic A–Z / a–z.
  if (code >= 0x1d434 && code <= 0x1d44d) return String.fromCodePoint(code - 0x1d434 + 0x41)
  if (code >= 0x1d44e && code <= 0x1d467) return String.fromCodePoint(code - 0x1d44e + 0x61)
  if (code === 0x210e) return 'h'
  // Double-struck capitals and digits.
  if (code >= 0x1d538 && code <= 0x1d551) return `\\mathbb{${String.fromCodePoint(code - 0x1d538 + 0x41)}}`
  if (code >= 0x1d7d8 && code <= 0x1d7e1) return `\\mathbb{${String.fromCodePoint(code - 0x1d7d8 + 0x30)}}`
  return null
}

/** Text of an `m:t` run, escaped for LaTeX and stripped of invisible marks. */
export function escapeMathText(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    // `\log` reaches OMML as the letters "log" plus the invisible function
    // application U+2061; that marker is what tells it apart from l-o-g, so
    // it becomes the command again. Other invisible operators are layout only.
    if (code === 0x2061) {
      const name = /([A-Za-z]+)$/.exec(out)?.[1]
      if (name && FUNCTIONS.has(name)) out = `${out.slice(0, -name.length)}\\${name} `
      continue
    }
    if (code === 0x2062 || code === 0x2063 || code === 0x200b || code === 0xfeff) continue
    if (code === 0x00a0) {
      out += ' '
      continue
    }
    const symbol = SYMBOLS[ch]
    if (symbol) {
      out += symbol
      continue
    }
    const styled = mathAlphanumeric(ch)
    if (styled) {
      out += styled
      continue
    }
    if ('{}#$%&_'.includes(ch)) {
      out += `\\${ch}`
      continue
    }
    if (ch === '\\') {
      out += '\\backslash '
      continue
    }
    if (ch === '^') {
      out += '\\hat{}'
      continue
    }
    if (ch === '~') {
      out += '\\sim '
      continue
    }
    out += ch
  }
  return out
}

// ---------------------------------------------------------------------------
// Element dispatch
// ---------------------------------------------------------------------------

const NARY: Record<string, string> = {
  '∑': '\\sum',
  '∏': '\\prod',
  '∐': '\\coprod',
  '∫': '\\int',
  '∬': '\\iint',
  '∭': '\\iiint',
  '∮': '\\oint',
  '∯': '\\oiint',
  '⋃': '\\bigcup',
  '⋂': '\\bigcap',
  '⋁': '\\bigvee',
  '⋀': '\\bigwedge',
  '⨁': '\\bigoplus',
  '⨂': '\\bigotimes',
  '⨀': '\\bigodot',
  '⨄': '\\biguplus',
  '⨆': '\\bigsqcup'
}

const ACCENTS: Record<string, string> = {
  '\u0302': '\\hat',
  '\u02c6': '\\hat',
  '^': '\\hat',
  '\u0303': '\\tilde',
  '\u02dc': '\\tilde',
  '~': '\\tilde',
  '\u0304': '\\bar',
  '\u00af': '\\bar',
  '\u0305': '\\overline',
  '\u20d7': '\\vec',
  '\u2192': '\\vec',
  '\u0307': '\\dot',
  '\u02d9': '\\dot',
  '\u0308': '\\ddot',
  '\u00a8': '\\ddot',
  '\u0306': '\\breve',
  '\u02d8': '\\breve',
  '\u030c': '\\check',
  '\u02c7': '\\check',
  '\u0301': '\\acute',
  '\u0300': '\\grave'
}

const FUNCTIONS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'coth',
  'log',
  'ln',
  'lg',
  'exp',
  'lim',
  'max',
  'min',
  'sup',
  'inf',
  'det',
  'gcd',
  'dim',
  'ker',
  'hom',
  'arg'
])

const LIMITS: Record<string, string> = {
  lim: '\\lim',
  max: '\\max',
  min: '\\min',
  sup: '\\sup',
  inf: '\\inf',
  limsup: '\\limsup',
  liminf: '\\liminf',
  det: '\\det',
  gcd: '\\gcd',
  argmax: '\\operatorname{argmax}',
  argmin: '\\operatorname{argmin}'
}

const MATRIX_ENV: Record<string, string> = {
  '(': 'pmatrix',
  '[': 'bmatrix',
  '{': 'Bmatrix',
  '|': 'vmatrix',
  '‖': 'Vmatrix'
}

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

/** Convert one `m:oMath` subtree to LaTeX. Throws only on a broken tree. */
export function ommlToLatex(math: El): string {
  return latexOf(math).trim()
}

/**
 * The LaTeX a formula imports to, plus whether it had to fall back to plain
 * text. `failed` drives the "N 条公式未能转换" warning; the caller keeps the
 * plain text so the sentence around the formula still reads.
 */
export function formulaLatex(math: El): { latex: string; failed: boolean } {
  try {
    const latex = ommlToLatex(math)
    if (latex.trim()) return { latex, failed: false }
    return { latex: escapeMathText(ommlPlainText(math)), failed: true }
  } catch {
    return { latex: escapeMathText(ommlPlainText(math)), failed: true }
  }
}

/** The formula's characters, for the fallback when conversion fails. */
export function ommlPlainText(math: El): string {
  const out: string[] = []
  const walk = (el: El): void => {
    if (el.localName === 't' && (!el.namespaceURI || el.namespaceURI === NS.m || el.namespaceURI === NS.w)) {
      out.push(el.textContent ?? '')
      return
    }
    for (const child of elementChildren(el)) walk(child)
  }
  walk(math)
  return out.join('').replace(/[\u2061\u2062\u2063]/g, '').trim()
}

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------

function latexOf(el: El | null): string {
  if (!el) return ''
  const name = el.localName ?? ''
  const ns = el.namespaceURI
  if (ns && ns !== NS.m) return ''
  switch (name) {
    case 't':
      return escapeMathText(el.textContent ?? '')
    case 'r':
      return runLatex(el)
    case 'f':
      return fractionLatex(el)
    case 'sSup':
      return `${group(latexOf(childM(el, 'e')))}^${group(latexOf(childM(el, 'sup')))}`
    case 'sSub':
      return `${group(latexOf(childM(el, 'e')))}_${group(latexOf(childM(el, 'sub')))}`
    case 'sSubSup':
      return `${group(latexOf(childM(el, 'e')))}_${group(latexOf(childM(el, 'sub')))}^${group(
        latexOf(childM(el, 'sup'))
      )}`
    case 'sPre':
      return `{}^{${latexOf(childM(el, 'sup'))}}_{${latexOf(childM(el, 'sub'))}}${group(latexOf(childM(el, 'e')))}`
    case 'rad':
      return radicalLatex(el)
    case 'nary':
      return naryLatex(el)
    case 'd':
      return delimiterLatex(el)
    case 'm':
      return matrixBody(el)
    case 'func':
      return functionLatex(el)
    case 'acc':
      return accentLatex(el)
    case 'bar':
      return barLatex(el)
    case 'groupChr':
      return groupCharLatex(el)
    case 'limLow':
      return limitLowLatex(el)
    case 'limUpp':
      return `\\overset{${latexOf(childM(el, 'lim'))}}{${latexOf(childM(el, 'e'))}}`
    case 'eqArr':
      return equationArrayLatex(el)
    case 'e':
    case 'num':
    case 'den':
    case 'sub':
    case 'sup':
    case 'lim':
    case 'fName':
    case 'deg':
    case 'oMath':
    case 'oMathPara':
    case 'box':
    case 'borderBox':
    case 'phant':
      return childrenLatex(el)
    default:
      // Properties (rPr, naryPr, ctrlPr, …) and matrix column descriptors
      // carry no content of their own.
      if (name.endsWith('Pr') || name === 'mcs' || name === 'mc' || name === 'argPr') return ''
      // An element this converter does not know: keep its content rather than
      // dropping a formula's middle.
      return childrenLatex(el)
  }
}

function childM(el: El, local: string): El | null {
  return kid(el, NS.m, local)
}

function mOn(el: El | null): boolean {
  if (!el) return false
  const value = mVal(el)
  return value === null || !['0', 'false', 'off'].includes(value)
}

function childrenLatex(el: El): string {
  const children = elementChildren(el)
  let out = ''
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]
    // Word writes a parenthesised matrix as `run("(") m:m run(")")`, not as
    // `m:d`; folding the three into pmatrix/bmatrix gives the LaTeX people
    // write and keeps both delimiters.
    const open = wholeRunText(child)
    if (open && MATRIX_ENV[open]) {
      const matrix = children[i + 1]
      const close = wholeRunText(children[i + 2])
      if (matrix?.localName === 'm' && matchesDelimiter(open, close)) {
        out += matrixEnvironment(open, matrix)
        i += 2
        continue
      }
    }
    out += latexOf(child)
  }
  return out
}

function wholeRunText(el: El | null | undefined): string | null {
  if (!el) return null
  if (el.localName === 't') return el.textContent ?? ''
  if (el.localName !== 'r') return null
  const text = kids(el, NS.m, 't').map((node) => node.textContent ?? '').join('')
  return text || null
}

function matchesDelimiter(open: string, close: string | null): boolean {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}', '|': '|', '‖': '‖' }
  return close === pairs[open]
}

function matrixEnvironment(open: string, matrix: El): string {
  const env = MATRIX_ENV[open] ?? 'matrix'
  return `\\begin{${env}}${matrixBody(matrix)}\\end{${env}}`
}

function matrixBody(matrix: El): string {
  const rows = kids(matrix, NS.m, 'mr').map((row) => {
    const cells = kids(row, NS.m, 'e').map((cell) => latexOf(cell))
    return cells.join(' & ')
  })
  return rows.join(' \\\\ ')
}

function group(latex: string): string {
  if (!latex) return '{}'
  if (/^[A-Za-z0-9]$/.test(latex)) return latex
  return `{${latex}}`
}

function runLatex(run: El): string {
  const rPr = kid(run, NS.m, 'rPr')
  const text = elementChildren(run)
    .filter((child) => child.localName === 't' && (!child.namespaceURI || child.namespaceURI === NS.m || child.namespaceURI === NS.w))
    .map((child) => child.textContent ?? '')
    .join('')
  if (!text) return ''
  const normal = mOn(kid(rPr, NS.m, 'nor'))
  const style = mVal(kid(rPr, NS.m, 'sty'))
  const trimmed = text.trim()
  // A function name stays a command whether the file marks it normal or not:
  // Word's own `sin` is upright, and `\mathrm{sin}` is the same glyphs.
  if ((!style || style === 'p') && FUNCTIONS.has(trimmed) && trimmed === text) return `\\${trimmed} `
  let body = escapeMathText(text)
  if (normal) body = `\\mathrm{${body}}`
  if (style === 'b') body = `\\mathbf{${body}}`
  else if (style === 'i') body = `\\mathit{${body}}`
  else if (style === 'bi') body = `\\boldsymbol{${body}}`
  return body
}

function fractionLatex(fraction: El): string {
  const num = latexOf(childM(fraction, 'num'))
  const den = latexOf(childM(fraction, 'den'))
  return `\\frac{${num}}{${den}}`
}

function radicalLatex(radical: El): string {
  const pr = kid(radical, NS.m, 'radPr')
  const degree = latexOf(childM(radical, 'deg')).trim()
  const body = latexOf(childM(radical, 'e'))
  const hidden = mOn(kid(pr, NS.m, 'degHide')) || !degree
  return hidden ? `\\sqrt{${body}}` : `\\sqrt[${degree}]{${body}}`
}

function naryLatex(nary: El): string {
  const pr = kid(nary, NS.m, 'naryPr')
  const chr = mVal(kid(pr, NS.m, 'chr')) ?? '∑'
  // `subHide`/`supHide` keep Word from drawing an empty limit.
  const sub = mOn(kid(pr, NS.m, 'subHide')) ? '' : latexOf(childM(nary, 'sub'))
  const sup = mOn(kid(pr, NS.m, 'supHide')) ? '' : latexOf(childM(nary, 'sup'))
  const body = latexOf(childM(nary, 'e'))
  let out = NARY[chr] ?? SYMBOLS[chr] ?? escapeMathText(chr)
  if (sub) out += `_{${sub}}`
  if (sup) out += `^{${sup}}`
  if (body) out += ` ${body}`
  return out
}

function delimiterLatex(delimiter: El): string {
  const pr = kid(delimiter, NS.m, 'dPr')
  const begin = mVal(kid(pr, NS.m, 'begChr')) ?? '('
  const end = mVal(kid(pr, NS.m, 'endChr')) ?? ')'
  const separator = mVal(kid(pr, NS.m, 'sepChr')) ?? '|'
  const parts = kids(delimiter, NS.m, 'e')
  if (parts.length === 1) {
    const inner = elementChildren(parts[0])
    if (inner.length === 1 && inner[0].localName === 'm' && (!inner[0].namespaceURI || inner[0].namespaceURI === NS.m)) {
      return matrixEnvironment(begin || '(', inner[0])
    }
    return `\\left${delimiterChar(begin)}${latexOf(parts[0])}\\right${delimiterChar(end)}`
  }
  const joined = parts.map(latexOf).join(separator ? `\\middle${delimiterChar(separator)}` : ',')
  return `\\left${delimiterChar(begin)}${joined}\\right${delimiterChar(end)}`
}

function delimiterChar(ch: string): string {
  if (!ch) return '.'
  if (ch === '{') return '\\{'
  if (ch === '}') return '\\}'
  if (ch === '⟨') return '\\langle'
  if (ch === '⟩') return '\\rangle'
  if (ch === '‖') return '\\|'
  return ch
}

function functionLatex(func: El): string {
  const name = latexOf(childM(func, 'fName')).trim()
  const argument = latexOf(childM(func, 'e'))
  const pretty = /^(?:\\[A-Za-z]+|\\operatorname\{.+\})$/.test(name) ? name : `\\operatorname{${name}}`
  return argument ? `${pretty} ${argument}` : pretty
}

function accentLatex(accent: El): string {
  const pr = kid(accent, NS.m, 'accPr')
  const chr = mVal(kid(pr, NS.m, 'chr')) ?? '\u0302'
  const command = ACCENTS[chr] ?? '\\hat'
  return `${command}{${latexOf(childM(accent, 'e'))}}`
}

function barLatex(bar: El): string {
  const pr = kid(bar, NS.m, 'barPr')
  const position = mVal(kid(pr, NS.m, 'pos'))
  const body = latexOf(childM(bar, 'e'))
  return position === 'bottom' || position === 'bot' ? `\\underline{${body}}` : `\\overline{${body}}`
}

function groupCharLatex(group: El): string {
  const pr = kid(group, NS.m, 'groupChrPr')
  const chr = mVal(kid(pr, NS.m, 'chr'))
  const position = mVal(kid(pr, NS.m, 'pos'))
  const body = latexOf(childM(group, 'e'))
  if (chr === '⏞' || chr === '⏟' || !chr) {
    return position === 'bottom' || position === 'bot' ? `\\underbrace{${body}}` : `\\overbrace{${body}}`
  }
  return body
}

function limitLowLatex(limit: El): string {
  const baseElement = childM(limit, 'e')
  const base = latexOf(baseElement)
  const sub = latexOf(childM(limit, 'lim'))
  const command = LIMITS[baseElement ? ommlPlainText(baseElement).trim() : '']
  return command ? `${command}_{${sub}}` : `\\underset{${sub}}{${base}}`
}

function equationArrayLatex(array: El): string {
  const rows = kids(array, NS.m, 'e').map((row) => latexOf(row))
  return `\\begin{aligned}${rows.join(' \\\\ ')}\\end{aligned}`
}
