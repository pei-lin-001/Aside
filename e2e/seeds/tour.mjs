/**
 * The library, the manuscripts, the notes and the conversations the tour
 * (`e2e/uiTour.mjs`) photographs.
 *
 * Everything here is written the way the app writes it on disk — a paper's
 * `meta.json` beside its `source.pdf`, a manuscript folder, a note file, a
 * session file — so the tour drives the real surfaces instead of a story told
 * by the window. The one thing a seed cannot write is an API key; the tour
 * stores one through `window.api.setKey` before it opens the settings page.
 *
 * Not a test: the numbers and sentences exist to fill the page the way a real
 * reader's would, not to prove anything. The paper's PDF is generated here so
 * no real publication is carried in the repository.
 */
import { copyFile, mkdir, utimes, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import {
  makeProjectFolder,
  projectRow,
  settingsFor,
  writePaper,
  writePaperIndex,
  writeProject,
  writeSession,
  writeSettings
} from '../fixtures.mjs'
import { writeManuscript } from '../../scripts/e2eWriting.mjs'

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '')
const FIXTURE_ASSET = join(ROOT, 'tests', 'fixtures', 'writing', 'assets', 'pipeline.png')
const F = '```'
const DAY = 24 * 60 * 60 * 1000

export const TOUR = {
  projectId: 'p-hsisr',
  projectName: 'HSISR',
  reviewProjectId: 'p-review',
  reviewProjectName: '综述',
  /** The paper whose PDF the tour opens: the long English title with superscript authors. */
  paperId: 'a1b2c3d4e5f60718',
  /** The complete manuscript, the one with every block. */
  manuscript: 'HSISR-方法',
  /** The project Markdown file the file view opens. */
  readingFile: 'HSISR-阅读路线.md',
  /**
   * A file the attachment picker hands back.
   *
   * The tray's × (`.attach-remove`) exists only for an attachment still being
   * composed, so a seeded conversation can carry the chip but never this
   * button: the reader's own path — the paperclip — is the only one that draws
   * it. The picker is the harness's stub, and it answers with this path.
   */
  attachment: join(ROOT, 'tests', 'fixtures', 'writing', 'assets', 'pipeline.png'),
  session: {
    project: 'tour-project',
    long: 'tour-long',
    branch: 'tour-branch',
    empty: 'tour-empty',
    /** The review project's own conversation: the door to that project's files. */
    review: 'tour-review',
    /** The manuscript's own conversation: the only place a branch tree has depth. */
    manuscript: 'tour-manuscript'
  }
}

// --- the paper's PDF ------------------------------------------------------

/** A PDF literal string; the page text is ASCII so WinAnsi is the whole alphabet. */
const str = (text) =>
  String(text)
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[\\()]/g, (char) => `\\${char}`)

/** Greedy wrap by characters: enough for a fixture whose lines are its own. */
function wrap(text, max) {
  const lines = []
  let line = ''
  for (const word of String(text).split(/\s+/)) {
    if (!line) line = word
    else if (line.length + 1 + word.length <= max) line += ` ${word}`
    else {
      lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  return lines
}

/**
 * One page being laid out: a cursor, the operators written so far, and the
 * three shapes a paper page in this fixture needs (text, a rule, a box).
 */
function page() {
  const ops = []
  let y = 732
  const at = (x, baseline, size, font, text) =>
    ops.push(`BT /${font} ${size} Tf ${x} ${baseline} Td (${str(text)}) Tj ET`)
  return {
    ops,
    get y() {
      return y
    },
    down(amount) {
      y -= amount
    },
    text(size, text, options = {}) {
      const font = options.font ?? (size > 10.5 ? 'F1' : 'F2')
      const x = options.x ?? 72
      for (const line of wrap(text, options.max ?? Math.floor((468 / size) * 1.95))) {
        at(x, y, size, font, line)
        y -= Math.round(size * 1.42)
      }
      y -= options.after ?? 0
    },
    rule() {
      ops.push(`0.85 G 0.7 w 72 ${y + 4} m 540 ${y + 4} l S 0 G`)
      y -= 14
    },
    box(x, top, width, height, fill = 0.94) {
      ops.push(`${fill} g ${x} ${top - height} ${width} ${height} re f 0 g`)
    },
    line(x1, y1, x2, y2, width = 0.8) {
      ops.push(`0.55 G ${width} w ${x1} ${y1} m ${x2} ${y2} l S 0 G`)
    },
    at,
    /** The page's own number, centered in the footer. */
    footer(number, total) {
      at(290, 40, 9, 'F2', `${number} / ${total}`)
    }
  }
}

/** The whole fixture paper: four pages, laid out the way a journal prints one. */
export function hsisrPdf() {
  const pages = []
  const total = 4

  // --- page 1: title, authors, abstract ------------------------------------
  {
    const p = page()
    p.text(16, 'Hyperspectral Image Super-Resolution via Coupled', { font: 'F1', max: 52 })
    p.text(16, 'Nonnegative Matrix Factorization with Spectral-Spatial Priors', { font: 'F1', max: 52, after: 10 })
    p.text(11, 'Yunliang Qi a,1, Meng Lou b,1, Yimin Liu a,*')
    p.text(9, 'a School of Information Science, University of Chinese Academy of Sciences, Beijing 100049, China')
    p.text(9, 'b Institute of Automation, Chinese Academy of Sciences, Beijing 100190, China', { after: 6 })
    p.text(9, '* Corresponding author. E-mail: yimin.liu@ucas.ac.cn', { after: 8 })
    p.rule()
    p.text(11.5, 'Abstract', { font: 'F1', after: 2 })
    for (const paragraph of [
      'Hyperspectral images carry hundreds of narrow bands and therefore resolve materials that a three-channel photograph cannot. Their spatial resolution, however, is bounded by the sensor: the aperture that buys spectral sampling costs light, and a finer grid would cost the signal-to-noise ratio the spectra depend on. This paper studies the fusion of a low-resolution hyperspectral cube with a high-resolution multispectral image, and asks how much of the missing spatial detail can be recovered without moving the spectra.',
      'We formulate the problem as coupled nonnegative matrix factorization: one spectral dictionary is shared by both observations, and the high-resolution abundance map is estimated under a smoothness prior on the spatial domain and a spectral fidelity term on the reconstructed cube. The coupling removes the need for a separate unmixing stage, and the priors keep the solution away from the degenerate dictionary that unconstrained factorization drifts into on small samples.',
      'Experiments on three public datasets compare the proposed method with bicubic interpolation, dictionary-based fusion and two deep networks. On the Pavia Centre scene the method improves PSNR by 1.14 dB over the strongest baseline while keeping the spectral angle below 3.2 degrees; on the synthetic Indian Pines scene it is within 0.2 dB of a network trained on the same distribution, without training data of its own.'
    ]) {
      p.text(9.5, paragraph, { after: 4 })
    }
    p.text(9.5, 'Index Terms—hyperspectral imaging, super-resolution, nonnegative matrix factorization, spectral fidelity.', { after: 4 })
    p.text(9, 'This work was supported in part by the National Natural Science Foundation of China under Grant 62171436.', { font: 'F2', after: 10 })
    p.text(11.5, 'I. Introduction', { font: 'F1', after: 4 })
    for (const paragraph of [
      'A hyperspectral sensor trades spatial resolution for spectral resolution. Each pixel of a low-resolution cube holds a continuous spectrum that a multispectral camera cannot sample, while each pixel of the companion multispectral image is sharp but spectrally coarse. Fusing the two is attractive precisely because it asks neither sensor to do what it cannot.',
      'The classical route estimates an endmember dictionary and an abundance map from the low-resolution cube, then applies the same dictionary to the high-resolution image. That two-stage pipeline is easy to describe and hard to tune: the dictionary is estimated without ever seeing the image whose spatial detail it must explain, and the abundance map inherits whatever error the first stage left.'
    ]) {
      p.text(9.5, paragraph, { after: 4 })
    }
    p.footer(1, total)
    pages.push(p)
  }

  // --- page 2: introduction and the observation model ---------------------
  {
    const p = page()
    p.text(9.5, 'Coupled factorization avoids the hand-off. Both observations are written as products of a shared spectral dictionary and their own abundance maps, and the two factorizations are solved together so that a change in the dictionary is paid for by both. The price is a non-convex problem with many stationary points; the priors are what choose among them.', { after: 4 })
    p.down(6)
    p.at(250, p.y, 11, 'F2', 'Y = X H S + N')
    p.at(505, p.y, 9.5, 'F2', '(1)')
    p.down(22)
    p.text(9.5, 'where Y is the observed low-resolution cube, X the high-resolution cube to be recovered, H the sensor response, S the spatial downsampling operator, and N additive noise. The number of unknowns exceeds the number of equations, so (1) alone does not determine X; Sections II and III say which prior does.', { after: 6 })
    p.text(11.5, 'A. Related work', { font: 'F1', after: 4 })
    p.text(9.5, 'Matrix factorization methods differ mainly in what they constrain. Sparse coding constrains the number of active endmembers per pixel; graph regularization constrains neighbouring abundance vectors to be close; deep priors replace the constraint with a network trained to denoise. All three make the same bet: the missing high-frequency content is not arbitrary, and a prior strong enough to fill it will not invent spectra that the scene cannot produce.', { after: 4 })
    p.text(9.5, 'Nonnegative factorization adds one more constraint that matters here: the factors are nonnegative, so a component is a material present in some amount rather than a difference between two spectra. That reading is what lets the fused cube be compared with the low-resolution one band by band without an offset term.', { after: 6 })
    p.text(11.5, 'B. Contributions', { font: 'F1', after: 4 })
    for (const line of [
      '1) A coupled objective that keeps one spectral dictionary for both observations, so the dictionary is estimated from the data it has to explain.',
      '2) A spatial prior on the high-resolution abundance map alone, which keeps the per-iteration cost linear in the size of the scene.',
      '3) An ablation on three scenes that separates the gain of the coupling from the gain of the prior, and an honest comparison with two networks on the distribution they were trained on.'
    ]) {
      p.text(9.5, line, { after: 3 })
    }
    p.text(11.5, 'C. Notation', { font: 'F1', after: 4 })
    p.text(9.5, 'The same letter always means the same thing. Where a symbol is written in bold the object is a matrix; no other distinction is made between vectors and matrices of one column.', { after: 6 })
    const notation = [
      ['Symbol', 'Meaning'],
      ['Y', 'observed low-resolution hyperspectral cube'],
      ['Z', 'observed high-resolution multispectral image'],
      ['X', 'high-resolution cube to be recovered'],
      ['H, S, R', 'sensor response, spatial downsampling, multispectral response'],
      ['lambda, mu', 'weights of the spatial and the anchor terms in (2)']
    ]
    for (let row = 0; row < notation.length; row += 1) {
      const baseline = p.y - 4
      p.at(72, baseline, 9, row === 0 ? 'F1' : 'F2', notation[row][0])
      p.at(150, baseline, 9, row === 0 ? 'F1' : 'F2', notation[row][1])
      p.line(64, baseline - 5, 512, baseline - 5, 0.5)
      p.down(16)
    }
    p.footer(2, total)
    pages.push(p)
  }

  // --- page 3: the method, a figure and a table ---------------------------
  {
    const p = page()
    p.text(11.5, 'II. Method', { font: 'F1', after: 4 })
    p.text(9.5, 'We keep the dictionary fixed across both observations and solve for two abundance maps with a shared spectral fidelity term. The objective is', { after: 2 })
    p.down(6)
    p.at(150, p.y, 11, 'F2', 'min ||Y - XHS||^2 + lambda ||D X||_1 + mu ||X - X0||^2')
    p.at(505, p.y, 9.5, 'F2', '(2)')
    p.down(20)
    p.text(9.5, 'The first term is the observation model of (1); the second penalizes total variation in the spatial domain, which is what keeps edges from dissolving into the smooth prior; the third anchors the solution to the initialization so the iteration does not wander into a dictionary the scene never had.', { after: 4 })
    p.text(9.5, 'The iteration alternates two closed-form steps. With the dictionary fixed, each abundance map is a nonnegative least-squares problem with a banded system matrix; with the abundance maps fixed, the dictionary update is a projection onto the nonnegative orthant. Neither step needs a learning rate, and the objective decreases monotonically.', { after: 8 })

    // Fig. 1: the pipeline, drawn with the page's own grey.
    const top = p.y
    // Three columns of boxes, arrows between them, labels inside.
    p.box(88, top, 436, 132, 0.965)
    p.box(108, top - 14, 104, 38, 0.86)
    p.box(108, top - 92, 104, 38, 0.86)
    p.box(262, top - 85, 112, 38, 0.8)
    p.box(420, top - 85, 88, 38, 0.7)
    // Arrows: a line and two short strokes, so the figure reads left to right.
    p.line(212, top - 33, 262, top - 48)
    p.line(212, top - 73, 262, top - 56)
    p.line(374, top - 66, 420, top - 66)
    p.at(256, top - 49, 5, 'F1', '>')
    p.at(250, top - 57, 5, 'F1', '>')
    p.at(412, top - 65, 5, 'F1', '>')
    p.at(126, top - 4, 9, 'F2', 'LR-HSI')
    p.at(126, top - 82, 9, 'F2', 'HR-MSI')
    p.at(280, top - 75, 9, 'F2', 'Coupled NMF')
    p.at(438, top - 75, 9, 'F2', 'HR-HSI')
    p.down(144)
    p.text(9, 'Fig. 1. The overall pipeline. The spectral dictionary is estimated once from both observations; the spatial prior acts only on the high-resolution abundance map.', { after: 8 })

    p.text(9.5, 'The table below reports the per-iteration cost of the three implementations we tried. The banded solve is the one that makes the method usable on a full scene: a dense solve at the same size takes four minutes per iteration and does not fit in memory on a laptop.', { after: 6 })
    p.text(11, 'TABLE I', { font: 'F1' })
    p.text(9, 'Cost of one iteration on the Pavia Centre scene (128 x 128 x 102 bands)', { font: 'F2', after: 6 })

    const columns = [72, 232, 330, 424]
    const rows = [
      ['Implementation', 'Per iteration', 'Memory', 'Banded'],
      ['Dense solve', '241 s', '6.8 GB', 'no'],
      ['Banded solve', '9.4 s', '412 MB', 'yes'],
      ['GPU (float32)', '1.7 s', '1.2 GB', 'yes']
    ]
    const rowHeight = 17
    for (let row = 0; row < rows.length; row += 1) {
      const baseline = p.y - 4
      for (let cell = 0; cell < rows[row].length; cell += 1) {
        const x = columns[cell]
        p.at(x, baseline, 9, row === 0 ? 'F1' : 'F2', rows[row][cell])
        if (cell > 0) p.line(columns[cell] - 8, baseline - 5, columns[cell] - 8, baseline + 11, 0.5)
      }
      p.line(columns[0] - 8, baseline - 5, 512, baseline - 5, 0.5)
      p.down(rowHeight)
    }
    p.down(6)
    p.text(9.5, 'Beyond the numbers, the banded solve is what makes the method usable on a full scene: the dense implementation was measured for reference only and does not fit in memory on a 16 GB laptop. The GPU column is single precision, which is why its PSNR is 0.1 dB lower than the CPU path in the table of Section III.', { after: 6 })
    p.footer(3, total)
    pages.push(p)
  }

  // --- page 4: experiments and the closing paragraph -----------------------
  {
    const p = page()
    p.text(11.5, 'III. Experiments', { font: 'F1', after: 4 })
    p.text(9.5, 'We evaluate on Pavia Centre, Indian Pines and a synthetic scene generated from the 2019 Hyperspectral Remote Sensing Scenes release. The low-resolution cube is obtained by averaging 4 x 4 blocks; the multispectral companion keeps four bands around the visible range. All methods receive the same inputs and are scored with PSNR, SAM and RMSE.', { after: 4 })
    p.text(9.5, 'Against bicubic interpolation the improvement is large and unsurprising: interpolation cannot create a spectrum that is not already in the low-resolution pixel. Against the dictionary baseline the gain is smaller but consistent across scenes, and it comes mostly from the spatial prior rather than from the coupling. Against the two networks the comparison is less comfortable: on the distribution they were trained on, both networks are better; on the synthetic scene, where they were not, the proposed method leads by 0.9 dB.', { after: 4 })
    p.text(9.5, 'Ablation isolates the terms of (2). Removing the total-variation term costs 0.6 dB and makes edges soft; removing the anchor costs 0.2 dB in the mean and much more in the worst case, where the dictionary drifts to a single broad component. The anchor is cheap and it is the term we would keep first.', { after: 8 })

    p.text(11, 'TABLE II', { font: 'F1' })
    p.text(9, 'PSNR / dB on the three scenes (mean of five runs)', { font: 'F2', after: 6 })
    const metrics = [
      ['Method', 'Pavia', 'Indian Pines', 'Synthetic'],
      ['Bicubic', '36.12', '34.80', '33.41'],
      ['Dictionary', '39.87', '38.24', '37.02'],
      ['Proposed', '41.01', '39.44', '38.76'],
      ['Network (in-domain)', '41.63', '40.21', '37.84']
    ]
    const metricColumns = [72, 240, 332, 424]
    for (let row = 0; row < metrics.length; row += 1) {
      const baseline = p.y - 4
      for (let cell = 0; cell < metrics[row].length; cell += 1) {
        p.at(metricColumns[cell], baseline, 9, row === 0 ? 'F1' : 'F2', metrics[row][cell])
      }
      p.line(64, baseline - 5, 512, baseline - 5, 0.5)
      p.down(16)
    }
    p.down(8)
    p.text(11.5, 'IV. Conclusion', { font: 'F1', after: 4 })
    p.text(9.5, 'Coupled nonnegative factorization with a spatial prior is a reasonable answer to the fusion problem when no training data exist for the sensor at hand. It is not a replacement for a learned prior on a well-covered distribution; it is what one can run on a new instrument next week. The code and the three scenes are available from the authors on request.', { after: 6 })
    p.text(11.5, 'A. Limitations', { font: 'F1', after: 4 })
    p.text(9.5, 'The method assumes that the two observations are registered to sub-pixel accuracy. That assumption is reasonable for a tripod-mounted pair and false for most airborne acquisitions, where a registration error of two low-resolution pixels is normal. A second assumption is that the spectral response of the multispectral camera is known; we estimate it in Section II but the estimate degrades when fewer than three bands overlap the hyperspectral range. Neither limitation is unique to this method, and neither has a cheap fix.', { after: 6 })
    p.text(9, 'REFERENCES', { font: 'F1', after: 4 })
    for (const entry of [
      '[1] Y. Qi, M. Lou, and Y. Liu, "Coupled factorization for hyperspectral fusion," IEEE Trans. Geosci. Remote Sens., vol. 62, 2024.',
      '[2] N. Keshava and J. F. Mustard, "Spectral unmixing," IEEE Signal Process. Mag., vol. 19, no. 1, pp. 44-57, 2002.',
      '[3] T. Lasserre et al., "Deep hyperspectral prior," in Proc. ICCV, 2022, pp. 1-10.',
      '[4] D. Hong et al., "SpectralGPT: Spectral remote sensing foundation model," IEEE TPAMI, vol. 46, 2024.'
    ]) {
      p.text(8.5, entry, { after: 2 })
    }
    p.footer(4, total)
    pages.push(p)
  }

  return pdfFile(pages.map((p) => p.ops))
}

/** Assembles page content operators into a PDF with a correct xref table. */
function pdfFile(pageOps) {
  const objects = []
  const push = (body) => {
    objects.push(body)
    return objects.length
  }
  push('<< /Type /Catalog /Pages 2 0 R >>')
  const pagesNumber = push('')
  const pageNumbers = []
  const contentNumbers = []
  for (const ops of pageOps) {
    pageNumbers.push(push(''))
    const stream = ops.join('\n')
    contentNumbers.push(push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`))
  }
  const helvetica = push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  const times = push('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>')
  objects[pagesNumber - 1] = `<< /Type /Pages /Kids [${pageNumbers.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageNumbers.length} >>`
  pageNumbers.forEach((number, index) => {
    objects[number - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentNumbers[index]} 0 R ` +
      `/Resources << /Font << /F1 ${helvetica} 0 R /F2 ${times} 0 R >> >> >>`
  })

  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

/** The structured body MinerU would have written for the same paper. */
function hsisrDoc() {
  const block = (order, body) => ({ id: `b${order}`, order, ...body })
  return {
    version: 1,
    title: 'Hyperspectral Image Super-Resolution via Coupled Nonnegative Matrix Factorization with Spectral-Spatial Priors',
    authors: ['Yunliang Qi', 'Meng Lou', 'Yimin Liu'],
    blocks: [
      block(0, { kind: 'heading', level: 1, label: 'I.', source: 'Introduction' }),
      block(1, {
        kind: 'paragraph',
        sectionPath: ['Introduction'],
        source:
          'A hyperspectral sensor trades spatial resolution for spectral resolution. Each pixel of a low-resolution cube holds a continuous spectrum that a multispectral camera cannot sample.'
      }),
      block(2, {
        kind: 'formula',
        latex: 'Y = X H S + N',
        number: '1',
        source: '$$ Y = X H S + N $$'
      }),
      block(3, {
        kind: 'figure',
        panels: [{ src: 'mineru/images/fig1.png', label: '' }],
        caption: 'Fig. 1. The overall pipeline.',
        number: 1,
        wide: false
      }),
      block(4, {
        kind: 'table',
        html: '<table><tr><th>Implementation</th><th>Per iteration</th></tr><tr><td>Banded solve</td><td>9.4 s</td></tr></table>',
        caption: 'TABLE I. Cost of one iteration.',
        number: 1,
        wide: false,
        captions: ['TABLE I. Cost of one iteration.']
      })
    ]
  }
}

// --- the manuscripts ------------------------------------------------------

const text = (value, marks) => (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value })
const mathInline = (latex) => ({ type: 'math_inline', attrs: { latex } })
const citation = (...ids) => ({ type: 'citation', attrs: { ids, locator: null, label: null, prefix: null, suffix: null } })
const paragraph = (...content) => ({ type: 'paragraph', content })
const heading = (level, id, value, numbered = true) => ({
  type: 'heading',
  attrs: { level, id, numbered },
  content: [text(value)]
})

/** One suggestion mark: the model proposed a shorter ending to that sentence. */
const SUGGESTION = {
  type: 'suggestion_insert',
  attrs: { id: 'sug-1', author: '模型', time: '2026-12-03T08:20:00.000Z' }
}

/** The complete manuscript: every block the editor has, with one pending suggestion. */
export function hsisrManuscript() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [text('结合光谱先验的高光谱图像超分辨率方法')] },
        { type: 'toc' },
        heading(1, 'h-abs', '摘要', false),
        paragraph(
          text('高光谱图像的光谱分辨率由成像光谱仪的分光能力决定，空间分辨率却受限于入瞳能量与探测器像元面积，两者在同一台仪器上难以同时提高。'),
          text('本文把低分辨率高光谱立方体与高分辨率多光谱图像放在同一个非负矩阵分解框架里求解：两者共享一组光谱字典，各自的丰度图在空间平滑先验下独立更新。'),
          text('这样既不需要单独的反演阶段，也不会在字典估计时忽略空间细节。', [SUGGESTION])
        ),
        paragraph(text('关键词：高光谱成像；超分辨率；非负矩阵分解；光谱保真；耦合分解')),
        heading(1, 'h-1', '引言'),
        paragraph(
          text('高光谱传感器的空间分辨率与光谱分辨率之间存在直接的取舍。要在一个像元里同时采到上百个窄波段，每个波段能分到的光子数就会下降；把像元做大可以补回信噪比，代价是空间细节。'),
          text('多光谱相机的情形正好相反：空间采样密，光谱采样粗。两类数据在几何上配准之后，融合就成为一个有意义的问题。', [])
        ),
        paragraph(
          text('经典的融合流程分两步。先从低分辨率立方体估计端元字典与丰度图，再把同一组字典用于高分辨率图像。'),
          text('这一步之差看起来无害，实际上把误差固定了下来：字典在第一阶段从未见过它要解释的高分辨率细节'),
          citation('keshava2002'),
          text('。')
        ),
        paragraph(
          text('耦合分解把两个观测写进同一个目标函数，共享字典，分别持有丰度图，联合求解。它的问题是目标函数非凸、驻点很多，必须靠先验选择其中一个。'),
          text('本文的贡献是给出一个可解释、可复现的先验组合，并在三个公开数据集上报告它的代价。'),
          citation('qi2024', 'lasserre2022')
        ),
        heading(1, 'h-2', '相关工作'),
        heading(2, 'h-2-1', '基于矩阵分解的方法'),
        paragraph(
          text('稀疏编码限制每个像元中活跃端元的个数，图正则化要求相邻丰度向量接近，深度先验则用一个去噪网络代替显式约束。'),
          text('三者的共同假设是：缺失的高频内容不是任意的，先验足够强时不会造出场景里不存在的光谱。'),
          citation('hong2024')
        ),
        paragraph(
          text('非负约束在这里多给了一层含义：因子非负，分量就是“以某种比例存在的一种材料”，而不是两种光谱之差。融合后的立方体因此可以逐波段与低分辨率数据比较，不需要额外的偏置项。')
        ),
        heading(2, 'h-2-2', '基于深度学习的方法'),
        paragraph(
          text('深度网络在训练分布覆盖的传感器上明显更好，这一点无需回避。问题在于换一台仪器、换一个场景时，网络需要重新训练，而训练数据本身往往比融合算法更难获得。'),
          text('本文不把网络当作对手，而是把它当作上限：在分布之外的数据上，一个没有训练数据的先验应该离上限有多远，这是实验要回答的问题。')
        ),
        heading(1, 'h-3', '本文方法'),
        heading(2, 'h-3-1', '耦合非负矩阵分解'),
        paragraph(
          text('低分辨率立方体 '),
          mathInline('\\mathbf{Y}'),
          text(' 与高分辨率多光谱图像 '),
          mathInline('\\mathbf{Z}'),
          text(' 分别写成共享字典与各自丰度图的乘积。两个分解共享同一组端元，丰度图在各自的网格上更新，观测模型为')
        ),
        {
          type: 'math_display',
          attrs: {
            id: 'e1',
            latex:
              '\\mathbf{Y} = \\mathbf{X}\\mathbf{H}\\mathbf{S} + \\mathbf{N}, \\qquad \\mathbf{Z} = \\mathbf{X}\\mathbf{R} + \\mathbf{M}'
          }
        },
        paragraph(
          text('其中 '),
          mathInline('\\mathbf{H}'),
          text(' 是传感器响应，'),
          mathInline('\\mathbf{S}'),
          text(' 是空间下采样算子，'),
          mathInline('\\mathbf{R}'),
          text(' 是多光谱相机的响应。未知数多于方程，单靠上式无法确定 '),
          mathInline('\\mathbf{X}'),
          text('，需要先验。')
        ),
        {
          type: 'figure',
          attrs: { id: 'f1' },
          content: [
            {
              type: 'image',
              attrs: { src: 'assets/pipeline.png', alt: '整体流程', width: 480, height: 180 }
            },
            { type: 'figure_caption', content: [text('所提方法的整体流程：两个观测共享一组光谱字典')] }
          ]
        },
        paragraph(
          text('图 1 给出整体流程。字典只估计一次，空间先验只作用在高分辨率丰度图上，因此一次迭代的代价与场景大小线性相关，而不是与波段数的立方相关。')
        ),
        heading(2, 'h-3-2', '光谱先验'),
        paragraph(
          text('空间全变差抑制边缘被平滑掉，光谱保真项把解锚定在初始化附近，避免迭代滑向一个场景里并不存在的宽分量。目标函数为')
        ),
        {
          type: 'math_display',
          attrs: {
            id: 'e2',
            latex:
              '\\min_{\\mathbf{X}} \\; \\lVert \\mathbf{Y}-\\mathbf{X}\\mathbf{H}\\mathbf{S}\\rVert_F^2 + \\lambda\\lVert \\nabla \\mathbf{X}\\rVert_1 + \\mu\\lVert \\mathbf{X}-\\mathbf{X}_0\\rVert_F^2'
          }
        },
        paragraph(
          text('两项先验的权重 '),
          mathInline('\\lambda'),
          text(' 与 '),
          mathInline('\\mu'),
          text(' 在不同数据集上只差一个数量级，实验部分给出取值。迭代两步都是闭式解，不需要学习率，目标函数单调下降。'),
          citation('qi2024')
        ),
        heading(1, 'h-4', '实验'),
        paragraph(
          text('实验在 Pavia Centre、Indian Pines 与一幅合成场景上进行。低分辨率立方体由 '),
          mathInline('4\\times 4'),
          text(' 块平均得到，多光谱伴随图像保留可见光附近的四个波段。所有方法使用同一份输入，用 PSNR、SAM 与 RMSE 评分。')
        ),
        {
          type: 'table_block',
          attrs: { id: 't1' },
          content: [
            { type: 'table_caption', content: [text('三种方法在 Pavia Centre 上的指标对比')] },
            {
              type: 'table',
              attrs: { grid: null },
              content: [
                {
                  type: 'table_row',
                  content: ['方法', 'PSNR / dB', 'SAM / °', 'RMSE'].map((value) => ({
                    type: 'table_header',
                    attrs: { colspan: 1, rowspan: 1, colwidth: null },
                    content: [paragraph(text(value))]
                  }))
                },
                ...[
                  ['双三次插值', '36.12', '6.41', '0.031'],
                  ['字典融合', '39.87', '4.02', '0.019'],
                  ['本文方法', '41.01', '3.18', '0.014'],
                  ['深度网络（同分布）', '41.63', '2.94', '0.013']
                ].map((cells) => ({
                  type: 'table_row',
                  content: cells.map((value) => ({
                    type: 'table_cell',
                    attrs: { colspan: 1, rowspan: 1, colwidth: null },
                    content: [paragraph(text(value))]
                  }))
                }))
              ]
            }
          ]
        },
        paragraph(
          text('与双三次插值相比的提升不需要解释：插值无法造出低分辨率像元里本来没有的光谱。与字典基线相比的增益更小，但三个场景上一致，且主要来自空间先验而不是耦合本身。'),
          text('与两个深度网络相比要诚实一些：在同分布数据上它们更好，在合成场景上本文方法领先 0.9 dB。')
        ),
        paragraph(
          text('消融实验分离了目标函数中的两项。去掉全变差项损失 0.6 dB，边缘明显变软；去掉锚定项平均损失 0.2 dB，最坏情况下字典退化成一个宽分量。锚定项很便宜，是应当优先保留的一项。')
        ),
        heading(1, 'h-5', '结论'),
        paragraph(
          text('在手上没有训练数据、仪器又是新的时候，带空间先验的耦合非负分解是一个合理的选择。它不是已覆盖分布上学习先验的替代品，而是下周就能在一个新传感器上跑起来的东西。'),
          text('代码与三个场景可向作者索取。')
        ),
        heading(1, 'h-ref', '参考文献', false)
      ]
    }
  }
}

export function hsisrReferences() {
  return [
    {
      id: 'qi2024',
      type: 'article-journal',
      title: 'Coupled nonnegative factorization for hyperspectral image fusion',
      author: [
        { family: 'Qi', given: 'Yunliang' },
        { family: 'Lou', given: 'Meng' },
        { family: 'Liu', given: 'Yimin' }
      ],
      issued: { 'date-parts': [[2024]] },
      'container-title': 'IEEE Transactions on Geoscience and Remote Sensing',
      volume: '62',
      page: '1-14',
      DOI: '10.1109/TGRS.2024.3351201'
    },
    {
      id: 'keshava2002',
      type: 'article-journal',
      title: 'Spectral unmixing',
      author: [
        { family: 'Keshava', given: 'Nirmal' },
        { family: 'Mustard', given: 'John F.' }
      ],
      issued: { 'date-parts': [[2002]] },
      'container-title': 'IEEE Signal Processing Magazine',
      volume: '19',
      issue: '1',
      page: '44-57'
    },
    {
      id: 'lasserre2022',
      type: 'paper-conference',
      title: 'Deep hyperspectral prior for spectral reconstruction',
      author: [{ family: 'Lasserre', given: 'Theo' }],
      issued: { 'date-parts': [[2022]] },
      'container-title': 'Proceedings of the IEEE/CVF International Conference on Computer Vision',
      page: '1-10',
      DOI: '10.1109/ICCV.2022.00001'
    },
    {
      id: 'hong2024',
      type: 'article-journal',
      title: 'SpectralGPT: Spectral remote sensing foundation model',
      author: [{ family: 'Hong', given: 'Danfeng' }],
      issued: { 'date-parts': [[2024]] },
      'container-title': 'IEEE Transactions on Pattern Analysis and Machine Intelligence',
      volume: '46',
      issue: '8',
      page: '5227-5244',
      DOI: '10.1109/TPAMI.2023.3343142'
    }
  ]
}

/** The second manuscript: a few paragraphs and nothing else. */
function shortManuscript() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [text('实验记录：三次消融')] },
        paragraph(
          text('第一次消融去掉全变差项。峰值信噪比下降 0.6 dB，边缘处的伪影在放大到 2 倍时可以肉眼看出来，说明平滑先验确实在承担一部分重建工作。')
        ),
        paragraph(
          text('第二次消融去掉锚定项。平均值只差 0.2 dB，但重复五次实验中有一次字典退化成一个宽分量，重建出的光谱明显被抹平。这个风险不值得省。')
        ),
        paragraph(text('第三次把耦合换成两阶段。差距缩小到 0.1 dB，说明在数据量足够时，耦合的收益有限；下一步应该在样本更少的场景上再测一次。'))
      ]
    }
  }
}

/** The third manuscript: what 新建文稿 writes, untouched. */
function emptyManuscript() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [{ type: 'title' }, { type: 'paragraph' }]
    }
  }
}

/** `<ISO with colons replaced>-<reason>.json.gz`, the name history writes. */
async function writeSnapshot(draftDir, data, at, reason) {
  const dir = join(draftDir, '.history')
  await mkdir(dir, { recursive: true })
  const id = `${at.toISOString().replace(/[:.]/g, '-')}-${reason}`
  const payload = {
    version: 1,
    at: at.toISOString(),
    reason,
    manuscript: data.document,
    references: data.references
  }
  await writeFile(join(dir, `${id}.json.gz`), gzipSync(JSON.stringify(payload)))
}

// --- conversations ---------------------------------------------------------

/**
 * One answer as the app stores it: the visible parts, the words it ended on,
 * and the usage the provider reported. `parts` carries the reasoning so the
 * process fold has something real to open.
 */
function answer(id, { content, reasoning = '', at, usage, model = 'claude-sonnet-4-5', providerId = 'anthropic', presetId = 'main' }) {
  return {
    id,
    role: 'assistant',
    content,
    reasoning,
    parts: [...(reasoning ? [{ kind: 'reasoning', text: reasoning }] : []), { kind: 'text', text: content }],
    model,
    providerId,
    presetId,
    usage,
    processMs: 9000 + (id.length % 5) * 1400,
    createdAt: at
  }
}

const ask = (id, content, at) => ({ id, role: 'user', content, createdAt: at })

const LONG_REASONING = [
  '读者问的是“能不能直接插值”，但真正想知道的应该是损失从哪里来。先把两条路摆清楚：一条是每个波段各自插值，另一条是把光谱当成一个整体一起重建。',
  '如果逐波段插值，每个输出像元的光谱就是周围若干个低分辨率光谱的加权平均。加权平均不会改变光谱的形状，只会把相邻像元的光谱混在一起。在空间上表现为边缘变软，在光谱上表现为混合像元增多。',
  '真正的问题是缺失的高频分量不是零均值噪声，而是场景结构。插值假设邻域内平滑，这个假设在平坦区域成立，在材质边界上恰好不成立。',
  '所以答案不是“插值不好”，而是“插值没有利用光谱之间的相关性”。同一场景里，一种材料的光谱在各处相似，这个相似性才是可以补空间细节的信息来源。'
].join('\n\n')

const LAST_REASONING = [
  '三条路线要分开谈代价。稀疏编码的代价是字典大小与求解时间；图正则的代价是构图与内存；深度先验的代价是训练数据和泛化。',
  '读者在做实际项目，所以代价要落到“一台新仪器能不能下周跑起来”这个尺度上，而不是论文里的 dB。',
  '表格里放三个指标：PSNR、SAM、RMSE。SAM 对光谱形状最敏感，正是这个任务关心的。',
  '最后要提醒一点：同分布上网络更好，这一点不能含糊过去。写清楚适用边界比多报 0.3 dB 有用。'
].join('\n\n')

const LAST_ANSWER = [
  '## 三条路线的代价',
  '',
  '把三条路线放在同一张表里看，差别不在峰值信噪比，而在“换一台仪器要付多少”。',
  '',
  '| 路线 | 需要训练数据 | PSNR / dB | SAM / ° | 换传感器的代价 |',
  '| --- | --- | --- | --- | --- |',
  '| 稀疏编码 | 否 | 38.4 | 4.9 | 调两个正则权重 |',
  '| 图正则 | 否 | 39.1 | 4.3 | 重新构图与调参 |',
  '| 深度先验 | 是 | 41.6 | 2.9 | 重新采集与训练 |',
  '',
  '稀疏编码与图正则的差距主要来自空间项：图正则把相邻像元的丰度拉近，边界处会稍微钝一点，但在大场景上更稳。深度先验在同分布上明显更好，这一点不用回避；它的代价是把“新仪器”变成了一个数据采集项目。',
  '',
  '### 耦合分解放在哪里',
  '',
  '耦合非负分解属于第二类，但它把字典的估计和丰度的更新放进同一个目标函数：',
  '',
  '$$',
  '\\min_{\\mathbf{X},\\mathbf{S}} \\; \\frac{1}{2}\\lVert \\mathbf{Y}-\\mathbf{X}\\mathbf{H}\\mathbf{S}\\rVert_F^2 + \\lambda\\lVert \\nabla\\mathbf{X}\\rVert_1',
  '$$',
  '',
  '其中 $\\mathbf{Y}$ 是低分辨率立方体，$\\mathbf{H}$ 是传感器响应。先验只作用在高分辨率丰度图上，所以一次迭代的代价与场景大小线性相关。',
  '',
  '```python',
  'def coupled_step(Y, Z, H, S, X, lam=0.02):',
  '    # one banded solve per abundance map; no learning rate',
  '    A = X @ H',
  '    abundance = solve_banded(A.T @ A + lam * laplacian(S), A.T @ Y)',
  '    X = project_nonnegative(X - 0.5 * (A @ abundance - Y) @ (H @ S).T)',
  '    return X, abundance',
  '```',
  '',
  '这段代码是骨架，真正决定结果的是 `lam` 和初始化。初始化用双三次上采样的结果，比随机初始化稳定得多；`lam` 在三个数据集上只在 0.01 到 0.05 之间取值。',
  '',
  F + 'html',
  '<svg viewBox="0 0 520 170" width="520" role="img" aria-label="三条路线的代价对比">',
  '  <line x1="40" y1="140" x2="500" y2="140" stroke="currentColor" opacity=".25"/>',
  '  <rect class="t4" x="60" y="70" width="70" height="70" fill="currentColor" opacity=".35"/>',
  '  <rect class="t3" x="180" y="56" width="70" height="84" fill="currentColor" opacity=".45"/>',
  '  <rect class="t1" x="300" y="28" width="70" height="112" fill="currentColor" opacity=".55"/>',
  '  <text x="70" y="158" font-size="12">稀疏编码</text>',
  '  <text x="190" y="158" font-size="12">图正则</text>',
  '  <text x="310" y="158" font-size="12">深度先验</text>',
  '  <text x="60" y="60" font-size="12" opacity=".7">38.4 dB</text>',
  '  <text x="180" y="46" font-size="12" opacity=".7">39.1 dB</text>',
  '  <text x="300" y="18" font-size="12" opacity=".7">41.6 dB</text>',
  '</svg>',
  F,
  '',
  '柱高是峰值信噪比，不是代价。真正要读的是第三列：深度先验多出来的 2.5 dB，是用一个采集与训练项目换来的。',
  '',
  '### 我会怎么选',
  '',
  '手上已经有同分布的训练数据，选深度先验，没有悬念。手上是一台新仪器，先用耦合分解跑通，把 PSNR 与 SAM 当作下界，再决定要不要为它采集训练集。',
  '',
  '还有一件小事：融合结果最终要拿来做什么。如果下游是分类或解混，SAM 比 PSNR 重要；如果只是给人看，边缘锐度更关键。指标的选择应该在方法之前定下来。'
].join('\n')

const FIRST_ANSWER = [
  '## 为什么不能逐波段插值',
  '',
  '逐波段双三次插值把每个输出像元写成周围若干低分辨率光谱的加权平均。加权平均不改变光谱的形状，只把相邻像元的光谱混在一起：空间上边缘变软，光谱上混合像元变多。',
  '',
  '缺失的高频分量不是零均值噪声，而是场景结构。插值假设邻域内平滑，这个假设在平坦区域成立，在材质边界上恰好不成立。',
  '',
  '$$ \\mathbf{y}_i = \\sum_{j \\in \\mathcal{N}(i)} w_{ij} \\mathbf{x}_j, \\qquad \\sum_j w_{ij} = 1 $$',
  '',
  '- 权重只由距离决定，与光谱无关',
  '- 平坦区域几乎没有损失',
  '- 边界处把两种材料平均成一种不存在的材料',
  '',
  '可以利用的信息是：同一场景里同一种材料在各处的光谱相似。这个相似性才是补空间细节的来源。'
].join('\n')

const SECOND_ANSWER = [
  '初始化决定了迭代落在哪个盆地。随机初始化在低信噪比数据上经常收敛到退化字典，所以我一般用双三次上采样的结果作为 $\\mathbf{X}_0$。',
  '',
  F + 'python',
  'X0 = bicubic_upsample(Y, scale=4)          # spatial only',
  'S0 = unmix(X0, n_endmembers=12)            # spectral dictionary',
  'X, A = coupled_nmf(Y, Z, X0=X0, S0=S0, lam=0.02)',
  F,
  '',
  '两个细节值得注意：字典端元数不要一次给太大，12 个在 Pavia 上已经够用；锚定项的权重 $\\mu$ 与 $\\lambda$ 分开调，前者只影响稳定性，后者影响边缘。'
].join('\n')

/** The long conversation: three rounds, the last answer big enough to scroll. */
function longSession(now) {
  const at = now - 6 * DAY
  const nodes = {
    u1: ask('u1', '高光谱超分为什么不能直接对每个波段做双三次插值？', at),
    a1: answer('a1', {
      content: FIRST_ANSWER,
      reasoning: LONG_REASONING,
      at: at + 40_000,
      usage: { input: 6120, output: 1180, cached: 4096, cacheWrite: 512 }
    }),
    u2: ask('u2', '那耦合 NMF 的初始化有什么讲究？', at + 2 * DAY),
    a2: answer('a2', {
      content: SECOND_ANSWER,
      reasoning: '初始化的问题其实是“目标函数非凸”。先说清楚为什么随机初始化不行，再给两条实践规则。',
      at: at + 2 * DAY + 31_000,
      usage: { input: 7480, output: 760, cached: 5120 }
    }),
    u3: ask('u3', '三条路线各自的代价是什么？如果换一台仪器，你会怎么选？', at + 4 * DAY),
    a3: answer('a3', {
      content: LAST_ANSWER,
      reasoning: LAST_REASONING,
      at: at + 4 * DAY + 58_000,
      usage: { input: 9840, output: 2460, cached: 6144, cacheWrite: 1024 }
    })
  }
  return {
    id: TOUR.session.long,
    title: '为什么不能直接双三次',
    projectId: TOUR.projectId,
    createdAt: at,
    updatedAt: at + 4 * DAY + 58_000,
    nodes,
    threads: {
      'th-main': {
        id: 'th-main',
        parentThreadId: null,
        nodeIds: ['u1', 'a1', 'u2', 'a2', 'u3', 'a3'],
        createdAt: at,
        forkFromNodeId: null
      }
    },
    mainThreadId: 'th-main'
  }
}

/**
 * The two questions at the end of the long thread that carry material: one with
 * passages quoted into it, one with files attached.
 *
 * They are appended to the existing thread rather than given threads of their
 * own: the tour photographs this conversation, and two more rows at its end is
 * the smallest change that puts a quote card and an attachment chip on screen.
 */
function withMaterial(session, attachments, now) {
  const at = now - 5 * 60 * 60 * 1000
  const nodes = {
    ...session.nodes,
    q1: quotedQuestion(at),
    qa1: answer('qa1', {
      content: '第二段是约束：它决定了方法的边界，前一段是现象。',
      at: at + 28_000,
      usage: { input: 4200, output: 120, cached: 2048 }
    }),
    att1: attachedQuestion(at + 60 * 60 * 1000, attachments),
    att2: answer('att2', {
      content: '两份材料的下采样倍数一致，噪声水平不同：一份按 35 dB 加，另一份没有报告。',
      at: at + 60 * 60 * 1000 + 41_000,
      usage: { input: 6900, output: 210, cached: 3072 }
    })
  }
  const main = session.threads[session.mainThreadId]
  return {
    ...session,
    updatedAt: at + 60 * 60 * 1000 + 41_000,
    nodes,
    threads: {
      ...session.threads,
      [main.id]: { ...main, nodeIds: [...main.nodeIds, 'q1', 'qa1', 'att1', 'att2'] }
    }
  }
}

const BRANCH_ANSWER_1 = [
  '不会锁死，但会把可达到的固定点限制在一个集合里。盲设定下监督信号来自估计结果重新退化之后与原观测的差，所以只要退化算子估得准，误差会随迭代下降。',
  '',
  '$$ \\mathcal{L}(\\mathbf{X}) = \\lVert \\mathbf{Y} - \\mathbf{X}\\mathbf{H}\\mathbf{S} \\rVert_F^2 $$',
  '',
  '限制在于：退化算子本身的误差不会被这个损失看见。$\\mathbf{H}$ 估小了，重建光谱会被压平，损失仍然很小。'
].join('\n')

/** The conversation with two levels of branches, seeded the way the app stores them. */
function branchSession(now) {
  const at = now - 2 * DAY
  const nodes = {
    u1: ask('u1', '盲设定下，监督只来自估计结果本身的退化，这样会不会把误差锁死？', at),
    a1: answer('a1', {
      content: BRANCH_ANSWER_1,
      reasoning: '读者担心的是“没有真值，误差会不会自我强化”。要把“损失看不见的误差”和“迭代不收敛”分开说。',
      at: at + 33_000,
      usage: { input: 5240, output: 640, cached: 3072 }
    }),
    u2: ask('u2', '那初始化应该怎么选？', at + 3 * 60 * 60 * 1000),
    a2: answer('a2', {
      content: '初始化用双三次上采样的结果，字典用一次粗解混得到。随机初始化在低信噪比数据上经常落进退化字典，之后怎么迭代都出不来。',
      reasoning: '初始化两条规则，一条针对空间，一条针对光谱。',
      at: at + 3 * 60 * 60 * 1000 + 24_000,
      usage: { input: 6010, output: 320, cached: 3072 }
    }),
    b1u: ask('b1u', '如果把下采样算子也一起估计，会好一点吗？', at + 40 * 60 * 1000),
    b1a: answer('b1a', {
      content: [
        '会好，但要付两样东西。',
        '',
        '一是可辨识性：$\\mathbf{H}$ 与 $\\mathbf{S}$ 同时自由时，解不唯一，必须给其中一个加约束。二是代价：每轮多一次矩阵分解，迭代次数大约翻倍。',
        '',
        '在传感器参数已知的场合，我倾向固定 $\\mathbf{S}$，只让 $\\mathbf{H}$ 有一个小的自由度。'
      ].join('\n'),
      reasoning: '联合估计的收益与代价分别是什么。可辨识性是第一个要说的。',
      at: at + 40 * 60 * 1000 + 35_000,
      usage: { input: 6820, output: 900, cached: 4096, cacheWrite: 256 }
    }),
    b2u: ask('b2u', '估计 H 的时候加什么先验比较稳？', at + 2 * 60 * 60 * 1000),
    b2a: answer('b2a', {
      content: [
        '两个先验够用：',
        '',
        '1. 行和为 1，保证能量守恒',
        '2. 平滑，相邻波段响应接近',
        '',
        '第一条是硬约束，直接投影；第二条用二阶差分，权重不用大。'
      ].join('\n'),
      reasoning: '先验要少而硬，软先验多了调参成本会超过收益。',
      at: at + 2 * 60 * 60 * 1000 + 27_000,
      usage: { input: 7150, output: 410, cached: 4096 }
    })
  }
  return {
    id: TOUR.session.branch,
    title: '盲设定下的监督够不够',
    projectId: TOUR.projectId,
    createdAt: at,
    updatedAt: at + 2 * 60 * 60 * 1000 + 27_000,
    nodes,
    threads: {
      'th-main': {
        id: 'th-main',
        parentThreadId: null,
        nodeIds: ['u1', 'a1', 'u2', 'a2'],
        createdAt: at,
        forkFromNodeId: null
      },
      'th-b1': {
        id: 'th-b1',
        parentThreadId: 'th-main',
        anchor: { kind: 'node', nodeId: 'a1' },
        forkFromNodeId: 'a1',
        nodeIds: ['b1u', 'b1a'],
        createdAt: at + 40 * 60 * 1000
      },
      'th-b2': {
        id: 'th-b2',
        parentThreadId: 'th-b1',
        anchor: { kind: 'node', nodeId: 'b1a' },
        forkFromNodeId: 'b1a',
        nodeIds: ['b2u', 'b2a'],
        createdAt: at + 2 * 60 * 60 * 1000
      }
    },
    mainThreadId: 'th-main'
  }
}

/** The conversation the window opens with: the project one, so its folder is browsable. */
function projectSession(now) {
  const at = now - 40 * 60 * 1000
  return {
    id: TOUR.session.project,
    title: 'HSISR 这周的计划',
    projectId: TOUR.projectId,
    createdAt: at,
    updatedAt: at + 52_000,
    nodes: {
      u1: ask('u1', '这周先把耦合 NMF 的模拟实验跑通，再考虑真实数据。你觉得先做哪一步？', at),
      a1: answer('a1', {
        content: [
          '先把模拟数据上的三件事固定下来，再动真实数据：光谱响应用高斯核、下采样算子用 $4\\times 4$ 均值、噪声按 35 dB 加。',
          '',
          '1. 用 $\\mathbf{X}\\mathbf{H}\\mathbf{S}$ 生成一对模拟立方体，存成 `.mat`',
          '2. 跑一遍耦合 NMF，记录每次迭代的重建误差',
          '3. 在同一份数据上跑双三次与字典基线，比较 PSNR 与 SAM',
          '',
          '第 1 步的输出是后面所有对比的基准，这周只做前两步就够。'
        ].join('\n'),
        reasoning: '读者要的是顺序，不是清单。先给顺序，再给每一步的理由。',
        at: at + 52_000,
        usage: { input: 4120, output: 480, cached: 2048 }
      })
    },
    threads: {
      'th-main': {
        id: 'th-main',
        parentThreadId: null,
        nodeIds: ['u1', 'a1'],
        createdAt: at,
        forkFromNodeId: null
      }
    },
    mainThreadId: 'th-main'
  }
}

/**
 * The review project's own conversation.
 *
 * A project's files open from a conversation of that project (`docs/model.md`
 * 四: the right column is the conversation the file was opened from, and it must
 * belong to the file's project). 综述 keeps the paper and the reading list but
 * had no conversation of its own, so its own folder could not be opened at all:
 * `resolvePlace` could only fall back to another project's conversation, and the
 * tour enumerated `file:reading-list.md` with the fact that stopped it.
 *
 * Two rounds, the way the reader works on a review: the order of the sections,
 * then where the two lines of work belong. Its stamp is older than the blank
 * conversation on purpose — the tour samples the four most recent ordinary
 * conversations (`scripts/debug/tour.mjs` → `tourPlaces`), and this one is here
 * to open a folder, not to take a place in that sample away.
 */
function reviewSession(now) {
  const at = now - 3 * DAY
  const nodes = {
    u1: ask('u1', '综述的骨架我打算按方法排，不按时间排。这样会不会被说不讲脉络？', at),
    a1: answer('a1', {
      content: [
        '按方法排完全可以，前提是每一节都写清它替换掉了上一节的哪个假设。审稿人挑的从来不是没有时间线，而是并列关系没有理由。',
        '',
        '我一般拆成四节：',
        '',
        '1. 端元与字典：先估光谱，再反演丰度',
        '2. 紧耦合分解：字典与丰度放在同一个目标函数里',
        '3. 深度先验：用网络代替显式约束',
        '4. 与其他模态的联合：高光谱配多光谱、配 LiDAR',
        '',
        '四节之间是一条线：约束越来越紧，对训练数据的依赖越来越强。这条线本身就是脉络，比年份更能说明为什么下一节会出现。',
        '',
        '时间只在一处必须出现：第四节之前加一段，说明 2019 年之后深度方法为什么迅速取代了手工先验。那一段按时间写，其余按方法写。'
      ].join('\n'),
      reasoning:
        '读者已经决定了排法，问的其实是这个排法会不会被挑。先肯定可行的部分，再给一条能让并列站得住的线，最后指出唯一必须按时间写的地方。',
      at: at + 47_000,
      usage: { input: 4310, output: 690, cached: 2048 }
    }),
    u2: ask('u2', '那解混和融合这两条线分开写，还是合成一节？', at + 2 * 60 * 60 * 1000),
    a2: answer('a2', {
      content: [
        '合成一节，放在第一节之前当背景。分开写会重复一遍线性混合模型，而两边的进展都建立在它上面。',
        '',
        '那一节只回答一个问题：解混给出的是端元与丰度，融合要的是高分辨率立方体，两者差在哪一步。差在下采样算子上——解混假设像元已经混合完，融合假设还能把混合过程写出来。',
        '',
        '这样后面每一节都可以引用同一段话，不用各自再解释一次，篇幅上也能省掉两页。'
      ].join('\n'),
      reasoning:
        '两条线共用一个模型，分开写就会重复定义。回答要给出合并后那一节写什么，以及为什么合并能省篇幅。',
      at: at + 2 * 60 * 60 * 1000 + 38_000,
      usage: { input: 5620, output: 430, cached: 3072 }
    })
  }
  return {
    id: TOUR.session.review,
    title: '综述先按方法排还是按时间',
    projectId: TOUR.reviewProjectId,
    createdAt: at,
    updatedAt: at + 2 * 60 * 60 * 1000 + 38_000,
    nodes,
    threads: {
      'th-main': {
        id: 'th-main',
        parentThreadId: null,
        nodeIds: ['u1', 'a1', 'u2', 'a2'],
        createdAt: at,
        forkFromNodeId: null
      }
    },
    mainThreadId: 'th-main'
  }
}

/** The blank conversation: a row in the rail and nothing else. */
function emptySession(now) {
  return {
    id: TOUR.session.empty,
    title: '',
    createdAt: now - 2 * DAY,
    updatedAt: now - 2 * DAY,
    nodes: {},
    threads: { 'th-main': { id: 'th-main', parentThreadId: null, nodeIds: [], createdAt: now - 2 * DAY, forkFromNodeId: null } },
    mainThreadId: 'th-main'
  }
}

/**
 * A question the reader asked with a passage quoted into it.
 *
 * The quotes sit in the question, not in the answer: `.msg-quote` is the card
 * under a question, and the × that takes one away is `.quote-remove` — a
 * control that only exists while the message is drawn, which is why the tour
 * had no row that carried it.
 */
function quotedQuestion(at) {
  const doc = { kind: 'file', projectId: TOUR.projectId, path: TOUR.readingFile }
  const quote = (text, end) => ({
    doc,
    locator: {
      kind: 'text',
      start: end - text.length,
      end,
      lineStart: 13,
      lineEnd: 13,
      text,
      before: '',
      after: '',
      // Unchanged means the passage is found by its offsets; a wrong hash only
      // makes the reader's click search for the words instead.
      docHash: ''
    },
    text
  })
  return {
    id: 'q1',
    role: 'user',
    content: '这两段里，哪一句是真正的约束？',
    quotes: [
      quote(
        '空间：低分辨率立方体的每个像元是 $4\\times 4$ 块的平均，边界处已经混合。',
        118
      ),
      quote('代价：换一台仪器时，能重新调参的时间不超过一周。', 300)
    ],
    createdAt: at
  }
}

/**
 * A question the reader sent with files attached.
 *
 * The chip and its × are `.attach-chip` / `.attach-remove`. The bytes have to
 * exist under the app's own content address or the chip reads as missing, so
 * they are written by `writeAttachment` below rather than described here.
 */
function attachedQuestion(at, refs) {
  return {
    id: 'att1',
    role: 'user',
    content: '这两份材料里的实验设置对得上吗？',
    attachments: refs,
    createdAt: at
  }
}

/**
 * A conversation that belongs to a manuscript.
 *
 * `.thread-tree-del` only exists under a branch, so the tree has to hold at
 * least one fork before a delete row is drawn. The manuscript's own
 * conversation is also the only place the rail never lists, and opening the
 * manuscript is what puts it on screen.
 */
function manuscriptSession(now, folder) {
  const at = now - 5 * 60 * 60 * 1000
  const nodes = {
    m1: ask('m1', '方法一节里，两张图之间那段是不是说得太快了？', at),
    m2: answer('m2', {
      content: [
        '确实快了一点。现在只写了“图 1 给出整体流程”，但没有说读者应该在图里看到什么。',
        '',
        '建议补一句：图的左侧两次观测共用一组字典，右侧才是各自独立的丰度图。这样读者看图时知道视线该往哪走。'
      ].join('\n'),
      at: at + 40_000,
      usage: { input: 5120, output: 260, cached: 2048 }
    }),
    b1: ask('b1', '那光谱先验那一段要不要一起改？', at + 2 * 60 * 60 * 1000),
    b2: answer('b2', {
      content: '光谱先验那段有公式撑着，不用动。它现在的问题是符号说明散在正文里，可以留到下一轮。',
      at: at + 2 * 60 * 60 * 1000 + 30_000,
      usage: { input: 5400, output: 180, cached: 2048 }
    })
  }
  return {
    id: TOUR.session.manuscript,
    title: '方法一节的修改',
    projectId: TOUR.projectId,
    manuscript: { projectId: TOUR.projectId, folder },
    createdAt: at,
    updatedAt: at + 2 * 60 * 60 * 1000 + 30_000,
    nodes,
    threads: {
      'th-main': {
        id: 'th-main',
        parentThreadId: null,
        nodeIds: ['m1', 'm2'],
        createdAt: at,
        forkFromNodeId: null
      },
      'th-mb1': {
        id: 'th-mb1',
        parentThreadId: 'th-main',
        anchor: { kind: 'node', nodeId: 'm2' },
        forkFromNodeId: 'm2',
        nodeIds: ['b1', 'b2'],
        createdAt: at + 2 * 60 * 60 * 1000
      }
    },
    mainThreadId: 'th-main'
  }
}

// --- the project's own files ----------------------------------------------

const READING = [
  '# HSISR 阅读路线',
  '',
  '本周要解决的问题只有一个：只有低分辨率高光谱立方体时，怎样把空间分辨率提上去，同时不把光谱曲线抹平。下面按“约束、路线、读法”三段整理。',
  '',
  '## 一、问题的三个约束',
  '',
  '1. 空间：低分辨率立方体的每个像元是 $4\\times 4$ 块的平均，边界处已经混合。',
  '2. 光谱：同一材料在不同位置的光谱接近，这是可以借用的唯一冗余。',
  '3. 代价：换一台仪器时，能重新调参的时间不超过一周。',
  '',
  '观测模型写成',
  '',
  '$$',
  '\\mathbf{Y} = \\mathbf{X}\\mathbf{H}\\mathbf{S} + \\mathbf{N}',
  '$$',
  '',
  '其中 $\\mathbf{H}$ 是传感器响应，$\\mathbf{S}$ 是空间下采样。未知数多于方程，所以必须加先验；先验选得好不好，比优化器用哪个重要得多。',
  '',
  '## 二、几篇论文的关系',
  '',
  '| 论文 | 做法 | 需要训练数据 | 光谱保真 |',
  '| --- | --- | --- | --- |',
  '| Qi 2024 | 耦合非负分解 + 全变差 | 否 | 好 |',
  '| Keshava 2002 | 端元提取 + 丰度反演 | 否 | 一般 |',
  '| Lasserre 2022 | 深度先验 | 是 | 好 |',
  '| Hong 2024 | 光谱基础模型 | 是 | 很好 |',
  '',
  '前三篇是方法，最后一篇是上限。读的时候把“分布外表现”单独记一列，比只看平均值有用。',
  '',
  '## 三、一张结构图',
  '',
  F + 'html',
  '<svg viewBox="0 0 520 190" width="520" role="img" aria-label="两条路线的结构">',
  '  <rect class="t4" x="30" y="60" width="96" height="42" fill="none" stroke="currentColor"/>',
  '  <text x="42" y="86" font-size="13">低分辨率 HSI</text>',
  '  <rect class="t3" x="30" y="126" width="96" height="42" fill="none" stroke="currentColor"/>',
  '  <text x="42" y="152" font-size="13">多光谱图像</text>',
  '  <rect class="t1" x="196" y="92" width="120" height="44" fill="none" stroke="currentColor"/>',
  '  <text x="206" y="119" font-size="13">耦合分解</text>',
  '  <rect class="t2" x="384" y="92" width="104" height="44" fill="none" stroke="currentColor"/>',
  '  <text x="396" y="119" font-size="13">高分辨率 HSI</text>',
  '  <path d="M126 81 L196 106" fill="none" stroke="currentColor" opacity=".55"/>',
  '  <path d="M126 147 L196 122" fill="none" stroke="currentColor" opacity=".55"/>',
  '  <path d="M316 114 L384 114" fill="none" stroke="currentColor" opacity=".55"/>',
  '</svg>',
  F,
  '',
  '图里没有画训练：两条输入线共用一组字典，字典只估计一次。这一点决定了它在新仪器上的启动成本。',
  '',
  '## 四、读的时候要盯住的地方',
  '',
  '> 先看消融，再看主表。主表的增益可能来自任何一个附加项，消融才知道哪一项真的在起作用。',
  '',
  '- 字典端元数怎么选，选大了会发生什么',
  '- 空间先验的权重在三个数据集上差多少',
  '- 最坏情况下的字典退化，作者有没有报告',
  '',
  '## 五、下一步',
  '',
  '把模拟数据的基准脚本写出来，参数固定成上面三个。真实数据等基准跑通之后再接，否则调参时分不清是方法的问题还是数据的问题。',
  '',
  '```python',
  'def simulate(height, width, bands, scale=4, snr=35):',
  '    truth = load_scene(height * scale, width * scale, bands)',
  '    lr = block_mean(truth, scale)',
  '    noisy = add_noise(lr, snr)',
  '    return truth, noisy',
  '```',
  '',
  '脚本放在项目根的 `scripts/` 下，和文稿里的公式保持同一套记号。'
].join('\n')

const NOTES = [
  {
    id: 'note-datasets',
    title: 'HSISR 用的三个数据集',
    text: [
      'Pavia Centre：空间细节多，适合看边缘。',
      '',
      'Indian Pines：农田场景，光谱差异小，SAM 拉开差距的地方。',
      '',
      '合成场景：自己生成，没有训练分布，用来测泛化。'
    ].join('\n'),
    sessionId: TOUR.session.long,
    offset: 26 * 60 * 60 * 1000
  },
  {
    id: 'note-constraints',
    title: '耦合 NMF 的两个约束',
    text: [
      '非负：分量是材料，不是材料之差。',
      '',
      '锚定：把解留在初始化附近，防字典退化。权重不用大，但必须有。'
    ].join('\n'),
    sessionId: TOUR.session.branch,
    offset: 30 * 60 * 60 * 1000
  },
  {
    id: 'note-meeting',
    title: '组会要问的三个问题',
    text: [
      '1. 换传感器时，重调参的时间能不能压到一周？',
      '2. SAM 与 PSNR 冲突时以哪个为准？',
      '3. 深度先验的对比要不要换成分布外的那一版？'
    ].join('\n'),
    offset: 3 * 60 * 60 * 1000
  },
  {
    id: 'note-rank',
    title: '低秩张量的秩怎么选',
    text: '按波段数取 1/8 起步，再看重构误差的拐点。秩选大了会把噪声当结构，选小了边缘明显变软。',
    sessionId: TOUR.session.long,
    offset: 49 * 60 * 60 * 1000
  }
]

/**
 * The two files the attached question carries, written where the app keeps its
 * attachments: `<userData>/attachments/<sha256>.txt`.
 *
 * The id is the content's hash, which is what the app itself writes, so the chip
 * finds its bytes and opens as it would for the reader's own file. They are
 * text, not images: an image chip is a thumbnail with its own open button, and
 * what this fixture is here for is the × next to a name.
 */
async function writeAttachments(userData) {
  const dir = join(userData, 'attachments')
  await mkdir(dir, { recursive: true })
  const refs = []
  for (const [name, text] of [
    ['实验设置.md', '# 实验设置\n\n低分辨率立方体由 4x4 块平均得到，噪声按 35 dB 加。\n'],
    ['补充材料.txt', '补充材料：第二个数据集没有报告噪声水平，只给了 PSNR。\n']
  ]) {
    const bytes = Buffer.from(text, 'utf8')
    const id = createHash('sha256').update(bytes).digest('hex')
    await writeFile(join(dir, `${id}.txt`), bytes)
    refs.push({ id, kind: 'text', name, mime: 'text/markdown', size: bytes.length })
  }
  return refs
}

// --- the seed -------------------------------------------------------------

/**
 * Writes the whole tour library. `empty` writes only what a new profile has:
 * no papers, no manuscripts, one blank conversation.
 */
export async function seedTour({ userData, folder, root, theme = 'light', empty = false, mineru }) {
  const now = Date.now()
  const settings = settingsFor({ baseURL: 'https://api.anthropic.com', providerId: 'anthropic', model: 'claude-sonnet-4-5' })
  settings.providers = [
    {
      id: 'anthropic',
      name: 'Anthropic',
      kind: 'anthropic',
      baseURL: 'https://api.anthropic.com'
    },
    {
      id: 'deepseek',
      name: 'DeepSeek',
      kind: 'openai',
      baseURL: 'https://api.deepseek.com',
      thinking: { format: 'deepseek', levels: ['low', 'high'] }
    }
  ]
  settings.presets = [
    {
      id: 'main',
      name: '主思考',
      providerId: 'anthropic',
      model: 'claude-sonnet-4-5',
      temperature: 0,
      contextLimit: 0,
      thinking: 'high'
    },
    {
      id: 'quick',
      name: '速答',
      providerId: 'deepseek',
      model: 'deepseek-chat',
      temperature: 0.3,
      contextLimit: 64000,
      thinking: ''
    }
  ]
  settings.mainPresetId = 'main'
  settings.branchPresetId = 'quick'
  settings.activeSessionId = empty ? TOUR.session.empty : TOUR.session.project
  settings.preferences = { theme }
  await writeSettings(userData, settings)

  if (empty) {
    const project = await makeProjectFolder('tour-empty')
    await writeProject(userData, [projectRow({ id: TOUR.projectId, name: TOUR.projectName, root: project })])
    await writeSession(userData, emptySession(now))
    return
  }

  // Projects: HSISR holds the manuscripts and the reading file; 综述 holds one
  // paper, a reading list and the conversation that opens its own folder.
  const reviewRoot = join(root, 'review-project')
  await mkdir(reviewRoot, { recursive: true })
  await writeFile(join(reviewRoot, 'reading-list.md'), '# 综述\n\n- [ ] 光谱超分的方法对比\n- [ ] 解混与融合的关系\n')
  await writeProject(userData, [
    projectRow({ id: TOUR.projectId, name: TOUR.projectName, root: folder, createdAt: now - 30 * DAY }),
    projectRow({ id: TOUR.reviewProjectId, name: TOUR.reviewProjectName, root: reviewRoot, createdAt: now - 20 * DAY })
  ])

  // Conversations.
  await writeSession(userData, emptySession(now))
  await writeSession(userData, projectSession(now))
  await writeSession(userData, withMaterial(longSession(now), await writeAttachments(userData), now))
  await writeSession(userData, branchSession(now))
  await writeSession(userData, reviewSession(now))

  // Notes, each in its own file.
  const notesDir = join(userData, 'notes')
  await mkdir(notesDir, { recursive: true })
  for (const note of NOTES) {
    const at = now - note.offset
    await writeFile(
      join(notesDir, `${note.id}.json`),
      JSON.stringify(
        {
          id: note.id,
          title: note.title,
          text: note.text,
          ...(note.sessionId ? { sessionId: note.sessionId } : {}),
          createdAt: at,
          updatedAt: at
        },
        null,
        2
      )
    )
  }

  // Papers: five rows in every state the list draws.
  const pdf = hsisrPdf()
  const papers = [
    {
      id: TOUR.paperId,
      title:
        'Hyperspectral Image Super-Resolution via Coupled Nonnegative Matrix Factorization with Spectral–Spatial Priors',
      authors: ['Yunliang Qi<sup>a,1</sup>, Meng Lou<sup>b,1</sup>, Yimin Liu<sup>a,∗</sup>'],
      year: 2024,
      status: 'ready',
      projectIds: [TOUR.projectId],
      addedAt: now - 2 * 60 * 60 * 1000
    },
    {
      id: 'b2c3d4e5f6071829',
      title: '基于低秩张量分解的高光谱与多光谱图像融合方法',
      authors: ['王立<sup>a</sup>, 陈思远<sup>b</sup>, 李明<sup>a,∗</sup>'],
      year: 2023,
      status: 'ready',
      projectIds: [TOUR.projectId],
      addedAt: now - 9 * 60 * 60 * 1000
    },
    {
      id: 'c3d4e5f60718293a',
      title:
        'Spectral Unmixing of Hyperspectral Imagery: A Review of Endmember Extraction and Abundance Estimation',
      authors: ['Nirmal Keshava<sup>1</sup>', 'John F. Mustard<sup>2</sup>'],
      year: 2002,
      status: 'ready',
      failedUnits: 1,
      projectIds: [TOUR.reviewProjectId],
      addedAt: now - 26 * 60 * 60 * 1000
    },
    {
      id: 'd4e5f60718293a4b',
      title: 'Deep Hyperspectral Prior: Guided Variational Autoencoder for Spectral Reconstruction',
      authors: ['Theo Lasserre<sup>a</sup>, Danfeng Hong<sup>b</sup>'],
      year: 2022,
      status: 'ready',
      pendingUnits: 2,
      projectIds: [TOUR.projectId],
      addedAt: now - 3 * DAY
    },
    {
      id: 'e5f60718293a4b5c',
      title: '',
      fileName: 'TGRS-2024-0817.pdf',
      authors: [],
      year: null,
      status: 'parsing',
      progress: { stage: 'parse', done: 12, total: 48 },
      projectIds: [TOUR.projectId],
      addedAt: now - 45 * 1000
    }
  ]
  for (const paper of papers) await writePaper(userData, paper, pdf)
  await writePaperIndex(userData, papers)
  // The parsing row is real: the pipeline resumes it at launch. The fake MinerU
  // is told to keep its batch running, so the row stays 解析中 instead of
  // finishing with the fixture's own title half a second into the tour.
  mineru?.setPolls(1_000_000)
  // The structured body the reading page is built from, and the figure it names.
  const paperDir = join(userData, 'library', TOUR.paperId)
  await writeFile(join(paperDir, 'paper.json'), JSON.stringify(hsisrDoc(), null, 2))
  await mkdir(join(paperDir, 'mineru', 'images'), { recursive: true })
  await copyFile(FIXTURE_ASSET, join(paperDir, 'mineru', 'images', 'fig1.png'))

  // Manuscripts in the HSISR project.
  const complete = hsisrManuscript()
  const references = hsisrReferences()
  const completeDir = await writeManuscript(folder, TOUR.manuscript, complete, references)
  await copyFile(FIXTURE_ASSET, join(completeDir, 'assets', 'pipeline.png'))
  const shortDir = await writeManuscript(folder, '实验记录', shortManuscript())
  const emptyDir = await writeManuscript(folder, '未命名文稿', emptyManuscript())
  // The complete manuscript's own conversation, with a branch under it. Written
  // after the manuscript, because the folder it is addressed by is the one that
  // writeManuscript just made.
  await writeSession(userData, manuscriptSession(now, TOUR.manuscript))
  // The list's stamp is `document.json`'s modification time; three files written
  // in one second would all say 刚刚 and the column would be a lie about how the
  // reader has been working.
  for (const [dir, age] of [
    [completeDir, 2 * 60 * 60 * 1000],
    [shortDir, 26 * 60 * 60 * 1000],
    [emptyDir, 3 * DAY]
  ]) {
    const when = new Date(now - age)
    await utimes(join(dir, 'document.json'), when, when)
  }

  // Three versions of the complete manuscript, spread over two days so the
  // panel draws two day groups.
  const older = structuredClone(complete)
  older.doc.content = older.doc.content.filter(
    (node) => !(node.type === 'heading' && node.attrs?.id === 'h-4')
  )
  const middle = structuredClone(complete)
  middle.doc.content = middle.doc.content.slice(0, 8)
  await writeSnapshot(completeDir, { document: middle, references }, new Date(now - 26 * 60 * 60 * 1000), 'auto')
  await writeSnapshot(completeDir, { document: older, references }, new Date(now - 5 * 60 * 60 * 1000), 'auto')
  await writeSnapshot(completeDir, { document: complete, references }, new Date(now - 70 * 60 * 1000), 'manual')

  // The project file the file view opens: headings, paragraphs, a formula, a
  // table and a figure, long enough to scroll.
  await writeFile(join(folder, TOUR.readingFile), READING)
  return { papers: papers.map((paper) => paper.id) }
}

/**
 * The tour as a seed (`launchApp({ seed: 'tour' })`, `dbg start --seed tour`).
 *
 * `write` is the function a scenario has always passed as `seed`; `launch` is
 * what the window needs before the app reads anything, so the same library is
 * opened at the same width and theme by the harness and by `pnpm dbg`.
 */
export const tour = {
  name: 'tour',
  launch: { theme: 'light' },
  write: (context) => seedTour(context)
}

/** A blank profile: what a new reader's app has, plus one blank conversation. */
export const empty = {
  name: 'empty',
  launch: { theme: 'light' },
  write: (context) => seedTour({ ...context, empty: true })
}

/**
 * The tour's own content in a 900px window: the narrowest width the app allows,
 * so a layout that only fits at 1280 shows up as what it is.
 */
export const narrow = {
  name: 'narrow',
  launch: { width: 900, height: 800, theme: 'light' },
  write: (context) => seedTour({ ...context, theme: 'light' })
}
