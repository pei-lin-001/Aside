/* 旁问 · 书页 — one page, three voices: the ledger, the paper, the margin. */

const params = new URLSearchParams(location.search)
const root = document.documentElement
const SCREENS = ['empty', 'conversation', 'branch', 'generating', 'preset-menu', 'context-menu', 'file', 'pdf', 'notes', 'settings', 'command', 'controls']
const ALIASES = {
  1: 'empty', 2: 'conversation', 3: 'branch', 4: 'generating', 5: 'preset-menu',
  '5a': 'preset-menu', '5b': 'context-menu', 6: 'file', 7: 'pdf', 8: 'notes',
  9: 'settings', 10: 'command', 11: 'controls'
}
const SET_PAGES = [
  { id: 'presets', label: '模型预设', index: '01' },
  { id: 'providers', label: '供应商', index: '02' },
  { id: 'instruction', label: '指令', index: '03' },
  { id: 'reading', label: '阅读', index: '04' },
  { id: 'usage', label: '用量', index: '05' },
  { id: 'data', label: '数据', index: '06' }
]

const TOC = {
  chat: { current: '温度与缩放', item: 'chat' },
  empty: { current: '', item: 'empty' },
  branch: { current: '温度与缩放', item: 'chat' },
  notes: { current: '温度与缩放', item: 'chat', foot: 'notes' },
  file: { current: '温度与缩放', item: 'chat', file: 'notes.md' },
  pdf: { current: '温度与缩放', item: 'chat', file: 'attention.pdf' },
  context: { current: '温度与缩放', item: 'chat', menu: '为什么除以 √d_k' },
  controls: { current: '', item: 'none' }
}

const state = {
  theme: params.get('theme') === 'dark' ? 'dark' : 'light',
  rm: params.get('rm') === '1' || params.get('rm') === 'true',
  screen: 'empty',
  page: params.get('page') || 'presets',
  anim: null
}

const $ = (sel, scope = document) => scope.querySelector(sel)
const $$ = (sel, scope = document) => [...scope.querySelectorAll(sel)]
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))

/* ── the ledger ────────────────────────────────────────────────────────── */

function tocMarkup(kind) {
  const conf = TOC[kind] || TOC.chat
  const chat = [
    ['温度与缩放', '2'], ['为什么除以 √d_k', ''], ['长上下文的代价', ''],
    ['位置编码的两种写法', ''], ['稀疏注意力笔记', ''], ['重参数化与秩', '']
  ]
  const subs = ['多头到底在学什么', '残差流的加法', 'LayerNorm 的位置']
  const items = chat.map(([name, count]) => {
    const on = name === conf.current
    const open = conf.menu === name ? ' is-open' : ''
    return `<button class="toc-item${on ? ' is-current' : ''}${open}" type="button" data-go="conversation" data-menu="${name}"><span>${name}</span>${count ? `<span class="toc-count">${count}</span>` : ''}</button>`
  }).join('')
  const subItems = subs.map((name) => `<button class="toc-sub" type="button" data-go="conversation"><span>${name}</span></button>`).join('')
  return `
    <div class="toc-brand">旁问<em>aside</em></div>
    <nav class="toc-nav" aria-label="目录">
      <div class="toc-group"><span>对话</span><span>06</span></div>
      ${items}
      <div class="toc-group"><span>项目</span><span>02</span></div>
      <button class="toc-proj" type="button" data-go="conversation"><span>Transformer 精读</span><span class="proj-mark">−</span></button>
      ${subItems}
      <button class="toc-file${conf.file === 'notes.md' ? ' is-current' : ''}" type="button" data-go="file">notes.md</button>
      <button class="toc-file${conf.file === 'attention.pdf' ? ' is-current' : ''}" type="button" data-go="pdf">attention.pdf</button>
      <button class="toc-proj" type="button" data-go="conversation"><span>推理优化</span><span class="proj-mark">+</span></button>
      ${kind === 'context' ? '' : ''}
    </nav>
    <div class="toc-foot">
      <button type="button" data-go="command"><span>搜索</span><span class="kbd">⌘K</span></button>
      <button class="${conf.foot === 'notes' ? 'is-current' : ''}" type="button" data-go="notes"><span>笔记</span><span class="kbd">3</span></button>
      <button type="button" data-go="settings"><span>设置</span><span class="kbd">⌘,</span></button>
    </div>`
}

function settingsTocMarkup() {
  return `
    <div class="toc-brand">旁问<em>设置</em></div>
    <nav class="toc-nav" aria-label="设置分页">
      <div class="toc-group"><span>偏好</span><span>06</span></div>
      ${SET_PAGES.map((p) => `<button class="toc-item${p.id === state.page ? ' is-current' : ''}" type="button" data-page="${p.id}"><span>${p.label}</span><span class="page-no">${p.index}</span></button>`).join('')}
      <div class="toc-group"><span>回到</span></div>
      <button class="toc-sub" type="button" data-go="conversation"><span>温度与缩放</span></button>
      <button class="toc-sub" type="button" data-go="notes"><span>笔记</span></button>
    </nav>
    <div class="toc-foot">
      <button type="button" data-go="conversation"><span>关闭设置</span><span class="kbd">esc</span></button>
    </div>`
}

/* ── katex ─────────────────────────────────────────────────────────────── */

function renderMath() {
  if (!window.katex) return
  $$('.math[data-tex]').forEach((el) => {
    try {
      katex.render(el.dataset.tex, el, { throwOnError: false, displayMode: false, strict: false })
    } catch {
      el.textContent = el.dataset.tex
    }
  })
}

/* ── screens and themes ────────────────────────────────────────────────── */

function normalizeScreen(value) {
  if (SCREENS.includes(value)) return value
  return ALIASES[value] || 'empty'
}

function showScreen(name, opts = {}) {
  const next = normalizeScreen(name)
  state.screen = next
  document.body.dataset.screen = next
  $$('.screen').forEach((el) => el.classList.toggle('is-active', el.dataset.screen === next))
  const select = $('#c-screen')
  if (select) select.value = next
  if (next === 'settings') {
    showSettingsPage(state.page, { force: true })
  }
  closeMenus(next)
  requestAnimationFrame(() => {
    layoutScreen(next)
    if (opts.after) opts.after()
  })
}

function closeMenus(screen) {
  if (screen !== 'context-menu') {
    const menu = $('#context-menu')
    if (menu) menu.style.visibility = 'hidden'
    const sub = $('#submenu')
    if (sub) sub.style.visibility = 'hidden'
  }
}

function setTheme(theme) {
  state.theme = theme
  root.dataset.theme = theme
  $$('.control-seg button').forEach((b) => b.classList.toggle('is-on', b.dataset.themeSet === theme))
  requestAnimationFrame(() => layoutScreen(state.screen))
}

function setRm(value) {
  state.rm = value
  root.dataset.rm = value ? '1' : '0'
  const box = $('#c-rm')
  if (box) box.checked = value
}

/* ── marginalia geometry ───────────────────────────────────────────────── */

function layoutScreen(name) {
  if (name === 'settings') {
    renderChart()
    return
  }
  if (['conversation', 'branch', 'preset-menu', 'context-menu'].includes(name)) {
    layoutNotes(name)
  }
  if (name === 'conversation') layoutSelection()
  if (name === 'context-menu') layoutContextMenu()
}

function sourceFor(screenEl, key) {
  return $(`.reading [data-src="${key}"]`, screenEl)
}

function layoutNotes(name) {
  const screenEl = $(`.screen[data-screen="${name}"]`)
  if (!screenEl) return
  const body = $('.paper-body', screenEl)
  const margin = $('.margin', screenEl)
  const svg = $('.connectors', screenEl)
  if (!body || !margin) return
  const bodyRect = body.getBoundingClientRect()
  const head = $('.margin-head', margin)
  let cursor = head
    ? head.getBoundingClientRect().bottom - bodyRect.top + 26
    : 30
  const notes = $$('.note', margin)
  const positions = []

  for (const note of notes) {
    const key = note.dataset.note
    const source = sourceFor(screenEl, key)
    note.style.visibility = 'hidden'
    note.style.top = '0px'
    const height = note.getBoundingClientRect().height
    const natural = source ? source.getBoundingClientRect().top - bodyRect.top - 2 : cursor
    let top = Math.max(cursor, natural)
    const limit = body.clientHeight - height
    if (top > limit) top = Math.max(cursor, limit)
    if (top + height > body.clientHeight) top = Math.max(0, body.clientHeight - height)
    note.style.top = `${Math.round(top)}px`
    note.style.visibility = 'visible'
    cursor = top + height + 28
    positions.push({ key, note, source, top, height })
  }

  if (!svg) return
  const paperRect = $('.paper', screenEl).getBoundingClientRect()
  const W = Math.round(paperRect.width)
  const H = Math.round(paperRect.height)
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
  let markup = ''
  for (const p of positions) {
    if (!p.source) continue
    const sr = p.source.getBoundingClientRect()
    const nr = p.note.getBoundingClientRect()
    const sx = Math.min(sr.right - paperRect.left + 3, 734)
    const sy = sr.top - paperRect.top + sr.height * 0.55
    const ex = nr.left - paperRect.left - 1
    const ey = nr.top - paperRect.top + 6
    const dx = Math.max(28, (ex - sx) * 0.42)
    const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${(sx + dx).toFixed(1)} ${sy.toFixed(1)}, ${(ex - dx).toFixed(1)} ${ey.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`
    markup += `<path class="connector" data-connector="${p.key}" d="${d}" pathLength="1"/>`
    markup += `<circle class="connector-dot" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="1.5"/>`
  }
  svg.innerHTML = markup
}

function layoutSelection() {
  const screenEl = $('.screen[data-screen="conversation"]')
  const sel = $('#sel-order', screenEl)
  const bar = $('#selection-bar', screenEl)
  const body = $('.paper-body', screenEl)
  if (!sel || !bar || !body) return
  const bodyRect = body.getBoundingClientRect()
  const sr = sel.getBoundingClientRect()
  bar.style.visibility = 'hidden'
  bar.style.left = '0px'
  bar.style.top = '0px'
  const bw = bar.getBoundingClientRect().width
  const bh = bar.getBoundingClientRect().height
  const center = sr.left + sr.width / 2 - bodyRect.left
  let left = center - bw / 2
  left = Math.max(0, Math.min(left, body.clientWidth - bw))
  // Keep the bar in the paper between the code block and the selected line:
  // 8px clear of the block above, 6px clear of the selection itself.
  const block = sel.closest('p')?.previousElementSibling
  const blockBottom = block ? block.getBoundingClientRect().bottom - bodyRect.top : -Infinity
  let top = sr.top - bodyRect.top - bh - 6
  const above = top >= 0 && top >= blockBottom + 8
  bar.classList.toggle('is-below', !above)
  if (!above) top = sr.bottom - bodyRect.top + 6
  bar.style.left = `${Math.round(left)}px`
  bar.style.top = `${Math.round(top)}px`
  bar.style.setProperty('--arrow-x', `${Math.round(center - left)}px`)
  bar.style.visibility = 'visible'
}

function layoutContextMenu() {
  const screenEl = $('.screen[data-screen="context-menu"]')
  if (!screenEl) return
  const item = $('.toc-item.is-open', screenEl)
  const menu = $('#context-menu')
  const sub = $('#submenu')
  if (!item || !menu || !sub) return
  const r = item.getBoundingClientRect()
  menu.style.left = '198px'
  menu.style.top = `${Math.round(r.top - 7)}px`
  menu.style.visibility = 'visible'
  const openItem = $('.menu-item.is-open', menu)
  const or = openItem ? openItem.getBoundingClientRect() : r
  sub.style.left = `${198 + 232 + 4}px`
  sub.style.top = `${Math.round(or.top - 6)}px`
  sub.style.visibility = 'visible'
}

/* ── settings ──────────────────────────────────────────────────────────── */

let settingsPage = null

function showSettingsPage(id, opts = {}) {
  const page = SET_PAGES.find((p) => p.id === id) || SET_PAGES[0]
  state.page = page.id
  if (settingsPage === page.id && !opts.force) {
    return
  }
  settingsPage = page.id
  $$('.set-page').forEach((el) => { el.hidden = el.dataset.page !== page.id })
  const heading = $('#set-heading')
  if (heading) heading.textContent = page.label
  const runhead = $('#settings-runhead')
  if (runhead) runhead.textContent = page.label
  const index = $('#set-index')
  if (index) index.textContent = page.index
  $$('.settings-toc .toc-item').forEach((el) => el.classList.toggle('is-current', el.dataset.page === page.id))
  const select = $('#c-page')
  if (select) select.value = page.id
  if (page.id === 'usage') renderChart()
}

async function turnSettingsPage(id) {
  if (id === state.page) return
  const pageEl = $('#sheet-page')
  if (!pageEl) return
  if (state.rm) {
    showSettingsPage(id, { force: true })
    return
  }
  await pageEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-in', fill: 'both' }).finished.catch(() => {})
  showSettingsPage(id, { force: true })
  const anim = pageEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 340, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'both' })
  await anim.finished.catch(() => {})
  pageEl.style.opacity = ''
}

/* ── usage chart ───────────────────────────────────────────────────────── */

function chartData() {
  const days = []
  for (let i = 0; i < 30; i++) {
    const date = new Date(Date.UTC(2025, 10, 12 + i))
    const label = `${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
    const wave = 72000 + Math.sin(i * 0.62) * 14000 + Math.cos(i * 0.27 + 1.1) * 7000
    const cached = Math.round(wave * (0.8 + 0.055 * Math.sin(i * 0.36 + 0.7)))
    const write = Math.round(3000 + ((i * 13) % 9) * 380 + (i % 3) * 420)
    const fresh = Math.round(7000 + ((i * 7) % 17) * 520 + (i > 22 ? 2500 : 0))
    const rate = Math.round((cached / (cached + write + fresh)) * 1000) / 10
    days.push({ label, cached, write, fresh, rate })
  }
  return days
}

let chartDrawn = false

function renderChart() {
  const svg = $('#usage-chart')
  if (!svg || chartDrawn) return
  chartDrawn = true
  const days = chartData()
  const W = 976
  const H = 236
  const left = 46
  const right = 50
  const top = 12
  const bottom = 34
  const plotH = H - top - bottom
  const plotW = W - left - right
  const step = plotW / days.length
  const yMax = 160000
  const y = (v) => top + plotH - (v / yMax) * plotH
  const rateY = (r) => top + plotH - ((r - 50) / 50) * plotH
  const x = (i) => left + (i + 0.5) * step
  let markup = ''

  ;[0, 40000, 80000, 120000, 160000].forEach((v) => {
    markup += `<line x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}" class="chart-grid"/>`
    markup += `<text x="${left - 10}" y="${y(v) + 3}" class="axis-label axis-right" text-anchor="end">${v === 0 ? '0' : `${v / 1000}K`}</text>`
  })
  ;[50, 75, 100].forEach((r) => {
    markup += `<text x="${W - right + 10}" y="${rateY(r) + 3}" class="axis-label">${r}%</text>`
  })

  days.forEach((d, i) => {
    const bw = Math.min(13, step * 0.5)
    const bx = x(i) - bw / 2
    const total = d.cached + d.write + d.fresh
    const hCached = (d.cached / yMax) * plotH
    const hWrite = (d.write / yMax) * plotH
    const hFresh = (d.fresh / yMax) * plotH
    const hi = i === 24
    markup += `<g class="chart-bar${hi ? ' is-hi' : ''}">`
    markup += `<rect class="bar-fresh" x="${bx.toFixed(1)}" y="${(y(total)).toFixed(1)}" width="${bw.toFixed(1)}" height="${hFresh.toFixed(1)}"/>`
    markup += `<rect class="bar-write" x="${bx.toFixed(1)}" y="${(y(total - d.fresh)).toFixed(1)}" width="${bw.toFixed(1)}" height="${hWrite.toFixed(1)}"/>`
    markup += `<rect class="bar-cached" x="${bx.toFixed(1)}" y="${(y(total - d.fresh - d.write)).toFixed(1)}" width="${bw.toFixed(1)}" height="${hCached.toFixed(1)}"/>`
    markup += `</g>`
    if (hi) {
      markup += `<line x1="${x(i)}" x2="${x(i)}" y1="${top}" y2="${top + plotH}" class="chart-highlight"/>`
    }
  })

  const ratePath = days.map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${rateY(d.rate).toFixed(1)}`).join(' ')
  markup += `<path d="${ratePath}" class="chart-rate"/>`
  markup += `<circle cx="${x(24).toFixed(1)}" cy="${rateY(days[24].rate).toFixed(1)}" r="2.2" class="chart-rate-dot"/>`

  markup += `<text x="${x(0)}" y="${H - 10}" class="axis-label" text-anchor="start">${days[0].label}</text>`
  markup += `<text x="${x(14)}" y="${H - 10}" class="axis-label" text-anchor="middle">${days[14].label}</text>`
  markup += `<text x="${x(29)}" y="${H - 10}" class="axis-label" text-anchor="end">${days[29].label}</text>`
  svg.innerHTML = markup

  const tip = $('#chart-tip')
  if (tip) {
    tip.style.visibility = 'visible'
    const day = days[24]
    const k = (v) => `${(v / 1000).toFixed(1)}K`
    tip.innerHTML = `<div class="tip-day">${day.label}</div>
      <div class="tip-row"><span>缓存读</span><span>${k(day.cached)}</span></div>
      <div class="tip-row"><span>缓存写</span><span>${k(day.write)}</span></div>
      <div class="tip-row"><span>新输入</span><span>${k(day.fresh)}</span></div>
      <div class="tip-row"><span>命中率</span><span>${Math.round(day.rate)}%</span></div>`
    const tipX = Math.min(Math.max(0, x(24) - 79), W - 158)
    tip.style.left = `${Math.round(tipX)}px`
    tip.style.top = '4px'
  }
}

/* ── interactions ──────────────────────────────────────────────────────── */

function handleNavigate(target) {
  const go = target.closest('[data-go]')
  if (go) {
    if (go.dataset.go === 'notes' && state.screen !== 'notes') {
      openNotes()
      return true
    }
    showScreen(go.dataset.go)
    return true
  }
  const page = target.closest('[data-page]')
  if (page) {
    if (state.screen !== 'settings') {
      showScreen('settings')
      showSettingsPage(page.dataset.page, { force: true })
      return true
    }
    turnSettingsPage(page.dataset.page)
    return true
  }
  const themeBtn = target.closest('[data-theme-set]')
  if (themeBtn) {
    setTheme(themeBtn.dataset.themeSet)
    return true
  }
  return false
}

function openNotes() {
  const from = state.screen
  const fromMargin = $(`.screen[data-screen="${from}"] .margin`)
  const toMargin = $('.screen[data-screen="notes"] .margin')
  let ghost = null
  if (fromMargin && toMargin) {
    // The margin swaps 旁注 for 笔记: keep the annotations on top for one beat
    // so the two panels cross-fade in place instead of one replacing the other.
    $$('.margin-ghost', toMargin).forEach((el) => el.remove())
    ghost = document.createElement('div')
    ghost.className = 'margin-ghost'
    ghost.setAttribute('aria-hidden', 'true')
    ghost.innerHTML = fromMargin.innerHTML
    toMargin.append(ghost)
  }
  showScreen('notes')
  if (!ghost) return
  requestAnimationFrame(() => {
    const notes = $('#notes-margin', toMargin)
    const compose = $('.notes-compose', toMargin)
    const asideLabel = $('.margin-label-aside', toMargin)
    const notesLabel = $('.margin-label-notes', toMargin)
    const offset = state.rm ? 0 : 6
    const fade = (el, from, to, duration, dy) => {
      if (!el) return null
      const a = el.animate(
        [{ opacity: from, transform: `translateY(${dy}px)` }, { opacity: to, transform: 'translateY(0)' }],
        { duration: state.rm ? 220 : duration, easing: EASE, fill: 'both' }
      )
      a.finished.catch(() => {}).then(() => {
        el.style.opacity = ''
        el.style.transform = ''
      })
      return a
    }
    fade(ghost, 1, 0, 300, 0)
    if (asideLabel) {
      asideLabel.style.visibility = 'visible'
      fade(asideLabel, 1, 0, 300, 0)
    }
    fade(notesLabel, 0, 1, 380, 0)
    fade(notes, 0, 1, 380, offset)
    fade(compose, 0, 1, 380, offset)
    setTimeout(() => {
      ghost.remove()
      if (asideLabel) asideLabel.style.visibility = ''
    }, state.rm ? 260 : 460)
  })
}

function bind() {
  // Decorative inline icons never need to be announced; labelled controls do.
  $$('svg').forEach((svg) => {
    if (!svg.hasAttribute('role') && !svg.classList.contains('sprite')) svg.setAttribute('aria-hidden', 'true')
  })
  $$('[data-toc]').forEach((el) => {
    const kind = el.dataset.toc
    el.innerHTML = kind === 'settings' ? settingsTocMarkup() : tocMarkup(kind)
  })
  // Menus are pages laid over the whole desk, not things inside the paper;
  // the paper clips its own overflow and would cut a menu at its edge.
  const ctx = $('#context-menu')
  const sub = $('#submenu')
  const ctxScreen = $('.screen[data-screen="context-menu"]')
  if (ctx && sub && ctxScreen) {
    ctxScreen.append(ctx)
    ctxScreen.append(sub)
  }

  document.addEventListener('click', (event) => {
    if (handleNavigate(event.target)) return
  })

  $$('.control-seg button').forEach((b) => {
    b.addEventListener('click', () => setTheme(b.dataset.themeSet))
  })
  const cScreen = $('#c-screen')
  if (cScreen) {
    cScreen.addEventListener('change', () => showScreen(cScreen.value))
  }
  const cPage = $('#c-page')
  if (cPage) {
    cPage.addEventListener('change', () => {
      if (state.screen !== 'settings') showScreen('settings')
      turnSettingsPage(cPage.value)
    })
  }
  const cRm = $('#c-rm')
  if (cRm) {
    cRm.checked = state.rm
    cRm.addEventListener('change', () => setRm(cRm.checked))
  }
  const cAnim = $('#c-anim')
  if (cAnim) {
    cAnim.addEventListener('change', () => {
      if (!cAnim.value) return
      playAnimation(cAnim.value)
      cAnim.value = ''
    })
  }
  const hide = $('#c-hide')
  if (hide) hide.addEventListener('click', () => $('#control').classList.add('is-hidden'))

  document.addEventListener('keydown', (event) => {
    if (event.key === 'h' && !event.metaKey && !event.ctrlKey) {
      $('#control').classList.toggle('is-hidden')
    }
    if (event.key === 'Escape' && state.screen === 'command') showScreen('conversation')
  })
}

/* ── motion ────────────────────────────────────────────────────────────── */

const EASE = 'cubic-bezier(.2,.7,.2,1)'
const DUR = { note: 380, line: 420, menu: 260, page: 340, send: 360, sel: 300, palette: 340 }
let activeAnims = []
let activeCleanup = null
let frozenStyles = []

function anim(el, frames, duration, opts = {}) {
  if (!el) return null
  const a = el.animate(frames, {
    duration: state.rm ? Math.min(220, duration) : duration,
    easing: EASE,
    fill: 'both',
    ...opts
  })
  activeAnims.push(a)
  return a
}

const screenFor = {
  annotation: 'conversation', preset: 'preset-menu', 'settings-page': 'settings',
  send: 'generating', selection: 'conversation', palette: 'command'
}

function restoreFrozen() {
  for (const f of frozenStyles) {
    f.el.style.opacity = f.opacity
    f.el.style.transform = f.transform
    if (f.dash !== undefined) f.el.style.strokeDashoffset = f.dash
  }
  frozenStyles = []
}

function freezeAnimations() {
  for (const a of activeAnims) {
    const el = a.effect && a.effect.target
    if (!el) continue
    const cs = getComputedStyle(el)
    const record = { el, opacity: el.style.opacity, transform: el.style.transform }
    if (el.tagName && el.tagName.toLowerCase() === 'path') record.dash = el.style.strokeDashoffset
    frozenStyles.push(record)
    el.style.opacity = cs.opacity
    if (cs.transform !== 'none') el.style.transform = cs.transform
    if (record.dash !== undefined) el.style.strokeDashoffset = cs.strokeDashoffset
    try { a.cancel() } catch { /* already gone */ }
  }
  activeAnims = []
}

function resetAnimState() {
  restoreFrozen()
  activeAnims.forEach((a) => { try { a.cancel() } catch { /* gone */ } })
  activeAnims = []
  document.body.classList.remove('anim-pregen')
  const pageEl = $('#sheet-page')
  if (pageEl) pageEl.style.opacity = ''
}

async function startAnimation(name, pauseAt = null) {
  resetAnimState()
  await showScreen(screenFor[name])
  await nextFrame()
  let checks = []

  if (name === 'annotation') {
    const screenEl = $('.screen[data-screen="conversation"]')
    layoutNotes('conversation')
    const note = $('.note[data-note="temp"]', screenEl)
    const line = $('[data-connector="temp"]', screenEl)
    if (note) {
      note.style.visibility = 'visible'
      const a = note.animate(
        state.rm ? [{ opacity: 0 }, { opacity: 1 }] : [
          { opacity: 0, transform: 'translateY(8px)' },
          { opacity: 1, transform: 'translateY(0)' }
        ],
        { duration: state.rm ? 220 : DUR.note, easing: EASE, fill: 'both' }
      )
      activeAnims.push(a)
    }
    if (line) {
      line.style.strokeDasharray = '1'
      anim(line, state.rm
        ? [{ opacity: 0 }, { opacity: 0.55 }]
        : [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], DUR.line)
    }
    if (pauseAt !== null) {
      activeAnims.forEach((a) => {
        const d = a.effect.getTiming().duration
        a.pause()
        a.currentTime = (typeof d === 'number' ? d : DUR.note) * pauseAt
      })
      const op = Number(getComputedStyle(note).opacity)
      const dash = line ? parseFloat(getComputedStyle(line).strokeDashoffset) : NaN
      const lineOp = line ? Number(getComputedStyle(line).opacity) : 1
      checks = [
        { label: '批注透明', value: op, min: 0.05, max: 0.96, ok: op > 0.05 && op < 0.96 },
        state.rm
          ? { label: '连线淡入', value: lineOp, min: 0.05, max: 0.54, ok: lineOp > 0.05 && lineOp < 0.54 }
          : { label: '连线绘制', value: dash, min: 0.04, max: 0.96, ok: Number.isFinite(dash) && dash > 0.04 && dash < 0.96 }
      ]
      if (state.rm) {
        const tr = getComputedStyle(note).transform
        const noMove = tr === 'none' || tr === 'matrix(1, 0, 0, 1, 0, 0)'
        checks.push({ label: '减少动态：无位移', value: tr, min: 0, max: 0, ok: noMove })
      }
    }
    activeCleanup = () => {
      if (note) note.style.visibility = ''
    }
  }

  if (name === 'preset') {
    const menu = $('#preset-menu')
    if (menu) {
      anim(menu, state.rm
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [{ opacity: 0, transform: 'translateY(6px) scale(.985)' }, { opacity: 1, transform: 'translateY(0) scale(1)' }], DUR.menu)
    }
    if (pauseAt !== null && menu) {
      activeAnims.forEach((a) => { a.pause(); a.currentTime = DUR.menu * pauseAt })
      const op = Number(getComputedStyle(menu).opacity)
      const tr = getComputedStyle(menu).transform
      checks = [{ label: '菜单透明', value: op, min: 0.05, max: 0.96, ok: op > 0.05 && op < 0.96 }]
      if (!state.rm) checks.push({ label: '菜单位移', value: tr, min: 0, max: 0, ok: tr !== 'none' && !tr.endsWith('1, 0, 0, 1)') })
    }
  }

  if (name === 'settings-page') {
    showSettingsPage('presets', { force: true })
    await nextFrame()
    const pageEl = $('#sheet-page')
    if (pauseAt !== null) {
      showSettingsPage('reading', { force: true })
      if (pageEl) pageEl.style.opacity = '0'
      const a = pageEl ? anim(pageEl, [{ opacity: 0 }, { opacity: 1 }], DUR.page) : null
      if (a) {
        a.pause()
        a.currentTime = DUR.page * pauseAt
        const op = Number(getComputedStyle(pageEl).opacity)
        checks = [{ label: '新分页透明', value: op, min: 0.05, max: 0.96, ok: op > 0.05 && op < 0.96 }]
      }
    } else {
      if (pageEl) {
        await pageEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-in', fill: 'both' }).finished.catch(() => {})
      }
      showSettingsPage('reading', { force: true })
      const a = pageEl ? anim(pageEl, [{ opacity: 0 }, { opacity: 1 }], DUR.page) : null
      if (a) await a.finished.catch(() => {})
      if (pageEl) pageEl.style.opacity = ''
    }
  }

  if (name === 'send') {
    const screenEl = $('.screen[data-screen="generating"]')
    const process = $('.gen-process', screenEl)
    const send = $('.send', screenEl)
    const sentences = $$('.stream-sentence', screenEl)
    if (send) send.classList.remove('is-stop')
    if (process) process.style.opacity = '0'
    sentences.forEach((s, i) => {
      s.style.opacity = '0'
      anim(s, state.rm ? [{ opacity: 0 }, { opacity: 1 }] : [
        { opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0)' }
      ], 300, { delay: state.rm ? 0 : i * 170 })
    })
    if (process) {
      anim(process, state.rm ? [{ opacity: 0 }, { opacity: 1 }] : [
        { opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'translateY(0)' }
      ], DUR.send)
    }
    if (send) {
      send.classList.add('is-stop')
      const stopIcon = $('.ic-stop', send)
      const sendIcon = $('.ic-send', send)
      if (stopIcon) anim(stopIcon, [{ opacity: 0 }, { opacity: 1 }], 180)
      if (sendIcon) anim(sendIcon, [{ opacity: 1 }, { opacity: 0 }], 160)
    }
    activeCleanup = () => {
      sentences.forEach((s) => { s.style.opacity = '' })
      if (process) process.style.opacity = ''
    }
    if (pauseAt !== null) {
      const at = state.rm ? 90 : 210
      activeAnims.forEach((a) => {
        a.pause()
        a.currentTime = at
      })
      const op = process ? Number(getComputedStyle(process).opacity) : 0
      const last = sentences[sentences.length - 1]
      const aop = last ? Number(getComputedStyle(last).opacity) : 0
      checks = [
        { label: '过程行透明', value: op, min: 0.05, max: 0.96, ok: op > 0.05 && op < 0.96 },
        { label: '第二句透明', value: aop, min: 0.02, max: 0.96, ok: aop > 0.02 && aop < 0.96 }
      ]
      if (state.rm) {
        const tr = last ? getComputedStyle(last).transform : 'none'
        checks.push({ label: '减少动态：无位移', value: tr, min: 0, max: 0, ok: tr === 'none' || tr === 'matrix(1, 0, 0, 1, 0, 0)' })
      }
    }
  }

  if (name === 'selection') {
    const bar = $('#selection-bar')
    if (bar) {
      bar.style.visibility = 'visible'
      anim(bar, state.rm ? [{ opacity: 0 }, { opacity: 1 }] : [
        { opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }
      ], DUR.sel)
    }
    if (pauseAt !== null && bar) {
      activeAnims.forEach((a) => { a.pause(); a.currentTime = DUR.sel * pauseAt })
      const op = Number(getComputedStyle(bar).opacity)
      checks = [{ label: '工具条透明', value: op, min: 0.05, max: 0.96, ok: op > 0.05 && op < 0.96 }]
    }
  }

  if (name === 'palette') {
    const veil = $('#palette-veil')
    const palette = $('#palette')
    if (veil) anim(veil, [{ opacity: 0 }, { opacity: 1 }], DUR.palette)
    if (palette) {
      anim(palette, state.rm ? [{ opacity: 0 }, { opacity: 1 }] : [
        { opacity: 0, transform: 'translateY(-8px) scale(.992)' }, { opacity: 1, transform: 'translateY(0) scale(1)' }
      ], DUR.palette)
    }
    if (pauseAt !== null && palette) {
      activeAnims.forEach((a) => { a.pause(); a.currentTime = DUR.palette * pauseAt })
      const op = Number(getComputedStyle(palette).opacity)
      const opv = veil ? Number(getComputedStyle(veil).opacity) : 1
      checks = [
        { label: '面板透明', value: op, min: 0.05, max: 0.96, ok: op > 0.05 && op < 0.96 },
        { label: '遮罩透明', value: opv, min: 0.05, max: 0.99, ok: opv > 0.05 && opv < 0.99 }
      ]
    }
  }

  if (pauseAt === null) {
    await Promise.all(activeAnims.map((a) => a.finished.catch(() => {})))
    if (activeCleanup) activeCleanup()
  } else {
    freezeAnimations()
  }
  return { checks, name }
}

async function playAnimation(name) {
  if (!screenFor[name]) return { checks: [] }
  return startAnimation(name, null)
}

async function midAnimation(name) {
  if (!screenFor[name]) return { checks: [] }
  return startAnimation(name, 0.3)
}

function finishAnimation() {
  restoreFrozen()
  activeAnims.forEach((a) => {
    try {
      a.finish()
    } catch {
      /* already finished */
    }
  })
  activeAnims = []
  if (activeCleanup) activeCleanup()
  activeCleanup = null
  const pageEl = $('#sheet-page')
  if (pageEl) pageEl.style.opacity = ''
  showScreen(state.screen)
}

/* ── startup ───────────────────────────────────────────────────────────── */

async function init() {
  bind()
  renderMath()
  // The OS preference is the default; ?rm=1 / the control strip simulate it.
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) state.rm = true
  setTheme(state.theme)
  setRm(state.rm)
  const screen = normalizeScreen(params.get('screen') || '1')
  if (screen === 'settings') {
    if (!SET_PAGES.some((p) => p.id === state.page)) state.page = 'presets'
    showScreen('settings')
  } else {
    showScreen(screen)
  }
  if (params.get('shot') === '1') document.body.classList.add('shooting')

  const cScreen = $('#c-screen')
  if (cScreen) cScreen.value = screen
  window.__book = window.__book || {}
  if (window.__book.ready !== undefined) {
    window.__book.screen = screen
  }
  await document.fonts.ready.catch(() => {})
  await nextFrame()
  layoutScreen(state.screen)
  await nextFrame()
  window.__book = {
    ready: true,
    screen: state.screen,
    state,
    show: (name) => showScreen(name),
    theme: (value) => setTheme(value),
    page: (value) => showSettingsPage(value, { force: true }),
    mid: midAnimation,
    finish: finishAnimation,
    rm: (value) => setRm(value),
    play: playAnimation,
    setShooting: (value) => document.body.classList.toggle('shooting', value),
    overflowAudit,
    contrastAudit
  }
}

/* ── audits used by shoot.mjs ──────────────────────────────────────────── */

function parseColor(value) {
  const m = value.match(/rgba?\(([^)]+)\)/)
  if (!m) return null
  const parts = m[1].split(',').map((v) => parseFloat(v.trim()))
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
}

function luminance({ r, g, b }) {
  const f = (v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

function ratio(a, b) {
  const l1 = luminance(a)
  const l2 = luminance(b)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function effectiveBackground(el) {
  let node = el
  while (node && node !== document.documentElement) {
    const color = parseColor(getComputedStyle(node).backgroundColor)
    if (color && color.a > 0.7) return color
    node = node.parentElement
  }
  return parseColor(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 }
}

function contrastAudit() {
  const rows = []
  const add = (label, fg, bg, required) => {
    const r = ratio(fg, bg)
    rows.push({ pair: label, ratio: Math.round(r * 100) / 100, required, pass: r >= required })
  }
  const paper = parseColor(getComputedStyle($('.paper')).backgroundColor, ) || { r: 251, g: 251, b: 249, a: 1 }
  const desk = parseColor(getComputedStyle(document.body).backgroundColor) || { r: 231, g: 232, b: 228, a: 1 }
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;left:-999px;top:0;display:flex;gap:2px;'
  const mk = (token) => {
    const span = document.createElement('span')
    span.style.color = `var(${token})`
    span.textContent = '墨'
    probe.appendChild(span)
    return span
  }
  document.body.appendChild(probe)
  const inks = [mk('--ink'), mk('--ink-2'), mk('--ink-3')]
  const values = inks.map((el) => parseColor(getComputedStyle(el).color))
  probe.remove()
  if (values.every(Boolean)) {
    add('正文 / 纸', values[0], paper, 4.5)
    add('次要 / 纸', values[1], paper, 4.5)
    add('弱 / 纸', values[2], paper, 3)
    add('正文 / 桌', values[0], desk, 4.5)
    add('次要 / 桌', values[1], desk, 4.5)
    add('弱 / 桌', values[2], desk, 3)
  }
  return rows
}

function overflowAudit(screenEl) {
  const rootEl = screenEl || $(`.screen[data-screen="${state.screen}"]`)
  if (!rootEl) return []
  const issues = []
  const vw = window.innerWidth
  const vh = window.innerHeight
  for (const sel of ['.doc']) {
    const el = rootEl.querySelector(sel)
    if (!el) continue
    const cs = getComputedStyle(el)
    if (cs.overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 2) {
      issues.push(`纵向裁切 ${sel} ${el.scrollHeight}>${el.clientHeight}`)
    }
  }
  const all = [...rootEl.querySelectorAll('*')]
  for (const el of all) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden') continue
    if (el.closest('svg')) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    if (r.right > vw + 1 || r.left < -1) {
      issues.push(`越界 ${el.tagName.toLowerCase()}.${[...el.classList].join('.')} → ${Math.round(r.left)}..${Math.round(r.right)}`)
    }
    if (r.bottom > vh + 1 && !el.closest('.scroll') && !el.closest('.sheet-page')) {
      // fixed height screens may clip by design; only report what is visibly cut by the screen edge
      if (r.top < vh) issues.push(`下缘越界 ${el.tagName.toLowerCase()}.${[...el.classList].join('.')} → ${Math.round(r.bottom)}`)
    }
    const isText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    if (isText && cs.overflowX === 'hidden' && !el.closest('svg')) {
      const clamp = cs.webkitLineClamp || cs.lineClamp
      if (el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && !(clamp && clamp !== 'none')) {
        issues.push(`截断无省略 ${el.tagName.toLowerCase()}.${[...el.classList].join('.')} ${el.scrollWidth}>${el.clientWidth}`)
      }
    }
  }
  return issues
}

init().catch((error) => {
  console.error('[book] init failed', error)
  window.__book = window.__book || {}
  window.__book.ready = true
  window.__book.error = String(error)
})
