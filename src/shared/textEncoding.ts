/**
 * Text encodings the file tools can read and write back. Detection is by
 * content, never by file name: a BOM says UTF-8/UTF-16, valid UTF-8 is UTF-8,
 * and anything else without NULs that decodes cleanly as GB18030 is Chinese
 * legacy text. New files are always UTF-8.
 *
 * The type and its label live here, not in the main process: the window shows
 * `GB18030` in a document header, and the shared types carry the encoding.
 * `src/main/textEncoding.ts` re-exports both for the tools that already used
 * them.
 */
export type TextEncoding = 'utf-8' | 'utf-8-bom' | 'gb18030' | 'utf-16le' | 'utf-16be'

/** How the encoding is named to the reader and the model. */
export const ENCODING_LABEL: Record<TextEncoding, string> = {
  'utf-8': 'UTF-8',
  'utf-8-bom': 'UTF-8 BOM',
  gb18030: 'GB18030',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE'
}
