/**
 * WenKai's stylesheet is ~100 KB of @font-face rules over 95 unicode-range files.
 * It stays out of the first paint and loads the first time something needs the
 * face: the reader picked it, or 阅读 shows its name set in it.
 */
let wenkai: Promise<unknown> | null = null

export function loadWenkai(): void {
  wenkai ??= import('lxgw-wenkai-screen-webfont/lxgwwenkaigbscreen.css').catch(() => {
    // A failed load falls back down the stack; let a later pick try again.
    wenkai = null
  })
}
