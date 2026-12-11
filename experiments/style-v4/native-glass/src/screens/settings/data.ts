// The settings pages, their nav labels and the one chart series the sample needs.
// Copy stays in `content.ts`; only the 30-day daily split (not given there) is
// shaped here, deterministically, so every shot of the usage page is identical.

export const PAGE_IDS = ['presets', 'providers', 'instructions', 'reading', 'usage', 'data'] as const

export type SettingsPageId = (typeof PAGE_IDS)[number]

export function isSettingsPage(value: string | null): value is SettingsPageId {
  return value !== null && (PAGE_IDS as readonly string[]).includes(value)
}

// 30 days of input tokens: [cached read, cache write, fresh input].
// The totals are 2,410,000 input tokens with an 81% cache hit rate, which is
// what the four figures at the top of the page report.
const DAILY: readonly (readonly [number, number, number])[] = [
  [40290, 3315, 7395],
  [77760, 6240, 12000],
  [57400, 4550, 8050],
  [87200, 7085, 14715],
  [71380, 5590, 9030],
  [36660, 3055, 7285],
  [28440, 2340, 5220],
  [47790, 3835, 7375],
  [84460, 6695, 11845],
  [64680, 5005, 7315],
  [92800, 7540, 15660],
  [73710, 5915, 11375],
  [42660, 3510, 7830],
  [33620, 2665, 4715],
  [53950, 4225, 6825],
  [85860, 6890, 13250],
  [66400, 5395, 11205],
  [99220, 7865, 13915],
  [79800, 6175, 9025],
  [46170, 3705, 7125],
  [34760, 2860, 6380],
  [58400, 4745, 9855],
  [91840, 7280, 12880],
  [73040, 5720, 9240],
  [100440, 8060, 15500],
  [79200, 6435, 13365],
  [50840, 4030, 7130],
  [41160, 3185, 4655],
  [64800, 5200, 10000],
  [93960, 7540, 14500],
]

const dayLabel = (index: number) => {
  const date = new Date(2025, 10, 17 + index)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

export const usageDays = DAILY.map(([cached, cacheWrite, fresh], index) => ({
  label: dayLabel(index),
  cached,
  cacheWrite,
  fresh,
  total: cached + cacheWrite + fresh,
  hitRate: cached / (cached + cacheWrite + fresh),
}))
