import assert from 'node:assert/strict'
import test from 'node:test'

import { parseXml } from '../../src/main/writing/import/docx/dom.ts'
import {
  escapeMathText,
  formulaLatex,
  ommlPlainText,
  ommlToLatex
} from '../../src/main/writing/import/docx/omml.ts'

const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

function math(inner) {
  return parseXml(`<m:oMath xmlns:m="${M}" xmlns:w="${W}">${inner}</m:oMath>`, 'test').documentElement
}

function run(text, rPr = '') {
  return `<m:r>${rPr}<m:t xml:space="preserve">${text}</m:t></m:r>`
}

const e = (inner) => `<m:e>${inner}</m:e>`
const tex = (inner) => ommlToLatex(math(inner))

test('plain runs: letters stay, symbols become LaTeX commands', () => {
  assert.equal(tex(run('απ≤∞→')), '\\alpha \\pi \\le \\infty \\to')
  assert.equal(tex(run('Γx')), '\\Gamma x')
  assert.equal(tex(run('a{b}#')), 'a\\{b\\}\\#')
})

test('function application U+2061 turns an upright name back into its command', () => {
  // `\\log` reaches Word as the letters "log" plus an invisible U+2061.
  assert.equal(tex(run('log\u2061')), '\\log')
  assert.equal(tex(run('xlog\u2061')), 'xlog')
  // An unknown name keeps its letters and drops only the marker.
  assert.equal(tex(run('foo\u2061')), 'foo')
})

test('m:f is a fraction', () => {
  assert.equal(tex(`<m:f><m:num>${run('a')}</m:num><m:den>${run('b')}</m:den></m:f>`), '\\frac{a}{b}')
})

test('m:sSup, m:sSub, m:sSubSup and m:sPre', () => {
  assert.equal(tex(`<m:sSup>${e(run('x'))}<m:sup>${run('2')}</m:sup></m:sSup>`), 'x^2')
  assert.equal(tex(`<m:sSub>${e(run('x'))}<m:sub>${run('i')}</m:sub></m:sSub>`), 'x_i')
  assert.equal(
    tex(`<m:sSubSup>${e(run('x'))}<m:sub>${run('i')}</m:sub><m:sup>${run('2')}</m:sup></m:sSubSup>`),
    'x_i^2'
  )
  assert.equal(
    tex(`<m:sPre>${e(run('X'))}<m:sub>${run('a')}</m:sub><m:sup>${run('b')}</m:sup></m:sPre>`),
    '{}^{b}_{a}X'
  )
})

test('m:rad is a square root, with an optional degree', () => {
  assert.equal(tex(`<m:rad>${e(run('x'))}</m:rad>`), '\\sqrt{x}')
  assert.equal(tex(`<m:rad><m:deg>${run('3')}</m:deg>${e(run('x'))}</m:rad>`), '\\sqrt[3]{x}')
  // `degHide` wins over a degree that is still present in the tree.
  assert.equal(
    tex(`<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg>${run('3')}</m:deg>${e(run('x'))}</m:rad>`),
    '\\sqrt{x}'
  )
})

test('m:nary is a big operator with its limits', () => {
  assert.equal(
    tex(
      `<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${run('i')}</m:sub><m:sup>${run('n')}</m:sup>${e(run('x'))}</m:nary>`
    ),
    '\\sum_{i}^{n} x'
  )
  assert.equal(tex(`<m:nary>${e(run('x'))}</m:nary>`), '\\sum x')
})

test('m:d is a delimiter pair, including multiple parts', () => {
  assert.equal(tex(`<m:d>${e(run('a'))}</m:d>`), '\\left(a\\right)')
  assert.equal(
    tex(
      `<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr>${e(run('a'))}</m:d>`
    ),
    '\\left[a\\right]'
  )
  assert.equal(
    tex(`<m:d><m:dPr><m:sepChr m:val="|"/></m:dPr>${e(run('a'))}${e(run('b'))}</m:d>`),
    '\\left(a\\middle|b\\right)'
  )
})

test('m:func is a function application', () => {
  assert.equal(tex(`<m:func><m:fName>${run('sin')}</m:fName>${e(run('x'))}</m:func>`), '\\sin x')
  // A name the converter does not know stays readable as an operator.
  assert.equal(
    tex(`<m:func><m:fName>${run('rank')}</m:fName>${e(run('x'))}</m:func>`),
    '\\operatorname{rank} x'
  )
})

test('m:m is a matrix, and parentheses around one become an environment', () => {
  const matrix = `<m:m><m:mr>${e(run('a'))}${e(run('b'))}</m:mr><m:mr>${e(run('c'))}${e(run('d'))}</m:mr></m:m>`
  assert.equal(tex(matrix), 'a & b \\\\ c & d')
  assert.equal(tex(`${run('(')}${matrix}${run(')')}`), '\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}')
})

test('m:acc is an accent', () => {
  assert.equal(tex(`<m:acc>${e(run('x'))}</m:acc>`), '\\hat{x}')
  assert.equal(
    tex(`<m:acc><m:accPr><m:chr m:val="̄"/></m:accPr>${e(run('x'))}</m:acc>`),
    '\\bar{x}'
  )
})

test('m:bar is an overline or an underline', () => {
  assert.equal(tex(`<m:bar>${e(run('x'))}</m:bar>`), '\\overline{x}')
  assert.equal(
    tex(`<m:bar><m:barPr><m:pos m:val="bottom"/></m:barPr>${e(run('x'))}</m:bar>`),
    '\\underline{x}'
  )
})

test('m:groupChr is an under- or over-brace', () => {
  assert.equal(
    tex(`<m:groupChr><m:groupChrPr><m:chr m:val="⏟"/><m:pos m:val="bottom"/></m:groupChrPr>${e(run('x'))}</m:groupChr>`),
    '\\underbrace{x}'
  )
})

test('m:limLow and m:limUpp attach a limit', () => {
  assert.equal(
    tex(`<m:limLow>${e(run('lim'))}<m:lim>${run('x→0')}</m:lim></m:limLow>`),
    '\\lim_{x\\to 0}'
  )
  assert.equal(tex(`<m:limUpp>${e(run('x'))}<m:lim>${run('2')}</m:lim></m:limUpp>`), '\\overset{2}{x}')
})

test('m:eqArr is an aligned block', () => {
  assert.equal(tex(`<m:eqArr>${e(run('a'))}${e(run('b'))}</m:eqArr>`), '\\begin{aligned}a \\\\ b\\end{aligned}')
})

test('run properties: normal, bold and italic text', () => {
  assert.equal(tex(run('d', '<m:rPr><m:nor/></m:rPr>')), '\\mathrm{d}')
  assert.equal(tex(run('x', '<m:rPr><m:sty m:val="b"/></m:rPr>')), '\\mathbf{x}')
  assert.equal(tex(run('x', '<m:rPr><m:sty m:val="i"/></m:rPr>')), '\\mathit{x}')
})

test('unknown elements keep their contents instead of dropping the formula', () => {
  assert.equal(tex(`<m:foo>${run('abc')}</m:foo>`), 'abc')
  assert.equal(tex(`<m:box>${run('x')}</m:box>`), 'x')
  assert.equal(tex(`<m:borderBox>${run('x')}</m:borderBox>`), 'x')
})

test('an empty equation fails over to its plain text and says so', () => {
  assert.deepEqual(formulaLatex(math('')), { latex: '', failed: true })
  assert.deepEqual(formulaLatex(math(run('E=mc²'))), { latex: 'E=mc²', failed: false })
})

test('plain text and escaping used by the fallback', () => {
  assert.equal(ommlPlainText(math(run('log\u2061x'))), 'logx')
  assert.equal(escapeMathText('a_b^c~d'), 'a\\_b\\hat{}c\\sim d')
})
