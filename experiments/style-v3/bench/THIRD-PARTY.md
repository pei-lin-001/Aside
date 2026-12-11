# Third-party

## Lucide icons

Icons inlined in `app.js` are from **Lucide** (https://lucide.dev), ISC licensed.
Source: `aside-refs/icons/lucide/package/icons/*.svg`. The full ISC text is in
`THIRD-PARTY-LUCIDE.txt`. Icons are rendered at 16/18/20/24 px with
`stroke-width: 1.5` and `currentColor`; no icon was hand-drawn.

## Motion ideas

The morphing popover, sliding number, text morph and animated background ideas
are studied from **ibelick/motion-primitives** (MIT, https://github.com/ibelick/motion-primitives).
No React component is copied; the animations are reimplemented with CSS and the
Web Animations API for this static bench.

## Fonts

- SF Pro / PingFang SC: macOS system fonts.
- Noto Sans SC, Noto Serif SC: `node_modules/@fontsource/*` (SIL OFL).
- KaTeX: `node_modules/katex` (MIT).
