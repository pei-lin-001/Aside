/**
 * Import a Word draft (.docx) as a structured manuscript.
 *
 * Structure only, appearance dropped: headings become headings, tables keep
 * their merges, pictures become figures with their bytes beside the document,
 * equations become LaTeX, footnotes stay footnotes. What the schema cannot
 * express is resolved and reported (see `warnings`) rather than thrown on, so
 * one odd Word feature never blocks the draft from opening.
 *
 * The public contract lives in types.ts; this file only orchestrates the
 * package, the readers and the final ProseMirror decode.
 */
import { Node as PMNode } from 'prosemirror-model'
import { manuscriptSchema } from '../../../../shared/writing/schema/schema.ts'
import { NS, kid } from './dom.ts'
import { buildManuscript, createState, readFootnoteElements } from './document.ts'
import { readNumbering } from './numbering.ts'
import { partText, partXml, readPackage, readRelationships } from './package.ts'
import { readStyles } from './styles.ts'
import type { DocxImport, DocxImportOptions } from './types.ts'

export type { DocxImport, DocxImportOptions, ImportedAsset } from './types.ts'

/**
 * `.docx` bytes → manuscript. Throws a Chinese Error when the file cannot be
 * read or is protected; every *content* problem is a warning instead.
 */
export async function importDocx(data: Uint8Array, options: DocxImportOptions = {}): Promise<DocxImport> {
  const pkg = readPackage(data)
  rejectProtected(pkg)

  const styles = readStyles(pkg)
  const numbering = readNumbering(pkg)
  const rels = readRelationships(pkg, 'word/document.xml')
  const documentXml = partXml(pkg, 'word/document.xml')
  const root = documentXml?.documentElement
  const body = root ? kid(root, NS.w, 'body') : null
  if (!body) throw new Error('无法读取这个 .docx 文件：找不到正文（word/document.xml 里没有 w:body）。')

  const state = createState({
    pkg,
    styles,
    numbering,
    rels,
    footnotes: readFootnoteElements(pkg),
    revisions: options.revisions ?? 'suggest'
  })
  const built = buildManuscript(body, state)

  let doc: PMNode
  try {
    doc = PMNode.fromJSON(manuscriptSchema, built.doc)
    // The importer is a producer of the contract: a document that does not fit
    // the schema must fail here, not in an exporter three steps later.
    doc.check()
  } catch (error) {
    throw new Error(`导入失败：生成的文稿结构不完整（${(error as Error).message}）。`)
  }

  return {
    manuscript: { doc, references: built.references },
    assets: built.assets,
    warnings: built.warnings
  }
}

/** Word's document protection only forbids edits; imports stop with a clear message. */
function rejectProtected(pkg: ReturnType<typeof readPackage>): void {
  const settings = partText(pkg, 'word/settings.xml')
  if (!settings) return
  const tag = /<w:documentProtection\b[^>]*>/.exec(settings)?.[0]
  if (!tag) return
  const enforcement = /\bw:enforcement="([^"]*)"/.exec(tag)?.[1]?.toLowerCase()
  // Word writes `w:enforcement="1"` when a protection is actually enforced;
  // the mere presence of `w:documentProtection` is not a lock.
  if (enforcement && !['0', 'false', 'off'].includes(enforcement)) {
    throw new Error('这份 .docx 设置了文档保护，请先在 Word 里关闭保护再导入。')
  }
}
