'use strict'

/* ─────────────────────────────────────────────────────────────────────────
   Every screen is a static composition painted from these templates. The
   control bar and window.__bench exist only for the shoot script; the page
   itself is plain HTML, CSS and a little vanilla JS.
   ───────────────────────────────────────────────────────────────────────── */

const ICONS = {
  fork: '<circle cx="12" cy="18" r="3" /> <circle cx="6" cy="6" r="3" /> <circle cx="18" cy="6" r="3" /> <path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9" /> <path d="M12 12v3" />',
  tree: '<path d="M15 6a9 9 0 0 0-9 9V3" /> <circle cx="18" cy="6" r="3" /> <circle cx="6" cy="18" r="3" />',
  search: '<path d="m21 21-4.34-4.34" /> <circle cx="11" cy="11" r="8" />',
  plus: '<path d="M5 12h14" /> <path d="M12 5v14" />',
  minus: '<path d="M5 12h14" />',
  close: '<path d="M18 6 6 18" /> <path d="m6 6 12 12" />',
  chevDown: '<path d="m6 9 6 6 6-6" />',
  chevRight: '<path d="m9 18 6-6-6-6" />',
  chevLeft: '<path d="m15 18-6-6 6-6" />',
  more: '<circle cx="12" cy="12" r="1" /> <circle cx="19" cy="12" r="1" /> <circle cx="5" cy="12" r="1" />',
  sliders: '<path d="M10 5H3" /> <path d="M12 19H3" /> <path d="M14 3v4" /> <path d="M16 17v4" /> <path d="M21 12h-9" /> <path d="M21 19h-5" /> <path d="M21 5h-7" /> <path d="M8 10v4" /> <path d="M8 12H3" />',
  sidebar: '<rect width="18" height="18" x="3" y="3" rx="2" /> <path d="M9 3v18" />',
  panelRight: '<rect width="18" height="18" x="3" y="3" rx="2" /> <path d="M15 3v18" />',
  arrowUp: '<path d="m5 12 7-7 7 7" /> <path d="M12 19V5" />',
  arrowRight: '<path d="M5 12h14" /> <path d="m12 5 7 7-7 7" />',
  arrowLeft: '<path d="m12 19-7-7 7-7" /> <path d="M19 12H5" />',
  stop: '<rect width="18" height="18" x="3" y="3" rx="2" />',
  paperclip: '<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" />',
  file: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /> <path d="M14 2v5a1 1 0 0 0 1 1h5" /> <path d="M10 9H8" /> <path d="M16 13H8" /> <path d="M16 17H8" />',
  pdf: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /> <path d="M14 2v5a1 1 0 0 0 1 1h5" />',
  note: '<path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4" /> <path d="M2 6h4" /> <path d="M2 10h4" /> <path d="M2 14h4" /> <path d="M2 18h4" /> <path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z" />',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />',
  book: '<path d="M12 5v16" /> <path d="M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z" />',
  server: '<rect width="20" height="8" x="2" y="2" rx="2" ry="2" /> <rect width="20" height="8" x="2" y="14" rx="2" ry="2" /> <line x1="6" x2="6.01" y1="6" y2="6" /> <line x1="6" x2="6.01" y1="18" y2="18" />',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3" /> <path d="M3 5v14a9 3 0 0 0 18 0V5" /> <path d="M3 12a9 3 0 0 0 18 0" />',
  chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16" /> <path d="M18 17V9" /> <path d="M13 17V5" /> <path d="M8 17v-3" />',
  quote: '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" /> <path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" />',
  sparkle: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" /> <path d="M20 2v4" /> <path d="M22 4h-4" /> <circle cx="4" cy="20" r="2" />',
  bolt: '<path d="M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z" />',
  think: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" /> <path d="M9 18h6" /> <path d="M10 22h4" />',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2" /> <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />',
  check: '<path d="M20 6 9 17l-5-5" />',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /> <path d="M12 9v4" /> <path d="M12 17h.01" />',
  clock: '<circle cx="12" cy="12" r="10" /> <path d="M12 6v6l4 2" />',
  external: '<path d="M15 3h6v6" /> <path d="M10 14 21 3" /> <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />',
  link: '<path d="m11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13" /> <path d="m13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11" /> <path d="m9 15 6-6" />',
  drag: '<circle cx="9" cy="12" r="1" /> <circle cx="9" cy="5" r="1" /> <circle cx="9" cy="19" r="1" /> <circle cx="15" cy="12" r="1" /> <circle cx="15" cy="5" r="1" /> <circle cx="15" cy="19" r="1" />',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /> <path d="M21 3v5h-5" /> <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /> <path d="M8 16H3v5" />',
  trash: '<path d="M10 11v6" /> <path d="M14 11v6" /> <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /> <path d="M3 6h18" /> <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />',
  download: '<path d="M12 15V3" /> <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /> <path d="m7 10 5 5 5-5" />',
  keyboard: '<path d="M10 8h.01" /> <path d="M12 12h.01" /> <path d="M14 8h.01" /> <path d="M16 12h.01" /> <path d="M18 8h.01" /> <path d="M6 8h.01" /> <path d="M7 16h10" /> <path d="M8 12h.01" /> <rect width="20" height="16" x="2" y="4" rx="2" />',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2" /> <line x1="8" x2="16" y1="21" y2="21" /> <line x1="12" x2="12" y1="17" y2="21" />',
  sun: '<circle cx="12" cy="12" r="4" /> <path d="M12 2v2" /> <path d="M12 20v2" /> <path d="m4.93 4.93 1.41 1.41" /> <path d="m17.66 17.66 1.41 1.41" /> <path d="M2 12h2" /> <path d="M20 12h2" /> <path d="m6.34 17.66-1.41 1.41" /> <path d="m19.07 4.93-1.41 1.41" />',
  moon: '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" />',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" /> <circle cx="12" cy="12" r="3" />',
  edit: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /> <path d="m15 5 4 4" />',
  filter: '<path d="M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z" />',
  pin: '<path d="M12 17v5" /> <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1" /> <rect width="7" height="7" x="14" y="3" rx="1" /> <rect width="7" height="7" x="14" y="14" rx="1" /> <rect width="7" height="7" x="3" y="14" rx="1" />',
  list: '<path d="M3 5h.01" /> <path d="M3 12h.01" /> <path d="M3 19h.01" /> <path d="M8 5h13" /> <path d="M8 12h13" /> <path d="M8 19h13" />',
  circle: '<circle cx="12" cy="12" r="10" />',
  play: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" />',
  undo: '<path d="M9 14 4 9l5-5" /> <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" />',
  message: '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" />',
  command: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3" />',
  settings2: '<path d="M14 17H5" /> <path d="M19 7h-9" /> <circle cx="17" cy="17" r="3" /> <circle cx="7" cy="7" r="3" />',
}

function ic(name, cls = '') {
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

/* ── data ──────────────────────────────────────────────────────────────── */
const CONVERSATIONS = [
  { name: '温度与缩放', meta: '5 轮 · 2 分支', active: true },
  { name: '为什么除以 √d_k', meta: '3 轮', branch: true },
  { name: '长上下文的代价', meta: '8 轮' },
  { name: '位置编码的两种写法', meta: '6 轮', ctx: true },
  { name: '稀疏注意力笔记', meta: '4 轮' },
  { name: '重参数化与秩', meta: '2 轮' }
]

const Q5 = '既然缩放能稳定 softmax，为什么一定要除以 √d_k？温度已经能做类似的事。'
const P1 = '缩放和温度作用的位置不同。温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差：如果不修，softmax 会在高维下饱和，梯度几乎消失。原论文在<a href="#">第 3.2.1 节</a>给了这个解释。'
const P2 = '设 q、k 的每一维独立、均值 0、方差 1，则点积 <span class="math">$q\\cdot k=\\sum_{i=1}^{d_k} q_i k_i$</span> 的方差是 <code>d_k</code>。除以 <span class="math">$\\sqrt{d_k}$</span> 后方差回到 1。'
const P3 = '除以 √d_k 只改 logits 的尺度，<strong>不改变注意力的排序</strong>。'

function answerTable() {
  return `<div class="table-wrap"><table class="doc">
    <thead><tr><th>手段</th><th>改动</th><th>结果</th></tr></thead>
    <tbody>
      <tr><td>除以 √d_k</td><td>logits 的方差</td><td>softmax 不饱和</td></tr>
      <tr><td>温度 T</td><td>分布的陡峭度</td><td>采样更集中</td></tr>
      <tr><td>长度惩罚</td><td>重复的概率</td><td>减少复读</td></tr>
    </tbody>
  </table></div>`
}

function codeBlock() {
  return `<div class="code">
    <div class="code-head"><span class="code-dot"></span><span class="code-lang">python</span><span>attention.py</span>
      <div class="code-actions"><kbd>⌘C</kbd><button class="icon-btn" aria-label="复制">${ic('copy', 's12')}</button></div>
    </div>
    <div class="code-body"><div class="code-lines">1<br>2<br>3</div><pre><span class="fn">scores</span> = q @ k.transpose(-<span class="num2">2</span>, -<span class="num2">1</span>) / math.sqrt(d_k)
<span class="fn">weights</span> = scores.softmax(dim=-<span class="num2">1</span>)
<span class="fn">out</span> = weights @ v</pre></div>
  </div>`
}

function answerMeta({ branchCount = 2, live = false } = {}) {
  return `<div class="answer-meta">
    <span class="dot ${live ? 'acc' : 'ok'}"></span>
    <span class="am-model">主思考</span><span class="am-dot"></span>
    <span>claude-opus</span><span class="am-dot"></span>
    <span>06.2s</span><span class="am-dot"></span>
    <span>1,284 tok</span><span class="am-dot"></span>
    <span>28 tok/s</span><span class="am-dot"></span>
    <span>缓存 81%</span>
    ${branchCount ? `<span class="am-dot"></span><span class="am-live">分支 ${branchCount}</span>` : ''}
    <div class="am-actions">
      <button class="icon-btn" aria-label="复制">${ic('copy', 's12')}</button>
      <button class="icon-btn" aria-label="存入笔记">${ic('note', 's12')}</button>
      <button class="icon-btn" aria-label="重新生成">${ic('refresh', 's12')}</button>
      <button class="icon-btn" aria-label="更多">${ic('more', 's12')}</button>
    </div>
  </div>`
}

/* ── shell ─────────────────────────────────────────────────────────────── */
function topbar() {
  return `<header class="topbar">
    <div class="topbar-left">
      <div class="brand"><span class="brand-mark">${ic('fork', 's12')}</span><span class="brand-name">旁问</span></div>
      <span class="crumb-sep">/</span>
      <button class="crumb" data-focusable>Transformer 精读 ${ic('chevDown', 's12')}</button>
    </div>
    <button class="cmd-trigger" data-command-trigger>
      ${ic('search', 's14')}<span class="cmd-label">搜索或运行命令</span><kbd>⌘K</kbd>
    </button>
    <div class="topbar-right">
      <button class="icon-btn" aria-label="切换主题">${ic('moon', 's14')}</button>
      <button class="icon-btn" aria-label="设置">${ic('sliders', 's14')}</button>
    </div>
  </header>`
}

function sidebar({ active = '温度与缩放', showTree = true, notes = false, fileActive = null } = {}) {
  const rows = CONVERSATIONS.map((c, i) => {
    const isActive = c.active && active === c.name
    return `<div class="side-row ${isActive ? 'active' : ''}" ${c.ctx ? 'data-ctx-anchor' : ''}>
      <span class="side-label">${esc(c.name)}</span><span class="side-meta">${esc(c.meta)}</span><kbd class="side-kbd">⌘${i + 1}</kbd>
    </div>${isActive && showTree ? conversationTree() : ''}`
  }).join('')

  return `<aside class="panel side">
    <div class="side-head">
      <span class="side-title">对话</span>
      <button class="icon-btn" aria-label="搜索对话">${ic('search', 's14')}</button>
      <button class="icon-btn" aria-label="新建对话">${ic('plus', 's14')}</button>
    </div>
    <div class="side-body">
      <div class="side-group">
        ${rows}
      </div>
      <div class="side-group">
        <div class="side-group-head">${ic('chevDown', 's12')}项目<span class="count">2</span></div>
        <div class="side-row"><span class="row-icon">${ic('folder', 's14')}</span><span class="side-label">Transformer 精读</span><span class="side-meta">4</span></div>
        <div class="side-row file sub ${fileActive === 'notes' ? 'active' : ''}"><span class="row-icon">${ic('file', 's14')}</span><span class="side-label">notes.md</span><span class="side-meta">md</span></div>
        <div class="side-row file sub ${fileActive === 'pdf' ? 'active' : ''}"><span class="row-icon">${ic('pdf', 's14')}</span><span class="side-label">attention.pdf</span><span class="side-meta">pdf</span></div>
        <div class="side-row file sub"><span class="row-icon">${ic('fork', 's14')}</span><span class="side-label">多头到底在学什么</span><span class="side-meta">3 轮</span></div>
        <div class="side-row file sub"><span class="row-icon">${ic('fork', 's14')}</span><span class="side-label">残差流的加法</span><span class="side-meta">2 轮</span></div>
        <div class="side-row"><span class="row-icon">${ic('chevRight', 's12')}</span><span class="side-label">推理优化</span><span class="side-meta">6</span></div>
      </div>
      <div class="side-group">
        <div class="side-group-head">${ic('chevDown', 's12')}笔记<span class="count">3</span></div>
        <div class="side-row ${notes ? 'active' : ''}"><span class="row-icon">${ic('note', 's14')}</span><span class="side-label">全部笔记</span><span class="side-meta">3</span></div>
      </div>
    </div>
    <div class="side-foot">
      <div class="side-meter">
        <div class="meter-top"><span>数据</span><span>14.2 MB</span></div>
        <div class="meter"><i style="width:34%"></i></div>
      </div>
      <div class="side-row"><span class="row-icon">${ic('chart', 's14')}</span><span class="side-label">用量</span><span class="side-meta">2.41M</span></div>
      <div class="side-row"><span class="row-icon">${ic('sliders', 's14')}</span><span class="side-label">设置</span><span class="side-meta">⌘,</span></div>
    </div>
  </aside>`
}

function conversationTree() {
  return `<div class="tree">
    <div class="tree-trunk"></div>
    <div class="tree-row cur"><span class="tree-node"></span><span class="t-label">主线 · 5 轮</span><span class="t-meta">A05</span></div>
    <div class="tree-row branch"><span class="tree-arm"></span><span class="tree-node"></span><span class="t-label">温度与缩放</span><span class="t-meta">2 轮</span></div>
    <div class="tree-row branch empty"><span class="tree-arm"></span><span class="tree-node"></span><span class="t-label">空分支</span><span class="t-meta">0</span></div>
    <div class="tree-row branch last"><span class="tree-arm"></span><span class="tree-node"></span><span class="t-label">不改变注意力的排序</span><span class="t-meta">0</span></div>
  </div>`
}

function statusbar(variant = 'default') {
  const base = (mid) => `<footer class="statusbar">
    <div class="st-left">
      <span class="st-item"><span class="dot ${variant === 'generating' ? 'acc' : 'ok'}"></span>${variant === 'generating' ? '生成中' : '已连接'}</span>
      <span class="st-sep"></span>
      <span class="st-item st-strong">主思考 · claude-opus</span>
      <span class="st-sep"></span>
      <span class="st-item">${mid || '上下文 78.4k / 200k'}</span>
      <span class="st-bar"><i style="width:39%"></i></span>
      <span class="st-item">39%</span>
    </div>
    <div class="st-center">
      <span class="st-item">本轮 <span class="st-strong">1,284</span> tok</span>
      <span class="st-item">缓存 <span class="st-strong">81%</span></span>
      <span class="st-item ${variant === 'generating' ? 'st-live' : ''}">${variant === 'generating' ? '28.4' : '28'} tok/s</span>
      <span class="st-item">分支 <span class="st-strong">2</span></span>
    </div>
    <div class="st-right">
      <span class="st-item">⌘K 命令</span>
      <span class="st-sep"></span>
      <span class="st-item">v0.1.3</span>
    </div>
  </footer>`

  if (variant === 'start') {
    return `<footer class="statusbar">
      <div class="st-left"><span class="st-item"><span class="dot ok"></span>已连接</span><span class="st-sep"></span><span class="st-item st-strong">主思考 · claude-opus</span><span class="st-sep"></span><span class="st-item">上下文 0 / 200k</span><span class="st-bar"><i style="width:0%"></i></span><span class="st-item">0%</span></div>
      <div class="st-center"><span class="st-item">本轮 <span class="st-strong">0</span> tok</span><span class="st-item">缓存 <span class="st-strong">—</span></span><span class="st-item">0 tok/s</span><span class="st-item">分支 <span class="st-strong">0</span></span></div>
      <div class="st-right"><span class="st-item">⌘K 命令</span><span class="st-sep"></span><span class="st-item">v0.1.3</span></div>
    </footer>`
  }
  if (variant === 'file') {
    return `<footer class="statusbar">
      <div class="st-left"><span class="st-item st-strong">notes.md</span><span class="st-sep"></span><span class="st-item">Transformer 精读</span><span class="st-item">Markdown</span><span class="st-item">UTF-8</span></div>
      <div class="st-center"><span class="st-item">1.4 KB</span><span class="st-item">18 行</span></div>
      <div class="st-right"><span class="st-item">⌘S 保存</span><span class="st-sep"></span><span class="st-item">v0.1.3</span></div>
    </footer>`
  }
  if (variant === 'pdf') {
    return `<footer class="statusbar">
      <div class="st-left"><span class="st-item st-strong">attention.pdf</span><span class="st-sep"></span><span class="st-item">15 页</span><span class="st-item">3 / 15</span><span class="st-item">100%</span></div>
      <div class="st-center"><span class="st-item">选中 1 处</span><span class="st-item">第 3 页 · 3.2.1</span></div>
      <div class="st-right"><span class="st-item">⌘F 查找</span><span class="st-sep"></span><span class="st-item">v0.1.3</span></div>
    </footer>`
  }
  if (variant === 'notes') {
    return `<footer class="statusbar">
      <div class="st-left"><span class="st-item st-strong">笔记</span><span class="st-sep"></span><span class="st-item">3 条</span><span class="st-item">本对话 1</span><span class="st-item">全部项目 2</span></div>
      <div class="st-center"><span class="st-item">标记 1</span><span class="st-item">来源 3</span></div>
      <div class="st-right"><span class="st-item">⌘J 笔记</span><span class="st-sep"></span><span class="st-item">v0.1.3</span></div>
    </footer>`
  }
  if (variant === 'settings') {
    return `<footer class="statusbar">
      <div class="st-left"><span class="st-item st-strong">设置</span></div>
      <div class="st-center"><span class="st-item">会话 128</span><span class="st-item">数据 14.2 MB</span><span class="st-item">缓存 81%</span></div>
      <div class="st-right"><span class="st-item">Esc 关闭</span><span class="st-sep"></span><span class="st-item">v0.1.3</span></div>
    </footer>`
  }
  return base()
}

function desk({ main, active = '温度与缩放', showTree = true, notes = false, fileActive = null, status = 'default', extra = '', overlay = '', sideActive } = {}) {
  return `<div class="desk">
    ${topbar()}
    <div class="workspace">
      ${sidebar({ active, showTree, notes, fileActive })}
      ${main}
      ${extra}
    </div>
    ${statusbar(status)}
    ${overlay}
  </div>`
}

/* ── composer ──────────────────────────────────────────────────────────── */
function composer({ placeholder = '问点什么…', value = '', generating = false, focus = false, preset = '主思考', thinking = '默认' } = {}) {
  const sendDisabled = !value && !generating
  return `<div class="composer-wrap">
    <div class="composer ${focus ? 'is-focus' : ''}">
      <div class="composer-top">
        <textarea class="composer-input" rows="1" placeholder="${placeholder}">${esc(value)}</textarea>
      </div>
      <div class="composer-foot">
        <button class="chip-btn" data-preset-trigger ${focus ? 'data-focusable' : ''}>
          ${ic('sparkle', 's12')}<span>${preset}</span>${ic('chevDown', 's12')}
          <kbd>⌘1</kbd>
        </button>
        <span class="chip-sep"></span>
        <button class="chip-btn">${ic('think', 's12')}<span>${thinking}</span>${ic('chevDown', 's12')}</button>
        <button class="chip-btn" aria-label="添加附件">${ic('paperclip', 's12')}</button>
        <div class="composer-right">
          ${
            generating
              ? `<button class="send stop" aria-label="停止生成">${ic('stop', 's14')}</button>`
              : `<button class="send" aria-label="发送" ${sendDisabled ? 'disabled' : ''}>${ic('arrowUp', 's14')}</button>`
          }
        </div>
      </div>
    </div>
  </div>`
}

/* ── main conversation panel ───────────────────────────────────────────── */
function mainPanel({ mode = 'conversation' } = {}) {
  const isBranch = mode === 'branch'
  const isGen = mode === 'generating'
  const hasSel = mode === 'selection'
  const tabs = `<div class="tabs">
    <div class="tab active"><span class="tab-label">温度与缩放</span><span class="tab-count">5</span><span class="tab-x">${ic('close', 's12')}</span></div>
    <button class="tab-add" aria-label="新建对话">${ic('plus', 's14')}</button>
    <div class="tabs-right">
      <button class="icon-btn" aria-label="分屏">${ic('panelRight', 's14')}</button>
      <button class="icon-btn is-on" aria-label="分支">${ic('tree', 's14')}</button>
      <button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button>
    </div>
  </div>`

  const head = `<div class="thread-head">
    <span class="thread-title">温度与缩放</span>
    <div class="thread-meta"><span>5 轮</span><span>·</span><span>2 分支</span></div>
    <div class="thread-actions">
      <div class="thread-tools">
        <button class="icon-btn" aria-label="搜索">${ic('search', 's14')}</button>
        <button class="icon-btn" aria-label="导出">${ic('download', 's14')}</button>
        <button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button>
      </div>
    </div>
  </div>`

  const forkRow = `<div class="fork-row">
    <span class="fork-glyph">${ic('fork', 's14')}</span><span>分支</span>
    <button class="fork-chip"><span class="fc-name">温度与缩放</span><span class="fc-count">2 轮</span></button>
    <button class="fork-chip empty"><span class="fc-dot"></span><span class="fc-name">不改变注意力的排序</span><span class="fc-count">0</span></button>
    <button class="fork-add">${ic('plus', 's12')}开分支<kbd>⌘⇧B</kbd></button>
  </div>`

  const meta = answerMeta({ branchCount: 2 })
  const selBar = `<div class="sel-bar" data-sel-bar>
    <button class="sb-btn primary">${ic('fork', 's12')}开分支<kbd>⌘⇧B</kbd></button>
    <span class="sb-sep"></span>
    <button class="sb-btn">${ic('note', 's12')}存入笔记<kbd>⌘⇧N</kbd></button>
    <span class="sb-sep"></span>
    <button class="sb-btn" aria-label="复制">${ic('copy', 's12')}</button>
  </div>`

  const p1 = isBranch ? `<p class="asked-line">${P1}</p>` : `<p>${P1}</p>`
  const p3 = hasSel
    ? `<div class="sel-wrap">${selBar}<p>除以 √d_k 只改 logits 的尺度，<strong><mark class="sel">不改变注意力的排序</mark></strong>。</p></div>`
    : `<p class="${isBranch ? 'asked-line' : ''}">${P3}</p>`

  const answer = `<div class="answer">
      ${meta}
      ${p1}
      <p>${P2}</p>
      <h3>两件事的区别</h3>
      ${answerTable()}
      ${codeBlock()}
      ${p3}
    </div>`

  const yesTurn = `<div class="turn">
      <span class="turn-no">01</span>
      <div class="q"><span class="caret">›</span><span class="q-text">温度调低时，为什么输出反而更呆？</span><span class="q-meta">6.0s</span></div>
      <div class="answer">
        <p>低温度把分布压尖，采样几乎总落在概率最高的一小撮 token 上。重复和套路化不是模型变笨，而是随机性被拿走了。</p>
      </div>
    </div>`

  let thread = ''
  if (isGen) {
    thread = `<div class="thread" data-thread>
      <div class="thread-inner">
        <div class="collapsed"><span class="c-label">前 4 轮</span><span class="c-q">温度与缩放 · 已折叠</span><span class="c-meta">4 轮</span>${ic('chevDown', 's12')}</div>
        <div class="turn cur" data-anim-turn>
          <span class="turn-no">05</span>
          <div class="q"><span class="caret">›</span><span class="q-text">如果 d_k 很小，比如 8，还需要缩放吗？</span><span class="q-meta">刚刚</span></div>
          <div class="answer">
            ${answerMeta({ branchCount: 2, live: true })}
            <div class="process" style="margin-bottom:10px"><span class="pulse"></span><span class="p-live">思考中</span><span class="p-sep"></span><span class="p-steps">读取 attention.pdf</span><span class="p-meta">4.7s</span><span class="p-sep"></span><span class="p-meta">1 个文件</span></div>
            <p>影响会小很多。d_k = 8 时点积的标准差约为 2.8，softmax 还不至于饱和，缩放带来的差别在几个百分点以内。</p>
            <p>实现里通常仍然保留 <code>1/√d_k</code>：它同时把 q、k 的初始化尺度对齐，省掉它会在换宽度时改变 logits 的分布。d_k 上百时才真正关键<span class="stream-caret"></span></p>
            <div class="gen-trace">
              <div class="gt-head"><span class="pulse"></span>过程<span class="gt-right">3 步 · 4.7s</span></div>
              <div class="gt-row"><span class="gt-ok">${ic('check', 's12')}</span><span>检索 notes.md</span><span class="gt-time">0.3s</span></div>
              <div class="gt-row"><span class="gt-ok">${ic('check', 's12')}</span><span>读取 attention.pdf · 3.2.1</span><span class="gt-time">1.2s</span></div>
              <div class="gt-row live"><span style="color:var(--accent-text)">${ic('think', 's12')}</span><span>思考 · d_k = 8 的方差</span><span class="gt-time">4.7s</span></div>
            </div>
            <div class="gen-sources">
              <div class="gs-card"><div class="gs-head">${ic('pdf', 's12')}<span>attention.pdf</span><span class="gs-right">第 3 页 · 3.2.1</span></div><div class="gs-quote">We suspect that for large values of d<sub>k</sub>, the dot products grow large in magnitude…</div></div>
              <div class="gs-card"><div class="gs-head">${ic('file', 's12')}<span>notes.md</span><span class="gs-right">第 5 行</span></div><div class="gs-quote">缩放点积：scores / √d_k，防止 softmax 饱和</div></div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  } else {
    thread = `<div class="thread" data-thread>
      <div class="thread-inner">
        ${isBranch ? `<div class="collapsed" style="margin-left:0;border-left:2px solid var(--accent)"><span class="c-label">来源</span><span class="c-q">温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差。</span><span class="c-meta">第 5 轮</span></div>` : ''}
        <div class="collapsed"><span class="c-label">第 1 轮</span><span class="c-q">温度调低时，为什么输出反而更呆？</span><span class="c-meta">6.0s</span>${ic('chevDown', 's12')}</div>
        <div class="turn cur">
          <span class="turn-no">05</span>
          <div class="q"><span class="caret">›</span><span class="q-text">${Q5}</span><span class="q-meta">14:02</span></div>
          ${answer}
          ${forkRow}
        </div>
      </div>
    </div>`
  }

  return `<section class="panel main" data-main>
    ${tabs}${head}${thread}
    ${composer({ generating: isGen, placeholder: isGen ? '生成中…' : '问点什么…' })}
  </section>`
}

/* ── startup ───────────────────────────────────────────────────────────── */
function startupScreen() {
  const main = `<section class="panel main" data-main>
    <div class="tabs">
      <div class="tab active"><span class="tab-label">新对话</span><span class="tab-x">${ic('close', 's12')}</span></div>
      <button class="tab-add" aria-label="新建对话">${ic('plus', 's14')}</button>
      <div class="tabs-right"><button class="icon-btn" aria-label="分屏">${ic('panelRight', 's14')}</button><button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button></div>
    </div>
    <div class="thread-head">
      <span class="thread-title">新对话</span>
      <div class="thread-meta"><span>主思考</span><span>·</span><span>claude-opus</span></div>
      <div class="thread-actions"><div class="thread-tools"><button class="icon-btn" aria-label="权限">${ic('keyboard', 's14')}</button><button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button></div></div>
    </div>
    <div class="empty-stage">
      ${composer({ placeholder: '问点什么…' })}
      <div class="empty-hints">
        <span class="hint"><kbd>⌘K</kbd>命令</span>
        <span class="hint"><kbd>⌘N</kbd>新对话</span>
        <span class="hint"><kbd>⌘,</kbd>设置</span>
        <span class="hint"><kbd>⌘↵</kbd>发送</span>
      </div>
    </div>
  </section>`
  return desk({ main, active: '', showTree: false, extra: workspaceInspector(), status: 'start' })
}

function workspaceInspector() {
  return `<aside class="panel inspector workspace-inspector">
    <div class="insp-head">${ic('grid', 's14')}<span>工作区</span><span class="ih-right"><button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button></span></div>
    <div class="insp-body">
      <div class="insp-section">
        <div class="insp-label">项目文件<span class="il-right">4</span></div>
        <div class="ws-project"><span class="row-icon">${ic('folder', 's14')}</span><span class="ws-project-name">Transformer 精读</span></div>
        <button class="file-chip">${ic('file', 's14')}<span>notes.md</span><span class="fext">md</span></button>
        <button class="file-chip">${ic('pdf', 's14')}<span>attention.pdf</span><span class="fext">pdf</span></button>
        <button class="file-chip">${ic('fork', 's14')}<span>多头到底在学什么</span><span class="fext">3 轮</span></button>
        <button class="file-chip">${ic('fork', 's14')}<span>残差流的加法</span><span class="fext">2 轮</span></button>
      </div>
      <div class="insp-section">
        <div class="insp-label">最近<span class="il-right">10 条</span></div>
        <div class="kv ws-recent"><span>温度与缩放</span><span class="kv-v">14:02</span></div>
        <div class="kv ws-recent"><span>LayerNorm 的位置</span><span class="kv-v">11:28</span></div>
        <div class="kv ws-recent"><span>稀疏注意力笔记</span><span class="kv-v">09:41</span></div>
        <div class="kv ws-recent"><span>位置编码的两种写法</span><span class="kv-v">昨天</span></div>
        <div class="kv ws-recent"><span>长上下文的代价</span><span class="kv-v">昨天</span></div>
        <div class="kv ws-recent"><span>为什么除以 √d_k</span><span class="kv-v">12-09</span></div>
        <div class="kv ws-recent"><span>重参数化与秩</span><span class="kv-v">12-09</span></div>
        <div class="kv ws-recent"><span>notes.md</span><span class="kv-v">12-08</span></div>
        <div class="kv ws-recent"><span>多头到底在学什么</span><span class="kv-v">12-08</span></div>
        <div class="kv ws-recent"><span>残差流的加法</span><span class="kv-v">12-08</span></div>
      </div>
      <div class="insp-section">
        <div class="insp-label">笔记<span class="il-right">3</span></div>
        <button class="ws-note"><span class="wn-quote">除以 √d_k 只改尺度，不改排序</span><span class="wn-meta">温度与缩放 · A05</span></button>
        <button class="ws-note"><span class="wn-quote">温度 0 在实现里是极小值，不是真的 0</span><span class="wn-meta">分支 · A02</span></button>
        <button class="ws-note"><span class="wn-quote">Pre-LN：残差路径上没有归一化，梯度直通</span><span class="wn-meta">LayerNorm 的位置 · A03</span></button>
      </div>
    </div>
  </aside>`
}

/* ── branch navigator (screen 2) ───────────────────────────────────────── */
function branchNavigator() {
  return `<aside class="panel inspector">
    <div class="insp-head">${ic('tree', 's14')}<span>分支</span><span class="status-badge acc" style="margin-left:2px">2</span><span class="ih-right"><button class="icon-btn" aria-label="新建分支">${ic('plus', 's14')}</button></span></div>
    <div class="insp-body">
      <div class="insp-section">
        <div class="insp-label">B1<span class="il-right">2 轮</span></div>
        <button class="bcard on">
          <div class="bc-top"><span class="bc-id">B1</span><span class="bc-name">温度与缩放</span><span class="bc-meta">2 轮</span></div>
          <div class="bc-quote">温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差。</div>
          <div class="bc-foot"><span>继承 10 条</span><span>·</span><span>32.4k tok</span><span>·</span><span>6.0s</span></div>
        </button>
        <button class="bcard empty">
          <div class="bc-top"><span class="bc-id">B2</span><span class="bc-name">不改变注意力的排序</span><span class="bc-meta">0</span></div>
          <div class="bc-quote">除以 √d_k 只改 logits 的尺度，不改变注意力的排序。</div>
          <div class="bc-foot"><span class="dot acc"></span><span>空分支</span><span>·</span><span>继承 10 条</span></div>
        </button>
      </div>
      <div class="insp-section">
        <div class="insp-label">来源<span class="il-right">主线</span></div>
        <div class="kv"><span class="mono" style="color:var(--accent-text)">A05</span><span></span><span class="kv-v">14:02</span></div>
        <div class="src-quote">缩放和温度作用的位置不同。温度改的是分布的陡峭程度…</div>
        <div class="kv" style="margin-top:4px"><span class="mono" style="color:var(--accent-text)">A04</span><span></span><span class="kv-v">13:58</span></div>
        <div class="src-quote">设 q、k 的每一维独立、均值 0、方差 1…</div>
      </div>
      <div class="insp-section">
        <div class="insp-label">继承<span class="il-right">10 条</span></div>
        <div class="ctx-row"><span class="ci">A01</span><span class="cq">温度调低时，为什么输出反而更呆？</span><span class="ct">6.0s</span></div>
        <div class="ctx-row"><span class="ci">A02</span><span class="cq">缩放因子能不能学出来？</span><span class="ct">3.8s</span></div>
        <div class="ctx-row"><span class="ci">A03</span><span class="cq">位置编码的两种写法</span><span class="ct">4.8s</span></div>
        <div class="ctx-row"><span class="ci">A04</span><span class="cq">设 q、k 的每一维独立、均值 0、方差 1</span><span class="ct">3.8s</span></div>
        <div class="ctx-row"><span class="ci">A05</span><span class="cq">既然缩放能稳定 softmax…</span><span class="ct">6.2s</span></div>
        <button class="ctx-row" style="width:100%;padding:0"><span class="ci">+5</span><span class="cq">查看全部继承消息</span><span class="ct">${ic('chevRight', 's12')}</span></button>
      </div>
      <div class="insp-section">
        <div class="insp-label">笔记<span class="il-right">1</span></div>
        <div class="mini-note">除以 √d_k 只改尺度，不改排序。</div>
        <div class="kv"><span>相关文件</span><span class="kv-v">2</span></div>
      </div>
    </div>
  </aside>`
}

/* ── branch column (screen 3) ─────────────────────────────────────────── */
function branchColumn() {
  return `<section class="panel branch" data-branch>
    <div class="branch-tabs">
      <div class="branch-tab active"><span class="bt-id">B1</span><span class="bt-label">温度与缩放</span><span class="bt-x">${ic('close', 's12')}</span></div>
      <div class="branch-tab empty"><span class="bt-id">B2</span><span class="bt-label">不改变注意力的排序</span><span class="bt-x">${ic('close', 's12')}</span></div>
      <button class="tab-add" aria-label="新建分支">${ic('plus', 's14')}</button>
      <div class="tabs-right"><button class="icon-btn" aria-label="拖动" style="cursor:grab">${ic('drag', 's14')}</button></div>
    </div>
    <div class="branch-body">
      <div class="branch-quote">
        <div class="bq-text">温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差。</div>
        <div class="branch-src"><span class="bs-id">A05</span><span>温度与缩放</span><span>·</span><span>14:02</span></div>
      </div>
      <button class="inherit">${ic('fork', 's12')}<span>继承 10 条消息</span><span class="inh-meta">A01–A05</span>${ic('chevRight', 's12')}</button>
      <div class="branch-divider">分支 · B1</div>
      <div class="branch-turn">
        <div class="bq"><span class="caret">›</span><span>那温度调到 0 是不是等价于取 argmax？</span></div>
        <div class="ba"><p>采样时近似是；但实现里通常把 0 换成极小值，避免除以零。训练里的 softmax 不受这个参数影响。</p></div>
        <div class="bmeta"><span>速答</span><span class="bm-dot"></span><span>deepseek-chat</span><span class="bm-dot"></span><span>1.1s</span><span class="bm-dot"></span><span>312 tok</span></div>
      </div>
      <div class="branch-turn">
        <div class="bq"><span class="caret">›</span><span>top-p 和温度一起用时，先后顺序有影响吗？</span></div>
        <div class="process" style="margin:7px 0 8px"><span class="pulse"></span><span class="p-live">思考中</span><span class="p-sep"></span><span class="p-meta">3.1s</span></div>
        <div class="ba"><p>有。多数实现先除以温度，再按 top-p 截断，所以温度会改变落进<span class="stream-caret"></span></p></div>
      </div>
      <div class="branch-section">
        <div class="branch-section-label">继承<span class="bsl-right">10 条</span></div>
        <div class="ctx-row"><span class="ci">A01</span><span class="cq">温度调低时，为什么输出反而更呆？</span><span class="ct">6.0s</span></div>
        <div class="ctx-row"><span class="ci">A03</span><span class="cq">位置编码的两种写法</span><span class="ct">4.8s</span></div>
        <div class="ctx-row"><span class="ci">A04</span><span class="cq">缩放因子能不能学出来？</span><span class="ct">3.8s</span></div>
        <div class="ctx-row"><span class="ci">A05</span><span class="cq">既然缩放能稳定 softmax…</span><span class="ct">6.2s</span></div>
        <button class="ctx-row" style="width:100%;padding:0"><span class="ci">+6</span><span class="cq">查看全部继承消息</span><span class="ct">${ic('chevRight', 's12')}</span></button>
      </div>
      <div class="branch-section">
        <div class="branch-section-label">笔记<span class="bsl-right">1</span></div>
        <div class="mini-note">温度 0 在实现里是极小值，不是真的 0。</div>
      </div>
    </div>
    <div class="branch-composer">
      ${composer({ placeholder: '追问…' })}
      <div class="branch-foot"><span>速答 · deepseek-chat</span><span>·</span><span>温度 0.7</span></div>
    </div>
  </section>`
}

function branchStrip() {
  return `<aside class="branch-strip">
    <span class="strip-icon">${ic('tree', 's14')}</span>
    <button class="strip-tab on" aria-label="B1">B1</button>
    <button class="strip-tab" aria-label="B2">B2</button>
    <button class="strip-tab" aria-label="新建分支">${ic('plus', 's12')}</button>
    <span class="spacer"></span>
    <span class="strip-count">2</span>
  </aside>`
}

function branchScreen() {
  return desk({
    main: mainPanel({ mode: 'branch' }),
    active: '温度与缩放',
    extra: `${branchColumn()}${branchStrip()}`,
    status: 'default'
  })
}

/* ── generating inspector (screen 4) ──────────────────────────────────── */
function runInspector() {
  return `<aside class="panel inspector">
    <div class="insp-head">${ic('chart', 's14')}<span>运行</span><span class="ih-right"><button class="icon-btn" aria-label="收起">${ic('chevRight', 's14')}</button></span></div>
    <div class="insp-body">
      <div class="insp-section">
        <div class="insp-label">状态<span class="il-right">4.7s</span></div>
        <div class="big-stat"><span class="dot acc"></span>思考中<small class="roll" data-roll><span class="roll-track"><span>27.9</span><span>28.4</span></span></small><small> tok/s</small></div>
        <div class="kv"><span>模型</span><span class="kv-v">主思考 · opus</span></div>
      </div>
      <div class="insp-section">
        <div class="insp-label">过程<span class="il-right">3 步</span></div>
        <div class="tool-row"><span class="tr-icon">${ic('check', 's12')}</span><span class="tr-name">检索 · notes.md</span><span class="tr-time">0.3s</span></div>
        <div class="tool-row"><span class="tr-icon">${ic('check', 's12')}</span><span class="tr-name">读取 · attention.pdf</span><span class="tr-time">1.2s</span></div>
        <div class="tool-row"><span class="tr-icon" style="color:var(--accent-text)">${ic('think', 's12')}</span><span class="tr-name">思考</span><span class="tr-time">4.7s</span></div>
        <div class="tool-row"><span class="tr-icon">${ic('clock', 's12')}</span><span class="tr-name">首 token</span><span class="tr-time">0.9s</span></div>
      </div>
      <div class="insp-section">
        <div class="insp-label">文件<span class="il-right">2</span></div>
        <div class="file-chip">${ic('file', 's14')}<span>notes.md</span><span class="fext">1.4 KB</span></div>
        <div class="file-chip">${ic('pdf', 's14')}<span>attention.pdf</span><span class="fext">2.1 MB</span></div>
      </div>
      <div class="insp-section">
        <div class="insp-label">最早可读<span class="il-right">自动</span></div>
        <div class="kv"><span>上下文余量</span><span class="kv-v">121.6k</span></div>
        <div class="kv"><span>预计用时</span><span class="kv-v">9.4s</span></div>
      </div>
    </div>
  </aside>`
}

/* ── menus (screen 5) ──────────────────────────────────────────────────── */
function presetMenu() {
  return `<div class="popover preset-menu" data-preset-menu style="width:300px">
    <div class="popover-surface" data-preset-surface></div>
    <div class="popover-body" data-preset-body>
      <div class="menu-label">预设</div>
      <button class="menu-item selected"><span class="mi-icon">${ic('think', 's14')}</span><span class="mi-main"><span class="mi-name">主思考</span><span class="mi-meta">Anthropic · claude-opus</span></span><span class="mi-check">${ic('check', 's12')}</span><kbd>⌘1</kbd></button>
      <button class="menu-item"><span class="mi-icon">${ic('bolt', 's14')}</span><span class="mi-main"><span class="mi-name">快速回答</span><span class="mi-meta">DeepSeek · deepseek-chat</span></span><kbd>⌘2</kbd></button>
      <button class="menu-item"><span class="mi-icon">${ic('book', 's14')}</span><span class="mi-main"><span class="mi-name">精读</span><span class="mi-meta">Anthropic · claude-sonnet</span></span><kbd>⌘3</kbd></button>
      <button class="menu-item"><span class="mi-icon">${ic('circle', 's14')}</span><span class="mi-main"><span class="mi-name">数学</span><span class="mi-meta">Anthropic · claude-sonnet</span></span><kbd>⌘4</kbd></button>
      <div class="menu-sep"></div>
      <button class="menu-item"><span class="mi-icon">${ic('plus', 's14')}</span><span class="mi-main"><span class="mi-name">自定义…</span></span></button>
      <div class="menu-foot"><span>温度 1.0</span><span>·</span><span>思考 高</span><span class="mf-right">⌘, 设置</span></div>
    </div>
  </div>`
}

function contextMenu() {
  return `<div class="popover ctx-menu" data-ctx-menu style="width:222px">
    <div class="popover-surface"></div>
    <div class="popover-body">
      <button class="menu-item"><span class="mi-icon">${ic('edit', 's14')}</span><span class="mi-main"><span class="mi-name">重命名</span></span><kbd>F2</kbd></button>
      <button class="menu-item hl"><span class="mi-icon">${ic('folder', 's14')}</span><span class="mi-main"><span class="mi-name">移到项目</span></span><span class="mi-sub">${ic('chevRight', 's12')}</span></button>
      <button class="menu-item"><span class="mi-icon">${ic('download', 's14')}</span><span class="mi-main"><span class="mi-name">导出为 Markdown</span></span></button>
      <div class="menu-sep"></div>
      <button class="menu-item danger"><span class="mi-icon">${ic('trash', 's14')}</span><span class="mi-main"><span class="mi-name">删除</span></span></button>
    </div>
    <div class="popover menu-sub">
      <div class="popover-surface"></div>
      <div class="popover-body">
        <div class="menu-label">移到项目</div>
        <button class="menu-item"><span class="mi-icon">${ic('folder', 's14')}</span><span class="mi-main"><span class="mi-name">Transformer 精读</span></span><span class="mi-check">${ic('check', 's12')}</span></button>
        <button class="menu-item"><span class="mi-icon">${ic('folder', 's14')}</span><span class="mi-main"><span class="mi-name">推理优化</span></span></button>
      </div>
    </div>
  </div>`
}

function menuPresetScreen() {
  return desk({
    main: mainPanel({ mode: 'menu' }),
    extra: branchNavigator(),
    overlay: presetMenu()
  })
}

function menuSideScreen() {
  return desk({
    main: mainPanel({ mode: 'menu' }),
    extra: branchNavigator(),
    overlay: contextMenu()
  })
}

/* ── project file (screen 6) ──────────────────────────────────────────── */
function fileScreen() {
  const file = `<section class="panel file" data-file>
    <div class="file-head">
      <button class="icon-btn" aria-label="后退">${ic('chevLeft', 's14')}</button>
      <button class="icon-btn" aria-label="前进">${ic('chevRight', 's14')}</button>
      <span class="fh-crumb">${ic('folder', 's12')}<span>Transformer 精读</span><span>/</span><span class="fh-name">notes.md</span></span>
      <div class="fh-right">
        <button class="icon-btn" aria-label="搜索">${ic('search', 's14')}</button>
        <button class="icon-btn" aria-label="在 Finder 中显示">${ic('external', 's14')}</button>
        <button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button>
      </div>
    </div>
    <div class="file-sub">
      <div class="seg" style="margin-left:6px"><button>编辑</button><button class="on">预览</button></div>
      <div style="margin-left:auto;display:flex;align-items:center;gap:6px">
        <span class="file-status">Markdown · UTF-8</span>
        <kbd>⌘S</kbd>
      </div>
    </div>
    <div class="file-scroll">
      <div class="file-sheet">
        <div class="file-sheet-head">${ic('file', 's12')}<span>notes.md</span><span class="fsh-right"><span>1.4 KB</span><span>·</span><span>18 行</span></span></div>
        <div class="md">
          <div class="md-line"><span class="ln">1</span><h1>Transformer 精读笔记</h1></div>
          <div class="md-meta">2025-12-08 · 14:02 · 3 个待查</div>
          <div class="md-line"><span class="ln">4</span><h2><span class="h2-no">§1</span>注意力</h2></div>
          <div class="md-line"><span class="ln">5</span><ul>
            <li>缩放点积：<code>scores / √d_k</code>，防止 softmax 饱和</li>
            <li>多头 = 多组投影并行，再拼接</li>
            <li>因果掩码：上三角置 −∞</li>
          </ul></div>
          <div class="md-line"><span class="ln">9</span><h2><span class="h2-no">§2</span>待查</h2></div>
          <div class="md-line"><span class="ln">10</span><div class="todo"><span class="box"></span><span>ALiBi 与 RoPE 的外推对比</span></div></div>
          <div class="md-line"><span class="ln">11</span><div class="todo"><span class="box on">${ic('check', 's12')}</span><span>Pre-LN 为什么更稳</span></div></div>
          <div class="md-line"><span class="ln">12</span><div class="todo"><span class="box"></span><span>FlashAttention 的分块方式</span></div></div>
          <div class="md-line"><span class="ln">14</span><blockquote>读第 3.2 节时的疑问：<strong>缩放因子能不能学出来？</strong></blockquote></div>
        </div>
      </div>
      <div class="file-backlinks">
        <div class="fb-head">${ic('link', 's12')}引用<span class="fb-right">2</span></div>
        <div class="fb-row"><span class="nc-tag">温度与缩放</span><span class="fbr-q">缩放因子能不能学出来？</span><span class="fbr-meta">A05</span></div>
        <div class="fb-row"><span class="nc-tag">笔记</span><span class="fbr-q">除以 √d_k 只改尺度，不改排序</span><span class="fbr-meta">14:06</span></div>
        <div class="fb-row"><span class="nc-tag">分支</span><span class="fbr-q">温度调到 0 是不是等价于取 argmax？</span><span class="fbr-meta">B1 · 2 轮</span></div>
      </div>
    </div>
  </section>`

  const convo = `<section class="panel branch">
    <div class="branch-tabs">
      <div class="branch-tab active"><span class="bt-label">主对话</span><span class="tab-count">5</span></div>
      <button class="tab-add" aria-label="新建对话">${ic('plus', 's14')}</button>
      <div class="tabs-right"><button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button></div>
    </div>
    <div class="branch-body">
      <div class="branch-quote" style="margin-bottom:10px">
        <div class="bq-text">读第 3.2 节时的疑问：缩放因子能不能学出来？</div>
        <div class="branch-src"><span>notes.md</span><span>·</span><span>第 14 行</span></div>
      </div>
      <div class="branch-turn">
        <div class="bq"><span class="caret">›</span><span>缩放因子能不能学出来？</span></div>
        <div class="bmeta" style="margin-top:3px"><span>主思考</span><span class="bm-dot"></span><span>claude-opus</span><span class="bm-dot"></span><span>3.8s</span></div>
        <div class="ba">
          <p>可以。把 <span class="math">$\\sqrt{d_k}$</span> 换成一个可学习的标量 <span class="math">$\\tau$</span>，或者在 q、k 投影后各加一个温度参数，都是常见做法。训练会把它推到让 softmax 不饱和的位置。</p>
          <p>代价是它和 <code>d_k</code>、初始化尺度耦合，换模型宽度时不再自动对齐。所以原论文选固定值：<code>1 / √d_k</code>。</p>
        </div>
      </div>
      <div class="branch-divider">大纲</div>
      <div class="ctx-row"><span class="ci">§1</span><span class="cq">注意力</span><span class="ct">第 4 行</span></div>
      <div class="ctx-row"><span class="ci">§2</span><span class="cq">待查</span><span class="ct">第 9 行</span></div>
      <div class="branch-section">
        <div class="branch-section-label">来源<span class="bsl-right">notes.md</span></div>
        <div class="file-chip" style="margin:0">${ic('file', 's14')}<span>notes.md</span><span class="fext">第 14 行</span></div>
        <div class="mini-note">读第 3.2 节时的疑问：缩放因子能不能学出来？</div>
      </div>
      <div class="branch-section">
        <div class="branch-section-label">文件<span class="bsl-right">1.4 KB</span></div>
        <div class="kv"><span>行数</span><span class="kv-v">18</span></div>
        <div class="kv"><span>编码</span><span class="kv-v">UTF-8</span></div>
      </div>
      <div class="branch-section">
        <div class="branch-section-label">笔记<span class="bsl-right">1</span></div>
        <div class="mini-note">缩放因子能不能学出来？ — 待查</div>
      </div>
    </div>
    <div class="branch-composer">
      ${composer({ placeholder: '问点什么…' })}
      <div class="branch-foot"><span>主思考 · claude-opus</span></div>
    </div>
  </section>`

  return desk({ main: file, active: '', showTree: false, fileActive: 'notes', extra: convo, status: 'file' })
}

/* ── PDF paper (screen 7) ─────────────────────────────────────────────── */
function attentionFigure() {
  return `<svg viewBox="0 0 150 184" aria-label="Scaled Dot-Product Attention">
    <defs><marker id="ar" markerWidth="4" markerHeight="4" refX="3" refY="2" orient="auto"><path d="M0 0L4 2L0 4" fill="none" stroke="#5d5b55" stroke-width=".7"/></marker></defs>
    <g fill="#f1efe9" stroke="#8a8880" stroke-width=".7">
      <rect x="27" y="2" width="36" height="16" rx="2"/>
      <rect x="87" y="2" width="36" height="16" rx="2"/>
      <rect x="37" y="32" width="76" height="18" rx="2"/>
      <rect x="37" y="62" width="76" height="18" rx="2"/>
      <rect x="37" y="92" width="76" height="18" rx="2"/>
      <rect x="37" y="122" width="76" height="18" rx="2"/>
      <rect x="37" y="152" width="76" height="18" rx="2"/>
      <rect x="3" y="152" width="26" height="18" rx="2"/>
    </g>
    <g fill="#333" font-size="5.6" text-anchor="middle">
      <text x="45" y="13">Q</text>
      <text x="105" y="13">K</text>
      <text x="75" y="43.5">MatMul</text>
      <text x="75" y="73.5">Scale</text>
      <text x="75" y="103.5" font-size="5">Mask (opt.)</text>
      <text x="75" y="133.5">SoftMax</text>
      <text x="75" y="163.5">MatMul</text>
      <text x="16" y="163.5">V</text>
    </g>
    <g fill="none" stroke="#5d5b55" stroke-width=".7">
      <path d="M45 18v6h30"/>
      <path d="M105 18v6H75"/>
      <path d="M75 24v7" marker-end="url(#ar)"/>
      <path d="M75 50v11" marker-end="url(#ar)"/>
      <path d="M75 80v11" marker-end="url(#ar)"/>
      <path d="M75 110v11" marker-end="url(#ar)"/>
      <path d="M75 140v11" marker-end="url(#ar)"/>
      <path d="M29 161h7" marker-end="url(#ar)"/>
    </g>
  </svg>`
}

function pdfScreen() {
  const pdf = `<section class="panel file">
    <div class="pdf-head">
      <button class="icon-btn" aria-label="后退">${ic('chevLeft', 's14')}</button>
      <button class="icon-btn" aria-label="前进">${ic('chevRight', 's14')}</button>
      <span class="ph-name">attention.pdf</span>
      <span class="file-status" style="margin-left:4px"><span class="dot ok"></span>已解析</span>
      <div class="ph-right">
        <button class="pdf-tool is-on">${ic('eye', 's12')}选择</button>
        <button class="pdf-tool">${ic('note', 's12')}标记</button>
        <button class="pdf-tool">${ic('quote', 's12')}翻译</button>
        <span class="st-sep"></span>
        <button class="icon-btn" aria-label="缩小">${ic('minus', 's12')}</button>
        <span class="mono" style="font-size:9px">100%</span>
        <button class="icon-btn" aria-label="放大">${ic('plus', 's12')}</button>
        <button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button>
      </div>
    </div>
    <div class="pdf-stage">
      <div class="pdf-thumbs">
        <button class="pdf-thumb"><span class="pt-no">1</span></button>
        <button class="pdf-thumb"><span class="pt-no">2</span></button>
        <button class="pdf-thumb on"><span class="pt-no">3</span></button>
        <button class="pdf-thumb"><span class="pt-no">4</span></button>
        <button class="pdf-thumb"><span class="pt-no">5</span></button>
        <button class="pdf-thumb"><span class="pt-no">6</span></button>
      </div>
      <div class="pdf-scroll">
        <article class="pdf-page">
          <div class="pp-journal"><span>Advances in Neural Information Processing Systems 30</span><span>NIPS 2017</span></div>
          <h1>Attention Is All You Need</h1>
          <div class="pp-authors">Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit, Llion Jones,<br>Aidan N. Gomez, Łukasz Kaiser, Illia Polosukhin</div>
          <div class="pp-affil">Google Brain · Google Research · University of Toronto</div>
          <div class="pp-abstract"><b>Abstract.</b> The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. The best performing models also connect the encoder and decoder through an attention mechanism. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.</div>
          <div class="pp-cols">
            <h2>1 Introduction</h2>
            <p>Recurrent neural networks, long short-term memory and gated recurrent neural networks in particular, have been firmly established as state of the art approaches in sequence modeling and transduction problems such as language modeling and machine translation.</p>
            <p>Recurrent models typically factor computation along the symbol positions of the input and output sequences. Aligning the positions to steps in computation time, they generate a sequence of hidden states h<sub>t</sub>, as a function of the previous hidden state h<sub>t−1</sub> and the input for position t.</p>
            <p>Attention mechanisms have become an integral part of compelling sequence modeling and transduction models in various tasks, allowing modeling of dependencies without regard to their distance in the input or output sequences.</p>
            <h2>3 Model Architecture</h2>
            <p>Most competitive neural sequence transduction models have an encoder-decoder structure. Here, the encoder maps an input sequence of symbol representations to a sequence of continuous representations.</p>
            <h2>3.2.1 Scaled Dot-Product Attention</h2>
            <p>We call our particular attention "Scaled Dot-Product Attention". The input consists of queries and keys of dimension d<sub>k</sub>, and values of dimension d<sub>v</sub>. We compute the dot products of the query with all keys, divide each by √d<sub>k</sub>, and apply a softmax function to obtain the weights on the values.</p>
            <div class="pp-fig">${attentionFigure()}<div class="pp-cap"><b>Figure 2:</b> Scaled Dot-Product Attention.</div></div>
            <p>In practice, we compute the attention function on a set of queries simultaneously, packed together into a matrix Q. The keys and values are also packed together into matrices K and V.</p>
            <p><span class="selp">We suspect that for large values of d<sub>k</sub>, the dot products grow large in magnitude, pushing the softmax function into regions where it has extremely small gradients.</span> To counteract this effect, we scale the dot products by 1/√d<sub>k</sub>.</p>
            <h2>3.2.2 Multi-Head Attention</h2>
            <p>Instead of performing a single attention function with d<sub>model</sub>-dimensional keys, values and queries, we found it beneficial to linearly project the queries, keys and values h times with different, learned linear projections.</p>
            <p>Multi-head attention allows the model to jointly attend to information from different representation subspaces at different positions. With a single attention head, averaging inhibits this.</p>
            <h2>4 Why Self-Attention</h2>
            <p>In this section we compare various aspects of self-attention layers to the recurrent and convolutional layers commonly used for mapping one variable-length sequence of symbol representations to another sequence of equal length.</p>
            <p>One is the total computational complexity per layer. Another is the amount of computation that can be parallelized, as measured by the minimum number of sequential operations required.</p>
            <p>The third is the path length between long-range dependencies in the network. Learning long-range dependencies is a key challenge in many sequence transduction tasks. One key factor affecting the ability to learn such dependencies is the length of the paths forward and backward signals have to traverse in the network.</p>
            <p>As side benefit, self-attention could yield more interpretable models. We inspect attention distributions from our models and present and discuss examples in the appendix.</p>
            <h2>5 Training</h2>
            <p>We trained on the standard WMT 2014 English-German dataset consisting of about 4.5 million sentence pairs. Sentences were encoded using byte-pair encoding, which has a shared source-target vocabulary of about 37000 tokens.</p>
            <p>We used the Adam optimizer with β<sub>1</sub> = 0.9, β<sub>2</sub> = 0.98 and ε = 10<sup>−9</sup>. We varied the learning rate over the course of training, according to the formula above. This corresponds to increasing the learning rate linearly for the first 4000 training steps.</p>
            <h2>6 Results</h2>
            <p>On the WMT 2014 English-to-German translation task, the big transformer model outperforms the best previously reported models by more than 2.0 BLEU, establishing a new state-of-the-art BLEU score of 28.4.</p>
            <p>On the WMT 2014 English-to-French translation task, our big model achieves a BLEU score of 41.0, outperforming all of the previously published single models, at less than 1/4 the training cost of the previous state-of-the-art model.</p>
          </div>
          <div class="pp-page-no">3</div>
        </article>
      </div>
    </div>
    <div class="pdf-linkbar">
      <div class="pdf-linkcard"><span class="pl-icon">${ic('quote', 's14')}</span><span class="pl-main">We suspect that for large values of d<sub>k</sub>, the dot products grow large in magnitude…<span class="pl-src">attention.pdf · 第 3 页 · 3.2.1</span></span></div>
    </div>
  </section>`

  const convo = `<section class="panel branch">
    <div class="branch-tabs">
      <div class="branch-tab active"><span class="bt-label">主对话</span><span class="tab-count">5</span></div>
      <button class="tab-add" aria-label="新建对话">${ic('plus', 's14')}</button>
      <div class="tabs-right"><button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button></div>
    </div>
    <div class="branch-body">
      <div class="collapsed"><span class="c-label">前 4 轮</span><span class="c-q">温度与缩放 · 已折叠</span><span class="c-meta">4 轮</span>${ic('chevDown', 's12')}</div>
      <div class="branch-quote" style="margin-bottom:10px">
        <div class="bq-text">We suspect that for large values of d_k, the dot products grow large in magnitude, pushing the softmax function into regions where it has extremely small gradients.</div>
        <div class="branch-src"><span>attention.pdf</span><span>·</span><span>第 3 页 · 3.2.1</span></div>
      </div>
      <div class="branch-turn">
        <div class="bq"><span class="caret">›</span><span>这句话里的 "extremely small gradients" 是怎么来的？</span></div>
        <div class="bmeta" style="margin-top:3px"><span>主思考</span><span class="bm-dot"></span><span>claude-opus</span><span class="bm-dot"></span><span>4.2s</span><span class="bm-dot"></span><span>940 tok</span></div>
        <div class="ba">
          <p>点积的方差随 <code>d_k</code> 线性增长，logits 的绝对值也跟着变大。softmax 在两端饱和，输出接近 one-hot。</p>
          <p>饱和区的导数接近 0，梯度回传几乎为零。原论文第 3.2.1 节用这个解释引入 <span class="math">$1/\\sqrt{d_k}$</span>。</p>
        </div>
      </div>
      <div class="branch-turn">
        <div class="bq"><span class="caret">›</span><span>那为什么偏偏是 1/√d_k，不是别的常数？</span></div>
        <div class="bmeta" style="margin-top:3px"><span>主思考</span><span class="bm-dot"></span><span>claude-opus</span><span class="bm-dot"></span><span>2.9s</span><span class="bm-dot"></span><span>612 tok</span></div>
        <div class="ba">
          <p>因为点积的方差恰好随 d_k 线性增长，除以 √d_k 把标准差拉回 1；常数项做不到这一点，它只会在某一个维度上对齐，换个维度或换层就又偏了。</p>
        </div>
      </div>
    </div>
    <div class="branch-composer">
      ${composer({ placeholder: '问点什么…' })}
      <div class="branch-foot"><span>主思考 · claude-opus</span></div>
    </div>
  </section>`

  return desk({ main: pdf, active: '', showTree: false, fileActive: 'pdf', extra: convo, status: 'pdf' })
}

/* ── notes (screen 8) ─────────────────────────────────────────────────── */
function notesScreen() {
  const panel = `<section class="panel notes-panel">
    <div class="tabs">
      <div class="tab active"><span class="tab-label">笔记</span><span class="tab-count">3</span></div>
      <button class="tab-add" aria-label="新建笔记">${ic('plus', 's14')}</button>
      <div class="tabs-right">
        <button class="icon-btn" aria-label="搜索">${ic('search', 's14')}</button>
        <button class="icon-btn" aria-label="列表">${ic('list', 's14')}</button>
        <button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button>
      </div>
    </div>
    <div class="notes-sub">
      <div class="seg"><button class="on">全部 3</button><button>本对话 1</button><button>全部项目 2</button></div>
      <span class="subtle-empty" style="margin-left:6px">按 更新时间</span>
      <div style="margin-left:auto;display:flex;align-items:center;gap:5px"><kbd>⌘N</kbd></div>
    </div>
    <div class="notes-split">
      <div class="note-list">
        <div class="note-list-head">全部笔记<span>3</span></div>
        <button class="note-item on">
          <div class="ni-top"><span class="ni-tag">温度与缩放</span><span class="ni-time">14:06</span></div>
          <div class="ni-quote">「除以 √d_k 只改尺度，<mark>不改排序</mark>」</div>
          <div class="ni-foot"><span class="ni-dot"></span><span>A05</span><span>·</span><span>本对话</span></div>
        </button>
        <button class="note-item">
          <div class="ni-top"><span class="ni-tag">分支 · B1</span><span class="ni-time">13:58</span></div>
          <div class="ni-quote">「温度 0 在实现里是极小值，不是真的 0」</div>
          <div class="ni-foot"><span class="ni-dot"></span><span>A02</span><span>·</span><span>分支</span></div>
        </button>
        <button class="note-item">
          <div class="ni-top"><span class="ni-tag">LayerNorm 的位置</span><span class="ni-time">12:40</span></div>
          <div class="ni-quote">「Pre-LN：残差路径上没有归一化，梯度直通」</div>
          <div class="ni-foot"><span class="ni-dot"></span><span>A03</span><span>·</span><span>项目</span></div>
        </button>
        <div class="note-list-head" style="margin-top:8px">来源<span>3</span></div>
        <div class="ctx-row"><span class="ci">A05</span><span class="cq">温度与缩放</span><span class="ct">2</span></div>
        <div class="ctx-row"><span class="ci">A03</span><span class="cq">LayerNorm 的位置</span><span class="ct">1</span></div>
        <div class="ctx-row"><span class="ci">MD</span><span class="cq">notes.md</span><span class="ct">0</span></div>
        <button class="add-row" style="margin-top:10px">${ic('plus', 's12')}新建笔记<kbd style="margin-left:auto">⌘⇧M</kbd></button>
      </div>
      <div class="note-editor">
        <div class="ne-toolbar">
          <span class="marker-dots"><span class="marker-dot md-y" style="width:12px;height:12px"></span><span class="marker-dot md-g" style="width:12px;height:12px"></span><span class="marker-dot md-b" style="width:12px;height:12px"></span><span class="marker-dot md-p" style="width:12px;height:12px"></span><span class="marker-dot md-v" style="width:12px;height:12px"></span></span>
          <span class="nt-right"><button class="icon-btn" aria-label="撤销">${ic('undo', 's14')}</button><button class="icon-btn" aria-label="更多">${ic('more', 's14')}</button><kbd>⌘J</kbd></span>
        </div>
        <div class="ne-scroll">
          <div class="ne-meta"><span>笔记 1 / 3</span><span>·</span><span>来自 温度与缩放 · A05</span><span class="nem-right">14:06</span></div>
          <blockquote class="ne-quote">「除以 √d_k 只改尺度，<mark>不改排序</mark>」</blockquote>
          <div class="ne-body">
            <p>缩放只改 logits 的尺度，排序不变。softmax 饱和才是梯度消失的原因。</p>
            <p>d_k = 64 时除以 8，logits 的方差回到 1；d_k 很小时这一步就可以省掉。</p>
          </div>
          <div class="ne-source">
            <div class="ne-source-head"><span>来源</span><span>·</span><span>A05 · 第 5 轮</span><span class="nsh-right">温度与缩放</span></div>
            <div class="ne-source-quote">除以 √d_k 只改 logits 的尺度，<strong>不改变注意力的排序</strong>。</div>
            <button class="ctl-btn ghost">跳到原文 ${ic('arrowRight', 's12')}</button>
          </div>
          <div class="ne-related">
            <div class="ne-related-head">相关笔记</div>
            <div class="ctx-row"><span class="ci">02</span><span class="cq">温度 0 在实现里是极小值，不是真的 0</span><span class="ct">A02</span></div>
            <div class="ctx-row"><span class="ci">03</span><span class="cq">Pre-LN：残差路径上没有归一化，梯度直通</span><span class="ct">A03</span></div>
          </div>
          <div class="ne-related">
            <div class="ne-related-head">原文</div>
            <div class="ne-context">除以 √d_k 只改 logits 的尺度，不改变注意力的排序。</div>
            <div class="ne-context">设 q、k 的每一维独立、均值 0、方差 1，则点积的方差是 d_k。</div>
          </div>
        </div>
        <div class="ne-write">
          <div class="ctl-input" style="flex:1"><input placeholder="写备注…" aria-label="写备注"></div>
          <button class="send" aria-label="保存备注" disabled>${ic('arrowUp', 's14')}</button>
        </div>
      </div>
    </div>
  </section>`

  return desk({ main: panel, active: '', showTree: false, notes: true, status: 'notes' })
}

/* ── command palette (screen 10) ──────────────────────────────────────── */
function palette() {
  return `<div class="scrim" data-scrim></div>
  <div class="palette" data-palette>
    <div class="palette-search">${ic('search', 's18')}<input class="palette-input" value="温度" aria-label="搜索" readonly><kbd>Esc</kbd></div>
    <div class="palette-results">
      <div class="p-group">
        <div class="p-group-head">对话<span class="pg-count">2</span></div>
        <div class="p-row sel"><span class="pr-icon">${ic('fork', 's14')}</span><span class="pr-main"><span class="pr-name"><span class="hit">温度</span>与缩放</span><span class="pr-sub">5 轮 · 2 分支 · 14:02</span></span><kbd>↵</kbd></div>
        <div class="p-row"><span class="pr-icon">${ic('fork', 's14')}</span><span class="pr-main"><span class="pr-name">为什么除以 √d_k</span><span class="pr-sub">…<mark>温度</mark>改的是分布的陡峭程度…</span></span><kbd>↵</kbd></div>
      </div>
      <div class="p-group">
        <div class="p-group-head">项目文件<span class="pg-count">1</span></div>
        <div class="p-row"><span class="pr-icon">${ic('file', 's14')}</span><span class="pr-main"><span class="pr-name">notes.md</span><span class="pr-sub">Transformer 精读 · 14:02</span></span><kbd>↵</kbd></div>
      </div>
      <div class="p-group">
        <div class="p-group-head">命令<span class="pg-count">3</span></div>
        <div class="p-row"><span class="pr-icon">${ic('plus', 's14')}</span><span class="pr-main"><span class="pr-name">新建对话</span></span><kbd>⌘N</kbd></div>
        <div class="p-row"><span class="pr-icon">${ic('moon', 's14')}</span><span class="pr-main"><span class="pr-name">切换主题</span></span><kbd>⌘⇧L</kbd></div>
        <div class="p-row"><span class="pr-icon">${ic('sliders', 's14')}</span><span class="pr-main"><span class="pr-name">打开设置</span></span><kbd>⌘,</kbd></div>
      </div>
    </div>
    <div class="palette-foot">
      <span class="pf-item"><kbd>↑</kbd><kbd>↓</kbd>选择</span>
      <span class="pf-item"><kbd>↵</kbd>打开</span>
      <span class="pf-item"><kbd>⌘↵</kbd>新窗口</span>
      <span class="pf-item"><kbd>Esc</kbd>关闭</span>
      <span class="pf-right">6 个结果</span>
    </div>
  </div>`
}

function paletteScreen() {
  return desk({ main: mainPanel({ mode: 'menu' }), extra: branchNavigator(), overlay: palette() })
}

/* ── settings ─────────────────────────────────────────────────────────── */
const SETTINGS_PAGES = [
  { id: 'presets', label: '模型预设', icon: 'sliders', kbd: '1' },
  { id: 'providers', label: '供应商', icon: 'server', kbd: '2' },
  { id: 'instruction', label: '指令', icon: 'quote', kbd: '3' },
  { id: 'reading', label: '阅读', icon: 'book', kbd: '4' },
  { id: 'usage', label: '用量', icon: 'chart', kbd: '5' },
  { id: 'data', label: '数据', icon: 'database', kbd: '6' },
  { id: 'keys', label: '快捷键', icon: 'keyboard', kbd: '7' }
]

function sel(value, opts = {}, cls = '') {
  return `<button class="ctl-select ${cls}" data-focusable><span class="cs-value">${esc(value)}</span>${ic('chevDown', 's12')}</button>`
}

function setHead(title, status = '') {
  return `<div class="set-head"><h1>${title}</h1>${status ? `<span class="sh-status"><span class="dot ok"></span>${status}</span>` : ''}</div>`
}

function setSection(idx, title, right, body) {
  return `<section class="set-section"><div class="set-h3"><span class="idx">${idx}</span>${title}${right ? `<span class="sh3-right">${right}</span>` : ''}</div>${body}</section>`
}

function usageChart() {
  const W = 760
  const H = 202
  const left = 40
  const right = 748
  const top = 10
  const bottom = 166
  const max = 100000
  const n = 30
  const bw = 14
  const step = (right - left) / n
  const y = (v) => bottom - (v / max) * (bottom - top)
  const days = []
  for (let i = 0; i < n; i++) {
    const cached = 45000 + Math.round(11000 * Math.sin(i * 0.72 + 0.4) + (i % 6) * 1300)
    const write = 6000 + Math.round(3200 * Math.sin(i * 1.1 + 1.2)) + (i % 4) * 500
    const fresh = 13000 + Math.round(5200 * Math.sin(i * 0.55 + 2.1)) + (i % 3) * 900
    const hit = 72 + Math.round(10 * Math.sin(i * 0.5 + 0.3) + (i % 5))
    days.push({ cached, write, fresh, hit })
  }
  const bars = days
    .map((d, i) => {
      const x = left + i * step + (step - bw) / 2
      const h1 = (d.cached / max) * (bottom - top)
      const h2 = (d.write / max) * (bottom - top)
      const h3 = (d.fresh / max) * (bottom - top)
      return `<g><rect x="${x.toFixed(1)}" y="${(bottom - h1).toFixed(1)}" width="${bw}" height="${h1.toFixed(1)}" rx="1.5" fill="var(--accent)" opacity=".9"/>
      <rect x="${x.toFixed(1)}" y="${(bottom - h1 - h2).toFixed(1)}" width="${bw}" height="${h2.toFixed(1)}" rx="1.5" fill="var(--accent)" opacity=".42"/>
      <rect x="${x.toFixed(1)}" y="${(bottom - h1 - h2 - h3).toFixed(1)}" width="${bw}" height="${h3.toFixed(1)}" rx="1.5" fill="var(--ink-4)" opacity=".7"/></g>`
    })
    .join('')
  const pts = days
    .map((d, i) => `${(left + i * step + step / 2).toFixed(1)},${(top + (1 - d.hit / 100) * (bottom - top)).toFixed(1)}`)
    .join(' ')
  const grid = [0, 25000, 50000, 75000, 100000]
    .map((v) => `<line x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}" class="grid-line"/><text x="${left - 6}" y="${y(v) + 2.5}" text-anchor="end">${v === 0 ? '0' : `${v / 1000}k`}</text>`)
    .join('')
  const startDate = new Date(2025, 10, 12)
  const xlabels = days
    .map((d, i) => {
      if (i % 5 !== 0 && i !== n - 1) return ''
      const date = new Date(startDate.getTime() + i * 86400000)
      const label = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      return `<text x="${left + i * step + step / 2}" y="${bottom + 12}" text-anchor="middle">${label}</text>`
    })
    .join('')
  const pct = [100, 50, 0]
    .map((v) => `<text x="${right + 6}" y="${top + (1 - v / 100) * (bottom - top) + 2.5}">${v}%</text>`)
    .join('')
  return `<svg class="usage-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="每日 token 与缓存命中率">
    ${grid}
    <line x1="${left}" x2="${right}" y1="${bottom}" y2="${bottom}" class="axis-line"/>
    <line x1="${right}" x2="${right}" y1="${top}" y2="${bottom}" class="axis-line" opacity=".45"/>
    ${bars}
    <polyline points="${pts}" fill="none" stroke="var(--ink)" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" opacity=".82"/>
    ${days.map((d, i) => (i % 5 === 0 ? `<circle cx="${(left + i * step + step / 2).toFixed(1)}" cy="${(top + (1 - d.hit / 100) * (bottom - top)).toFixed(1)}" r="1.8" fill="var(--ink)" opacity=".8"/>` : '')).join('')}
    ${xlabels}
    ${pct}
  </svg>`
}

function presetsPage() {
  const fold = (name, meta, open, extra = '') => `<div class="fold ${open ? 'open' : ''}">
    <div class="fold-head"><span class="fold-caret">${ic('chevRight', 's12')}</span><span class="sum-main"><span class="sum-name">${name}</span><span class="sum-meta">${meta}</span></span><span class="sum-right">${extra}</span></div>
    ${
      open
        ? `<div class="fold-body">
      <div class="form-grid">
        <div class="field"><div class="field-label">名称</div><div class="ctl-input is-focus"><input value="${name}" aria-label="名称"><span class="mono" style="font-size:9px;color:var(--ink-4)">12</span></div></div>
        <div class="field"><div class="field-label">供应商</div>${sel('Anthropic')}</div>
        <div class="field wide"><div class="field-label">模型</div><div class="ctl-input"><input value="claude-opus-4-5-20251101" aria-label="模型"><span class="ci-suffix">3 个</span></div></div>
        <div class="field"><div class="field-label">温度<span class="fl-hint">0–2</span></div><div class="ctl-input"><input value="1" aria-label="温度"></div></div>
        <div class="field"><div class="field-label">思考</div>${sel('高')}</div>
        <div class="field"><div class="field-label">上下文上限（token）</div><div class="ctl-input"><input placeholder="按模型" aria-label="上下文上限（token）"><span class="ci-suffix">200k</span></div></div>
        <div class="field"><div class="field-label">思考格式</div>${sel('low, medium, high')}</div>
      </div>
      <div class="fold-foot"><span>3 个模型</span><span class="ff-right"><button class="ctl-btn ghost">恢复默认</button><button class="ctl-btn danger">删除</button></span></div>
    </div>`
        : ''
    }
  </div>`
  return `${setHead('模型预设')}
    ${setSection('01', '默认', '新对话', `<div class="set-rows">
      <div class="set-row"><div class="set-label">主对话</div><div class="set-control">${sel('主思考 · claude-opus')}</div></div>
      <div class="set-row"><div class="set-label">分支与命名</div><div class="set-control">${sel('速答 · deepseek-chat')}</div></div>
      <div class="set-row"><div class="set-label">权限模式</div><div class="set-control">${sel('工作区可改')}</div></div>
    </div>`)}
    ${setSection('02', '模型预设', '3 个', `${fold('主思考', 'Anthropic · claude-opus · 温度 1 · 思考 高 · 上下文 按模型', true, '<span class="status-badge acc">默认</span>')}
      ${fold('速答', 'DeepSeek · deepseek-chat · 温度 0.7 · 思考 关 · 上下文 32k', false, '<span class="status-badge">分支</span>')}
      ${fold('精读', 'Anthropic · claude-sonnet · 温度 0.3 · 思考 中 · 上下文 按模型', false, '<span class="status-badge warn">已修改</span>')}
      <button class="add-row">${ic('plus', 's12')}添加预设<kbd style="margin-left:auto">⌘⇧P</kbd></button>`)}`
}

function providersPage() {
  return `${setHead('供应商', '3 个供应商')}
    ${setSection('01', '连接', '2 / 3 可用', `<div class="prov-split">
      <div class="prov-list">
        <div class="prov-row"><span class="prov-avatar">A</span><span class="prov-main"><span class="prov-name">Anthropic</span><span class="prov-meta"><span class="dot ok"></span>已连接 · 3 个模型</span></span></div>
        <div class="prov-row"><span class="prov-avatar">D</span><span class="prov-main"><span class="prov-name">DeepSeek</span><span class="prov-meta"><span class="dot ok"></span>已连接 · 2 个模型</span></span></div>
        <div class="prov-row on"><span class="prov-avatar">O</span><span class="prov-main"><span class="prov-name">OpenRouter</span><span class="prov-meta"><span class="dot danger"></span><span style="color:var(--danger)">Key 不可用</span></span></span></div>
        <button class="add-row" style="border:0;border-radius:0;border-top:1px solid var(--line-soft)">${ic('plus', 's12')}添加供应商</button>
      </div>
      <div class="prov-detail">
        <div class="prov-detail-head"><span class="prov-avatar">O</span><span class="pd-name">OpenRouter</span><span class="status-badge danger">错误</span><span class="pd-right"><button class="ctl-btn">测试连接</button><button class="ctl-btn primary">更新 Key</button></span></div>
        <div class="prov-form">
          <div class="error-bar">${ic('alert', 's14')}<span>Key 不可用 · 请求返回 401</span><span class="eb-right mono" style="font-size:9px">14:03</span></div>
          <div class="set-row"><div class="set-label">API Key</div><div class="set-control"><div class="ctl-input is-focus" style="width:330px"><input value="sk-or-v1-••••" aria-label="API Key"><span class="ci-suffix">${ic('eye', 's12')}</span></div></div></div>
          <div class="set-row"><div class="set-label">地址</div><div class="set-control"><div class="ctl-input" style="width:330px"><input value="https://openrouter.ai/api/v1" aria-label="地址"></div></div></div>
          <div class="set-row"><div class="set-label">零数据保留</div><div class="set-control"><span class="toggle on" role="switch" aria-checked="true"></span></div></div>
          <div class="set-row"><div class="set-label">模型</div><div class="set-control"><div class="model-chips"><span class="model-chip">0 个</span><button class="ctl-btn ghost">添加模型</button></div></div></div>
          <div class="set-row"><div class="set-label">延迟</div><div class="set-control"><span class="mono" style="font-size:10px;color:var(--danger)">超时 30s</span></div></div>
        </div>
      </div>
    </div>`)}
    ${setSection('02', '默认', '', `<div class="set-rows">
      <div class="set-row"><div class="set-label">主对话</div><div class="set-control">${sel('主思考 · claude-opus')}</div></div>
      <div class="set-row"><div class="set-label">分支与命名</div><div class="set-control">${sel('速答 · deepseek-chat')}</div></div>
    </div>`)}
    ${setSection('03', '模型', '5 个', `<div class="set-rows">
      <div class="set-row"><div class="set-label">Anthropic</div><div class="set-control wide"><span class="model-chips"><span class="model-chip">claude-opus</span><span class="model-chip">claude-sonnet</span><span class="model-chip">claude-haiku</span></span></div></div>
      <div class="set-row"><div class="set-label">DeepSeek</div><div class="set-control wide"><span class="model-chips"><span class="model-chip">deepseek-chat</span><span class="model-chip">deepseek-reasoner</span></span></div></div>
      <div class="set-row"><div class="set-label">OpenRouter</div><div class="set-control wide"><span class="model-chips"><span class="model-chip">0 个</span><button class="ctl-btn ghost">添加模型</button></span></div></div>
    </div>`)}`
}

function instructionPage() {
  return `${setHead('指令', '4 个指令')}
    ${setSection('01', '内置', '3 个', `<div class="fold open">
      <div class="fold-head"><span class="fold-caret">${ic('chevRight', 's12')}</span><span class="sum-main"><span class="sum-name">主对话</span><span class="sum-meta">780 token · 14:02</span></span><span class="sum-right"><span class="status-badge">内置</span></span></div>
      <div class="fold-body">
        <div class="ins-editor">
          <div class="ins-editor-head"><span>system.md</span><span>·</span><span>780 token</span><span class="ieh-right"><button class="icon-btn" aria-label="复制">${ic('copy', 's12')}</button></span></div>
          <div class="ins-lines">
            <div class="n">1<br>2<br>3<br>4<br>5<br>6<br>7</div>
            <div class="t">你是坐在读者身边的一位导师。
讲解先定一条主线，从具体的例子讲起。
涉及论文、实验、数据时给出处，事实和推断分开说。
不知道就说不知道，不编造引用。
<span class="em">## 主对话</span>
读者在精读 Transformer 相关论文，提问会混用中文、英文和公式。
回答用无衬线正文，公式用 KaTeX，代码用围栏代码块。</div>
          </div>
          <div class="ins-foot"><span class="if-right"><button class="ctl-btn ghost">恢复默认</button></span></div>
        </div>
      </div>
    </div>
    <div class="fold"><div class="fold-head"><span class="fold-caret">${ic('chevRight', 's12')}</span><span class="sum-main"><span class="sum-name">分支</span><span class="sum-meta">212 token · 14:05</span></span><span class="sum-right"><span class="status-badge warn">已修改</span></span></div></div>
    <div class="fold"><div class="fold-head"><span class="fold-caret">${ic('chevRight', 's12')}</span><span class="sum-main"><span class="sum-name">命名</span><span class="sum-meta">96 token</span></span><span class="sum-right"><span class="status-badge">内置</span></span></div></div>
    <div class="fold"><div class="fold-head"><span class="fold-caret">${ic('chevRight', 's12')}</span><span class="sum-main"><span class="sum-name">翻译</span><span class="sum-meta">340 token · 新版本 12-10</span></span><span class="sum-right"><span class="status-badge warn">有新的内置版本</span><button class="ctl-btn">查看差异</button></span></div></div>`)}
    ${setSection('02', '项目', '2 个', `<div class="set-rows">
      <div class="set-row"><div class="set-label">Transformer 精读</div><div class="set-control"><span class="status-badge ok">已设置</span><button class="ctl-btn ghost">编辑</button></div></div>
      <div class="set-row"><div class="set-label">推理优化</div><div class="set-control"><span class="status-badge">未设置</span><button class="ctl-btn ghost">添加</button></div></div>
    </div>`)}`
}

function readingPage() {
  return `${setHead('阅读')}
    ${setSection('01', '正文', '标准 700', `<div class="set-rows">
      <div class="set-row"><div class="set-label">外观</div><div class="set-control"><div class="seg"><button>${ic('monitor', 's12')}跟随系统</button><button>${ic('sun', 's12')}浅色</button><button class="on">${ic('moon', 's12')}深色</button></div></div></div>
      <div class="set-row"><div class="set-label">字体</div><div class="set-control"><div class="font-picks"><button class="font-pick on" data-font="system">系统字体</button><button class="font-pick" data-font="wenkai">霞鹜文楷</button><button class="font-pick" data-font="serif">思源宋体</button><button class="font-pick" data-font="sans">思源黑体</button></div></div></div>
      <div class="set-row"><div class="set-label">字号</div><div class="set-control">${sel('标准')}</div></div>
      <div class="set-row"><div class="set-label">行距</div><div class="set-control">${sel('标准')}</div></div>
      <div class="set-row"><div class="set-label">栏宽</div><div class="set-control">${sel('标准 700')}</div></div>
    </div>`)}
    ${setSection('02', '预览', '13 / 1.78', `<div class="reading-preview">
      <div class="rp-body"><p>梯度下降每次只沿着最陡的方向走一小步：<span class="math">$\\theta \\leftarrow \\theta - \\eta \\nabla L(\\theta)$</span>，其中 <span class="math">$\\eta$</span> 是步长。</p><p>步长太大，会跨过谷底来回震荡；太小，又要在原地挪很久。实际用的是 <code>1e-3</code> 这种量级，再配合学习率衰减。</p></div>
      <div class="rp-meta"><span>系统字体</span><span>·</span><span>标准</span><span>·</span><span>行距 1.78</span><span>·</span><span>700</span></div>
    </div>`)}
    ${setSection('03', '论文', '', `<div class="set-rows">
      <div class="set-row"><div class="set-label">MinerU key</div><div class="set-control"><div class="ctl-input"><input value="••••••••••••" aria-label="MinerU key"><span class="status-badge ok">已保存</span></div></div></div>
      <div class="set-row"><div class="set-label">供应商</div><div class="set-control">${sel('DeepSeek')}</div></div>
      <div class="set-row"><div class="set-label">翻译模型</div><div class="set-control">${sel('deepseek-chat')}</div></div>
    </div>`)}`
}

function usagePage() {
  return `${setHead('用量')}
    <div style="display:flex;align-items:center;gap:10px;margin:-4px 0 12px">
      <div class="range-row" role="group" aria-label="统计范围"><button>近 7 天</button><button class="on">近 30 天</button><button>全部</button></div>
      <span class="mono" style="font-size:9px;color:var(--ink-4)">11-12 → 12-11</span>
      <span class="mono" style="font-size:9px;color:var(--ink-3);margin-left:auto">2.41M 输入 · 318K 输出</span>
    </div>
    <div class="stat-grid">
      <div class="stat-card"><div class="sc-label">总输入</div><div class="sc-value">2.41<small>M</small></div><div class="sc-delta">缓存 1.95M</div></div>
      <div class="stat-card"><div class="sc-label">总输出</div><div class="sc-value">318<small>K</small></div><div class="sc-delta">4.3K / 天</div></div>
      <div class="stat-card"><div class="sc-label">缓存命中率</div><div class="sc-value">81<small>%</small></div><div class="sc-delta">+6.2 pt</div></div>
      <div class="stat-card"><div class="sc-label">回答次数</div><div class="sc-value">412</div><div class="sc-delta">13.7 / 天</div></div>
    </div>
    <div style="height:10px"></div>
    <div class="chart-card">
      <div class="chart-head">
        <span class="mono" style="font-size:9px;color:var(--ink-3)">每日 token</span>
        <div class="chart-legend"><span><i style="background:var(--accent)"></i>缓存读</span><span><i style="background:var(--accent);opacity:.42"></i>缓存写</span><span><i style="background:var(--ink-4)"></i>新输入</span><span><i class="lg-line" style="background:var(--ink)"></i>命中率</span></div>
      </div>
      ${usageChart()}
    </div>
    <div style="height:10px"></div>
    <div class="chart-card" style="padding-bottom:4px">
      <div class="chart-head"><span class="mono" style="font-size:9px;color:var(--ink-3)">按模型</span><span class="mono" style="font-size:9px;color:var(--ink-4);margin-left:auto">token · 占比</span></div>
      <table class="model-table">
        <thead><tr><th>模型</th><th style="text-align:right">输入</th><th style="text-align:right">输出</th><th style="text-align:right">次数</th><th class="mt-bar">占比</th></tr></thead>
        <tbody>
          <tr><td class="mt-name">claude-opus</td><td class="mt-num">1.47M</td><td class="mt-num">194K</td><td class="mt-num">251</td><td class="mt-bar"><div class="mt-pct"><div class="mt-track"><i style="width:61%"></i></div><span>61%</span></div></td></tr>
          <tr><td class="mt-name">deepseek-chat</td><td class="mt-num">771K</td><td class="mt-num">102K</td><td class="mt-num">132</td><td class="mt-bar"><div class="mt-pct"><div class="mt-track g2"><i style="width:32%"></i></div><span>32%</span></div></td></tr>
          <tr><td class="mt-name">claude-sonnet</td><td class="mt-num">169K</td><td class="mt-num">22K</td><td class="mt-num">29</td><td class="mt-bar"><div class="mt-pct"><div class="mt-track g3"><i style="width:7%"></i></div><span>7%</span></div></td></tr>
        </tbody>
      </table>
    </div>`
}

function dataPage() {
  return `${setHead('数据')}
    ${setSection('01', '存储', '14.2 MB', `<div class="set-rows">
      <div class="set-row"><div class="set-label">数据位置</div><div class="set-control wide"><span class="path-mono">~/Library/Application Support/旁问</span><button class="ctl-btn">打开文件夹</button></div></div>
      <div class="set-row"><div class="set-label">会话文件<span class="sl-hint">128 场</span></div><div class="set-control wide"><span class="mono" style="font-size:10px;color:var(--ink-2)">14.2 MB</span><span class="sh3-right" style="width:120px">14.2 / 20 MB</span><div class="meter" style="width:120px"><i style="width:71%"></i></div></div></div>
      <div class="set-row"><div class="set-label">附件<span class="sl-hint">37 个</span></div><div class="set-control wide"><span class="mono" style="font-size:10px;color:var(--ink-2)">82 MB</span><button class="ctl-btn">打开文件夹</button></div></div>
      <div class="set-row"><div class="set-label">模型能力缓存<span class="sl-hint">12 条</span></div><div class="set-control wide"><span class="mono" style="font-size:10px;color:var(--ink-2)">4 KB</span><button class="ctl-btn">清除缓存</button></div></div>
    </div>`)}
    ${setSection('02', '操作', '', `<div class="set-rows">
      <div class="set-row"><div class="set-label">导出全部</div><div class="set-control wide"><span class="mono" style="font-size:9px;color:var(--ink-4)">128 场 · Markdown</span><button class="ctl-btn">导出…</button></div></div>
      <div class="set-row"><div class="set-label">导入</div><div class="set-control wide"><span class="mono" style="font-size:9px;color:var(--ink-4)">.md · .json</span><button class="ctl-btn">选择文件…</button></div></div>
    </div>`)}
    ${setSection('03', '危险', '', `<div class="danger-zone">
      <div class="set-row"><div class="set-label">清空全部对话<span class="sl-hint">128 场 · 14.2 MB</span></div><div class="set-control"><button class="ctl-btn danger">清空…</button></div></div>
      <div class="set-row"><div class="set-label">删除全部数据<span class="sl-hint">会话 · 附件 · 笔记 · 缓存</span></div><div class="set-control"><button class="ctl-btn danger">删除…</button></div></div>
    </div>`)}
    ${setSection('04', '关于', '', `<div class="set-rows">
      <div class="set-row"><div class="set-label">旁问</div><div class="set-control wide"><span class="mono" style="font-size:10px;color:var(--ink-2)">0.1.3</span><span class="mono" style="font-size:9px;color:var(--ink-4)">2025.12.11</span></div></div>
      <div class="set-row"><div class="set-label">协议</div><div class="set-control wide"><span class="mono" style="font-size:9px;color:var(--ink-4)">MIT · Electron 33.2</span></div></div>
    </div>`)}`
}

function keysPage() {
  const group = (title, rows) => `<div class="short-card"><div class="short-card-head">${title}<span style="margin-left:auto">${rows.length}</span></div>${rows
    .map(
      ([label, keys]) => `<div class="short-row"><span class="sr-label">${label}</span><span class="sr-keys">${keys
        .split(' ')
        .map((k) => `<kbd>${k}</kbd>`)
        .join('')}</span></div>`
    )
    .join('')}</div>`
  return `${setHead('快捷键', '默认')}
    <div class="short-grid">
      ${group('导航', [['命令面板', '⌘ K'], ['新建对话', '⌘ N'], ['打开设置', '⌘ ,'], ['切换对话', '⌘ 1–9'], ['前进 / 后退', '⌘ [ ]'], ['关闭浮层', 'Esc']])}
      ${group('对话', [['发送', '⌘ ↵'], ['换行', '⇧ ↵'], ['停止生成', '⌘ .'], ['编辑上一条', '↑'], ['历史输入', '↑ ↓'], ['复制回答', '⌘ ⇧ C']])}
      ${group('分支', [['开分支', '⌘ ⇧ B'], ['并排下一列', '⌘ ⇧ →'], ['关闭列', '⌘ W'], ['跳到来源', '⌘ ⇧ J'], ['存入笔记', '⌘ ⇧ N']])}
      ${group('编辑', [['搜索', '⌘ F'], ['另存为', '⌘ S'], ['撤销', '⌘ Z'], ['重命名', 'F2'], ['删除', '⌘ ⌫']])}
      ${group('笔记', [['打开笔记', '⌘ J'], ['荧光笔', '⌘ ⇧ H'], ['新建笔记', '⌘ ⇧ M'], ['添加到来源', '⌘ ⇧ L']])}
      ${group('视图', [['切换主题', '⌘ ⇧ L'], ['收起侧栏', '⌘ \\'], ['收起检查器', '⌘ ⌥ I'], ['放大 / 缩小', '⌘ + −'], ['全屏', '⌃ ⌘ F']])}
    </div>`
}

const SETTINGS_VIEWS = {
  presets: presetsPage,
  providers: providersPage,
  instruction: instructionPage,
  reading: readingPage,
  usage: usagePage,
  data: dataPage,
  keys: keysPage
}

function settingsScreen(page = 'presets') {
  const current = SETTINGS_PAGES.find((p) => p.id === page) || SETTINGS_PAGES[0]
  const nav = SETTINGS_PAGES.map(
    (p) =>
      `<button class="nav-item ${p.id === current.id ? 'active' : ''}"><span class="ni-icon">${ic(p.icon, 's14')}</span><span>${p.label}</span><span class="ni-kbd">${p.kbd}</span></button>`
  ).join('')
  const sheet = `<div class="sheet-scrim" data-sheet-scrim>
    <div class="settings" data-settings>
      <div class="settings-head">
        <span class="sh-icon">${ic('sliders', 's14')}</span><h2>设置</h2><span class="sh-crumb">/ ${current.label}</span>
        <div class="sh-right"><kbd>Esc</kbd><button class="icon-btn" aria-label="关闭设置">${ic('close', 's14')}</button></div>
      </div>
      <div class="settings-main">
        <nav class="settings-nav">
          <div class="set-search">${ic('search', 's12')}<input placeholder="搜索" aria-label="搜索设置"><kbd>⌘F</kbd></div>
          <div class="nav-label">偏好</div>
          ${nav}
          <div class="nav-sep"></div>
          <div class="nav-bottom">
            <div class="side-meter" style="padding:4px 7px 0"><div class="meter-top"><span>数据</span><span>14.2 MB</span></div><div class="meter"><i style="width:34%"></i></div></div>
            <button class="nav-item"><span class="ni-icon">${ic('folder', 's14')}</span><span>打开数据文件夹</span></button>
          </div>
        </nav>
        <div class="settings-content" data-settings-content>${SETTINGS_VIEWS[current.id]()}</div>
      </div>
      <div class="settings-foot"><span class="sf-right"><button class="ctl-btn ghost">恢复默认</button><button class="ctl-btn primary">完成 <kbd>Esc</kbd></button></span></div>
    </div>
  </div>`
  return desk({
    main: mainPanel({ mode: 'menu' }),
    extra: branchNavigator(),
    status: 'settings',
    overlay: sheet
  })
}

/* ── controls overview (11) ───────────────────────────────────────────── */
function controlsScreen() {
  const btn = (label, cls, extra = '') => `<div class="demo"><span class="demo-label">${label}</span><button class="ctl-btn ${cls}" ${extra}>${cls.includes('primary') ? '发送' : cls.includes('danger') ? '删除' : '按钮'}</button></div>`
  const panel = `<section class="panel controls-panel">
    <div class="tabs">
      <div class="tab active"><span class="tab-label">控件一览</span><span class="tab-count">11</span></div>
      <div class="tabs-right"><span class="mono" style="font-size:9px;color:var(--ink-4);padding-right:6px">深色 / 浅色</span></div>
    </div>
    <div class="thread-head"><span class="thread-title">控件与状态</span><div class="thread-meta"><span>28 px</span><span>·</span><span>圆角 6</span><span>·</span><span>16 px 图标</span></div>
      <div class="thread-actions"><span class="status-badge acc">focus-visible</span></div>
    </div>
    <div class="controls-scroll">
      <div class="controls-grid">
        <section class="ctl-group"><h3>按钮<span class="g-count">6</span></h3>
          <div class="demo-rows">
            <div class="demo-row">
              <div class="demo"><span class="demo-label">默认</span><button class="ctl-btn">复制</button></div>
              <div class="demo"><span class="demo-label">悬停</span><button class="ctl-btn demo-hover">复制</button></div>
              <div class="demo"><span class="demo-label">按下</span><button class="ctl-btn demo-press">复制</button></div>
              <div class="demo"><span class="demo-label">焦点</span><button class="ctl-btn demo-focus">复制</button></div>
              <div class="demo"><span class="demo-label">禁用</span><button class="ctl-btn" disabled>复制</button></div>
            </div>
            <div class="demo-row">
              <div class="demo"><span class="demo-label">主按钮</span><button class="ctl-btn primary">发送 <kbd>⌘↵</kbd></button></div>
              <div class="demo"><span class="demo-label">悬停</span><button class="ctl-btn primary demo-hover">发送 <kbd>⌘↵</kbd></button></div>
              <div class="demo"><span class="demo-label">危险</span><button class="ctl-btn danger">删除</button></div>
              <div class="demo"><span class="demo-label">幽灵</span><button class="ctl-btn ghost">取消</button></div>
            </div>
          </div>
        </section>
        <section class="ctl-group"><h3>图标与键帽<span class="g-count">5</span></h3>
          <div class="demo-rows">
            <div class="demo-row">
              <div class="demo"><span class="demo-label">图标</span><button class="icon-btn">${ic('search', 's14')}</button></div>
              <div class="demo"><span class="demo-label">悬停</span><button class="icon-btn demo-hover">${ic('search', 's14')}</button></div>
              <div class="demo"><span class="demo-label">选中</span><button class="icon-btn is-on">${ic('tree', 's14')}</button></div>
              <div class="demo"><span class="demo-label">禁用</span><button class="icon-btn" disabled>${ic('search', 's14')}</button></div>
            </div>
            <div class="demo-row">
              <div class="demo"><span class="demo-label">键帽</span><kbd>⌘K</kbd></div>
              <div class="demo"><span class="demo-label">组合</span><span class="kbd-group"><kbd>⌘</kbd><kbd>⇧</kbd><kbd>B</kbd></span></div>
              <div class="demo"><span class="demo-label">弱</span><kbd class="dim">Esc</kbd></div>
            </div>
          </div>
        </section>
        <section class="ctl-group"><h3>输入<span class="g-count">5</span></h3>
          <div class="demo-rows">
            <div class="demo-row">
              <div class="demo"><span class="demo-label">默认</span><div class="ctl-input" style="width:145px"><input placeholder="搜索" aria-label="搜索"></div></div>
              <div class="demo"><span class="demo-label">焦点</span><div class="ctl-input is-focus" style="width:145px"><input value="claude-opus" aria-label="模型"></div></div>
            </div>
            <div class="demo-row">
              <div class="demo"><span class="demo-label">错误</span><div class="ctl-input" style="width:145px;border-color:var(--danger)"><input value="sk-or-v1-••••" aria-label="Key"><span class="status-badge danger">401</span></div></div>
              <div class="demo"><span class="demo-label">禁用</span><div class="ctl-input" style="width:145px;opacity:.5"><input value="按模型" disabled aria-label="禁用"></div></div>
            </div>
            <div class="demo"><span class="demo-label">下拉</span><button class="ctl-select" style="width:200px"><span class="cs-value">主思考 · opus</span>${ic('chevDown', 's12')}</button></div>
          </div>
        </section>
        <section class="ctl-group"><h3>选择<span class="g-count">6</span></h3>
          <div class="demo-rows">
            <div class="demo"><span class="demo-label">分段 · 选中 / 悬停 / 禁用</span><div class="seg"><button>浅色</button><button class="on">深色</button><button class="demo-hover">跟随系统</button><button disabled>自动</button></div></div>
            <div class="demo"><span class="demo-label">复选框</span><div class="demo-row"><span class="check-row"><span class="checkbox on">${ic('check', 's12')}</span>缓存</span><span class="check-row"><span class="checkbox"></span>附件</span><span class="check-row"><span class="checkbox indet">${ic('minus', 's12')}</span>混合</span></div></div>
            <div class="demo"><span class="demo-label">单选</span><div class="demo-row"><span class="check-row"><span class="radio on"></span>近 30 天</span><span class="check-row"><span class="radio"></span>全部</span></div></div>
            <div class="demo"><span class="demo-label">开关 · 开 / 关 / 禁用</span><div class="demo-row"><span class="toggle on"></span><span class="toggle"></span><span class="toggle" style="opacity:.45"></span></div></div>
          </div>
        </section>
        <section class="ctl-group"><h3>数值<span class="g-count">4</span></h3>
          <div class="demo-rows">
            <div class="demo"><span class="demo-label">滑杆 · 64%</span><div class="slider"><i style="width:64%"></i><span class="thumb" style="left:calc(64% - 6px)"></span></div></div>
            <div class="demo"><span class="demo-label">步进</span><div class="stepper"><button>${ic('minus', 's12')}</button><span class="sv">1.0</span><button>${ic('plus', 's12')}</button></div></div>
            <div class="demo"><span class="demo-label">进度 · 81%</span><div class="meter" style="width:200px"><i style="width:81%;background:var(--accent)"></i></div></div>
            <div class="demo"><span class="demo-label">数字滚动</span><div class="big-stat" data-roll>28.4<small>tok/s</small></div></div>
          </div>
        </section>
        <section class="ctl-group"><h3>菜单<span class="g-count">4</span></h3>
          <div class="demo-rows">
            <div class="menu-item" style="width:215px;border:1px solid var(--line);border-radius:6px"><span class="mi-icon">${ic('fork', 's14')}</span><span class="mi-main"><span class="mi-name">默认</span></span></div>
            <div class="menu-item demo-hover" style="width:215px;border:1px solid var(--line);border-radius:6px"><span class="mi-icon">${ic('fork', 's14')}</span><span class="mi-main"><span class="mi-name">悬停</span></span><kbd>↵</kbd></div>
            <div class="menu-item selected" style="width:215px"><span class="mi-icon">${ic('check', 's14')}</span><span class="mi-main"><span class="mi-name">选中</span></span><span class="mi-check">${ic('check', 's12')}</span></div>
            <div class="menu-item danger" style="width:215px;border-radius:6px"><span class="mi-icon">${ic('trash', 's14')}</span><span class="mi-main"><span class="mi-name">危险</span></span></div>
          </div>
        </section>
        <section class="ctl-group"><h3>状态<span class="g-count">6</span></h3>
          <div class="demo-row"><span class="status-badge ok"><span class="dot ok"></span>已连接</span><span class="status-badge warn">已修改</span><span class="status-badge danger">Key 不可用</span><span class="status-badge acc">生成中</span><span class="status-badge">内置</span></div>
          <div class="demo-row" style="margin-top:9px"><span class="model-chips"><span class="model-chip">claude-opus</span><span class="model-chip">deepseek-chat</span><span class="model-chip">0 个</span></span></div>
          <div class="error-bar" style="margin:9px 0 0">${ic('alert', 's12')}请求失败 · 重试</div>
        </section>
        <section class="ctl-group"><h3>列表行<span class="g-count">4</span></h3>
          <div class="demo-rows">
            <div class="side-row" style="padding:0 7px"><span class="side-label">温度与缩放</span><span class="side-meta">5 轮</span></div>
            <div class="side-row demo-hover" style="padding:0 7px"><span class="side-label">悬停</span><span class="side-meta">6 轮</span></div>
            <div class="side-row active" style="padding:0 7px"><span class="side-label">选中</span><span class="side-meta">2 分支</span></div>
            <div class="side-row" style="padding:0 7px;opacity:.45"><span class="side-label">禁用</span><span class="side-meta">—</span></div>
          </div>
        </section>
        <section class="ctl-group"><h3>浮层 · 贴着触发点<span class="g-count">2</span></h3>
          <div class="tooltip-demo"><span class="tooltip">开分支 <kbd>⌘⇧B</kbd></span><button class="icon-btn is-on">${ic('fork', 's14')}</button><span class="demo-label">上方 6 px</span></div>
          <div class="demo-row" style="margin-top:10px"><button class="chip-btn is-focus">${ic('sparkle', 's12')}主思考${ic('chevDown', 's12')}</button><span class="ctrl-note">锚点 · 28 px</span></div>
        </section>
      </div>
      <div class="ctl-combo">
        <div class="cc-head">组合<span>选区 · 发送 · 菜单 · 状态</span></div>
        <div class="cc-row">
          <div class="sel-bar inline">
            <button class="sb-btn primary">${ic('fork', 's12')}开分支<kbd>⌘⇧B</kbd></button>
            <span class="sb-sep"></span>
            <button class="sb-btn">${ic('note', 's12')}存入笔记<kbd>⌘⇧N</kbd></button>
            <span class="sb-sep"></span>
            <button class="sb-btn" aria-label="复制">${ic('copy', 's12')}</button>
          </div>
          <button class="send" aria-label="发送">${ic('arrowUp', 's14')}</button>
          <button class="send stop" aria-label="停止">${ic('stop', 's14')}</button>
          <button class="menu-item selected" style="width:200px"><span class="mi-icon">${ic('think', 's14')}</span><span class="mi-main"><span class="mi-name">主思考</span><span class="mi-meta">Anthropic · claude-opus</span></span><span class="mi-check">${ic('check', 's12')}</span></button>
          <span class="status-badge ok"><span class="dot ok"></span>已连接</span>
          <span class="status-badge warn">已修改</span>
          <span class="status-badge danger">Key 不可用</span>
        </div>
      </div>
    </div>
  </section>`
  return desk({ main: panel, active: '', showTree: false })
}

/* ── screens map ──────────────────────────────────────────────────────── */
const SCREENS = {
  start: () => startupScreen(),
  main: () => desk({ main: mainPanel({ mode: 'selection' }), extra: branchNavigator() }),
  branch: () => branchScreen(),
  generating: () => desk({ main: mainPanel({ mode: 'generating' }), extra: runInspector(), status: 'generating' }),
  'menu-preset': () => menuPresetScreen(),
  'menu-side': () => menuSideScreen(),
  file: () => fileScreen(),
  pdf: () => pdfScreen(),
  notes: () => notesScreen(),
  settings: (page) => settingsScreen(page),
  palette: () => paletteScreen(),
  controls: () => controlsScreen()
}

const SCREEN_ORDER = ['start', 'main', 'branch', 'generating', 'menu-preset', 'file', 'pdf', 'notes', 'settings', 'palette', 'controls']

/* ── animations ───────────────────────────────────────────────────────── */
const DUR = 180
const EASE = 'cubic-bezier(.2,.8,.2,1)'
let activeAnims = []

function animate(el, frames, options = {}) {
  if (!el) return null
  const rm = document.documentElement.dataset.rm === '1'
  const hasOpacity = frames.some((f) => typeof f.opacity === 'number')
  const keyframes = rm
    ? hasOpacity
      ? frames.map((f) => ({ opacity: f.opacity ?? 1 }))
      : [{ opacity: 0 }, { opacity: 1 }]
    : frames
  const anim = el.animate(keyframes, { duration: options.duration || DUR, easing: EASE, fill: 'both' })
  activeAnims.push(anim)
  return anim
}

const ANIM_SCREEN = {
  branch: 'branch',
  preset: 'menu-preset',
  page: 'settings',
  send: 'generating',
  selection: 'main',
  palette: 'palette',
  number: 'generating'
}

function startMid(name) {
  if (SCREEN !== ANIM_SCREEN[name] && !(name === 'number')) {
    /* the shoot loads the right screen; nothing to do */
  }
  activeAnims.forEach((a) => a.cancel())
  activeAnims = []
  const audit = { name, frames: [] }
  const add = (el, frames, key = 'opacity') => {
    const anim = animate(el, frames)
    if (!anim) return
    anim.pause()
    anim.currentTime = DUR * 0.15
    const cs = getComputedStyle(el)
    audit.frames.push({
      key,
      opacity: Number(cs.opacity),
      transform: cs.transform,
      scale: cs.transform === 'none' ? 1 : Number(new DOMMatrixReadOnly(cs.transform).a),
      tx: cs.transform === 'none' ? 0 : Number(new DOMMatrixReadOnly(cs.transform).m41)
    })
  }
  if (name === 'branch') {
    add(document.querySelector('[data-branch]'), [{ transform: 'translateX(56px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], 'transform')
    add(document.querySelector('[data-main]'), [{ opacity: 0.86 }, { opacity: 1 }])
  } else if (name === 'preset') {
    add(document.querySelector('[data-preset-surface]'), [{ transform: 'scale(.42,.12)', opacity: 0.5 }, { transform: 'scale(1,1)', opacity: 1 }], 'transform')
    add(document.querySelector('[data-preset-body]'), [{ transform: 'scale(.42,.12)', opacity: 0.2 }, { transform: 'scale(1,1)', opacity: 1 }], 'transform')
  } else if (name === 'page') {
    add(document.querySelector('[data-settings-content]'), [{ transform: 'translateX(8px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], 'transform')
  } else if (name === 'send') {
    add(document.querySelector('[data-anim-turn]'), [{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], 'transform')
    add(document.querySelector('.send.stop'), [{ transform: 'scale(.86)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 'transform')
  } else if (name === 'selection') {
    add(document.querySelector('[data-sel-bar]'), [{ transform: 'scale(.9) translateY(4px)', opacity: 0 }, { transform: 'scale(1) translateY(0)', opacity: 1 }], 'transform')
  } else if (name === 'palette') {
    add(document.querySelector('[data-palette]'), [{ transform: 'translateX(-50%) scale(.98)', opacity: 0 }, { transform: 'translateX(-50%) scale(1)', opacity: 1 }], 'transform')
    add(document.querySelector('[data-scrim]'), [{ opacity: 0 }, { opacity: 1 }])
  } else if (name === 'number') {
    add(document.querySelector('[data-roll] .roll-track'), [{ transform: 'translateY(0)' }, { transform: 'translateY(-1em)' }], 'transform')
  }
  window.__bench.lastMid = audit
  return audit
}

function playOnce(name) {
  activeAnims.forEach((a) => a.cancel())
  activeAnims = []
  const el = document.querySelector(
    name === 'branch'
      ? '[data-branch]'
      : name === 'preset'
        ? '[data-preset-surface]'
        : name === 'page'
          ? '[data-settings-content]'
          : name === 'send'
            ? '[data-anim-turn]'
            : name === 'selection'
              ? '[data-sel-bar]'
              : name === 'palette'
                ? '[data-palette]'
                : '[data-roll] .roll-track'
  )
  if (!el) return
  if (name === 'branch') animate(el, [{ transform: 'translateX(56px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }])
  else if (name === 'preset') {
    animate(el, [{ transform: 'scale(.42,.12)', opacity: 0.4 }, { transform: 'scale(1,1)', opacity: 1 }])
    animate(document.querySelector('[data-preset-body]'), [{ transform: 'scale(.42,.12)', opacity: 0.2 }, { transform: 'scale(1,1)', opacity: 1 }])
  }
  else if (name === 'page') animate(el, [{ transform: 'translateX(8px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }])
  else if (name === 'send') animate(el, [{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }])
  else if (name === 'selection') animate(el, [{ transform: 'scale(.9)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }])
  else if (name === 'palette') animate(el, [{ transform: 'translateX(-50%) scale(.98)', opacity: 0 }, { transform: 'translateX(-50%) scale(1)', opacity: 1 }])
  else if (name === 'number') animate(el, [{ transform: 'translateY(0)' }, { transform: 'translateY(-1em)' }])
}

/* ── audits ───────────────────────────────────────────────────────────── */
function rgb(hex) {
  const m = hex.trim().match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i)
  if (!m) return [0, 0, 0]
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)]
}
function lum(hex) {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function ratio(a, b) {
  const l1 = lum(a)
  const l2 = lum(b)
  return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2))
}
function varOf(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
function contrastAudit() {
  const theme = document.documentElement.dataset.theme
  const pairs = [
    ['body', '--ink', 4.5],
    ['secondary', '--ink-2', 4.5],
    ['weak', '--ink-3', 3],
    ['accent', '--accent-text', 4.5],
    ['danger', '--danger', 4.5]
  ]
  const surfaces = [
    ['panel-2', '--panel-2'],
    ['panel', '--panel'],
    ['raise', '--raise'],
    ['popover', '--pop']
  ]
  const rows = []
  for (const [role, v, required] of pairs) {
    for (const [surface, s] of surfaces) {
      const value = ratio(varOf(v), varOf(s))
      rows.push({ theme, role, surface, value, required, pass: value >= required })
    }
  }
  const paper = ratio(varOf('--paper-ink'), varOf('--paper-page'))
  rows.push({ theme, role: 'body', surface: 'pdf-page', value: paper, required: 4.5, pass: paper >= 4.5 })
  return rows
}

function overflowAudit() {
  const vw = innerWidth
  const vh = innerHeight
  const out = []
  if (document.documentElement.scrollWidth > vw + 1) out.push(`文档横向溢出 ${document.documentElement.scrollWidth} > ${vw}`)
  const boxes = document.querySelectorAll('.panel, .settings, .palette, .popover, .branch-strip')
  boxes.forEach((el) => {
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return
    if (r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1) {
      out.push(`${el.className.split(' ')[0]} 越界 ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`)
    }
  })
  document.querySelectorAll('.thread, .branch-body, .settings-content, .side-body, .palette-results').forEach((el) => {
    if (el.scrollWidth > el.clientWidth + 1) out.push(`内部横向溢出 ${el.className.split(' ')[0]} ${el.scrollWidth} > ${el.clientWidth}`)
  })
  return [...new Set(out)]
}

function truncationAudit() {
  const selectors = ['.trunc', '.side-label', '.tab-label', '.sum-meta', '.pr-name', '.pr-sub', '.fc-name', '.ns-name', '.mi-name', '.mi-meta', '.thread-title']
  const out = []
  document.querySelectorAll(selectors.join(',')).forEach((el) => {
    const cs = getComputedStyle(el)
    const clips = el.scrollWidth > el.clientWidth + 1
    if (!clips) return
    if (cs.textOverflow !== 'ellipsis' || cs.overflowX !== 'hidden' || cs.whiteSpace !== 'nowrap') {
      out.push(`${el.className} 截断无省略号 (${cs.textOverflow}/${cs.overflowX}/${cs.whiteSpace})`)
    }
  })
  document.querySelectorAll('.bq-text, .bc-quote, .src-quote, .gs-quote, .ni-quote, .pr-sub').forEach((el) => {
    const cs = getComputedStyle(el)
    if (el.scrollHeight <= el.clientHeight + 1) return
    if (cs.webkitLineClamp === 'none' || cs.display !== '-webkit-box') {
      out.push(`${el.className} 多行截断无省略号 (${cs.webkitLineClamp}/${cs.display})`)
    }
  })
  return [...new Set(out)]
}

/* ── placement of popovers next to their trigger ──────────────────────── */
function placeOverlays() {
  const preset = document.querySelector('[data-preset-menu]')
  const trigger = document.querySelector('[data-preset-trigger]')
  if (preset && trigger) {
    const r = trigger.getBoundingClientRect()
    preset.style.left = `${Math.round(r.left)}px`
    preset.style.top = 'auto'
    preset.style.bottom = `${Math.round(innerHeight - r.top + 7)}px`
    preset.style.setProperty('--mo', 'left bottom')
    const arrow = document.createElement('span')
    arrow.className = 'menu-arrow'
    arrow.style.left = `${Math.round(r.left + r.width / 2 - r.left - 4)}px`
    arrow.style.bottom = '-4px'
    arrow.style.transform = 'rotate(45deg)'
    preset.querySelector('.popover-surface').appendChild(arrow)
  }
  const ctx = document.querySelector('[data-ctx-menu]')
  const anchor = document.querySelector('[data-ctx-anchor]')
  if (ctx && anchor) {
    const r = anchor.getBoundingClientRect()
    ctx.style.left = `${Math.round(Math.min(innerWidth - 410, r.right - 72))}px`
    ctx.style.top = `${Math.round(Math.min(innerHeight - 180, r.bottom + 4))}px`
    ctx.style.setProperty('--mo', 'left top')
  }
}

/* ── paint ────────────────────────────────────────────────────────────── */
const qs = new URLSearchParams(location.search)
let SCREEN = qs.get('screen') || 'start'
let THEME = qs.get('theme') || 'dark'
let PAGE = qs.get('page') || 'presets'
let RM = qs.get('rm') === '1' || matchMedia('(prefers-reduced-motion: reduce)').matches
let SHOOTING = qs.get('shooting') === '1'

if (/^\d+$/.test(SCREEN)) {
  const i = Number(SCREEN) - 1
  SCREEN = SCREEN_ORDER[Math.min(i, SCREEN_ORDER.length - 1)]
}
if (SCREEN === 'controls') {
  /* the eleventh screen is outside the ten, but still reachable as 11 */
}
if (!SCREENS[SCREEN]) SCREEN = 'start'

function renderMath(root) {
  if (!window.renderMathInElement) return
  try {
    window.renderMathInElement(root, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false }
      ],
      throwOnError: false
    })
  } catch (error) {
    console.warn('katex', error)
  }
}

function paint() {
  const app = document.getElementById('app')
  document.documentElement.dataset.theme = THEME
  if (RM) document.documentElement.dataset.rm = '1'
  else delete document.documentElement.dataset.rm
  app.dataset.screen = SCREEN
  const view = SCREEN === 'settings' ? SCREENS.settings(PAGE) : SCREENS[SCREEN]()
  app.innerHTML = view
  document.body.classList.toggle('shooting', SHOOTING)
  renderMath(app)
  placeOverlays()
  document.getElementById('ctrl-screen').value = SCREEN
  document.getElementById('ctrl-page').value = PAGE
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => b.classList.toggle('on', b.dataset.themeToggle === THEME))
  window.__bench.screen = SCREEN
  window.__bench.theme = THEME
  window.__bench.page = PAGE
  window.__bench.ready = true
}

function setScreen(next, opts = {}) {
  SCREEN = next
  if (opts.theme) THEME = opts.theme
  if (opts.page) PAGE = opts.page
  const url = new URL(location.href)
  url.searchParams.set('screen', SCREEN)
  url.searchParams.set('theme', THEME)
  if (SCREEN === 'settings') url.searchParams.set('page', PAGE)
  else url.searchParams.delete('page')
  if (RM) url.searchParams.set('rm', '1')
  history.replaceState(null, '', url)
  paint()
  window.scrollTo(0, 0)
}

window.__bench = {
  ready: false,
  screen: SCREEN,
  theme: THEME,
  page: PAGE,
  paint,
  setScreen,
  startMid,
  playOnce,
  contrastAudit,
  overflowAudit,
  truncationAudit,
  lastMid: null
}

/* control bar */
document.getElementById('ctrl-screen').addEventListener('change', (e) => setScreen(e.target.value))
document.getElementById('ctrl-page').addEventListener('change', (e) => setScreen('settings', { page: e.target.value }))
document.querySelectorAll('[data-theme-toggle]').forEach((b) =>
  b.addEventListener('click', () => {
    THEME = b.dataset.themeToggle
    paint()
  })
)
document.querySelectorAll('[data-play]').forEach((b) =>
  b.addEventListener('click', () => {
    const name = b.dataset.play
    const target = ANIM_SCREEN[name]
    if (SCREEN !== target) setScreen(target)
    requestAnimationFrame(() => playOnce(name))
  })
)
document.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  if (e.key === 'h' || e.key === 'H') {
    document.getElementById('bar').style.display = 'none'
  }
  if (e.key === 't' || e.key === 'T') {
    THEME = THEME === 'dark' ? 'light' : 'dark'
    paint()
  }
})

/* boot */
paint()
document.fonts.ready.then(() => {
  window.__bench.fonts = true
})
