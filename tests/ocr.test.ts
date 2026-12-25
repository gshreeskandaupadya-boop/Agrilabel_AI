import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sharp from 'sharp';
import { ProductCategory } from '../shared/types.js';
import { getOcrDiagnostics, scanOcr, shutdownOcrWorkers } from '../server/ocr.js';

test.after(async () => {
  await shutdownOcrWorkers();
});
import { reportFromOcr } from '../server/pipeline.js';

const category = ProductCategory.FERTILIZER;
function fixture(filename: string, rotationDeg = 0) {
  return { pages: [{ buffer: fs.readFileSync(filename), filename, page: 1 }], rotationDeg };
}
test('bundled language data is available', () => {
  assert.ok(getOcrDiagnostics().installed_languages.includes('eng'));
});
test('OCR and report succeed on bundled clean fixture', async () => {
  const { ocrResult } = await scanOcr(fixture('public/assets/fixtures/synthetic_clean.png'), null, category, ['eng']);
  assert.equal(ocrResult.status, 'OCR_COMPLETE');
  assert.match(ocrResult.sources[0].raw_text, /TEST SAMPLE/i);
  assert.ok(reportFromOcr(ocrResult).report);
});
test('white-background label is not incorrectly rejected', async () => {
  const { ocrResult } = await scanOcr(fixture('public/assets/demo/synthetic_label.png'), null, category, ['eng']);
  assert.equal(ocrResult.status, 'OCR_COMPLETE');
  assert.equal(ocrResult.sources[0].quality.is_too_bright, false);
  assert.match(ocrResult.sources[0].raw_text, /Educational Sample/i);
  assert.ok(reportFromOcr(ocrResult).report);
});
test('blurred and blank images do not generate safety reports', async () => {
  const blurred = await scanOcr(fixture('public/assets/fixtures/synthetic_blurred.png'), null, category, ['eng']);
  assert.throws(() => reportFromOcr(blurred.ocrResult));
  const buffer = await sharp({create:{width:1000,height:600,channels:3,background:'#fff'}}).png().toBuffer();
  const blank = await scanOcr({pages:[{buffer,filename:'blank.png',page:1}],rotationDeg:0}, null, category, ['eng']);
  assert.equal(blank.ocrResult.status, 'REUPLOAD_REQUIRED');
  assert.throws(() => reportFromOcr(blank.ocrResult));
});
test('invalid language is rejected without attempting a download', async () => {
  await assert.rejects(scanOcr(fixture('public/assets/fixtures/synthetic_clean.png'), null, category, ['invalid']), /language pack not installed/i);
});
test('front/back conflicting values remain flagged', async () => {
  const { ocrResult } = await scanOcr(fixture('public/assets/fixtures/synthetic_conflict_front.png'), fixture('public/assets/fixtures/synthetic_conflict_back.png'), ProductCategory.PESTICIDE, ['eng']);
  assert.equal(ocrResult.status, 'OCR_COMPLETE');
  assert.ok(reportFromOcr(ocrResult).report.conflicts_detected > 0);
});
test('manual rotation changes image dimensions', async () => {
  const { ocrResult } = await scanOcr(fixture('public/assets/fixtures/synthetic_clean.png', 90), null, category, ['eng']);
  assert.equal(ocrResult.sources[0].original_width, 600);
  assert.equal(ocrResult.sources[0].original_height, 1000);
});
test('a third page cannot silently clear an existing conflict', async () => {
  const front = fixture('public/assets/fixtures/synthetic_conflict_front.png');
  const back = fixture('public/assets/fixtures/synthetic_conflict_back.png');
  back.pages.push({...front.pages[0], page:2});
  const {ocrResult} = await scanOcr(front, back, ProductCategory.PESTICIDE, ['eng']);
  assert.equal(reportFromOcr(ocrResult).report.fields.waiting_period.status, 'CONFLICT');
});

test('garbled first-aid OCR is not accepted for either product category', async () => {
  const {buildReport}=await import('../server/pipeline.js');
  for(const category of [ProductCategory.PESTICIDE,ProductCategory.FERTILIZER]) {
    const report=buildReport([{source_id:'front_p1',page:1,text:"Product Name: Example\nFIRST AID: A ['Y",words:[]}],category);
    assert.equal(report.fields.first_aid.status,'UNREADABLE');
    assert.equal(report.fields.first_aid.value,null);
  }
});

test('actual Yara PDF preserves the entire printed first-aid section', async () => {
  const input=fixture('tests/fixtures/yarabela-can-27-render.png');
  const {ocrResult}=await scanOcr({...input,originalPdf:fs.readFileSync('tests/fixtures/yarabela-can-27-bag-label.pdf')},null,ProductCategory.FERTILIZER,['eng']);
  assert.equal(ocrResult.status,'OCR_COMPLETE');
  assert.ok(ocrResult.sources[0].embedded_pdf_text?.includes('FIRST AID:'));
  const report=reportFromOcr(ocrResult).report;
  const aid=report.fields.first_aid;
  assert.equal(aid.status,'READ_OK');
  assert.ok(aid.value?.includes('Eye Contact:'));
  assert.ok(aid.value?.includes('Inhalation:'));
  assert.ok(aid.value?.includes('Skin contact:'));
  assert.ok(aid.value?.includes('Ingestion:'));
  assert.ok(aid.validation_notes.includes('Source: embedded PDF text (not OCR).'));
  assert.equal(aid.ocr_confidence,null);
  assert.ok(aid.bounding_boxes.length>0);
  assert.notEqual(report.fields.storage_instruction.status,'READ_OK');
  assert.notEqual(report.fields.dose_instruction.status,'READ_OK');
  assert.equal(report.fields.composition.status,'READ_OK');
  assert.equal(report.fields.npk_grade.value,'27-0-0');
  assert.equal(report.fields.npk_grade.status,'READ_OK');
  assert.ok((report.fields.npk_grade.ocr_confidence??0)>=80);
  assert.equal(report.fields.product_identifier.value,'CAN-27');
  assert.equal(report.fields.guarantor.value,'Yara North America, Inc.');
});

test('report presentation groups first-aid text without changing the printed wording', async()=>{
  const {firstAidSections,compositionLines,friendlyStatus}=await import('../src/utils/resultPresentation.js');
  const sections=firstAidSections('FIRST AID:\nEye Contact: Printed eye text.\nSkin contact: Printed skin text.\nSecond sentence.');
  assert.equal(sections.length,2);
  assert.equal(sections[0].text,'Printed eye text.');
  assert.equal(sections[1].text,'Printed skin text. Second sentence.');
  assert.equal(friendlyStatus('UNREADABLE' as import('../shared/types.js').FieldStatus),'Could not read');
  assert.equal(compositionLines('Guaranteed Analysis\nTotal Nitrogen (N).......coeeemmuerienennne 27%')[0],'Total Nitrogen (N) — 27%');
});
test('different standalone fertilizer grades remain ambiguous instead of picking one', async()=>{
  const {buildReport}=await import('../server/pipeline.js');
  const report=buildReport([{source_id:'front_p1',page:1,text:'Product Name: Sample\n19-19-19\n27-0-0',words:[]}],ProductCategory.FERTILIZER);
  assert.equal(report.fields.npk_grade.status,'AMBIGUOUS');
});

test('Safe K two-page PDF: separate label sections, full crop rows and label Q&A',async()=>{
  const {cropRows}=await import('../shared/cropRows.js');
  const {answerLabelQuestion}=await import('../server/qa.js');
  const {ocrResult}=await scanOcr({rotationDeg:0,originalPdf:fs.readFileSync('tests/fixtures/yaravita-safe-k.pdf'),pages:[1,2].map(page=>({...fixture('tests/fixtures/yaravita-safe-k-page'+page+'.png').pages[0],page}))},null,ProductCategory.PESTICIDE,['eng']);
  const report=reportFromOcr(ocrResult).report;
  assert.equal(report.product_category,ProductCategory.FERTILIZER);
  assert.equal(report.fields.product_name.value,'YaraVita Safe K');
  for(const key of ['product_name','product_type','composition','manufacturer','dose_instruction','application_method','tank_mixing','precautions','protective_equipment','storage_instruction','disposal_instruction']) assert.equal(report.fields[key].status,'READ_OK',key);
  const dose=report.fields.dose_instruction.value!;
  assert.equal(cropRows(dose).length,8);
  assert.ok(cropRows(dose).find(r=>r.crop==='Maize')?.instructions.includes('200 l/ha'));
  assert.doesNotMatch(dose,/DIRECTIONS FOR USE|PRECAUTIONS|STORAGE/);
  assert.equal(report.fields.first_aid.status,'NOT_DETECTED');
  assert.equal(report.fields.npk_grade.status,'NOT_DETECTED');
  assert.equal(answerLabelQuestion('how to use this',report).matched_field,'application_method');
  assert.equal(answerLabelQuestion('What nutrients are listed?',report).matched_field,'composition');
  assert.equal(answerLabelQuestion('What does the label say about mixing?',report).matched_field,'tank_mixing');
  assert.match(answerLabelQuestion('dose for maize',report).answer,/Maize:/);
  assert.doesNotMatch(answerLabelQuestion('dose for maize',report).answer,/Apple:/);
  assert.equal(answerLabelQuestion('calculate dose for 2 acres',report).refused,true);
});

/** Minimal one-page PDF wrapping a JPEG image (no embedded text layer). */
async function pdfWithJpegImage(jpeg: Buffer, width: number, height: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (b: string | Buffer) => {
    const buf = Buffer.isBuffer(b) ? b : Buffer.from(b);
    chunks.push(buf);
    pos += buf.length;
  };
  push('%PDF-1.4\n');
  const content = `q ${width} 0 0 ${height} 0 0 cm /Im1 Do Q`;
  const objs: Array<string | null> = [
    `<< /Type /Catalog /Pages 2 0 R >>`,
    `<< /Type /Pages /Kids [3 0 R] /Count 1 >>`,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    null,
  ];
  const imageHeader = `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`;
  for (let i = 0; i < objs.length; i++) {
    offsets[i] = pos;
    push(`${i + 1} 0 obj\n`);
    if (i === 4) {
      push(imageHeader);
      push(jpeg);
      push('\nendstream');
    } else {
      push(objs[i] as string);
    }
    push('\nendobj\n');
  }
  const xrefPos = pos;
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) xref += `${String(o).padStart(10, '0')} 00000 n \n`;
  push(xref + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

async function blankPng(): Promise<Buffer> {
  return sharp({
    create: { width: 800, height: 1000, channels: 3, background: '#ffffff' },
  })
    .png()
    .toBuffer();
}

test('PDF with blank browser-rendered pages but image-only PDF still reads via server render', async () => {
  const meta = await sharp('tests/fixtures/yaravita-safe-k-page1.png').metadata();
  const jpeg = await sharp('tests/fixtures/yaravita-safe-k-page1.png').jpeg({ quality: 90 }).toBuffer();
  const imageOnlyPdf = await pdfWithJpegImage(jpeg, meta.width!, meta.height!);
  const blank = await blankPng();
  const { ocrResult } = await scanOcr(
    {
      pages: [{ buffer: blank, filename: 'blank_p1.png', page: 1 }],
      rotationDeg: 0,
      originalPdf: imageOnlyPdf,
    },
    null,
    ProductCategory.FERTILIZER,
    ['eng']
  );
  assert.equal(ocrResult.status, 'OCR_COMPLETE');
  assert.ok(ocrResult.sources[0].raw_text.trim().length > 0, 'server-rendered page must OCR');
  assert.equal(ocrResult.sources[0].embedded_pdf_text, undefined, 'image-only PDF has no text layer');
  const report = reportFromOcr(ocrResult).report;
  const readOk = Object.values(report.fields).filter((f) => f.status === 'READ_OK').length;
  assert.ok(readOk > 0, 'report must contain fields read from the PDF');
});

test('born-digital PDF with blank browser-rendered pages still reads label fields', async () => {
  const blank = await blankPng();
  const { ocrResult } = await scanOcr(
    {
      pages: [1, 2].map((page) => ({ buffer: blank, filename: `blank_p${page}.png`, page })),
      rotationDeg: 0,
      originalPdf: fs.readFileSync('tests/fixtures/yaravita-safe-k.pdf'),
    },
    null,
    ProductCategory.FERTILIZER,
    ['eng']
  );
  const report = reportFromOcr(ocrResult).report;
  const readOk = Object.values(report.fields).filter((f) => f.status === 'READ_OK').length;
  assert.ok(readOk > 0, 'fields must be read despite blank client pages');
});

test('YaraVita Safe K: net weight, pack size and computed locations come from printed text positions', async () => {
  const input = {
    pages: [
      { buffer: fs.readFileSync('tests/fixtures/yaravita-safe-k-page1.png'), filename: 'yaravita-safe-k-page1.png', page: 1 },
      { buffer: fs.readFileSync('tests/fixtures/yaravita-safe-k-page2.png'), filename: 'yaravita-safe-k-page2.png', page: 2 },
    ],
    rotationDeg: 0,
    originalPdf: fs.readFileSync('tests/fixtures/yaravita-safe-k.pdf'),
  };
  const { ocrResult } = await scanOcr(input as never, null, ProductCategory.FERTILIZER, ['eng']);
  assert.equal(ocrResult.status, 'OCR_COMPLETE');
  const report = reportFromOcr(ocrResult).report;

  // Net weight printed under its own heading at the foot of page 1.
  assert.equal(report.fields.net_weight.status, 'READ_OK');
  assert.equal(report.fields.net_weight.value, '7.28kg');
  assert.equal(report.fields.net_weight.location?.page, 1);
  assert.equal(report.fields.net_weight.location?.heading, 'Net weight');

  // Standalone pack amount printed directly above the net-weight heading.
  assert.equal(report.fields.pack_size.status, 'READ_OK');
  assert.equal(report.fields.pack_size.value, '5 litres');
  assert.equal(report.fields.pack_size.location?.page, 1);

  // Dose location is computed from the printed heading above the dose rows.
  assert.equal(report.fields.dose_instruction.status, 'READ_OK');
  assert.equal(report.fields.dose_instruction.location?.page, 2);
  assert.ok((report.fields.dose_instruction.location?.heading ?? '').includes('DOSE RATES'));
});
