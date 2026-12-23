export function cropRows(text:string): {crop:string; instructions:string}[] {
  const rows:{crop:string;instructions:string}[]=[];
  for(const line of text.split(/\r?\n/)){
    const m=line.match(/^([A-Za-z][A-Za-z ,/()'-]{1,45}):\s*(.+)$/);
    if(m&&!/^water rate$/i.test(m[1].trim())) rows.push({crop:m[1].trim(),instructions:m[2]});
    else if(rows.length) rows[rows.length-1].instructions+='\n'+line;
  }
  return rows;
}
