/**
 * LaTeX math → Typst math, and whether the result will compile.
 *
 * Both languages describe the same expression tree, so this is a translator,
 * not an interpreter: it parses the LaTeX subset the editor's formula input can
 * produce (MathLive's output plus hand-written LaTeX) into a tiny tree and
 * prints Typst.
 *
 * It has to be brace-aware. A regex pass handles `\frac{a}{b}` but not
 * `\frac{\sqrt{\pi}}{2}`, and the failure mode is a Typst compile error deep
 * inside someone's proposal — so the parser below matches braces properly and
 * understands nesting.
 *
 * Anything unknown is passed through as a bare symbol name, which is what Typst
 * does with an unknown identifier; the equation still compiles as long as the
 * name is not a reserved one. `translateMath` reports the cases where it would
 * *not* compile, so the exporter can put the LaTeX source on the page instead
 * of failing the whole document.
 */

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

type Node =
  | { type: 'group'; children: Node[] }
  | { type: 'char'; value: string }
  /** A control sequence, e.g. `\alpha`. */
  | { type: 'symbol'; name: string }
  /** A control sequence with brace arguments, e.g. `\frac{a}{b}`. */
  | { type: 'command'; name: string; args: Node[][] }
  | { type: 'script'; base: Node; sup?: Node[]; sub?: Node[] }
  /** Rows of cells; each cell is itself an array of nodes. */
  | { type: 'environment'; name: string; body: Node[][][] }
  /** Literal text inside a formula. `upright` keeps it roman (a word, not math). */
  | { type: 'text'; value: string; upright?: boolean }

const GREEK: Record<string, string> = {
  alpha: 'alpha',
  beta: 'beta',
  gamma: 'gamma',
  delta: 'delta',
  epsilon: 'epsilon',
  varepsilon: 'epsilon.alt',
  zeta: 'zeta',
  eta: 'eta',
  theta: 'theta',
  vartheta: 'theta.alt',
  iota: 'iota',
  kappa: 'kappa',
  lambda: 'lambda',
  mu: 'mu',
  nu: 'nu',
  xi: 'xi',
  pi: 'pi',
  varpi: 'pi.alt',
  rho: 'rho',
  sigma: 'sigma',
  tau: 'tau',
  upsilon: 'upsilon',
  phi: 'phi',
  varphi: 'phi.alt',
  chi: 'chi',
  psi: 'psi',
  omega: 'omega',
  Gamma: 'Gamma',
  Delta: 'Delta',
  Theta: 'Theta',
  Lambda: 'Lambda',
  Xi: 'Xi',
  Pi: 'Pi',
  Sigma: 'Sigma',
  Upsilon: 'Upsilon',
  Phi: 'Phi',
  Psi: 'Psi',
  Omega: 'Omega'
}

/** Operators and relations: the characters Typst spells as names or as `<=`. */
const OPERATORS: Record<string, string> = {
  times: 'times',
  cdot: 'dot.op',
  pm: 'plus.minus',
  mp: 'minus.plus',
  div: 'div',
  ast: 'ast',
  star: 'star',
  circ: 'compose',
  bullet: 'bullet',
  leq: '<=',
  le: '<=',
  geq: '>=',
  ge: '>=',
  neq: '!=',
  ne: '!=',
  lt: '<',
  gt: '>',
  approx: 'approx',
  equiv: 'equiv',
  sim: 'tilde.op',
  simeq: 'tilde.eq',
  cong: 'tilde.equiv',
  propto: 'prop',
  infty: 'infinity',
  partial: 'diff',
  nabla: 'nabla',
  sum: 'sum',
  prod: 'product',
  coprod: 'product.co',
  int: 'integral',
  iint: 'integral.double',
  iiint: 'integral.triple',
  oint: 'integral.cont',
  lim: 'lim',
  log: 'log',
  ln: 'ln',
  exp: 'exp',
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  cot: 'cot',
  sec: 'sec',
  csc: 'csc',
  arcsin: 'arcsin',
  arccos: 'arccos',
  arctan: 'arctan',
  sinh: 'sinh',
  cosh: 'cosh',
  tanh: 'tanh',
  max: 'max',
  min: 'min',
  sup: 'sup',
  inf: 'inf',
  det: 'det',
  dim: 'dim',
  gcd: 'gcd',
  mod: 'mod',
  bmod: 'mod',
  leftarrow: 'arrow.l',
  gets: 'arrow.l',
  rightarrow: 'arrow.r',
  to: 'arrow.r',
  Rightarrow: 'arrow.r.double',
  implies: 'arrow.r.double',
  Leftarrow: 'arrow.l.double',
  iff: 'arrow.l.r.double',
  leftrightarrow: 'arrow.l.r',
  mapsto: 'arrow.r.bar',
  in: 'in',
  notin: 'in.not',
  ni: 'in.rev',
  subset: 'subset',
  subseteq: 'subset.eq',
  supset: 'supset',
  supseteq: 'supset.eq',
  cup: 'union',
  cap: 'sect',
  setminus: 'without',
  emptyset: 'nothing',
  varnothing: 'nothing',
  forall: 'forall',
  exists: 'exists',
  nexists: 'exists.not',
  neg: 'not',
  lnot: 'not',
  land: 'and',
  lor: 'or',
  wedge: 'and',
  vee: 'or',
  // Typst has no `mid` identifier: it compiles, but prints the letters "mid".
  mid: '|',
  preceq: 'prec.eq',
  preq: 'prec.eq',
  succeq: 'succ.eq',
  prec: 'prec',
  succ: 'succ',
  ll: '<<',
  gg: '>>',
  ldots: 'dots',
  cdots: 'dots.c',
  vdots: 'dots.v',
  ddots: 'dots.down',
  dots: 'dots',
  prime: 'prime',
  angle: 'angle',
  perp: 'perp',
  parallel: 'parallel',
  degree: 'degree',
  S: 'section',
  P: 'pilcrow',
  copyright: 'copyright',
  checkmark: 'checkmark',
  square: 'square',
  Box: 'square.stroked'
}

/** Commands whose argument is literal text, not formula. */
const TEXT_COMMANDS = new Set(['text', 'textrm', 'mbox', 'textnormal', 'hbox'])

/** Spacing commands, dropped: Typst spaces formulas on its own. */
const IGNORED = new Set([
  ',',
  ';',
  ':',
  '!',
  ' ',
  'quad',
  'qquad',
  'left',
  'right',
  'big',
  'Big',
  'bigg',
  'Bigg',
  'displaystyle',
  'textstyle',
  'limits',
  'nolimits',
  'nonumber',
  'notag'
])

/**
 * The names Typst resolves on its own *plus* everything this translator emits.
 * An identifier outside the list prints as letters instead of failing, which is
 * the one failure mode worth a warning: `\weird` would appear as "weird" in the
 * PDF and nobody would notice until the defence.
 */
const KNOWN_SYMBOLS = new Set([
  // Typst's own names (the map's values) and the LaTeX names that map to them.
  ...Object.keys(GREEK),
  ...Object.values(GREEK),
  ...Object.keys(OPERATORS),
  ...Object.values(OPERATORS)
])

/** Commands this translator can print; anything else falls back to its first argument. */
const TRANSLATED_COMMANDS = new Set([
  'frac',
  'dfrac',
  'tfrac',
  'cfrac',
  'binom',
  'sqrt',
  'root',
  'mathrm',
  'operatorname',
  'mathcal',
  'mathbb',
  'mathfrak',
  'mathsf',
  'mathtt',
  'overline',
  'bar',
  'underline',
  'hat',
  'widehat',
  'tilde',
  'vec',
  'dot',
  'ddot',
  'underbrace',
  'overbrace',
  'overset',
  'underset',
  'stackrel',
  'mathbf',
  'boldsymbol',
  'bm',
  'text',
  'textrm',
  'textit',
  'textbf',
  'textnormal',
  'mbox',
  'hbox',
  'mathnormal'
])

class LatexParser {
  private readonly source: string
  private index = 0
  /** Control sequences that became a bare identifier, for the compile check. */
  readonly unknowns: string[] = []

  constructor(source: string) {
    this.source = source
  }

  parse(): Node[] {
    return this.sequence(0)
  }

  /** The raw source inside the next braced group, unparsed. */
  rawArgument(): string {
    while (this.source[this.index] === ' ') this.index += 1
    if (this.source[this.index] !== '{') {
      const ch = this.source[this.index] ?? ''
      this.index += 1
      return ch
    }
    let depth = 0
    const start = this.index + 1
    for (let i = start; i < this.source.length; i += 1) {
      if (this.source[i] === '{') depth += 1
      else if (this.source[i] === '}') {
        if (depth === 0) {
          const text = this.source.slice(start, i)
          this.index = i + 1
          return text
        }
        depth -= 1
      }
    }
    this.index = this.source.length
    return this.source.slice(start)
  }

  /** Reads nodes until `}` (when `depth > 0`) or the end. */
  private sequence(depth: number): Node[] {
    const out: Node[] = []
    while (this.index < this.source.length) {
      const ch = this.source[this.index]
      if (ch === '}') {
        this.index += 1
        if (depth > 0) return out
        continue // an unbalanced `}` is dropped rather than aborting
      }
      if (ch === '{') {
        this.index += 1
        out.push({ type: 'group', children: this.sequence(depth + 1) })
        continue
      }
      if (ch === '\\') {
        const stripped = this.control()
        if (stripped) out.push(stripped)
        continue
      }
      // `^` and `_` attach to the previous node.
      if (ch === '^' || ch === '_') {
        this.index += 1
        const argument = this.argument()
        const base = out.pop() ?? ({ type: 'char', value: '' } as Node)
        if (base.type === 'script') {
          if (ch === '^') base.sup = argument
          else base.sub = argument
          out.push(base)
        } else {
          out.push(ch === '^' ? { type: 'script', base, sup: argument } : { type: 'script', base, sub: argument })
        }
        continue
      }
      this.index += 1
      if (ch === '~') out.push({ type: 'char', value: ' ' })
      else if (ch !== '\n' && ch !== '\r') out.push({ type: 'char', value: ch })
    }
    return out
  }

  /** One argument: a braced group, a single token, or a control sequence. */
  private argument(): Node[] {
    while (this.source[this.index] === ' ') this.index += 1
    if (this.index >= this.source.length) return []
    const ch = this.source[this.index]
    if (ch === '{') {
      this.index += 1
      return this.sequence(1)
    }
    if (ch === '\\') {
      const node = this.control()
      return node ? [node] : []
    }
    this.index += 1
    return [{ type: 'char', value: ch }]
  }

  /** Parses from just after a backslash; returns null for ignored commands. */
  private control(): Node | null {
    this.index += 1 // the backslash
    const start = this.index
    while (this.index < this.source.length && /[A-Za-z]/.test(this.source[this.index])) this.index += 1
    let name = this.source.slice(start, this.index)
    if (!name) {
      // `\\` (row separator) and `\,`-style spacing are single characters.
      name = this.source[this.index] ?? ''
      this.index += 1
      if (name === '\\') return { type: 'command', name: '\\\\', args: [] }
      if (name === '{' || name === '}') return { type: 'char', value: name }
      if (name === '|') return { type: 'symbol', name: 'bar.v' }
      return IGNORED.has(name) ? null : { type: 'command', name, args: [] }
    }

    if (name === 'begin' || name === 'end') {
      const env = this.rawGroup()
      if (name === 'end') return { type: 'command', name: 'end', args: [] }
      return this.environment(env)
    }
    if (name === 'left' || name === 'right') {
      // `\left(` keeps the delimiter; `\left.` disappears.
      while (this.source[this.index] === ' ') this.index += 1
      const delimiter = this.source[this.index] ?? ''
      this.index += 1
      if (delimiter === '.') return null
      if (delimiter === '\\') return this.control()
      return { type: 'char', value: delimiter === '{' ? '(' : delimiter === '}' ? ')' : delimiter }
    }
    if (IGNORED.has(name)) return null
    if (name === 'sqrt') {
      // optional root index: `\sqrt[3]{x}`
      let index: Node[] | undefined
      if (this.source[this.index] === '[') {
        const close = this.source.indexOf(']', this.index)
        if (close > 0) {
          index = new LatexParser(this.source.slice(this.index + 1, close)).parse()
          this.index = close + 1
        }
      }
      const args = [this.argument()]
      if (index) args.unshift(index)
      return { type: 'command', name: index ? 'root' : 'sqrt', args }
    }
    if (name === 'not') {
      // `\not=` → `!=`; anything else keeps the argument and loses the slash.
      const next = this.source.slice(this.index, this.index + 1)
      if (next === '=') {
        this.index += 1
        return { type: 'char', value: '≠' }
      }
      return null
    }
    if (name === 'mathrm' || name === 'operatorname' || name === 'textrm' || name === 'textnormal') {
      // Upright text: the characters are one word (`pre`, `arg min`), not a
      // product of separate symbols, which is what `p r e` would typeset.
      return { type: 'text', value: this.rawArgument(), upright: true }
    }
    if (TEXT_COMMANDS.has(name)) {
      // Text inside math keeps its characters: `\text{其中}` must not be split
      // into separate symbols, which is what Typst would typeset as a product.
      return { type: 'text', value: this.rawArgument() }
    }
    if (name === 'textbf' || name === 'textit') {
      return { type: 'command', name, args: [this.argument()] }
    }
    if (ARGUMENT_COMMANDS.has(name)) return { type: 'command', name, args: [this.argument()] }
    if (SUB_SUPER_COMMANDS.has(name)) {
      // `\underbrace{x}_{y}`: the script is parsed by `sequence`.
      return { type: 'command', name, args: [this.argument()] }
    }
    if (name === 'stackrel' || name === 'overset' || name === 'underset') {
      return { type: 'command', name, args: [this.argument(), this.argument()] }
    }
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') {
      return { type: 'command', name: 'frac', args: [this.argument(), this.argument()] }
    }
    if (name === 'binom') return { type: 'command', name: 'binom', args: [this.argument(), this.argument()] }
    if (!KNOWN_SYMBOLS.has(name) && !TRANSLATED_COMMANDS.has(name)) this.unknowns.push(name)
    return { type: 'symbol', name }
  }

  private rawGroup(): string {
    while (this.source[this.index] === ' ') this.index += 1
    if (this.source[this.index] !== '{') return ''
    const close = this.source.indexOf('}', this.index)
    const text = this.source.slice(this.index + 1, close)
    this.index = close + 1
    return text
  }

  private environment(name: string): Node {
    // Rows are separated by `\\`, cells by `&`; both are significant here, so
    // the body is split on the raw source before parsing each cell.
    const end = this.source.indexOf(`\\end{${name}}`, this.index)
    const body = end >= 0 ? this.source.slice(this.index, end) : this.source.slice(this.index)
    this.index = end >= 0 ? end + `\\end{${name}}`.length : this.source.length
    const rows = body
      .split(/\\\\/)
      .map((row) => row.trim())
      .filter((row) => row.length > 0)
      .map((row) => row.split('&').map((cell) => new LatexParser(cell).parse()))
    return { type: 'environment', name, body: rows }
  }
}

const ARGUMENT_COMMANDS = new Set([
  // Font and framing commands that take exactly one argument, including the
  // upright/monospace ones. `mathrm{pre}` must not fall through to "unknown
  // symbol", or Typst reports `unknown variable: mathrm`.
  'mathbf',
  'boldsymbol',
  'bm',
  'sqrt',
  'overline',
  'bar',
  'hat',
  'widehat',
  'vec',
  'dot',
  'ddot',
  'tilde',
  'underline',
  'mathcal',
  'mathfrak',
  'mathbb',
  'mathsf',
  'mathtt',
  'mathnormal'
])

/** Commands that take a base and then a script. */
const SUB_SUPER_COMMANDS = new Set(['underbrace', 'overbrace'])

// ---------------------------------------------------------------------------
// Typst output
// ---------------------------------------------------------------------------

/**
 * Matrix delimiters are a *pair*, which inside math has to be written as a
 * code expression (`#(...)`): a bare `("(", ")")` is parsed as content, and
 * `mat` rejects it with "expected array, none, symbol, or string".
 */
const DELIMITERS: Record<string, [string, string]> = {
  pmatrix: ['(', ')'],
  bmatrix: ['[', ']'],
  Bmatrix: ['{', '}'],
  vmatrix: ['|', '|'],
  Vmatrix: ['‖', '‖']
}

function typstOf(nodes: Node[]): string {
  return nodes.map(typstNode).join(' ')
}

/**
 * Whether one node prints as a single token that needs no grouping.
 *
 * A script argument and a one-child group both want "no parentheses where they
 * change nothing": `x^(2)` and `x^2` mean the same in Typst, and trimming the
 * parentheses with a regex is what turns `bold(1)` into the unknown variable
 * `bold1`. A `char` is atomic only when it is one letter or digit — `x^+` needs
 * its parentheses, or Typst reads `^` with the wrong argument.
 */
function atomic(node: Node): boolean {
  switch (node.type) {
    case 'char':
      return /^[A-Za-z0-9]$/.test(node.value)
    case 'symbol':
    case 'script':
    case 'text':
    case 'command':
    case 'environment':
      return true
    case 'group':
      return node.children.length === 1 && atomic(node.children[0])
    default:
      return false
  }
}

/** `(…)` only where grouping is actually needed. */
function typstGrouped(nodes: Node[]): string {
  if (nodes.length === 1 && atomic(nodes[0])) return typstNode(nodes[0])
  return `(${typstOf(nodes)})`
}

function typstNode(node: Node): string {
  switch (node.type) {
    case 'char':
      // Typst's `<`, `>`, `=`, `+`, `-` must stand alone to parse as operators.
      return node.value
    case 'group':
      return typstGrouped(node.children)
    case 'script': {
      const base = atomic(node.base) ? typstNode(node.base) : `(${typstNode(node.base)})`
      const sup = node.sup ? `^${typstGrouped(node.sup)}` : ''
      const sub = node.sub ? `_${typstGrouped(node.sub)}` : ''
      return `${base}${sub}${sup}`
    }
    case 'symbol':
      return GREEK[node.name] ?? OPERATORS[node.name] ?? node.name
    case 'command':
      return command(node)
    case 'text':
      if (node.upright) {
        return node.value.trim() ? `upright("${escapeString(node.value.trim())}")` : ''
      }
      return `"${escapeString(node.value)}"`
    case 'environment': {
      const cells = node.body.map((row) => row.map((cell) => typstOf(cell)).join(', ')).join('; ')
      const delimiter = DELIMITERS[node.name]
      return delimiter
        ? `mat(delim: #(("${delimiter[0]}", "${delimiter[1]}")), ${cells})`
        : `mat(${cells})`
    }
    default:
      return ''
  }
}

function command(node: Extract<Node, { type: 'command' }>): string {
  const args = node.args
  const arg = (index: number) => (args[index] ? typstOf(args[index]) : '')
  switch (node.name) {
    case 'frac':
      return `frac(${arg(0)}, ${arg(1)})`
    case 'binom':
      return `binom(${arg(0)}, ${arg(1)})`
    case 'sqrt':
      return `sqrt(${arg(0)})`
    case 'root':
      return `root(${arg(1)}, ${arg(0)})`
    case 'mathrm':
    case 'operatorname':
      return `upright(${arg(0)})`
    case 'mathcal':
    case 'mathbb':
    case 'mathfrak':
    case 'mathsf':
    case 'mathtt':
    case 'mathnormal':
      return arg(0)
    case 'mathbf':
    case 'boldsymbol':
    case 'bm':
      return `bold(${arg(0)})`
    case 'textbf':
      return `bold(${arg(0)})`
    case 'textit':
      return `italic(${arg(0)})`
    case 'overline':
    case 'bar':
      return `overline(${arg(0)})`
    case 'underline':
      return `underline(${arg(0)})`
    case 'hat':
    case 'widehat':
      return `hat(${arg(0)})`
    case 'tilde':
      return `tilde(${arg(0)})`
    case 'vec':
      return `arrow(${arg(0)})`
    case 'dot':
      return `dot(${arg(0)})`
    case 'ddot':
      return `dot.double(${arg(0)})`
    case 'underbrace':
      return `underbrace(${arg(0)})`
    case 'overbrace':
      return `overbrace(${arg(0)})`
    case 'overset':
    case 'stackrel':
      return `attach(${arg(1)}, t: ${arg(0)})`
    case 'underset':
      return `attach(${arg(1)}, b: ${arg(0)})`
    case '\\\\':
      return ';'
    case 'end':
      return ''
    default:
      return arg(0)
  }
}

/** A Typst string literal: only backslash and quote are special inside one. */
function escapeString(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

// ---------------------------------------------------------------------------
// Differential and multi-letter identifiers
// ---------------------------------------------------------------------------

/**
 * `dx` is not a Typst identifier, and neither is `dy`, `dt` or `dθ`. Typst's
 * own convention is `dif x`, so every `d`-followed-by-a-variable is rewritten —
 * after translation, so it only touches real formula text.
 */
function fixDifferentials(typst: string): string {
  // The variable has to be a *single* letter: `dot`, `dif` and `ddots` are
  // Typst names, and rewriting `d` inside them breaks the formula.
  return typst.replace(
    /(^|[\s(+\-=,;])(?:d|∂)\s*([A-Za-z\u0370-\u03ff])(?![A-Za-z])/g,
    (_match, lead: string, variable: string) => `${lead}dif ${variable}`
  )
}

export interface TypstMath {
  /** Typst source for the formula, without the `$…$` delimiters. */
  source: string
  /**
   * Why Typst would reject this formula, or null when it is fine.
   *
   * An unknown control sequence is the realistic case: it becomes a bare
   * identifier, and Typst refuses to compile an unknown variable. The caller
   * prints the LaTeX instead and counts the warning.
   */
  problem: string | null
}

/** Translates one formula and says whether the result will compile. */
export function translateMath(latex: string): TypstMath {
  const source = latex.trim()
  if (!source) return { source: '', problem: null }
  const parser = new LatexParser(source)
  let typst = typstOf(parser.parse())
  typst = fixDifferentials(typst)
  // Whitespace is insignificant in Typst math, so it is normalised for
  // readability — but a space before a bracket would reach the layout as a
  // thin gap, so brackets and separators are pulled tight.
  const normalized = typst
    .replace(/\s+/g, ' ')
    .replace(/\s+([),;\]])/g, '$1')
    .replace(/([(\[])\s+/g, '$1')
    // A unary minus reads better attached: `e^(-x)` not `e^(- x)`.
    .replace(/([(\[])- /g, '$1-')
    .trim()
  const unknown = parser.unknowns[0]
  return {
    source: normalized,
    problem: unknown ? `unknown command \\${unknown}` : balanced(normalized) ? null : 'unbalanced brackets'
  }
}

/** `typstMath` for callers that only want the source (tests, the editor). */
export function typstMath(latex: string): string {
  return translateMath(latex).source
}

function balanced(source: string): boolean {
  let depth = 0
  for (const character of source) {
    if (character === '(') depth += 1
    else if (character === ')') depth -= 1
    if (depth < 0) return false
  }
  return depth === 0
}
