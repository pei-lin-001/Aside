/**
 * How much the model may do to the reader's disk without being asked.
 *
 * A mode is a rule about *execution only*: the tool list and the system prompt
 * are identical in all four modes, because they sit in the cached prefix and a
 * branch inherits the main column's history byte for byte. Switching a mode
 * therefore never invalidates a provider's cache; it only changes what happens
 * when a call arrives.
 *
 * `ask` is the old behaviour (every write waits for a click); `workspace` is the
 * default: writing inside the project runs, anything else is refused. `full`
 * widens the sandbox to the whole disk except a small, fixed deny list. `read`
 * refuses every write outright. Reads are always allowed — they are what makes
 * an answer grounded — except that `full` is the only mode that reaches outside
 * the project.
 */

export const PERMISSION_MODES = ['read', 'ask', 'workspace', 'full'] as const

export type PermissionMode = (typeof PERMISSION_MODES)[number]

export const DEFAULT_PERMISSION_MODE: PermissionMode = 'workspace'

/** What the picker and the settings page call each mode; labels, not sentences. */
export const PERMISSION_LABELS: Record<PermissionMode, string> = {
  read: '只读',
  ask: '询问',
  workspace: '工作区可改',
  full: '完全权限'
}

export function normalizePermissionMode(value: unknown): PermissionMode {
  return PERMISSION_MODES.includes(value as PermissionMode)
    ? (value as PermissionMode)
    : DEFAULT_PERMISSION_MODE
}

/** Whether a write may start without the reader's click. */
export function runsWithoutAsking(mode: PermissionMode): boolean {
  return mode === 'workspace' || mode === 'full'
}

/** Whether a mode can write at all; a write in `read` is refused, not queued. */
export function allowsWrites(mode: PermissionMode): boolean {
  return mode !== 'read'
}

/**
 * The paths a write may never touch, in every mode. Compared after resolving
 * both sides to real paths, so a symlink into one of them is refused too.
 * Kept short and specific: a long list of guesses would lock folders the reader
 * never mentioned, and the reader can always grant a write by hand in `ask`.
 */
const DENY_SUFFIXES = [
  '/.ssh',
  '/.gnupg',
  '/.aws',
  '/.config/gh',
  '/Library/Keychains',
  '/Library/Application Support/study-chat',
  '/Library/Cookies',
  '/Library/Messages',
  '/Library/Mail'
]

/**
 * Whether `target` lies inside `root`. Separator-aware, so `/a/bc` is not
 * inside `/a/b`.
 */
export function isInsidePath(root: string, target: string): boolean {
  const base = root.endsWith('/') ? root.slice(0, -1) : root
  return target === base || target.startsWith(`${base}/`)
}

/**
 * Whether a write to `full` (an already resolved absolute path) is forbidden
 * outright. `userData` comes from the app, `home` from the OS: the deny list is
 * derived from them rather than hard-coded to one machine.
 */
export function isProtectedPath(full: string, options: { userData?: string; home?: string } = {}): boolean {
  const target = full.replace(/\\/g, '/')
  if (options.userData && isInsidePath(options.userData.replace(/\\/g, '/'), target)) return true
  if (!options.home) return DENY_SUFFIXES.some((suffix) => target === suffix || target.endsWith(suffix))
  const home = options.home.replace(/\\/g, '/').replace(/\/$/, '')
  return DENY_SUFFIXES.some((suffix) => isInsidePath(`${home}${suffix}`, target))
}

/**
 * Why this call may not run, as the one line the model is told, or undefined
 * when it may. `root` is the project the conversation lives in (absent outside
 * a project) and `target` is the absolute path a path-taking tool would touch.
 */
export function refusalFor(input: {
  mode: PermissionMode
  mutates: boolean
  /** The project root, when the conversation has one. */
  root?: string
  /** The resolved absolute path the call would touch, when it names one. */
  target?: string
  options?: { userData?: string; home?: string }
}): string | undefined {
  const { mode, mutates, root, target } = input
  if (mutates) {
    if (mode === 'read') return '当前是只读模式：写入被拒绝。说明你想改什么，让读者切换权限模式或自己动手。'
    if (mode === 'ask' || mode === 'workspace') {
      if (!root) return '这场对话没有项目目录：文件工具不可用。'
      if (target && !isInsidePath(root, target))
        return `只允许修改项目里的文件：${root}`
    }
  }
  if (target && isProtectedPath(target, input.options ?? {}))
    return '这个路径不允许写入：换一个位置，或让读者自己处理。'
  return undefined
}
