/*
 * 旁问 · style tiles
 *
 * Three things live here:
 *   1. a spring solver (visualDuration + bounce -> WAAPI keyframes / linear()),
 *   2. the control strip that rewrites the page's data-* attributes and syncs
 *      the three iframes in 并排 view,
 *   3. a contrast audit that prints every required pair and refuses to stay
 *      quiet if one is below its target.
 */

// ---------------------------------------------------------------------------
// Spring
// ---------------------------------------------------------------------------

/**
 * Apple's two parameters, as one damped oscillator.
 *
 * `visualDuration` is the time the motion should read as taking; `bounce` is
 * how far it overshoots (0 = critically damped, 0.5 = springy). Unit mass, so
 * stiffness is ω² and damping is 2ζω. The solver integrates the homogeneous
 * solution in closed form, which is exact for a linear spring and needs no
 * per-frame stepping.
 */
function springProgress(visualDuration, bounce, samples = 64) {
  const zeta = 1 - Math.min(Math.max(bounce, 0), 0.5)
  const omega = (2 * Math.PI) / visualDuration
  // Let a bouncy spring finish its overshoot; a flat one needs no tail.
  const span = visualDuration * (bounce > 0 ? 1.6 : 1.15)
  const out = []
  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * span
    let x
    if (zeta >= 0.999) {
      // Critically damped: x = (1 + ωt) e^(-ωt)
      x = (1 + omega * t) * Math.exp(-omega * t)
    } else {
      // Under-damped: x = e^(-ζωt)(cos ωd t + (ζω/ωd) sin ωd t)
      const wd = omega * Math.sqrt(1 - zeta * zeta)
      x = Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t))
    }
    out.push({ t, p: 1 - x })
  }
  // Land exactly on the resting state: a keyframe that stops at 0.998 reads as
  // a twitch when the element is parked afterwards.
  out[out.length - 1].p = 1
  return { points: out, duration: span }
}

/** A CSS `linear()` easing string from the same solver. */
function linearEasing(visualDuration, bounce) {
  const { points } = springProgress(visualDuration, bounce, 40)
  const stops = points.map(({ t, p }) => `${p.toFixed(4)} ${((t / points.at(-1).t) * 100).toFixed(1)}%`)
  return `linear(${stops.join(', ')})`
}

/** WAAPI keyframes for a transform/opacity spring from `from` to `to`. */
function springFrames(visualDuration, bounce, from, to) {
  const { points } = springProgress(visualDuration, bounce)
  return points.map(({ t, p }) => ({
    offset: t / points.at(-1).t,
    ...Object.fromEntries(Object.keys(to).map((k) => [k, from[k] + (to[k] - from[k]) * p]))
  }))
}

const PRESETS = {
  smooth: { visualDuration: 0.4, bounce: 0 },
  snappy: { visualDuration: 0.28, bounce: 0.15 },
  bouncy: { visualDuration: 0.36, bounce: 0.3 }
}

// ---------------------------------------------------------------------------
// Page state
// ---------------------------------------------------------------------------

const root = document.documentElement
const params = new URLSearchParams(location.search)
const state = {
  dir: params.get('dir') ?? 'A',
  theme: params.get('theme') ?? 'light',
  ui: params.get('ui') ?? 'inter',
  mat: params.get('mat') ?? '0',
  spring: params.get('spring') ?? 'smooth',
  rm: params.get('rm') ?? '0',
  view: params.get('view') ?? 'single'
}
const EMBED = params.get('embed') === '1'

const reducedMotion = () =>
  state.rm === '1' || window.matchMedia('(prefers-reduced-motion: reduce)').matches

function applyState() {
  root.dataset.dir = state.dir
  root.dataset.theme = state.theme
  root.dataset.ui = state.ui
  root.dataset.mat = state.mat
  root.dataset.spring = state.spring
  root.dataset.rm = state.rm
  root.dataset.view = state.view

  const preset = PRESETS[state.spring] ?? PRESETS.smooth
  const springEase = linearEasing(preset.visualDuration, preset.bounce)
  const style = root.style
  if (reducedMotion()) {
    style.setProperty('--dur-fast', '150ms')
    style.setProperty('--dur-med', '150ms')
    style.setProperty('--dur-slow', '150ms')
    style.setProperty('--ease-out', 'ease-out')
    style.setProperty('--spring', 'ease-out')
  } else {
    style.setProperty('--dur-fast', `${(preset.visualDuration * 0.45).toFixed(3)}s`)
    style.setProperty('--dur-med', `${(preset.visualDuration * 0.7).toFixed(3)}s`)
    style.setProperty('--dur-slow', `${preset.visualDuration.toFixed(3)}s`)
    style.setProperty('--ease-out', springEase)
    style.setProperty('--spring', springEase)
  }

  for (const seg of document.querySelectorAll('.seg')) {
    for (const btn of seg.querySelectorAll('button')) {
      btn.classList.toggle('is-on', btn.dataset.v === state[seg.dataset.key])
      btn.setAttribute('aria-pressed', String(btn.dataset.v === state[seg.dataset.key]))
    }
  }

  const bp = document.getElementById('bench-params')
  if (bp) {
    bp.textContent = reducedMotion()
      ? '减少动态效果 · 150 ms'
      : `${state.spring} · ${preset.visualDuration.toFixed(2)} s · bounce ${preset.bounce}`
  }

  if (!EMBED) syncUrl()
}

/** The address stays shareable: every control is a query parameter. */
function syncUrl() {
  const next = new URLSearchParams(location.search)
  for (const [k, v] of Object.entries(state)) next.set(k, v)
  if (state.view === 'single') next.delete('view')
  history.replaceState(null, '', `${location.pathname}?${next.toString()}`)
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

const DIRS = ['A', 'B', 'C']

function bindControls() {
  for (const seg of document.querySelectorAll('.seg')) {
    seg.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-v]')
      if (!btn) return
      const key = seg.dataset.key
      if (key === 'view' && btn.dataset.v === 'side' && EMBED) return
      state[key] = btn.dataset.v
      applyState()
      if (key === 'view') renderView()
      if (key === 'dir' || key === 'theme' || key === 'mat') runContrastAudit()
    })
  }

  for (const btn of document.querySelectorAll('[data-play]')) {
    btn.addEventListener('click', () => playDemo(btn.dataset.play))
  }

  // The mini tab strip is a control of its own; clicking it is the demo.
  const tabs = document.querySelector('[data-tabs]')
  tabs?.addEventListener('click', (event) => {
    const btn = event.target.closest('.mini-tab')
    if (!btn) return
    selectTab(btn)
  })
}

function renderView() {
  const side = document.getElementById('side')
  if (!side) return
  if (state.view !== 'side' || EMBED) {
    side.hidden = true
    side.replaceChildren()
    return
  }
  side.hidden = false
  const frames = DIRS.map((dir) => {
    const wrap = document.createElement('div')
    wrap.className = 'side-frame'
    const frame = document.createElement('iframe')
    const q = new URLSearchParams({
      dir,
      theme: state.theme,
      ui: state.ui,
      mat: state.mat,
      spring: state.spring,
      rm: state.rm,
      embed: '1'
    })
    frame.src = `index.html?${q.toString()}`
    frame.title = `方向 ${dir}`
    frame.loading = 'eager'
    wrap.append(frame)
    return { wrap, frame }
  })
  side.replaceChildren(...frames.map((f) => f.wrap))

  // Three windows across the viewport, each scaled as one block. The frames are
  // laid out at 1280 wide and scaled to fit, so the three read side by side on
  // one screen without any of the sample reflowing.
  const fit = () => {
    const sideEl = document.getElementById('side')
    const gap = 16
    const avail = sideEl.clientWidth || window.innerWidth - 40
    const scale = Math.min(0.44, (avail - gap * 2) / (1280 * 3))
    sideEl.style.setProperty('--side-w', `${Math.round(1280 * scale)}px`)
    sideEl.style.setProperty('--side-h', `${Math.round(1216 * scale)}px`)
    for (const { frame } of frames) {
      // The frame lays out at 1280 and scales down as one block: the sample
      // inside never reflows, so the three tiles stay comparable.
      frame.style.transform = `scale(${scale})`
    }
  }
  fit()
  window.addEventListener('resize', fit)
}

// ---------------------------------------------------------------------------
// Motion demos
// ---------------------------------------------------------------------------

const springOf = () => PRESETS[state.spring] ?? PRESETS.smooth

function animate(el, frames, options) {
  const anim = el.animate(frames, { fill: 'both', ...options })
  return anim.finished.finally(() => {
    anim.cancel()
  })
}

/** A fade is the one motion that survives 减少动态效果. */
function fade(el, from, to, ms = 150) {
  return animate(el, [{ opacity: from }, { opacity: to }], { duration: ms, easing: 'ease-out' })
}

async function playPop() {
  const pop = document.querySelector('[data-pop]')
  if (!pop) return
  if (reducedMotion()) {
    pop.style.transform = ''
    await fade(pop, 0, 1)
    return
  }
  const { visualDuration, bounce } = springOf()
  pop.style.transformOrigin = '18% 0'
  await animate(pop, [{ opacity: 0 }, { opacity: 1 }], {
    duration: visualDuration * 700,
    easing: linearEasing(visualDuration, bounce)
  })
  await animate(
    pop,
    springFrames(visualDuration, bounce, { opacity: 0.4, scale: 0.94 }, { opacity: 1, scale: 1 }).map(
      (f) => ({ ...f, transform: `scale(${f.scale})` })
    ),
    { duration: visualDuration * 1000, easing: 'linear' }
  )
}

let tabIndex = 0
function selectTab(btn) {
  const strip = btn.closest('[data-tabs]')
  const pill = strip.querySelector('[data-pill]')
  const tabs = [...strip.querySelectorAll('.mini-tab')]
  const target = tabs.indexOf(btn)
  const from = pill.getBoundingClientRect()
  for (const t of tabs) {
    const on = t === btn
    t.classList.toggle('is-on', on)
    t.setAttribute('aria-selected', String(on))
  }
  const to = btn.getBoundingClientRect()
  const dx = to.left - from.left
  tabIndex = target
  pill.style.width = `${to.width}px`
  if (reducedMotion()) {
    pill.style.transform = `translateX(${dx}px)`
    fade(strip.querySelector('[data-pane]'), 0.4, 1)
    return
  }
  const { visualDuration, bounce } = springOf()
  animate(
    pill,
    springFrames(visualDuration, bounce, { x: 0, s: 1 }, { x: dx, s: 1 }).map((f) => ({
      offset: f.offset,
      transform: `translateX(${f.x}px)`
    })),
    { duration: visualDuration * 1000, easing: 'linear' }
  ).then(() => {
    pill.style.transform = `translateX(${dx}px)`
  })
  fade(strip.querySelector('[data-pane]'), 0.35, 1, visualDuration * 500)
}

let listBusy = false
async function playList() {
  const list = document.querySelector('[data-list]')
  if (!list || listBusy) return
  listBusy = true
  const rows = [...list.children]
  const doomed = rows[rows.length - 1]
  const preset = springOf()
  const ease = reducedMotion()
    ? 'ease-out'
    : `linear(${springProgress(preset.visualDuration, preset.bounce, 24).points
        .map(({ t, p }) => `${p.toFixed(4)} ${((t / preset.visualDuration) * 100).toFixed(1)}%`)
        .join(', ')})`
  const ms = reducedMotion() ? 150 : preset.visualDuration * 1000

  if (reducedMotion()) {
    // One fade out, then one fade in: no height, no neighbours moving.
    await fade(doomed, 1, 0)
    const row = makeRow('训练曲线与学习率')
    row.style.height = '28px'
    list.append(row)
    await fade(row, 0, 1)
    listBusy = false
    return
  }

  const h = doomed.getBoundingClientRect().height
  const anim = doomed.animate(
    [
      { height: `${h}px`, opacity: 1, transform: 'translateY(0)' },
      { height: '0px', opacity: 0, transform: 'translateY(-4px)' }
    ],
    { duration: ms, easing: ease, fill: 'both' }
  )
  await anim.finished
  doomed.remove()
  anim.cancel()

  const row = makeRow('训练曲线与学习率')
  row.style.height = '0px'
  row.style.opacity = '0'
  list.append(row)
  const h2 = 28
  await row.animate(
    [
      { height: '0px', opacity: 0 },
      { height: `${h2}px`, opacity: 1 }
    ],
    { duration: ms, easing: ease, fill: 'both' }
  ).finished
  row.style.height = ''
  row.style.opacity = ''
  listBusy = false
}

function makeRow(label) {
  const row = document.createElement('div')
  row.className = 'mini-row is-enter'
  row.innerHTML = '<span class="mini-dot" aria-hidden="true"></span><span class="mini-label"></span>'
  row.querySelector('.mini-label').textContent = label
  return row
}

async function playBranch() {
  const card = document.querySelector('[data-branch]')
  if (!card) return
  const preset = springOf()
  const ms = reducedMotion() ? 150 : preset.visualDuration * 1000
  if (reducedMotion()) {
    card.style.height = ''
    card.style.opacity = ''
    await fade(card, 0, 1)
    return
  }
  const full = card.getBoundingClientRect().height
  card.style.height = `${full}px`
  const ease = linearEasing(preset.visualDuration, preset.bounce)
  await card.animate(
    [
      { height: '0px', opacity: 0, transform: 'translateY(-6px) scale(0.98)' },
      { height: `${full}px`, opacity: 1, transform: 'translateY(0) scale(1)' }
    ],
    { duration: ms, easing: ease, fill: 'both' }
  ).finished.repeat(1)
  card.style.height = ''
}

function playDemo(name) {
  if (name === 'pop') return playPop()
  if (name === 'tabs') {
    const tabs = [...document.querySelectorAll('.mini-tab')]
    return selectTab(tabs[(tabIndex + 1) % tabs.length])
  }
  if (name === 'list') return playList()
  if (name === 'branch') return playBranch()
}

// ---------------------------------------------------------------------------
// Contrast audit
// ---------------------------------------------------------------------------

function parseHex(value) {
  const v = value.trim().replace('#', '')
  if (v.length === 3) return v.split('').map((c) => parseInt(c + c, 16))
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16))
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((c) => {
    const x = c / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

function token(name) {
  return getComputedStyle(root).getPropertyValue(name).trim()
}

/** A translucent material over the desk: composite, then measure the text on it. */
function over(fg, alpha, bg) {
  return fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha)))
}

function runContrastAudit() {
  const ink = parseHex(token('--ink'))
  const ink2 = parseHex(token('--ink-2'))
  const ink3 = parseHex(token('--ink-3'))
  const accentInk = parseHex(token('--accent-ink'))
  const accent = parseHex(token('--accent'))
  const onAccent = parseHex(token('--on-accent'))
  const asideInk = parseHex(token('--aside-ink'))
  const asideWash = parseHex(token('--aside-wash'))
  const sheet = parseHex(token('--sheet'))
  const canvas = parseHex(token('--canvas'))
  const rail = parseHex(token('--rail'))
  // With material on, every chrome region paints the same tint over the desk;
  // the region's own colour is what shows when it is off. The audit checks the
  // material state, so the tint is the layer, not the rail colour.
  const tint = parseHex(token('--mat-tint'))

  // The material never gets a colour of its own: it is the chrome tint over the
  // desk, so the audit composites each desk field and keeps the worst result.
  // Averaging would flatter a translucent panel sitting on the lightest patch.
  const alpha = Number(token('--mat-alpha')) || 0.7
  const desks = ['--desk-1', '--desk-2', '--desk-3'].map((name) => parseHex(token(name)))
  const worstOn = (fg, tint) => {
    let worst = Infinity
    let at = null
    for (const desk of desks) {
      const composite = over(tint, alpha, desk)
      const value = contrast(fg, composite)
      if (value < worst) {
        worst = value
        at = composite
      }
    }
    return { value: worst, background: at }
  }

  const chromePairs = [
    ['正文 / 材质侧栏', ink, tint, 7],
    ['次要 / 材质侧栏', ink2, tint, 4.5],
    ['三级 / 材质侧栏', ink3, tint, 4.5]
  ].map(([pair, fg, tint, min]) => {
    const { value, background } = worstOn(fg, tint)
    return { pair, fg, bg: background, value, min }
  })

  const solidPairs = [
    ['正文 / 纸面', ink, sheet, 7],
    ['正文 / 桌面', ink, canvas, 7],
    ['正文 / 侧栏', ink, rail, 7],
    ['次要 / 桌面', ink2, canvas, 4.5],
    ['次要 / 纸面', ink2, sheet, 4.5],
    ['三级 / 桌面', ink3, canvas, 4.5],
    ['三级 / 纸面', ink3, sheet, 4.5],
    ['强调文字 / 纸面', accentInk, sheet, 4.5],
    ['发送图标 / 强调底', onAccent, accent, 4.5],
    ['旁问文字 / 朱底', asideInk, asideWash, 4.5]
  ].map(([pair, fg, bg, min]) => ({ pair, fg, bg, value: contrast(fg, bg), min }))

  const rows = [...solidPairs, ...chromePairs].map(({ pair, fg, bg, value, min }) => ({
    配对: pair,
    前景: hex(fg),
    背景: hex(bg),
    对比度: Number(value.toFixed(2)),
    要求: min,
    结果: value >= min ? '通过' : '不通过'
  }))

  const failures = rows.filter((r) => r['结果'] === '不通过')
  window.__contrast = { dir: state.dir, theme: state.theme, rows, failures: failures.length }
  console.table(rows)
  console.log(
    `[contrast] ${state.dir} / ${state.theme}: ${
      failures.length === 0 ? '全部通过' : `${failures.length} 项不通过`
    }`
  )
  return failures
}

/** #rrggbb from an [r, g, b] triple. */
function hex(rgb) {
  return `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function renderMath() {
  if (typeof window.katex === 'undefined') return
  for (const el of document.querySelectorAll('[data-tex]')) {
    window.katex.render(el.dataset.tex, el, {
      throwOnError: false,
      displayMode: el.dataset.display === '1',
      output: 'html'
    })
  }
}

/** The pill starts on the tab that is already selected. */
function placePill() {
  const on = document.querySelector('.mini-tab.is-on')
  const pill = document.querySelector('[data-pill]')
  if (!on || !pill) return
  const strip = on.closest('[data-tabs]').getBoundingClientRect()
  const r = on.getBoundingClientRect()
  pill.style.width = `${r.width}px`
  pill.style.transform = `translateX(${r.left - strip.left - 2}px)`
  tabIndex = [...stripEls()].indexOf(on)
}

function stripEls() {
  return [...document.querySelectorAll('.mini-tab')]
}

/** The harness drives the same state the controls do. */
window.__tilesSet = (next) => {
  const viewChanged = next.view !== undefined && next.view !== state.view
  Object.assign(state, next)
  applyState()
  if (viewChanged) renderView()
  runContrastAudit()
  return window.__contrast
}

function boot() {
  applyState()
  bindControls()
  renderMath()
  placePill()
  renderView()
  if (!EMBED) runContrastAudit()
  window.__tilesReady = true
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true })
} else {
  boot()
}
