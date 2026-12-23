import { FieldStatus } from '../../shared/types.js';

export function friendlyStatus(status: FieldStatus): string {
  switch (status) {
    case FieldStatus.READ_OK: return 'Text found';
    case FieldStatus.UNREADABLE: return 'Could not read clearly';
    case FieldStatus.AMBIGUOUS: return 'Needs confirmation';
    case FieldStatus.CONFLICT: return 'Different readings';
    case FieldStatus.NOT_APPLICABLE: return 'Not applicable';
    default: return 'Not found';
  }
}

export function statusHelp(status: FieldStatus): string {
  switch(status){
    case FieldStatus.CONFLICT: return 'Compare the original label pages. No automatic choice was made.';
    case FieldStatus.AMBIGUOUS: return 'Check this detail on the original printed label.';
    case FieldStatus.UNREADABLE: return 'Upload a clear close-up of this part of the label.';
    case FieldStatus.NOT_APPLICABLE: return 'This field is not applicable to the selected category.';
    case FieldStatus.NOT_DETECTED: return 'The scan did not find this information. It may still exist on the label.';
    default: return 'Read from the source. Not independently verified.';
  }
}

/** Format only the printed text, without rewriting an instruction or adding advice. */
export function firstAidSections(value: string): {title:string; text:string}[] {
  const rows=value.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const groups:{title:string;text:string}[]=[];
  for(const row of rows){
    const header=/^first[ -]?aid(?: information| instructions)?\s*:\s*(.*)$/i.exec(row);
    if(header){if(header[1]) groups.push({title:'Printed instructions',text:header[1]});continue;}
    const match=/^(eye(?:s| contact)?|skin(?: contact)?|inhalation|ingestion|if (?:swallowed|inhaled|on skin|in eyes))\s*:\s*(.*)$/i.exec(row);
    if(match){groups.push({title:match[1][0].toUpperCase()+match[1].slice(1),text:match[2]});}
    else if(groups.length) groups[groups.length-1].text+=' '+row;
    else groups.push({title:'Printed instructions',text:row});
  }
  return groups;
}

export function compositionLines(value:string): string[] {
  return value.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!/^guaranteed analysis\s*:?$/i.test(l))
    // OCR occasionally interprets printed dotted table leaders as letters.
    // Only tidy a confirmed dotted leader immediately before a printed number.
    .map(l=>l.replace(/\.{3,}[a-z.]*\s*(?=\d+(?:\.\d+)?\s*%)/gi,' — '));
}
