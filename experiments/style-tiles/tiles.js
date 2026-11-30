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
  dir: params.get('dir') ?? 'C',
  pal: params.get('pal') ?? 'mist',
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
  root.dataset.pal = state.pal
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

  for (const seg of document.querySelectorAll('.seg, .pal-seg')) {
    for (const btn of seg.querySelectorAll('button')) {
      btn.classList.toggle('is-on', btn.dataset.v === state[seg.dataset.key])
      btn.setAttribute('aria-pressed', String(btn.dataset.v === state[seg.dataset.key]))
    }
  }

  const bp = document.getElementById('bench-params')
  if (bp) {
    const timing = reducedMotion()
      ? '减少动态效果 · 150 ms'
      : `${state.spring} · ${preset.visualDuration.toFixed(2)} s · bounce ${preset.bounce}`
    bp.textContent = state.dir === 'C' ? `${state.pal} · ${timing}` : timing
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
  for (const seg of document.querySelectorAll('.seg, .pal-seg')) {
    seg.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-v]')
      if (!btn) return
      const key = seg.dataset.key
      if (key === 'view' && btn.dataset.v !== 'single' && EMBED) return
      // A palette is a C-only choice: switching to A or B leaves it parked at
      // mist so the URL never claims a colourway the page is not showing.
      if (key === 'dir' && btn.dataset.v !== 'C') state.pal = 'mist'
      state[key] = btn.dataset.v
      applyState()
      if (key === 'view') renderView()
      if (key === 'dir' || key === 'theme' || key === 'mat' || key === 'pal') runContrastAudit()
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
  renderPalettes()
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
// Palette compare
// ---------------------------------------------------------------------------

const PALETTES = [
  { id: 'mist', name: '雾蓝' },
  { id: 'graphite', name: '石墨' },
  { id: 'indigo', name: '靛青' },
  { id: 'celadon', name: '青瓷' },
  { id: 'garnet', name: '石榴红' },
  { id: 'plum', name: '黛紫' }
]

/**
 * One crop of the sample: a strip of rail, the sheet's title and two
 * paragraphs, an accent button and link, an aside chip, and the selection
 * popover. It is the real markup at real size — the cell clips it, never
 * scales it — so the six colourways are compared on the same typography and
 * the same text, with only the palette differing.
 */
function paletteCell({ id, name }) {
  const cell = document.createElement('article')
  cell.className = 'pal-cell'
  cell.dataset.palCell = id
  cell.innerHTML = `
    <div class="pal-label"><b>${name}</b><code>${id}</code></div>
    <div class="pal-slice" data-dir="C" data-pal="${id}" data-theme="${state.theme}">
      <div class="pal-rail">
        <div class="pal-mark">旁问</div>
        <div class="pal-rail-row"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5.5A1.5 1.5 0 0 1 6.5 4H19v16H6.5A1.5 1.5 0 0 1 5 18.5zM9 4v16"/></svg>论文库<span class="pal-rail-count">12</span></div>
        <div class="pal-rail-row"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v13l-3 3H6z"/></svg>笔记<span class="pal-rail-count">7</span></div>
        <div class="pal-rail-row is-on"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg>NOBLE</div>
        <div class="pal-rail-row"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg>HSISR</div>
      </div>
      <div class="pal-sheet">
        <div class="pal-sheet-meta"><span>arXiv 2411.08217</span><span>·</span><span>2024</span></div>
        <h3 class="pal-sheet-title">单幅遥感高光谱图像的盲超分辨率</h3>
        <p>观测到的低分辨率高光谱图像记作 Y，待恢复的高分辨率图像记作 X。两者的空间尺寸相差一个退化核。</p>
        <p>重建不是把一张小图放大，<span class="pal-sel">而是把细的空间结构与密的光谱分开补回来</span>。</p>
        <div class="pal-band">式 3 的残差项在观测域闭合，核只以能量约束出现。</div>
        <div class="pal-acts">
          <span class="pal-send"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V6M6.5 11.5 12 6l5.5 5.5"/></svg></span>
          <span class="pal-link">式 3</span>
          <span class="pal-chip"><i></i>分支 3</span>
        </div>
        <div class="pal-pop">
          <button type="button" class="is-aside"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5v9a3 3 0 0 0 3 3h5"/><path d="m11 14 3 3-3 3"/></svg>分支</button>
          <button type="button"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8.5H5.5A1.5 1.5 0 0 0 4 10v8.5A1.5 1.5 0 0 0 5.5 20H14a1.5 1.5 0 0 0 1.5-1.5V17"/></svg>引用</button>
        </div>
      </div>
    </div>
  `
  return cell
}

function renderPalettes() {
  const grid = document.getElementById('pal-grid')
  if (!grid) return
  if (state.view !== 'palettes' || EMBED) {
    grid.hidden = true
    grid.replaceChildren()
    return
  }
  grid.hidden = false
  grid.replaceChildren(...PALETTES.map(paletteCell))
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

/**
 * A full audit: every palette in both themes, each with the material off and on.
 *
 * It runs off the page's own computed tokens, not a copy of them, and it walks
 * the state itself — so a palette that only fails under 材质=开 is caught even
 * though the page opens with material off. The page's current state is restored
 * before returning, so an audit never changes what the reader is looking at.
 */
function auditAll() {
  const snapshot = { ...state }
  const results = []
  const tree = ['A', 'B', 'C']
  for (const dir of tree) {
    // A and B have one colourway each; C has six.
    const palettes = dir === 'C' ? PALETTES.map((p) => p.id) : ['mist']
    for (const pal of palettes) {
      for (const theme of ['light', 'dark']) {
        for (const mat of ['0', '1']) {
          Object.assign(state, { dir, pal, theme, mat })
          root.dataset.dir = dir
          root.dataset.pal = dir === 'C' ? pal : 'mist'
          root.dataset.theme = theme
          root.dataset.mat = mat
          const rows = auditPairs()
          const failures = rows.filter((r) => !r.ok)
          results.push({ dir, pal: dir === 'C' ? pal : '-', theme, mat, rows, failures })
        }
      }
    }
  }
  // Put the reader's view back exactly as it was.
  Object.assign(state, snapshot)
  applyState()

  const all = results.flatMap((r) =>
    r.rows.map((row) => ({
      方向: r.dir,
      配色: r.pal,
      主题: r.theme,
      材质: r.mat === '1' ? '开' : '关',
      配对: row.pair,
      前景: row.fg,
      背景: row.bg,
      对比度: row.value,
      要求: row.min,
      结果: row.ok ? '通过' : '不通过'
    }))
  )
  const failing = all.filter((r) => r['结果'] === '不通过')
  window.__contrast = {
    dir: state.dir,
    pal: state.pal,
    theme: state.theme,
    combos: results.length,
    pairs: all.length,
    rows: all,
    failures: failing.length
  }
  console.table(failing.length ? failing : all.slice(0, 0))
  console.log(
    `[contrast] ${results.length} 种组合 · ${all.length} 个配对：${
      failing.length === 0 ? '全部通过' : `${failing.length} 个不通过`
    }`
  )
  return failing
}

/** The pairs that must hold for whatever state is on the element right now. */
function auditPairs() {
  const ink = parseHex(token('--ink'))
  const ink2 = parseHex(token('--ink-2'))
  const ink3 = parseHex(token('--ink-3'))
  const accent = parseHex(token('--accent'))
  const accentInk = parseHex(token('--accent-ink'))
  const onAccent = parseHex(token('--on-accent'))
  const aside = parseHex(token('--aside'))
  const asideInk = parseHex(token('--aside-ink'))
  const asideWash = parseHex(token('--aside-wash'))
  const sheet = parseHex(token('--sheet'))
  const canvas = parseHex(token('--canvas'))
  const rail = parseHex(token('--rail'))
  const tabbar = parseHex(token('--tabbar'))
  // With material on, every chrome region paints the same tint over the desk;
  // the region's own colour is what shows when it is off.
  const tint = parseHex(token('--mat-tint'))
  const alpha = Number(token('--mat-alpha')) || 0.7
  const desks = ['--desk-1', '--desk-2', '--desk-3'].map((name) => parseHex(token(name)))

  // The material is the chrome tint over the desk, so composite each desk field
  // and keep the worst: averaging would flatter a panel sitting on the lightest
  // patch.
  const worstOn = (fg) => {
    let worst = { value: Infinity, bg: null }
    for (const desk of desks) {
      const composite = over(tint, alpha, desk)
      const value = contrast(fg, composite)
      if (value < worst.value) worst = { value, bg: composite }
    }
    return worst
  }

  const out = []
  const add = (pair, fg, bg, min) => {
    const value = contrast(fg, bg)
    out.push({ pair, fg: hex(fg), bg: hex(bg), value: Number(value.toFixed(2)), min, ok: value >= min })
  }

  add('正文 / 纸面', ink, sheet, 7)
  add('正文 / 桌面', ink, canvas, 7)
  add('正文 / 侧栏', ink, rail, 7)
  add('次要 / 桌面', ink2, canvas, 4.5)
  add('次要 / 纸面', ink2, sheet, 4.5)
  add('三级 / 桌面', ink3, canvas, 4.5)
  add('三级 / 纸面', ink3, sheet, 4.5)
  add('强调文字 / 纸面', accentInk, sheet, 4.5)
  add('发送图标 / 强调底', onAccent, accent, 4.5)
  // The aside's bar is a graphic, so it answers to the 3:1 graphic rule against
  // the paper it is drawn on; its label answers to 4.5 on its own wash.
  add('旁问文字 / 朱底', asideInk, asideWash, 4.5)
  add('旁问标记 / 纸面', aside, sheet, 3)
  add('旁问文字 / 纸面', asideInk, sheet, 4.5)

  // Material on: text on the translucent chrome, worst desk patch behind it.
  for (const [pair, fg, min] of [
    ['正文 / 材质侧栏', ink, 7],
    ['次要 / 材质侧栏', ink2, 4.5],
    ['三级 / 材质侧栏', ink3, 4.5]
  ]) {
    const worst = worstOn(fg)
    out.push({
      pair,
      fg: hex(fg),
      bg: hex(worst.bg),
      value: Number(worst.value.toFixed(2)),
      min,
      ok: worst.value >= min
    })
  }
  add('三级 / 标签栏', ink3, tabbar, 4.5)

  return out
}

/** The audit on the state currently on screen. */
function runContrastAudit() {
  return auditAll()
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
  const themeChanged = next.theme !== undefined && next.theme !== state.theme
  Object.assign(state, next)
  applyState()
  if (viewChanged || (themeChanged && state.view === 'palettes')) renderView()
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
