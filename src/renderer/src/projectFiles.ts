/**
 * What kind of file a project path names, decided by its extension.
 *
 * The decision is never made from the contents: a `.txt` that happens to look
 * like markdown is still shown line by line. Markdown turns `#`, `-` and `|`
 * into headings, lists and tables, so reading a log or a `.env` through the
 * markdown pipeline would show the reader something other than the file.
 */

import type { BundledLanguage } from 'shiki'

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx'])

/**
 * Shiki's language per extension. A name that is not here is plain text: a
 * grammar guessed wrong is worse than no colour, and every entry is a language
 * shiki bundles, so highlighting never has to reach the network.
 */
const LANG_EXTENSIONS: Record<string, BundledLanguage> = {
  ts: 'ts',
  tsx: 'tsx',
  js: 'js',
  jsx: 'jsx',
  py: 'python',
  rs: 'rust',
  go: 'go',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  kt: 'kotlin',
  scala: 'scala',
  sql: 'sql',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  css: 'css',
  scss: 'scss',
  html: 'html',
  xml: 'xml',
  vue: 'vue',
  svelte: 'svelte',
  csv: 'csv',
  log: 'log',
  diff: 'diff',
  patch: 'diff'
}

/** Lowercase extension without the dot; '' for a name with none (a dotfile is not an extension). */
export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).slice(path.lastIndexOf('\\') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export function markdownFile(path: string): boolean {
  return MARKDOWN_EXTENSIONS.has(extensionOf(path))
}

/** The shiki language for a path, or `text` when the extension is unknown. */
export function codeLang(path: string): BundledLanguage | 'text' {
  return LANG_EXTENSIONS[extensionOf(path)] ?? 'text'
}
