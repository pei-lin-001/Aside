/**
 * A multi-page PDF, so a walkthrough can check that a paper reopens where it was
 * left and that page navigation exists. Same minimal shape as fixtures.tinyPdf,
 * with the Pages object reserved before its kids.
 */
export function multiPagePdf(pages = ['Page one.', 'Page two.', 'Page three.']) {
  const objects = ['']
  const add = (value) => {
    objects.push(value)
    return objects.length
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects.push('')
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const fontId = 3
  const kids = []
  for (const text of pages) {
    const stream = `BT /F1 12 Tf 72 700 Td (${text}) Tj ET`
    const contentId = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
    const pageId = add('')
    kids.push(pageId)
    objects[pageId - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  let pdf = '%PDF-1.4\n'
  const offsets = []
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
  }
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}
