import { BoundingBox, ExtractedField, OCRWord } from '../shared/types.js';

export interface EvidenceMatch {
  bounding_boxes: BoundingBox[];
  word_ids: string[];
  mean_confidence: number | null;
  confident: boolean;
  note: string | null;
}

function tokenizeForAlignment(text: string): string[] {
  const cleaned = text.toLowerCase().replace(/[^\p{L}\p{N}%./\-]+/gu, ' ');
  return cleaned
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function wordsToLineBoxes(
  matchedWords: OCRWord[],
  imageId: string,
  page: number
): BoundingBox[] {
  const grouped = new Map<string, OCRWord[]>();
  for (const w of matchedWords) {
    const key = `${w.block_num}:${w.par_num}:${w.line_num}`;
    const arr = grouped.get(key) ?? [];
    arr.push(w);
    grouped.set(key, arr);
  }

  const boxes: BoundingBox[] = [];
  for (const wordsInLine of grouped.values()) {
    const xMin = Math.min(...wordsInLine.map((w) => w.x));
    const yMin = Math.min(...wordsInLine.map((w) => w.y));
    const xMax = Math.max(...wordsInLine.map((w) => w.x + w.width));
    const yMax = Math.max(...wordsInLine.map((w) => w.y + w.height));
    boxes.push({
      x: Math.max(0, xMin),
      y: Math.max(0, yMin),
      width: Math.max(0, xMax - xMin),
      height: Math.max(0, yMax - yMin),
      image_id: imageId,
      page,
      word_ids: wordsInLine.map((w) => w.word_id),
    });
  }
  return boxes;
}

export function associateQuotationToBoxes(
  quotation: string | null | undefined,
  ocrWords: readonly OCRWord[],
  imageId: string | null | undefined,
  page: number | null | undefined,
  minMatchRatio = 1.0
): EvidenceMatch {
  if (!quotation || !ocrWords.length || !imageId) {
    return {
      bounding_boxes: [],
      word_ids: [],
      mean_confidence: null,
      confident: false,
      note: 'No OCR word coordinates available to highlight this quotation.',
    };
  }

  const pageNum = page ?? 1;
  const scopedWords = ocrWords.filter(
    (w) => w.image_id === imageId && w.page === pageNum
  );
  if (!scopedWords.length) {
    return {
      bounding_boxes: [],
      word_ids: [],
      mean_confidence: null,
      confident: false,
      note: 'No OCR words recorded for this source image/page.',
    };
  }

  const quoteTokens = tokenizeForAlignment(quotation);
  if (!quoteTokens.length) {
    return {
      bounding_boxes: [],
      word_ids: [],
      mean_confidence: null,
      confident: false,
      note: 'Quotation contained no matchable tokens for box alignment.',
    };
  }

  const wordTokenPairs: Array<[string, number]> = [];
  scopedWords.forEach((word, idx) => {
    for (const st of tokenizeForAlignment(word.text)) {
      wordTokenPairs.push([st, idx]);
    }
  });

  if (!wordTokenPairs.length) {
    return {
      bounding_boxes: [],
      word_ids: [],
      mean_confidence: null,
      confident: false,
      note: 'OCR tokens could not be aligned to quotation.',
    };
  }

  const streamTokens = wordTokenPairs.map((pair) => pair[0]);
  const qLen = quoteTokens.length;
  let bestMatchedIndices: number[] = [];
  let bestScore = 0;

  for (let start = 0; start <= streamTokens.length - qLen; start++) {
    let matchesAll = true;
    for (let offset = 0; offset < qLen; offset++) {
      if (streamTokens[start + offset] !== quoteTokens[offset]) {
        matchesAll = false;
        break;
      }
    }
    if (matchesAll) {
      const seen = new Set<number>();
      const indices: number[] = [];
      for (const [, idx] of wordTokenPairs.slice(start, start + qLen)) {
        if (!seen.has(idx)) {
          seen.add(idx);
          indices.push(idx);
        }
      }
      const confidence=(ids:number[])=>ids.reduce((sum,i)=>sum+(scopedWords[i].confidence??0),0)/Math.max(1,ids.length);
      if(bestScore<1 || confidence(indices)>confidence(bestMatchedIndices)) bestMatchedIndices=indices;
      bestScore = 1.0;
    }
  }

  if (bestScore < minMatchRatio || !bestMatchedIndices.length) {
    return {
      bounding_boxes: [],
      word_ids: [],
      mean_confidence: null,
      confident: false,
      note: 'Quotation could not be aligned confidently to OCR word boxes; showing quotation without image highlight.',
    };
  }

  const matchedWords = bestMatchedIndices.map((i) => scopedWords[i]);
  const boxes = wordsToLineBoxes(matchedWords, imageId, pageNum);
  const confs = matchedWords
    .map((w) => w.confidence)
    .filter((c): c is number => c !== null && c >= 0);
  const meanConf = confs.length
    ? Math.round((confs.reduce((a, b) => a + b, 0) / confs.length) * 100) / 100
    : null;

  return {
    bounding_boxes: boxes,
    word_ids: matchedWords.map((w) => w.word_id),
    mean_confidence: meanConf,
    confident: true,
    note: null,
  };
}

export function associateEvidenceForFields(
  fields: Record<string, ExtractedField>,
  ocrWords: readonly OCRWord[]
): Record<string, ExtractedField> {
  const updated: Record<string, ExtractedField> = {};
  for (const [name, fieldObj] of Object.entries(fields)) {
    if (!fieldObj.source_quotation || !fieldObj.source_image_id) {
      updated[name] = fieldObj;
      continue;
    }
    const match = associateQuotationToBoxes(
      fieldObj.source_quotation,
      ocrWords,
      fieldObj.source_image_id,
      fieldObj.source_page
    );
    const notes = [...fieldObj.validation_notes];
    if (match.note && !notes.includes(match.note)) {
      notes.push(match.note);
    }
    updated[name] = {
      ...fieldObj,
      bounding_boxes: match.bounding_boxes,
      ocr_word_ids: match.word_ids,
      ocr_confidence:
        match.mean_confidence !== null ? match.mean_confidence : fieldObj.ocr_confidence,
      validation_notes: notes,
    };
  }
  return updated;
}
