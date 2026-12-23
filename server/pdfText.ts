import type { OCRWord } from '../shared/types.js';
import { MAX_PDF_PAGES } from '../shared/types.js';

export interface PdfTextPage {
  text: string;
  words: OCRWord[];
}

/** Read actual embedded PDF text on the server; no cloud API or invented text. */
export async function extractPdfText(buffer: Buffer, side: 'front' | 'back', dimensions: {width:number;height:number}[]): Promise<PdfTextPage[]> {
  if (!buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new Error('Invalid PDF signature.');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({data: new Uint8Array(buffer), disableFontFace: true, useSystemFonts: true});
  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PDF_PAGES || pdf.numPages !== dimensions.length) throw new Error('PDF page count does not match the rendered images.');
    const result: PdfTextPage[] = [];
    for (let n=1;n<=pdf.numPages;n++) {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({scale:1});
      const sx = dimensions[n-1].width / viewport.width, sy = dimensions[n-1].height / viewport.height;
      const content = await page.getTextContent();
      const words: OCRWord[] = [];
      const lines: string[] = [];
      let line = '';
      let baseline = NaN, right = NaN;
      const flush = () => { if (line.trim()) lines.push(line.trim()); line=''; baseline=NaN; right=NaN; };
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const t = pdfjs.Util.transform(viewport.transform, item.transform);
        // Ignore vertical/diagonal packaging decoration and out-of-page objects.
        if (Math.abs(t[1]) > Math.abs(t[0])*0.1 || t[0] <= 0) { flush(); continue; }
        const x=t[4], y=t[5], height=Math.hypot(t[2],t[3]) || item.height;
        if (x < -2 || y < -2 || x > viewport.width || y > viewport.height + 2) { flush(); continue; }
        if (line && (Math.abs(baseline-y)>Math.max(2,height*0.35) || x < right-2 || x-right>Math.max(12,height*1.5))) flush();
        if (item.str.trim()) {
          if (line && x-right>height*0.12 && !line.endsWith(' ')) line += ' ';
          line += item.str;
          const left=Math.max(0,x*sx), top=Math.max(0,(y-height)*sy);
          words.push({word_id:`${side}_p${n}_pdf_${words.length+1}`,text:item.str.trim(),confidence:null,x:left,y:top,width:Math.max(0,Math.min(dimensions[n-1].width-left,item.width*sx)),height:Math.max(0,Math.min(dimensions[n-1].height-top,height*sy)),block_num:1,par_num:1,line_num:lines.length+1,image_id:`${side}_p${n}`,page:n});
          baseline=y; right=x+item.width;
        } else if (line) { line+=' '; right=x+item.width; }
        if (item.hasEOL) flush();
      }
      flush();
      result.push({text:lines.join('\n'),words});
      page.cleanup();
    }
    return result;
  } finally { await task.destroy(); }
}
