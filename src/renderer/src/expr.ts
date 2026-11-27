/**
 * A tiny arithmetic evaluator for `data-plot`.
 *
 * Model-written expressions run in the page, so the language is closed on
 * purpose: numbers, variables, `+ - * / ^`, a fixed set of functions. Parsing
 * is recursive descent into closures — the curve is sampled hundreds of times
 * per slider tick, so the text must be read once and the result called many
 * times. No `eval`, no `new Function`.
 */

export type Scope = Record<string, number>
export type Compiled = (scope: Scope) => number

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  exp: Math.exp,
  log: Math.log,
  sqrt: Math.sqrt,
  abs: Math.abs,
  floor: Math.floor,
  min: Math.min,
  max: Math.max
}

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E }

type Token = { kind: 'num'; value: number } | { kind: 'id'; name: string } | { kind: 'op'; op: string }

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/
  let at = 0
  while (at < source.length) {
    const char = source[at]
    if (/\s/.test(char)) {
      at++
      continue
    }
    const rest = source.slice(at)
    const number = NUMBER.exec(rest)
    if (number) {
      tokens.push({ kind: 'num', value: Number(number[0]) })
      at += number[0].length
      continue
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)
    if (id) {
      tokens.push({ kind: 'id', name: id[0] })
      at += id[0].length
      continue
    }
    if ('+-*/^(),'.includes(char)) {
      tokens.push({ kind: 'op', op: char })
      at++
      continue
    }
    throw new Error(`表达式里有无法识别的字符「${char}」（位置 ${at}）`)
  }
  return tokens
}

/**
 * Grammar, loosest to tightest:
 *   sum    := product (('+'|'-') product)*
 *   product:= unary (('*'|'/') unary)*
 *   unary  := '-' unary | '+' unary | power
 *   power  := atom ('^' unary)?        right-associative; `-x^2` is -(x^2) and `2^-3` works
 *   atom   := number | name | name '(' args ')' | '(' sum ')'
 */
export function compile(source: string): Compiled {
  const tokens = tokenize(source)
  let at = 0

  const peekOp = () => {
    const token = tokens[at]
    return token?.kind === 'op' ? token.op : null
  }
  const takeOp = (op: string) => {
    if (peekOp() !== op) return false
    at++
    return true
  }
  const expectOp = (op: string) => {
    if (!takeOp(op)) throw new Error(`表达式缺少「${op}」`)
  }

  function sum(): Compiled {
    let left = product()
    for (;;) {
      if (takeOp('+')) {
        const a = left
        const b = product()
        left = (scope) => a(scope) + b(scope)
      } else if (takeOp('-')) {
        const a = left
        const b = product()
        left = (scope) => a(scope) - b(scope)
      } else return left
    }
  }

  function product(): Compiled {
    let left = unary()
    for (;;) {
      if (takeOp('*')) {
        const a = left
        const b = unary()
        left = (scope) => a(scope) * b(scope)
      } else if (takeOp('/')) {
        const a = left
        const b = unary()
        left = (scope) => a(scope) / b(scope)
      } else return left
    }
  }

  function unary(): Compiled {
    if (takeOp('-')) {
      const inner = unary()
      return (scope) => -inner(scope)
    }
    if (takeOp('+')) return unary()
    return power()
  }

  function power(): Compiled {
    const base = atom()
    if (!takeOp('^')) return base
    // The exponent goes through `unary`, so `2^-3` parses and `2^3^2` is 2^(3^2).
    const exponent = unary()
    return (scope) => Math.pow(base(scope), exponent(scope))
  }

  function atom(): Compiled {
    const token = tokens[at]
    if (!token) throw new Error('表达式在这里意外结束')
    if (token.kind === 'num') {
      at++
      const value = token.value
      return () => value
    }
    if (token.kind === 'id') {
      at++
      const name = token.name
      if (peekOp() === '(') {
        const fn = Object.prototype.hasOwnProperty.call(FUNCTIONS, name) ? FUNCTIONS[name] : undefined
        if (!fn) throw new Error(`不支持的函数「${name}」`)
        at++
        const args: Compiled[] = []
        if (!takeOp(')')) {
          do args.push(sum())
          while (takeOp(','))
          expectOp(')')
        }
        if (name !== 'min' && name !== 'max' && args.length !== 1)
          throw new Error(`函数「${name}」需要 1 个参数，收到 ${args.length} 个`)
        if (args.length === 0) throw new Error(`函数「${name}」至少需要 1 个参数`)
        if (args.length === 1) {
          const [a] = args
          return (scope) => fn(a(scope))
        }
        return (scope) => fn(...args.map((arg) => arg(scope)))
      }
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, name)) {
        const value = CONSTANTS[name]
        return () => value
      }
      return (scope) => {
        // Own properties only: `constructor` must not resolve to a function.
        if (!Object.prototype.hasOwnProperty.call(scope, name)) throw new Error(`未定义的变量「${name}」`)
        return scope[name]
      }
    }
    if (token.op === '(') {
      at++
      const inner = sum()
      expectOp(')')
      return inner
    }
    throw new Error(`表达式里「${token.op}」出现的位置不对`)
  }

  const result = sum()
  if (at < tokens.length) {
    const token = tokens[at]
    throw new Error(`表达式末尾多出「${token.kind === 'op' ? token.op : token.kind === 'id' ? token.name : token.value}」`)
  }
  return result
}

/** One-shot convenience for callers that evaluate once. */
export function evaluate(source: string, scope: Scope = {}): number {
  return compile(source)(scope)
}
