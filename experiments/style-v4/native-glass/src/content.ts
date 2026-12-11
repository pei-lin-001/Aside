// All sample copy, transcribed from experiments/style-v3/content.md.
// Screens, menus, dialogs and later phases read from here only — never inline copy.

export const app = {
  name: '旁问',
  version: '0.1.3',
  model: 'e2e-model',
} as const

export const conversations = [
  { id: 'temperature', title: '温度与缩放', current: true },
  { id: 'sqrt-dk', title: '为什么除以 √d_k' },
  { id: 'long-context', title: '长上下文的代价' },
  { id: 'positional', title: '位置编码的两种写法' },
  { id: 'sparse', title: '稀疏注意力笔记' },
  { id: 'reparam', title: '重参数化与秩' },
] as const

export const projects = [
  {
    id: 'transformer',
    title: 'Transformer 精读',
    expanded: true,
    conversations: [
      { id: 'multihead', title: '多头到底在学什么' },
      { id: 'residual', title: '残差流的加法' },
      { id: 'layernorm', title: 'LayerNorm 的位置' },
    ],
    files: [
      { id: 'notes', title: 'notes.md' },
      { id: 'paper', title: 'attention.pdf' },
    ],
  },
  { id: 'inference', title: '推理优化', expanded: false, conversations: [], files: [] },
] as const

export const currentConversation = {
  title: '温度与缩放',
  rounds: 5,
  branches: 2,
} as const

export const earlierRound = {
  question: '温度调低时，为什么输出反而更呆？',
  answer:
    '低温度把分布压尖，采样几乎总落在概率最高的一小撮 token 上。重复和套路化不是模型变笨，而是随机性被拿走了。',
} as const

export const currentRound = {
  question: '既然缩放能稳定 softmax，为什么一定要除以 √d_k？温度已经能做类似的事。',
  answer: {
    // Paragraphs may carry inline $math$, **bold** and [link](#).
    intro:
      '缩放和温度作用的位置不同。温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差：如果不修，softmax 会在高维下饱和，梯度几乎消失。原论文在[第 3.2.1 节](#)给了这个解释。',
    variance:
      '设 q、k 的每一维独立、均值 0、方差 1，则点积 $q\\cdot k=\\sum_{i=1}^{d_k} q_i k_i$ 的方差是 $d_k$。除以 $\\sqrt{d_k}$ 后方差回到 1。',
    heading: '两件事的区别',
    table: {
      head: ['手段', '改动', '结果'],
      rows: [
        ['除以 √d_k', 'logits 的方差', 'softmax 不饱和'],
        ['温度 T', '分布的陡峭度', '采样更集中'],
        ['长度惩罚', '重复的概率', '减少复读'],
      ],
    },
    code: 'scores = q @ k.transpose(-2, -1) / math.sqrt(d_k)\nweights = scores.softmax(dim=-1)\nout = weights @ v',
    codeLanguage: 'python',
    closing: {
      before: '除以 √d_k 只改 logits 的尺度，',
      selected: '不改变注意力的排序',
      after: '。',
    },
  },
  meta: {
    preset: '主思考',
    model: 'e2e-model',
    time: '6.2s',
    tokens: '1,284 token',
    rate: '28 tok/s',
    cache: '缓存 81%',
  },
  branchSource: '温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差。',
} as const

export const selectionActions = [
  { id: 'copy', label: '复制' },
  { id: 'branch', label: '分支' },
  { id: 'note', label: '笔记' },
  { id: 'highlight', label: '高亮' },
] as const

export const branches = [
  {
    id: 'branch-temperature',
    source: '温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差。',
    inherited: 10,
    rounds: 2,
    empty: false,
  },
  {
    id: 'branch-order',
    source: '不改变注意力的排序',
    inherited: 0,
    rounds: 0,
    empty: true,
  },
] as const

export const branchDetail = {
  source: '温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差。',
  inherited: 10,
  rounds: [
    {
      question: '那温度调到 0 是不是等价于取 argmax？',
      answer:
        '采样时近似是；但实现里通常把 0 换成极小值，避免除以零。训练里的 softmax 不受这个参数影响。',
    },
    {
      question: 'top-p 和温度一起用时，先后顺序有影响吗？',
      answer: '有。多数实现先除以温度，再按 top-p 截断，所以温度会改变落进',
      streaming: true,
    },
  ],
  process: '思考中 · 3.1s',
} as const

export const generation = {
  question: '如果 d_k 很小，比如 8，还需要缩放吗？',
  answer: '影响会小很多。d_k = 8 时点积的标准差约为 2.8，softmax 还不至于',
  process: '思考中 · 读取 1 个文件 · 4.7s',
} as const

export const presets = [
  { id: 'main', label: '主思考', current: true },
  { id: 'quick', label: '快速回答' },
  { id: 'close-read', label: '精读' },
  { id: 'math', label: '数学' },
  { id: 'custom', label: '自定义…' },
] as const

export const composer = {
  placeholder: '问点什么…',
  preset: '主思考',
  thinking: '默认',
  context: 18,
  shortcut: '⌘↩',
} as const

export const contextMenu = {
  items: ['重命名', '移到项目', '导出为 Markdown'],
  submenu: ['Transformer 精读', '推理优化'],
  destructive: '删除',
} as const

export const notesFile = {
  title: 'Transformer 精读笔记',
  sections: [
    {
      heading: '注意力',
      items: [
        { text: '缩放点积：scores / √d_k，防止 softmax 饱和', done: null },
        { text: '多头 = 多组投影并行，再拼接', done: null },
        { text: '因果掩码：上三角置 −∞', done: null },
      ],
    },
    {
      heading: '待查',
      items: [
        { text: 'ALiBi 与 RoPE 的外推对比', done: false },
        { text: 'Pre-LN 为什么更稳', done: true },
        { text: 'FlashAttention 的分块方式', done: false },
      ],
    },
  ],
  quote: '读第 3.2 节时的疑问：缩放因子能不能学出来？',
} as const

export const paper = {
  title: 'Attention Is All You Need',
  authors:
    'Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit, Llion Jones, Aidan N. Gomez, Łukasz Kaiser, Illia Polosukhin',
  abstract:
    'The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. The best performing models also connect the encoder and decoder through an attention mechanism. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.',
  section: '3.2.1 Scaled Dot-Product Attention',
  selected:
    'We suspect that for large values of d_k, the dot products grow large in magnitude, pushing the softmax function into regions where it has extremely small gradients.',
  question: '这句话里的 "extremely small gradients" 是怎么来的？',
} as const

export const notes = [
  {
    id: 'n1',
    text: '除以 √d_k 只改尺度，不改排序',
    source: '温度与缩放',
    marker: true,
  },
  { id: 'n2', text: '温度 0 在实现里是极小值，不是真的 0', source: '分支', marker: false },
  { id: 'n3', text: 'Pre-LN：残差路径上没有归一化，梯度直通', source: 'LayerNorm 的位置', marker: false },
] as const

export const search = {
  query: '温度',
  groups: [
    {
      title: '对话',
      items: [
        { title: '温度与缩放', detail: '命中标题' },
        { title: '为什么除以 √d_k', detail: '命中正文：「……温度改的是分布的陡峭程度……」' },
      ],
    },
    { title: '项目文件', items: [{ title: 'notes.md', detail: 'Transformer 精读' }] },
    {
      title: '命令',
      items: [
        { title: '新建对话', detail: '⌘N' },
        { title: '切换主题' },
        { title: '打开设置', detail: '⌘,' },
      ],
    },
  ],
} as const

export const settings = {
  pages: ['模型预设', '供应商', '指令', '阅读', '用量', '数据'],
  defaults: {
    chat: '主思考 · claude-opus',
    branch: '速答 · deepseek-chat',
    permission: '工作区可改',
  },
  presets: [
    { name: '主思考', provider: 'Anthropic', model: 'claude-opus', temperature: 1, thinking: '高', context: '按模型' },
    { name: '速答', provider: 'DeepSeek', model: 'deepseek-chat', temperature: 0.7, thinking: '关', context: '32k' },
    { name: '精读', provider: 'Anthropic', model: 'claude-sonnet', temperature: 0.3, thinking: '中', context: '按模型' },
  ],
  providers: [
    { name: 'Anthropic', models: 3, state: 'connected' },
    { name: 'DeepSeek', models: 2, state: 'connected' },
    { name: 'OpenRouter', state: 'error' },
  ],
  instructions: [
    { name: '主对话', state: '内置，约 780 token' },
    { name: '分支', state: '已修改，约 212 token' },
    { name: '命名', state: '内置' },
    { name: '翻译', state: '有新的内置版本' },
  ],
  reading: {
    appearance: '跟随系统',
    appearanceOptions: ['跟随系统', '浅色', '深色'],
    font: '系统字体',
    fontOptions: ['系统字体', '霞鹜文楷', '思源宋体', '思源黑体'],
    size: '标准',
    sizeOptions: ['标准'],
    lineHeight: '标准',
    lineHeightOptions: ['标准'],
    column: '标准 700',
    columnOptions: ['标准 700'],
    mineruKey: '已保存',
    provider: 'DeepSeek',
    translationModel: 'deepseek-chat',
  },
  usage: {
    range: '近 30 天',
    ranges: ['近 7 天', '近 30 天', '全部'],
    input: '2.41M',
    output: '318K',
    cacheHit: '81%',
    answers: 412,
    byModel: [
      { model: 'claude-opus', share: 61 },
      { model: 'deepseek-chat', share: 32 },
      { model: 'claude-sonnet', share: 7 },
    ],
  },
  data: {
    location: '~/Library/Application Support/旁问',
    sessions: '128 场 · 14.2 MB',
    attachments: '37 个 · 82 MB',
    modelCache: '12 条 · 4 KB',
    actions: ['打开文件夹', '导出全部', '清除缓存'],
    deleteAll: '删除全部数据',
  },
} as const

export type MotionSpec = { name: string; delayMs: number }
export type ScreenMeta = { id: string; name: string; title: string; motions?: MotionSpec[]; pages?: string[] }
