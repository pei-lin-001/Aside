import type {
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask
} from 'pdfjs-dist'

/**
 * The pdf.js display layer, loaded the first time a reader opens a PDF.
 *
 * This is the only module that imports `pdfjs-dist`: a static import anywhere
 * else would put the whole parser in the entry chunk for readers who never
 * open one. The module and its worker are kept for the window's lifetime, so
 * the second document does not pay for them again; only the document's own
 * transport is dropped when the view closes.
 */

/** The namespace, passed to the view so it never imports pdf.js itself. */
export type Pdfjs = typeof import('pdfjs-dist')
export type PdfDocument = PDFDocumentProxy
export type PdfPage = PDFPageProxy
export type PdfRenderTask = RenderTask

/**
 * Where the files pdf.js needs at runtime live. The main process serves the
 * installed package in development and the copy beside the renderer bundle in
 * a packaged app; every path needs its trailing slash, or pdf.js refuses it.
 */
const RESOURCES = {
  cMapUrl: 'aside://pdfjs/cmaps/',
  standardFontDataUrl: 'aside://pdfjs/standard_fonts/',
  wasmUrl: 'aside://pdfjs/wasm/',
  iccUrl: 'aside://pdfjs/iccs/'
} as const

let loading: Promise<Pdfjs> | undefined

/**
 * One worker for the whole window. It is created from the URL Vite emits and
 * handed to pdf.js as a `workerPort`, so pdf.js never has to resolve
 * `workerSrc` itself: under `file://` it would wrap the URL in a blob and
 * import it, which Chromium does not reliably allow. A constructor that
 * refuses the URL falls back to pdf.js's own path, whose worst case is the
 * fake worker on this thread — slower, but every page still renders.
 */
function loadPdfjs(): Promise<Pdfjs> {
  loading ??= (async () => {
    const module = await import('pdfjs-dist')
    const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    try {
      const port = new Worker(workerUrl, { type: 'module', name: 'pdfjs' })
      module.GlobalWorkerOptions.workerPort = port
    } catch {
      module.GlobalWorkerOptions.workerSrc = workerUrl
    }
    return module
  })()
  return loading
}

/** One open document and the layer that parsed it. */
export interface OpenPdf {
  pdfjs: Pdfjs
  document: PdfDocument
  /** Drops this document's transport and its PDFWorker wrapper; the port stays. */
  close(): Promise<void>
}

/**
 * Parse one PDF. The bytes stay behind the URL: pdf.js fetches the file over
 * `aside://doc`, by ranges, and the renderer never holds the whole document.
 *
 * A document that fails to parse still owns a transport and a worker slot, so
 * it is released here instead of waiting for a view that will never mount.
 */
export async function openPdf(url: string): Promise<OpenPdf> {
  const pdfjs = await loadPdfjs()
  const task = pdfjs.getDocument({
    url,
    ...RESOURCES,
    cMapPacked: true,
    useSystemFonts: true
  })
  try {
    const document = await task.promise
    return { pdfjs, document, close: () => task.destroy() }
  } catch (error) {
    await task.destroy().catch(() => undefined)
    throw error
  }
}

/**
 * The colour a page is drawn on. It is read from the design token rather than
 * written here, so the canvas and the page edge beside it are the same paper;
 * the token keeps one value in both themes because a PDF's own colours are the
 * document and must not be inverted by the app's dark mode.
 */
export function pdfPaper(): string | undefined {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--pdf-paper')
  return value.trim() || undefined
}
