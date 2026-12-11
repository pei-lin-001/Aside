/* The sample page: state, side-by-side clones, motion demos and self-checks.
   No product code is imported — everything here only drives index.html. */

const params = new URLSearchParams(location.search)
const state = {
  dir: params.get('dir') === 'b' ? 'b' : 'a',
  theme: params.get('theme') === 'dark' ? 'dark' : 'light',
  view: params.get('view') === 'compare' ? 'compare' : 'single',
  rm: params.get('rm') === '1'
}

const body = document.body
const convScreen = document.querySelector('[data-screen="conversation"]')
const settingsScreen = document.querySelector('[data-screen="settings"]')
const convWin = convScreen.querySelector('.win')
const settingsWin = settingsScreen.querySelector('.win')
const compare = document.querySelector('.compare')

/* Build the settings backdrop from the real conversation window once, so the
   dimmed layer is the same interface rather than a second drawing of it. */
const underlay = settingsScreen.querySelector('.underlay')
const backdrop = convWin.cloneNode(true)
backdrop.removeAttribute('data-screen')
backdrop.querySelectorAll('.toast, .preset-menu, .sel-toolbar').forEach((el) => el.remove())
backdrop.setAttribute('aria-hidden', 'true')
underlay.append(backdrop)

/** Every window in the document reads the same pair of attributes. */
function paint() {
  for (const win of document.querySelectorAll('.win')) {
    win.dataset.dir = state.dir
    win.dataset.theme = state.theme
  }
  body.dataset.view = state.view
  body.dataset.rm = state.rm ? '1' : '0'

  for (const seg of document.querySelectorAll('.lab-seg')) {
    for (const btn of seg.querySelectorAll('button')) {
      const key = seg.dataset.key
      btn.classList.toggle('is-on', state[key] === btn.dataset.value)
    }
  }
  const compareBtn = document.querySelector('[data-key="compare"]')
  compareBtn.classList.toggle('is-on', state.view === 'compare')
  const rmBtn = document.querySelector('[data-key="rm"]')
  rmBtn.classList.toggle('is-on', state.rm)
  rmBtn.setAttribute('aria-pressed', String(state.rm))

  if (state.view === 'compare') buildCompare()
}

let compareSignature = ''
function buildCompare() {
  const signature = `${state.dir}/${state.theme}`
  if (compareSignature === signature) return
  compareSignature = signature
  compare.textContent = ''
  const order = [
    ['a', 'light'],
    ['b', 'light'],
    ['a', 'dark'],
    ['b', 'dark']
  ]
  for (const [dir, theme] of order) {
    const cell = document.createElement('div')
    cell.className = 'compare-cell'
    const clone = convWin.cloneNode(true)
    clone.dataset.dir = dir
    clone.dataset.theme = theme
    clone.querySelectorAll('.toast').forEach((el) => el.remove())
    cell.append(clone)
    compare.append(cell)
    // cloneNode does not carry scrollTop; frame the same end state as the
    // single view so the menu sits below the answer, not on top of it.
    const scroller = clone.querySelector('.paper-scroll')
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }
}

/* ── Controls ─────────────────────────────────────────────────────────────── */

for (const seg of document.querySelectorAll('.lab-seg')) {
  seg.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-value]')
    if (!btn) return
    state[seg.dataset.key] = btn.dataset.value
    paint()
  })
}

document.querySelector('[data-key="compare"]').addEventListener('click', () => {
  state.view = state.view === 'compare' ? 'single' : 'compare'
  if (state.view === 'compare') compareSignature = ''
  paint()
  window.scrollTo({ top: 0, behavior: 'auto' })
})

document.querySelector('[data-key="rm"]').addEventListener('click', () => {
  state.rm = !state.rm
  paint()
})

document.querySelector('[data-key="play"]').addEventListener('click', play)

/* ── Motion demos ────────────────────────────────────────────────────────── */

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))

/** The settings segmented control: thumb moves by translateX only. */
function setSegment(index, instant = false) {
  const ctl = settingsScreen.querySelector('.seg-ctl')
  const thumb = ctl.querySelector('.seg-thumb')
  const opts = [...ctl.querySelectorAll('.seg-opt')]
  if (instant) {
    const previous = thumb.style.transition
    thumb.style.transition = 'none'
    thumb.style.transform = `translateX(${index * 100}%)`
    // Force the skipped transition to settle before restoring the transition.
    void thumb.offsetWidth
    thumb.style.transition = previous
  } else {
    thumb.style.transform = `translateX(${index * 100}%)`
  }
  opts.forEach((opt, i) => opt.classList.toggle('is-on', i === index))
}

/** Split the toast into characters, the native take on text-morph. */
const toast = convWin.querySelector('.toast')
toast.setAttribute('aria-label', '已保存')
toast.innerHTML =
  '<svg><use href="#i-check" /></svg><span class="toast-text">' +
  [...'已保存'].map((ch) => `<span class="char" aria-hidden="true">${ch}</span>`).join('') +
  '</span>'

const toks = [...document.querySelectorAll('.tok')]
function setTok(value) {
  const text = String(value).padStart(2, '0')
  for (const tok of toks) {
    const strips = [...tok.querySelectorAll('.digit-strip')]
    strips.forEach((strip, index) => {
      strip.style.transform = `translateY(-${Number(text[index]) * 14}px)`
    })
  }
}
setTok(28)

// Small, real click demos so the obvious controls in the sample respond.
const mainComposer = convWin.querySelector('.composer')
const mainSend = mainComposer.querySelector('.send-btn')
const presetButton = convWin.querySelector('.preset-btn')
const presetMenu = convWin.querySelector('.preset-menu')
const keySave = settingsScreen.querySelector('.key-save')

function morphLabel(el, text) {
  el.textContent = ''
  const chars = [...text].map((ch) => {
    const span = document.createElement('span')
    span.className = 'morph-char'
    span.textContent = ch
    span.style.opacity = '0'
    el.append(span)
    return span
  })
  requestAnimationFrame(() => {
    chars.forEach((span, index) => {
      span.style.transition = 'opacity .16s ease'
      span.style.transitionDelay = `${index * 28}ms`
      span.style.opacity = '1'
    })
  })
}

mainSend.addEventListener('click', () => {
  mainComposer.classList.add('is-sending')
  clearTimeout(mainSend._timer)
  mainSend._timer = setTimeout(() => mainComposer.classList.remove('is-sending'), 1200)
})

presetButton.addEventListener('click', () => {
  presetMenu.classList.toggle('is-open')
})

convWin.querySelector('.branch-count').addEventListener('click', () => {
  convWin.classList.toggle('branch-hidden')
})

settingsScreen.querySelectorAll('.seg-opt').forEach((opt, index) => {
  opt.addEventListener('click', () => setSegment(index))
})

keySave.addEventListener('click', () => {
  if (keySave.dataset.busy) return
  keySave.dataset.busy = '1'
  morphLabel(keySave, '已保存')
  setTimeout(() => {
    morphLabel(keySave, '保存')
    delete keySave.dataset.busy
  }, 1600)
})

let playTimer = null
let toastTimer = null
let playRun = 0

async function play() {
  const run = ++playRun
  clearTimeout(playTimer)
  clearTimeout(toastTimer)
  const menu = convWin.querySelector('.preset-menu')
  const composer = convWin.querySelector('.composer')
  const hoverRow = convWin.querySelectorAll('.side-row')[3]
  const chars = convWin.querySelectorAll('.toast .char')

  body.classList.add('no-anim')
  convWin.classList.add('branch-hidden')
  menu.classList.remove('is-open')
  composer.classList.remove('is-sending')
  hoverRow.classList.remove('demo-hover')
  setSegment(0, true)
  setTok(28)
  toast.style.opacity = '0'
  chars.forEach((ch) => (ch.style.opacity = '0'))

  await frame()
  await frame()
  void convWin.offsetWidth
  body.classList.remove('no-anim')

  // 2. menu retracts in 0.14s, then grows back from the button
  menu.classList.remove('is-open')
  await wait(160)
  if (run !== playRun) return

  // 1. branch card leaves the main card's right edge
  convWin.classList.remove('branch-hidden')
  menu.classList.add('is-open')
  setTok(31)
  // 3. segmented thumb slides one slot
  setSegment(2)
  // 4. send crossfades into stop
  composer.classList.add('is-sending')
  // 5. sidebar hover fades in over 0.1s
  hoverRow.classList.add('demo-hover')

  // The toast returns after the cards have settled, so its text never crosses
  // the moving title. Characters fade in one after another (text-morph).
  toastTimer = setTimeout(() => {
    if (run !== playRun) return
    toast.style.opacity = '1'
    chars.forEach((ch, i) => {
      ch.style.transition = 'opacity .18s ease'
      ch.style.transitionDelay = `${i * 35}ms`
      ch.style.opacity = '1'
    })
  }, 380)

  playTimer = setTimeout(() => {
    if (run !== playRun) return
    composer.classList.remove('is-sending')
    hoverRow.classList.remove('demo-hover')
    setSegment(0)
    setTok(28)
    chars.forEach((ch) => (ch.style.transitionDelay = '0ms'))
  }, 1100)
}

/** Freeze the branch appearance at 150ms for a deterministic mid-frame shot. */
async function shotBranchMid() {
  body.classList.add('no-anim')
  convWin.classList.add('branch-hidden')
  await frame()
  await frame()
  void convWin.offsetWidth
  body.classList.remove('no-anim')
  await frame()
  convWin.classList.remove('branch-hidden')
  // The first frame after a class change can still resolve styles before the
  // transitions exist; poll a few frames instead of assuming exactly two.
  let animations = []
  for (let attempt = 0; attempt < 12; attempt++) {
    await frame()
    animations = document.getAnimations().filter((a) => a.playState === 'running')
    if (animations.length) break
  }
  for (const animation of animations) {
    animation.pause()
    animation.currentTime = 150
  }
  await frame()
  return animations.length
}

function finishBranchMid() {
  for (const animation of document.getAnimations()) {
    try {
      animation.finish()
    } catch {
      /* ignore animations that cannot finish */
    }
  }
}

/* ── Contrast audit ──────────────────────────────────────────────────────── */

function parseColor(css) {
  const text = css.trim()
  const hex = text.match(/^#([0-9a-f]{3,8})$/i)
  if (hex) {
    let raw = hex[1]
    if (raw.length === 3) raw = [...raw].map((c) => c + c).join('')
    const n = (i) => parseInt(raw.slice(i, i + 2), 16)
    return [n(0), n(2), n(4), raw.length === 8 ? n(6) / 255 : 1]
  }
  const rgb = text.match(/^rgba?\(([^)]+)\)$/i)
  if (rgb) {
    const parts = rgb[1].split(/[,/\s]+/).filter(Boolean)
    return [Number(parts[0]), Number(parts[1]), Number(parts[2]), parts[3] === undefined ? 1 : Number(parts[3])]
  }
  throw new Error(`无法解析颜色 ${css}`)
}

function composite(fg, bg) {
  const a = fg[3]
  return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)).concat(1)
}

function luminance([r, g, b]) {
  const channel = (value) => {
    const v = value / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function ratio(fg, bg) {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const probe = document.createElement('div')
probe.className = 'win'
probe.style.cssText = 'position:absolute;left:-9999px;top:0;width:1px;height:1px;visibility:hidden'
body.append(probe)

function contrastAudit() {
  const rows = []
  const pairs = [
    ['text-1', 4.5],
    ['text-2', 4.5],
    ['text-3', 3]
  ]
  for (const dir of ['a', 'b']) {
    for (const theme of ['light', 'dark']) {
      for (const surface of ['sheet', 'win']) {
        probe.dataset.dir = dir
        probe.dataset.theme = theme
        const style = getComputedStyle(probe)
        const read = (name) => style.getPropertyValue(`--${name}`).trim()
        const bg = parseColor(read(surface))
        for (const [token, required] of pairs) {
          const fgRaw = parseColor(read(token))
          const fg = fgRaw[3] < 1 ? composite(fgRaw, bg) : fgRaw
          const value = ratio(fg, bg)
          rows.push({
            dir,
            theme,
            surface,
            pair: `${token} / ${surface}`,
            fg: read(token),
            bg: read(surface),
            ratio: Math.round(value * 100) / 100,
            required,
            pass: value >= required - 0.005
          })
        }
      }
    }
  }
  probe.removeAttribute('data-dir')
  probe.removeAttribute('data-theme')
  return rows
}

/* ── Overflow + geometry audit ───────────────────────────────────────────── */

function elementName(el) {
  const cls = typeof el.className === 'string' && el.className.trim()
    ? `.${el.className.trim().split(/\s+/).join('.')}`
    : ''
  return `${el.tagName.toLowerCase()}${cls}`
}

function overflowAudit(screen) {
  const screenRect = screen.getBoundingClientRect()
  const bad = []
  for (const el of screen.querySelectorAll('*')) {
    const rect = el.getBoundingClientRect()
    if (!rect.width && !rect.height) continue
    if (getComputedStyle(el).visibility === 'hidden') continue
    // Anything inside a clipping ancestor is already drawn as clipped; the
    // clipping box itself is measured, so its children cannot add overflow.
    let clipped = false
    for (let p = el.parentElement; p && p !== screen; p = p.parentElement) {
      const style = getComputedStyle(p)
      if (/(hidden|auto|scroll|clip)/.test(`${style.overflow}${style.overflowX}${style.overflowY}`)) {
        clipped = true
        break
      }
    }
    if (clipped) continue
    if (
      rect.right > screenRect.right + 1 ||
      rect.bottom > screenRect.bottom + 1 ||
      rect.left < screenRect.left - 1 ||
      rect.top < screenRect.top - 1
    ) {
      bad.push(elementName(el))
      if (bad.length >= 12) break
    }
  }
  const paper = screen.querySelector('.paper-scroll')
  if (paper && paper.scrollWidth > paper.clientWidth + 1) {
    bad.push(`paper-scroll 横向溢出 ${paper.scrollWidth - paper.clientWidth}px`)
  }
  return bad
}

function geometryAudit() {
  const rect = (sel, root = convScreen) => {
    const el = root.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return {
      top: Math.round(r.top * 10) / 10,
      right: Math.round(r.right * 10) / 10,
      bottom: Math.round(r.bottom * 10) / 10,
      left: Math.round(r.left * 10) / 10,
      width: Math.round(r.width * 10) / 10,
      height: Math.round(r.height * 10) / 10
    }
  }
  const radius = (sel, root = convScreen) => getComputedStyle(root.querySelector(sel)).borderRadius
  const rows = [...settingsScreen.querySelectorAll('.setting-row')].map((el) => Math.round(el.getBoundingClientRect().height))
  return {
    win: rect('.win'),
    sidebar: rect('.sidebar'),
    main: rect('.main-card'),
    branch: rect('.branch-card'),
    composer: rect('.composer'),
    paper: rect('.paper'),
    title: rect('.head-title'),
    menu: rect('.preset-menu'),
    preset: rect('.preset-btn'),
    dialog: rect('.dialog', settingsScreen),
    dialogNav: rect('.dialog-nav', settingsScreen),
    seg: rect('.seg-ctl', settingsScreen),
    rows,
    radii: {
      main: radius('.main-card'),
      branch: radius('.branch-card'),
      composer: radius('.composer'),
      dialog: radius('.dialog', settingsScreen)
    },
    type: {
      title: getComputedStyle(convScreen.querySelector('.head-title')).fontSize,
      body: getComputedStyle(convScreen.querySelector('.a > p')).fontSize,
      heading: getComputedStyle(convScreen.querySelector('.a h3')).fontSize,
      dialog: getComputedStyle(settingsScreen.querySelector('.dialog-title')).fontSize,
      row: getComputedStyle(convScreen.querySelector('.side-row')).fontSize,
      quote: getComputedStyle(convScreen.querySelector('.quote-block')).fontSize,
      code: getComputedStyle(convScreen.querySelector('.code')).fontSize,
      stats: getComputedStyle(convScreen.querySelector('.stats')).fontSize
    }
  }
}

/* ── Boot ─────────────────────────────────────────────────────────────────── */

function scrollPaperToEnd() {
  const scroller = convWin.querySelector('.paper-scroll')
  if (scroller) scroller.scrollTop = scroller.scrollHeight
}

setSegment(0, true)
paint()
requestAnimationFrame(() => {
  scrollPaperToEnd()
  requestAnimationFrame(scrollPaperToEnd)
})
window.addEventListener('resize', () => {})

window.__styleV2 = {
  state,
  paint,
  play,
  setSegment,
  shotBranchMid,
  finishBranchMid,
  contrastAudit,
  overflowAudit,
  geometryAudit,
  ready: true
}
