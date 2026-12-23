import React,{useEffect,useState} from 'react';
export function AIConnection({enabled,onChange,busy=false,kind='scan'}:{enabled:boolean;onChange:(v:boolean)=>void;busy?:boolean;kind?:'scan'|'qa'}){
  const [config,setConfig]=useState<{enabled:boolean;model:string;provider:string}|null>(null);
  const [testing,setTesting]=useState(false);
  const [result,setResult]=useState<{ok:boolean;message:string}|null>(null);
  useEffect(()=>{let live=true;fetch('/api/health').then(r=>{if(!r.ok)throw Error();return r.json();}).then(d=>{if(live)setConfig(d.ai);}).catch(()=>{if(live)setResult({ok:false,message:'Cannot reach the local server.'});});return()=>{live=false;};},[]);
  async function test(){setTesting(true);setResult(null);try{const r=await fetch('/api/ai/test',{method:'POST'});if(!r.ok)throw Error();setResult(await r.json());}catch{setResult({ok:false,message:'Could not reach the server.'});}finally{setTesting(false);}}
  const provider=config?.provider==='gemini'?'Gemini':config?.provider==='openai'?'OpenAI':'Cloud AI';
  return <div className="agri-card" style={{marginBottom:'1rem'}}>
    <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:'.7rem'}}><strong>{config?.enabled?provider+' hybrid AI configured':config?'Offline mode — no active API key':'Checking AI configuration…'}</strong>
    <button className="btn btn-secondary" disabled={!config?.enabled||testing||busy} onClick={()=>void test()}>{testing?'Testing…':'Test '+provider+' connection'}</button></div>
    {config?.enabled?<><label className="agri-radio-option" style={{marginTop:'.65rem'}}><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>onChange(e.target.checked)}/> {kind==='scan'?'Use '+provider+' Vision for this scan':'Use '+provider+' to select answer evidence'}</label><p className="caption">{config.model} · {kind==='scan'?'Label images and extracted text':'Question and readable label facts'} are sent to {provider} when enabled. Free-tier limits apply; API usage may incur charges on paid projects. Uncheck to stay offline. {config.provider==='gemini'&&'Google free-tier inputs may be used to improve products; do not upload private labels.'}</p></>:<p className="caption">Add your key to the server's .env file, then restart. Local scanning and Q&amp;A still work.</p>}
    {result&&<div role="status" className={result.ok?'alert alert-info':'alert alert-warning'}>{result.message}</div>}
  </div>;
}
