/**
 * `pnpm dbg` argument parsing: flags, place shorthands, act shorthands and
 * sizes.
 *
 * Pure on purpose — no socket, no Electron, no filesystem — so that the shapes
 * the CLI promises can be checked in `tests/dbgCli.test.mjs` without launching
 * anything. The contract types these produce live in `src/shared/debug.ts`.
 */

/** Flags that always take the next token as their value. */
const VALUE_FLAGS = new Set([
  'id',
  'seed',
  'w',
  'theme',
  'state',
  'shot',
  'since',
  'timeout',
  // `dbg note` / `dbg usage`: the fault a sentence names, the command it is
  // about, and which worker is asking. Values, not booleans — `--kind wrong`
  // with `wrong` read as a positional would log a note about nothing.
  'kind',
  'cmd',
  'who',
  // `dbg eval --file <path>`: the script a step of `dbg run` would otherwise
  // have to pass through two layers of quoting.
  'file',
  // `dbg eval --need <selector>`: the state the eval insists on seeing first.
  'need'
])

/**
 * `argv` → `{ positionals, flags }`. `--flag value`, `--flag=value`, and a
 * boolean flag with no value (`--md`, `--audit`, `--os`, `--keep`).
 */
export function parseArgs(argv) {
  const positionals = []
  const flags = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    // A bare `-` is "read it from stdin" (`dbg run -`), not a flag with no name.
    if (token === '-' || !token.startsWith('-')) {
      positionals.push(token)
      continue
    }
    let name = token.replace(/^--?/, '')
    let value = true
    const equals = name.indexOf('=')
    if (equals >= 0) {
      value = name.slice(equals + 1)
      name = name.slice(0, equals)
    } else if (VALUE_FLAGS.has(name)) {
      const next = argv[index + 1]
      if (next === undefined || next.startsWith('--')) throw new Error(`--${name} 缺少值`)
      value = next
      index += 1
    }
    if (name in flags) {
      const previous = flags[name]
      flags[name] = Array.isArray(previous) ? [...previous, value] : [previous, value]
    } else flags[name] = value
  }
  return { positionals, flags }
}

/** The place shorthands `goto` accepts, as typed on the command line. */
export const PLACE_SHORTHANDS = [
  'conversation:<标题或 id>',
  'library',
  'paper:<标题或 id>',
  'manuscripts',
  'manuscript:<标题或文件夹>',
  'file:<路径>',
  'notes:session|all',
  'settings:<页签>'
]

export const SETTINGS_TABS = ['模型预设', '供应商', '指令', '阅读', '用量', '数据']

/**
 * `library`, `paper:<标题>` … → a place to resolve against the seed's own data.
 * A shorthand that names nothing is an error here, not a silent no-op: a
 * mistyped title must not send the session somewhere else.
 */
export function parsePlace(shorthand) {
  if (typeof shorthand !== 'string' || !shorthand.trim())
    throw new Error(`缺少地方，可用的是：${PLACE_SHORTHANDS.join('、')}`)
  const text = shorthand.trim()
  const colon = text.indexOf(':')
  const head = colon < 0 ? text : text.slice(0, colon)
  const rest = colon < 0 ? '' : text.slice(colon + 1).trim()
  const need = () => {
    if (!rest) throw new Error(`${head}: 后面缺少值`)
    return rest
  }
  switch (head) {
    case 'conversation':
      return { kind: 'conversation', ref: need() }
    case 'library':
      return { kind: 'library' }
    case 'paper':
      return { kind: 'paper', ref: need() }
    case 'manuscripts':
      return { kind: 'manuscripts' }
    case 'manuscript':
      return { kind: 'manuscript', ref: need() }
    case 'file':
      return { kind: 'projectFile', path: need() }
    case 'notes': {
      const scope = rest || 'session'
      if (scope !== 'session' && scope !== 'all') throw new Error(`notes: 只能是 session 或 all，收到 ${scope}`)
      return { kind: 'notes', scope }
    }
    case 'settings': {
      const tab = rest || SETTINGS_TABS[0]
      if (!SETTINGS_TABS.includes(tab))
        throw new Error(`settings: 页签只能是 ${SETTINGS_TABS.join('、')}，收到 ${tab}`)
      return { kind: 'settings', tab }
    }
    default:
      throw new Error(`不认识的地方 ${shorthand}，可用的是：${PLACE_SHORTHANDS.join('、')}`)
  }
}

/** `library-row[2]` → `{ landmark: 'library-row', index: 2 }`. */
export function parseLandmark(text) {
  const match = /^([a-z][a-z-]*)(?:\[(\d+)\])?$/.exec(text ?? '')
  if (!match) throw new Error(`地标写法是 <landmark> 或 <landmark>[i]，收到 ${text}`)
  return { landmark: match[1], ...(match[2] === undefined ? {} : { index: Number(match[2]) }) }
}

/**
 * `page-head control=导出` → the landmark part plus the labelled control inside
 * it. The label may hold spaces and `=`; it is everything after `control=`.
 */
function parseTarget(text) {
  const marker = ' control='
  const at = text.indexOf(marker)
  if (at < 0) return { target: parseLandmark(text), control: undefined }
  const control = text.slice(at + marker.length).trim()
  if (!control) throw new Error('control= 后面缺少控件的名字，例如 control=导出')
  return { target: parseLandmark(text.slice(0, at).trim()), control }
}

/**
 * `act` shorthands: `hover:<landmark>[i]`, `click:…`, `rclick:…`, `type:<text>`,
 * `select:…`, `drag:<landmark>[i]:dx,dy`, `key:<keys>`.
 *
 * `hover`, `click` and `rclick` also take ` control=<aria-label>`: the labelled
 * control inside that landmark, which is how a test names a toolbar button
 * without knowing its class (`'click:page-head control=导出'`).
 */
export function parseAct(shorthand) {
  const text = String(shorthand ?? '').trim()
  const colon = text.indexOf(':')
  if (colon < 0)
    throw new Error(
      'act 的写法是 hover:<landmark> / click:<landmark> / rclick:<landmark> / select:<landmark> / drag:<landmark>:dx,dy / key:<keys> / type:<文字>'
    )
  const kind = text.slice(0, colon)
  const rest = text.slice(colon + 1).trim()
  switch (kind) {
    case 'hover':
    case 'click':
    case 'rclick': {
      const { target, control } = parseTarget(rest)
      return { kind, ...target, ...(control === undefined ? {} : { control }) }
    }
    case 'select':
      return { kind: 'selectText', ...parseLandmark(rest) }
    case 'drag': {
      const at = rest.lastIndexOf(':')
      if (at < 0) throw new Error('drag 的写法是 drag:<landmark>[i]:dx,dy')
      const target = parseLandmark(rest.slice(0, at).trim())
      const [dx, dy] = rest
        .slice(at + 1)
        .split(',')
        .map((value) => Number(value.trim()))
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('drag 的位移要写成 dx,dy 两个数')
      return { kind: 'drag', ...target, dx, dy }
    }
    case 'key':
      return { kind: 'key', keys: normalizeKeys(rest) }
    case 'type': {
      // The text is taken verbatim: leading spaces are how a test types " 甲".
      // Only an empty entry is an error, and a blank-looking one is not a
      // request to type nothing.
      const body = text.slice(colon + 1)
      if (!body.trim()) throw new Error('type: 后面缺少要输入的文字')
      return { kind: 'type', text: body }
    }
    default:
      throw new Error(`不认识的 act 类型 ${kind}`)
  }
}

/**
 * The modifiers a key chord can start with. Playwright takes chords as
 * `Shift+ArrowDown`; a person writes `Shift-ArrowDown` at least as often, and
 * nine calls in the first round failed on exactly that (`keyboard.press:
 * Unknown key: "Shift-ArrowDown"`), so both spellings are the same key here.
 */
const KEY_MODIFIERS = new Set(['Shift', 'Alt', 'Meta', 'Control', 'Ctrl', 'Cmd', 'Command'])

/**
 * `Shift-ArrowDown` → `Shift+ArrowDown`; anything already using `+` is left
 * alone. Only the first `-` is a candidate for a modifier separator: `a-b` is
 * not a chord and stays the key Playwright may or may not know.
 */
export function normalizeKeys(keys) {
  const text = String(keys ?? '').trim()
  if (!text) throw new Error('key: 后面缺少按键，例如 key:Enter')
  if (text.includes('+')) return text
  const dash = text.indexOf('-')
  if (dash < 0) return text
  const head = text.slice(0, dash)
  if (!KEY_MODIFIERS.has(head)) return text
  return `${head}+${text.slice(dash + 1)}`
}

/**
 * `geom`'s target: a landmark address (`we-page[0]`) or a CSS selector
 * (`[data-landmark="we-page"]`, `.we-sheet`).
 *
 * The rule is the spelling, not a lookup: lowercase letters and dashes only —
 * optionally with `[i]` — is a landmark, everything else is a selector. Whether
 * that landmark exists is the page's answer to give (`dbg geom`).
 */
export function parseGeomTarget(text) {
  const value = String(text ?? '').trim()
  if (!value) throw new Error('geom 需要一个地标或 CSS 选择器，例如 geom we-page[0]')
  if (/^[a-z][a-z-]*(?:\[\d+\])?$/.test(value)) return { kind: 'landmark', ...parseLandmark(value) }
  return { kind: 'css', selector: value }
}

/** `--state rest` / `hover:<landmark>[i]` / `overlay:<id>` / `select:<landmark>[i]`. */
export function parseUiState(shorthand) {
  const text = String(shorthand ?? '').trim()
  if (!text || text === 'rest') return { kind: 'rest' }
  const colon = text.indexOf(':')
  if (colon < 0) throw new Error('--state 的写法是 rest / hover:<landmark>[i] / overlay:<id> / select:<landmark>[i]')
  const kind = text.slice(0, colon)
  const rest = text.slice(colon + 1).trim()
  if (kind === 'hover') return { kind: 'hover', ...parseLandmark(rest) }
  if (kind === 'select') return { kind: 'selectText', ...parseLandmark(rest) }
  if (kind === 'overlay') {
    if (!rest) throw new Error('overlay: 后面缺少浮层名')
    return { kind: 'overlay', overlay: rest }
  }
  throw new Error(`不认识的 --state 类型 ${kind}`)
}

/**
 * `--need <selector>` / a step's `need`: the selectors an `eval` insists on
 * seeing before it runs. Repeated flags are one list, because one eval may need
 * a row, a panel and a chip at once; an empty selector is an error rather than a
 * check that always passes.
 */
export function parseNeed(value) {
  if (value === undefined) return []
  const list = Array.isArray(value) ? value : [value]
  return list.map((item) => {
    const selector = typeof item === 'string' ? item.trim() : ''
    if (!selector) throw new Error(`--need 需要一个 CSS 选择器，收到 ${JSON.stringify(item)}`)
    return selector
  })
}

/**
 * The `--need` selectors the page did not satisfy: nothing matched, or nothing
 * matched had a non-zero box (a `display: none` row is not the state a probe
 * meant to check). Kept on this side of the socket so a unit test can pin the
 * verdict without a window.
 */
export function needMissing(readings) {
  return readings.filter((reading) => !reading.visible).map((reading) => reading.selector)
}

/** `900x800` → `{ w: 900, h: 800 }`. */
export function parseSize(spec) {
  const match = /^(\d+)\s*[x×]\s*(\d+)$/.exec(String(spec ?? '').trim())
  if (!match) throw new Error(`尺寸要写成 <宽>x<高>，例如 900x800，收到 ${spec}`)
  const w = Number(match[1])
  const h = Number(match[2])
  if (w < 200 || h < 200) throw new Error(`尺寸太小：${w}x${h}`)
  return { w, h }
}

