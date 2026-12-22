// Saves a report as a Word file that can be edited before it is sent.
import { strToU8, zipSync } from 'fflate'
import type { ReportDoc } from './farm-data.ts'

const esc = (s: string | number) =>
  String(s)
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
const run = (text: string | number, props = '') => `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
const p = (inner: string, style = '') => `<w:p>${style && `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`}${inner}</w:p>`
const WIDTH = 9638

function table(head: string[], rows: (string | number)[][]) {
  // Wide text gets more room: share the page by the longest entry in each column, within limits.
  const need = head.map((h, i) => Math.min(34, Math.max(7, h.length, ...rows.map((r) => String(r[i] ?? '').length))))
  const all = need.reduce((a, b) => a + b, 0),
    widths = need.map((n) => Math.floor((n / all) * WIDTH))
  const cell = (text: string | number, i: number, top: boolean) =>
    `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${top ? '<w:shd w:val="clear" w:color="auto" w:fill="1D4D39"/>' : ''}</w:tcPr>${p(run(text, top ? '<w:b/><w:color w:val="FFFFFF"/>' : ''), 'Cell')}</w:tc>`
  const row = (cells: (string | number)[], top = false) =>
    `<w:tr><w:trPr><w:cantSplit/>${top ? '<w:tblHeader/>' : ''}</w:trPr>${head.map((_, i) => cell(cells[i] ?? '', i, top)).join('')}</w:tr>`
  return `<w:tbl><w:tblPr><w:tblW w:w="${WIDTH}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="C5D3C8"/>`).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${row(head, true)}${rows.map((r) => row(r)).join('')}</w:tbl>${p('')}`
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const style = (id: string, name: string, para: string, text: string, type = 'paragraph') =>
  `<w:style w:type="${type}" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}<w:pPr>${para}</w:pPr><w:rPr>${text}</w:rPr></w:style>`

export function buildDocx(doc: ReportDoc, notes = ''): Uint8Array {
  const body = [p(run(doc.farm), 'Subtitle'), p(run(doc.title), 'Title')]
  if (notes) body.push(p(run('Directors’ notes'), 'Heading1'), ...notes.split('\n').map((l) => p(run(l))))
  for (const s of doc.sections) {
    body.push(p(run(s.title), 'Heading1'))
    for (const t of s.text ?? []) body.push(p(run(t)))
    if (s.stats) body.push(table(['Measure', 'Value'], s.stats.map((x) => [x.label[0].toUpperCase() + x.label.slice(1), x.value])))
    if (s.table) body.push(table(s.table.head, s.table.rows))
  }
  const files: Record<string, string> = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>`,
    'word/styles.xml': `${XML}<w:styles ${NS}>${[
      style('Normal', 'Normal', '<w:spacing w:after="100"/>', '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/>'),
      style('Title', 'Title', '<w:spacing w:after="200"/>', '<w:b/><w:color w:val="1D4D39"/><w:sz w:val="40"/>'),
      style('Subtitle', 'Subtitle', '<w:spacing w:after="0"/>', '<w:b/><w:color w:val="51645A"/><w:sz w:val="24"/>'),
      style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="0"/>', '<w:b/><w:color w:val="1D4D39"/><w:sz w:val="28"/>'),
      style('Cell', 'Table text', '<w:spacing w:before="30" w:after="30"/>', '<w:sz w:val="18"/>'),
    ].join('')}</w:styles>`,
    'word/footer1.xml': `${XML}<w:ftr ${NS}>${p(`${run(`${doc.farm}, ${doc.title}. Page `, '<w:sz w:val="18"/>')}<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`)}</w:ftr>`,
    'word/document.xml': `${XML}<w:document ${NS}><w:body>${body.join('')}<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))
}
