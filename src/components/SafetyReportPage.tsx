import { cropRows } from '../../shared/cropRows';
import React, { useState } from 'react';
import { DisplayLanguage, FieldStatus, LabelScanResult, ProductCategory, VERBATIM_DOSE_WARNING, MIXING_DISCLAIMER } from '../../shared/types';
import { FieldCardData, buildFieldCardData, exportCsvString, exportJsonString, exportPdfBlob, exportPrintableHtmlString, exportTextSummaryString, triggerDownload } from '../utils/exportReports';
import { TtsDiagnostics, buildFullReportSpeechText, buildSafetyWarningsSpeechText, speakOfflineText, stopOfflineSpeech } from '../utils/tts';
import { friendlyStatus, statusHelp, firstAidSections, compositionLines } from '../utils/resultPresentation';
import { EvidenceCanvas } from './EvidenceCanvas';

interface SafetyReportPageProps {
  scan: LabelScanResult | null;
  scanSource: string | null;
  languageCode: DisplayLanguage;
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>;
  ttsDiag: TtsDiagnostics;
  onGoScan: () => void;
  onRunDemo: () => void;
  onGoQa: () => void;
  onSaveHistory: (scan: LabelScanResult) => Promise<void>;
}

const PRODUCT_FIELDS=['product_name','product_identifier','product_type','npk_grade','active_ingredient','composition','concentration','manufacturer','guarantor','expiry_date'];
const SAFETY_FIELDS=['first_aid','toxicity_warning','protective_equipment','precautions','do_not_mix','tank_mixing','storage_instruction','disposal_instruction'];
const USAGE_FIELDS=['dose_instruction','crops_printed','waiting_period','application_method'];

export const SafetyReportPage: React.FC<SafetyReportPageProps> = ({scan,scanSource,languageCode,thumbnails,ttsDiag,onGoScan,onRunDemo,onGoQa,onSaveHistory})=>{
  const [showMissing,setShowMissing]=useState(false);
  const [saveMessage,setSaveMessage]=useState('');
  const [saving,setSaving]=useState(false);
  const [crop,setCrop]=useState('');
  const [audio,setAudio]=useState('');
  if(!scan) return <div className="report-empty"><h2>No label scanned yet</h2><p>Upload a label to see its product information and printed safety instructions.</p><div className="report-actions"><button className="btn btn-primary" onClick={onGoScan}>Scan a label</button><button className="btn btn-secondary" onClick={onRunDemo}>Try sample</button></div></div>;

  const synthetic=scan.scan_id.startsWith('synthetic-');
  const fertilizer=scan.product_category===ProductCategory.FERTILIZER;
  const productFields=PRODUCT_FIELDS.filter(k=>k!=='npk_grade'||fertilizer).filter(k=>!fertilizer||k!=='active_ingredient').filter(k=>!['product_identifier','guarantor','concentration','npk_grade','expiry_date'].includes(k)||scan.fields[k]?.status!==FieldStatus.NOT_DETECTED&&Boolean(scan.fields[k]));
  const usageFields=USAGE_FIELDS.filter(k=>k!=='waiting_period'||!fertilizer).filter(k=>k!=='crops_printed'||!cropRows(scan.fields.dose_instruction?.value??'').length);
  const safetyFields=SAFETY_FIELDS.filter(k=>!fertilizer||k!=='do_not_mix').filter(k=>k!=='tank_mixing'||Boolean(scan.fields[k]));
  const cards=[...new Set([...productFields,...safetyFields,...usageFields,...Object.keys(scan.fields).filter(k=>scan.fields[k].status===FieldStatus.CONFLICT)])].map(k=>buildFieldCardData(scan,k,languageCode));
  const lookup=(key:string)=>cards.find(c=>c.field_name===key);
  const found=(c:FieldCardData|undefined)=>Boolean(c?.status===FieldStatus.READ_OK&&c.value);
  const visible=cards.filter(c=>found(c));
  const needs=cards.filter(c=>[FieldStatus.UNREADABLE,FieldStatus.AMBIGUOUS,FieldStatus.CONFLICT].includes(c.status));
  const missing=cards.filter(c=>c.status===FieldStatus.NOT_DETECTED);
  const title=found(lookup('product_name'))?lookup('product_name')!.value:found(lookup('product_identifier'))?lookup('product_identifier')!.value:fertilizer?'Fertilizer label':'Pesticide label';
  const thumbKey=scan.source_images[0]?.image_id;
  const thumb=thumbKey?thumbnails[thumbKey]:undefined;
  const grade=found(lookup('npk_grade'))?lookup('npk_grade')!.value:null;
  const guarantor=found(lookup('guarantor'))?lookup('guarantor')!.value:null;
  const manufacturer=found(lookup('manufacturer'))?lookup('manufacturer')!.value:null;
  const voices=ttsDiag.voices_by_language[languageCode]??[];
  const categoryWarning=scan.warnings.find(w=>w.includes('Pesticide is selected')||w.includes('Category corrected'));
  const save=async()=>{setSaving(true);setSaveMessage('');try{await onSaveHistory(scan);setSaveMessage('Saved to scan history on this computer.');}catch{setSaveMessage('Could not save. Please try again.');}finally{setSaving(false);}};
  function evidence(card:FieldCardData){
    const ids=Array.from(new Set(card.bounding_boxes.map(b=>b.image_id)));
    const pdf=card.validation_notes.includes('Source: embedded PDF text (not OCR).');
    return <details className="report-evidence">
      <summary>View original text &amp; evidence</summary>
      <div className="report-evidence-body">
        <p className="caption">{pdf?'Source: selectable text from original PDF':card.source_ref}{card.ocr_confidence!==null?` · OCR word confidence ${card.ocr_confidence.toFixed(0)}% (not a safety or accuracy rating)`:''}</p>
        {card.source_quotation&&<pre className="report-quote">{card.source_quotation}</pre>}
        {ids.map(id=><EvidenceCanvas key={id} imageId={id} boxes={card.bounding_boxes} thumbnails={thumbnails} largeView/>)}
        {!ids.length&&<p className="caption">No position evidence available for this field.</p>}
        {card.validation_notes.map((n,i)=><p key={i} className="caption">{n}</p>)}
      </div>
    </details>;
  }
  function renderValue(card:FieldCardData){
    if(!found(card)) return <p className="report-field-note">{statusHelp(card.status)}</p>;
    const value=card.value!;
    if(card.field_name==='first_aid') return <div className="report-aid-grid">{firstAidSections(value).map((s,i)=><div key={i} className="report-aid-item"><strong>{s.title}</strong><p>{s.text}</p></div>)}</div>;
    if(card.field_name==='composition') return <ul className="report-composition">{compositionLines(value).map((l,i)=><li key={i}>{l}</li>)}</ul>;
    if(card.field_name==='dose_instruction') {
      const rows=cropRows(value), matching=rows.filter(r=>r.crop.toLowerCase().includes(crop.trim().toLowerCase()));
      return <><p className="report-field-note">Printed instructions only. {VERBATIM_DOSE_WARNING}</p>{rows.length>0?<><label className="report-filter">Find a crop<input className="agri-input" value={crop} onChange={e=>setCrop(e.target.value)} placeholder="e.g. Maize"/></label><div style={{overflowX:'auto'}}><table className="report-dose-table"><thead><tr><th>Crop</th><th>Printed rate, timing and water instructions</th></tr></thead><tbody>{matching.map(r=><tr key={r.crop}><th scope="row">{r.crop}</th><td>{r.instructions.replace(/\n/g,' ')}</td></tr>)}</tbody></table></div>{!matching.length&&<p>No matching crop in the extracted text.</p>}</>:<pre className="report-verbatim">{value}</pre>}</>;
    }
    return <p className="report-value">{value}</p>;
  }
  function renderCard(card:FieldCardData){
    const wide=card.field_name==='first_aid'||card.field_name==='dose_instruction';
    return <article key={card.field_name} className={`report-field ${wide?'report-wide':''} ${card.status===FieldStatus.CONFLICT?'report-conflict':''}`}>
      <div className="report-field-heading"><h3>{card.title}</h3><span className={`report-tag ${found(card)?'report-tag-found':'report-tag-check'}`}>{synthetic&&found(card)?'Sample text':friendlyStatus(card.status)}</span></div>
      {renderValue(card)}
      {['do_not_mix','tank_mixing'].includes(card.field_name)&&<p className="report-field-note">{MIXING_DISCLAIMER}</p>}
      {card.candidate_values.length>0&&<details className="report-evidence"><summary>Compare candidate readings ({card.candidate_values.length})</summary>{card.candidate_values.map((candidate,i)=><div key={i} className="report-candidate"><strong>{candidate.value}</strong><p className="caption">{candidate.source_image_id||'Unknown source'}</p>{candidate.source_quotation&&<pre className="report-quote">{candidate.source_quotation}</pre>}<EvidenceCanvas imageId={candidate.source_image_id} boxes={candidate.bounding_boxes} thumbnails={thumbnails}/></div>)}</details>}
      {(card.source_quotation||card.validation_notes.length>0)&&evidence(card)}
    </article>;
  }
  function section(name:string,keys:string[]){
    const list=keys.map(lookup).filter((c):c is FieldCardData=>Boolean(c&&found(c)));
    return <section className="report-section"><div className="report-section-title"><h2>{name}</h2><span>{list.length} found</span></div>{list.length?<div className="report-fields">{list.map(renderCard)}</div>:<div className="report-inline-empty">No readable information was found in this section. Check the original label before relying on it.</div>}</section>;
  }
  return <div className="report-workspace">
    <header className="report-hero">
      <div className="report-preview">{thumb?<img src={thumb.dataUrl} alt="Uploaded label preview"/>:synthetic?<img src="/assets/demo/synthetic_label.png" alt="Synthetic label"/>:<span>Source image unavailable</span>}</div>
      <div className="report-hero-main"><div className="report-category">{synthetic?'Sample report':fertilizer?'Fertilizer report':'Pesticide report'}</div><h1>{title}</h1>
      {!found(lookup('product_name'))&&<p className="report-muted">{found(lookup('product_identifier'))?'Printed product code; full product name not reliably detected.':'Full product name could not be read.'}</p>}
      {(grade||guarantor||manufacturer)&&<div className="report-identity">{grade&&<div><span>NPK grade</span><strong>{grade}</strong></div>}{guarantor&&<div><span>Label guarantor</span><strong>{guarantor}</strong></div>}{manufacturer&&<div><span>Manufacturer</span><strong>{manufacturer}</strong></div>}</div>}
      <div className="report-actions"><button className="btn btn-primary" onClick={onGoQa}>Ask about this label</button><button className="btn btn-secondary" onClick={onGoScan}>Scan again</button><button className="btn btn-secondary" disabled={saving} onClick={()=>void save()}>{saving?'Saving…':'Save report'}</button></div>
      {saveMessage&&<p role="status" className="caption">{saveMessage}</p>}
      {['product_name','product_identifier','npk_grade','guarantor','manufacturer'].some(k=>found(lookup(k)))&&<details className="report-evidence"><summary>Product identity evidence</summary>{['product_name','product_identifier','npk_grade','guarantor','manufacturer'].map(lookup).filter((c):c is FieldCardData=>Boolean(c&&found(c))).map(c=><div key={c.field_name}><strong>{c.title}: {c.value}</strong>{evidence(c)}</div>)}</details>}</div>
    </header>
    {synthetic&&<div className="report-notice">Synthetic demonstration only. This is not a real agricultural product.</div>}
    {scan.ai_analysis&&<div className="report-notice"><strong>{scan.ai_analysis.mode==="hybrid"?"Hybrid scan — "+(scan.ai_analysis.provider=== "gemini"?"Gemini":"OpenAI")+" Vision used":scan.ai_analysis.mode==="fallback"?"Offline fallback — cloud AI unavailable":"Offline scan"}</strong><p>{scan.ai_analysis.message}</p></div>}
    {categoryWarning&&<div className="report-notice">{categoryWarning}</div>}
    {languageCode!=='en'&&<div className="report-notice">Original printed text is kept in its source language. It is not automatically translated.</div>}
    <div className="report-summary"><div><span>Text found</span><strong>{visible.length}</strong></div><div><span>Needs checking</span><strong>{needs.length}</strong></div><div><span>Not detected</span><strong>{missing.length}</strong></div></div>
    <div className="report-meaning"><strong>Machine-read label, not verified advice.</strong> Read the physical label before use. Missing or unreadable information does not mean the product is safe.</div>
    {needs.length>0&&<section className="report-section"><div className="report-section-title"><h2>Needs your attention</h2><span>{needs.length} items</span></div><div className="report-fields">{needs.map(renderCard)}</div></section>}
    {section('Safety & first aid',safetyFields)}
    {section('Product details',productFields.filter(k=>!['product_name','product_identifier','npk_grade','guarantor','manufacturer'].includes(k)||!found(lookup(k))))}
    {section('Printed usage instructions',usageFields)}
    {missing.length>0&&<section className="report-missing"><div className="report-section-title"><h2>Information not detected by the scan</h2><button className="btn btn-secondary" onClick={()=>setShowMissing(!showMissing)} aria-expanded={showMissing}>{showMissing?'Hide list':`Show ${missing.length} items`}</button></div><p className="report-field-note">These are relevant fields without reliable extracted text, not a list of confirmed omissions. Check the original label; some fields may not apply to this product.</p>{showMissing&&<ul>{missing.map(c=><li key={c.field_name}>{c.title}</li>)}</ul>}</section>}
    <section className="report-section"><div className="report-section-title"><h2>Listen or download</h2></div><div className="report-actions"><button className="btn btn-secondary" disabled={!voices.length} onClick={()=>speakOfflineText(buildSafetyWarningsSpeechText(scan),languageCode,1,setAudio)}>Listen to safety text</button><button className="btn btn-secondary" disabled={!voices.length} onClick={()=>speakOfflineText(buildFullReportSpeechText(scan),languageCode,1,setAudio)}>Read full report</button><button className="btn btn-secondary" onClick={()=>{stopOfflineSpeech();setAudio('Audio stopped.');}}>Stop</button><button className="btn btn-primary" onClick={()=>triggerDownload(`${scan.scan_id}_report.pdf`,exportPdfBlob(scan),'application/pdf')}>Download PDF</button></div>{!voices.length&&<p className="caption">No matching offline voice is available.</p>}{audio&&<p className="caption" role="status">{audio}</p>}
    <details className="report-evidence"><summary>Other export formats</summary><div className="report-actions"><button className="btn btn-secondary" onClick={()=>triggerDownload(`${scan.scan_id}.json`,exportJsonString(scan),'application/json')}>JSON</button><button className="btn btn-secondary" onClick={()=>triggerDownload(`${scan.scan_id}.csv`,exportCsvString(scan),'text/csv')}>CSV</button><button className="btn btn-secondary" onClick={()=>triggerDownload(`${scan.scan_id}.txt`,exportTextSummaryString(scan),'text/plain')}>Text</button><button className="btn btn-secondary" onClick={()=>triggerDownload(`${scan.scan_id}.html`,exportPrintableHtmlString(scan),'text/html')}>Printable HTML</button></div></details></section>
    <details className="report-evidence report-diagnostics"><summary>Scan details and original OCR text</summary><div className="report-evidence-body"><p className="caption">{scanSource||'Active report'} · {scan.scan_id}</p>{scan.warnings.map((w,i)=><p className="caption" key={i}>{w}</p>)}{scan.source_images.map(s=><p className="caption" key={s.image_id}>{s.filename} · Page {s.page} · {s.width} × {s.height} px</p>)}<pre className="report-quote">{scan.raw_ocr_text||'No source text returned.'}</pre></div></details>
  </div>;
};
