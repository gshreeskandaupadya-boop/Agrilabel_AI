import { createHash } from 'node:crypto';
import OpenAI from 'openai';

export function aiConfig() {
  const geminiKey=(process.env.GEMINI_API_KEY?.trim()||process.env.GOOGLE_API_KEY?.trim()||'');
  const openaiKey=process.env.OPENAI_API_KEY?.trim()??'';
  const requested=(process.env.AI_PROVIDER??'').trim().toLowerCase();
  const provider=requested|| (geminiKey?'gemini':openaiKey?'openai':'gemini');
  const key=provider==='gemini'?geminiKey:provider==='openai'?openaiKey:'';
  const model=provider==='openai'?process.env.OPENAI_MODEL?.trim()||'gpt-6.1-terra':process.env.GEMINI_MODEL?.trim()||'gemini-3.1-flash-lite';
  return {enabled:Boolean(key)&&['gemini','openai'].includes(provider),provider,model,key};
}
export function aiStatus() {
  const {enabled,provider}=aiConfig();
  return {enabled,configured:enabled,provider,mode:enabled?'hybrid':'offline'};
}
export function providerLabel(provider=aiConfig().provider) {
  return provider==='gemini'?'Gemini':provider==='openai'?'OpenAI':'Cloud AI';
}
class GeminiRequestError extends Error {
  constructor(public status:number,public code:string,public reason:string,public quotaKind:'billing'|'rate'|'zero'|'unknown'='unknown'){super(code);}
}
export function publicAIError(error: unknown): string {
  const cfg=aiConfig(),label=providerLabel(cfg.provider),key=cfg.provider==='gemini'?'GEMINI_API_KEY':'OPENAI_API_KEY';
  const e=error as {status?:number;code?:string;reason?:string;name?:string;quotaKind?:string};
  const code=e?.code??'';
  if(e?.status===401||e?.reason==='API_KEY_INVALID'||e?.reason==='API_KEY_EXPIRED') return label+' API key rejected. Check '+key+' and restart.';
  if(e?.status===403||e?.status===404) return label+' service access denied. Verify API key permissions. Local reading was used.';
  if(e?.status===429){
    if(e.quotaKind==='zero')return label+' reports a zero quota for this project. Check the provider rate limits. Changing a key alone will not fix this. Local reading was used.';
    if(e.quotaKind==='billing'||/insufficient_quota|credit_balance_exhausted|spend_limit_exceeded|usage_limit_exceeded/.test(code))return label+' credit, billing or spending allowance exhausted. Check the API project before retrying. Local reading was used.';
    if(e.quotaKind==='rate'||code==='rate_limit_exceeded')return label+' temporary rate limit reached. Wait and retry later. Local reading was used.';
    return label+' quota or rate limit reached (HTTP 429). Check the project rate limits. Local reading was used.';
  }
  if(e?.status===400) return label+' rejected the request (HTTP 400). Local reading was used.';
  if(e?.name==='APIConnectionTimeoutError'||e?.name==='TimeoutError'||e?.name==='AbortError') return label+' timed out. Local reading was used.';
  if(e?.status===503||e?.status===500)return label+' is temporarily unavailable. Local reading was used.';
  return label+' unavailable or returned an incomplete result. Local reading was used.';
}
export type AIInput = string | Array<{role:'user';content:Array<{type:'input_text';text:string}|{type:'input_image';image_url:string;detail:'high'}>}>;
export type AIRequester = (instructions:string,input:AIInput,name:string,schema:Record<string,unknown>,maxTokens:number)=>Promise<unknown>;

function geminiError(status:number,body:unknown) {
  // Inspect provider errors without returning raw messages (which may include sensitive input).
  const err=(body as {error?:{status?:string;message?:string;details?:{reason?:string;quotaMetric?:string;violations?:{quotaMetric?:string;quotaId?:string;quotaValue?:string|number}[]}[]}})?.error;
  const details=Array.isArray(err?.details)?err.details:[];
  const reasons=details.map(d=>d.reason??'');
  const message=String(err?.message??'');
  const quota=details.flatMap(d=>d.violations??[]);
  const zero=/limit:\s*0(?:\D|$)|quota limit is 0/i.test(message)||quota.some(v=>v.quotaValue!==undefined&&Number(v.quotaValue)===0);
  const billing=/billing|credit.balance|insufficient.quota|spend.limit/i.test(message+' '+reasons.join(' '));
  const rate=quota.length>0||/rate.limit|requests per minute|tokens per minute|retry in/i.test(message)||reasons.includes('RATE_LIMIT_EXCEEDED');
  return new GeminiRequestError(status,err?.status??'',reasons.find(r=>r==='API_KEY_INVALID'||r==='API_KEY_EXPIRED')??'',zero?'zero':billing?'billing':rate?'rate':'unknown');
}

async function requestGemini(instructions:string,input:AIInput,schema:Record<string,unknown>,maxTokens:number,config:ReturnType<typeof aiConfig>) {
  if(!/^[a-zA-Z0-9._-]+$/.test(config.model))throw new GeminiRequestError(400,'INVALID_MODEL','');
  const contents=typeof input==='string'?[{role:'user',parts:[{text:input}]}]:input.map(m=>({role:m.role,parts:m.content.map(part=>{
    if(part.type==='input_text')return {text:part.text};
    const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(part.image_url);
    if(!match)throw new Error('Invalid image payload');
    return {inlineData:{mimeType:match[1],data:match[2]}};
  })}));
  const body=JSON.stringify({systemInstruction:{parts:[{text:instructions}]},contents,generationConfig:{responseMimeType:'application/json',responseJsonSchema:schema,maxOutputTokens:maxTokens}});
  if(Buffer.byteLength(body)>19*1024*1024)throw new Error('Gemini inline input limit exceeded');
  // Tests can route the SDK-compatible transport to a local fake server; never send production keys to overrides.
  const testUrl=process.env.NODE_ENV==='test'&&process.env.AGRI_TEST_GEMINI_BASE_URL?.startsWith('http://127.0.0.1:')?process.env.AGRI_TEST_GEMINI_BASE_URL:'';
  const base=testUrl||'https://generativelanguage.googleapis.com/v1beta';
  const res=await fetch(base+'/models/'+encodeURIComponent(config.model)+':generateContent',{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':config.key},body,signal:AbortSignal.timeout(60000),redirect:'error'});
  const json=await res.json();
  if(!res.ok)throw geminiError(res.status,json);
  const first=json?.candidates?.[0];
  if(first?.finishReason!=='STOP')throw new Error('Gemini incomplete or blocked');
  const output=(first.content?.parts??[]).filter((p:{thought?:boolean;text?:string})=>!p.thought&&typeof p.text==='string').map((p:{text:string})=>p.text).join('');
  if(!output)throw new Error('Gemini empty answer');
  return JSON.parse(output);
}
export const requestAI:AIRequester=async(instructions,input,name,schema,maxTokens)=>{
  const config=aiConfig();
  if(!config.enabled) throw new Error('disabled');
  if(config.provider==='gemini')return requestGemini(instructions,input,schema,maxTokens,config);
  const client=new OpenAI({apiKey:config.key,timeout:60000,maxRetries:0});
  const response=await client.responses.create({model:config.model,instructions,input,text:{format:{type:'json_schema',name,strict:true,schema}},max_output_tokens:maxTokens,store:false});
  if(response.status!=='completed'||!response.output_text)throw new Error('incomplete');
  return JSON.parse(response.output_text);
};
/**
 * Real server-side connection check, cached for ~5 minutes so the status
 * dot can poll /api/health freely without spending quota. The dot turns
 * green only after this check has actually succeeded against the provider.
 */
const AI_HEALTH_TTL_MS = 5 * 60_000;
interface AIHealthCache { fingerprint: string; checkedAt: number; ok: boolean; message: string }
let aiHealthCache: AIHealthCache | null = null;
let aiHealthInFlight: { fingerprint: string; promise: Promise<{ ok: boolean; message: string }> } | null = null;

function aiFingerprint(config: ReturnType<typeof aiConfig>): string {
  return createHash('sha256').update([config.provider, config.model, config.key].join('\n')).digest('hex');
}

async function runAIConnectionCheck(request: AIRequester): Promise<{ ok: boolean; message: string }> {
  const config = aiConfig(), label = providerLabel(config.provider);
  if (!config.enabled) return { ok: false, message: 'Cloud reading is not set up on the server.' };
  try {
    const data = await request('Return the JSON object with ok=true.', 'Connection test.', 'connection_test', { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }, 64);
    if ((data as { ok?: unknown })?.ok !== true) throw new Error('bad result');
    return { ok: true, message: label + ' responded successfully.' };
  } catch (error) {
    return { ok: false, message: publicAIError(error) };
  }
}

export async function checkAIConnection(request: AIRequester = requestAI, force = false): Promise<{ ok: boolean; message: string }> {
  const fingerprint = aiFingerprint(aiConfig());
  if (!force && aiHealthCache?.fingerprint === fingerprint && Date.now() - aiHealthCache.checkedAt < AI_HEALTH_TTL_MS) {
    return { ok: aiHealthCache.ok, message: aiHealthCache.message };
  }
  if (aiHealthInFlight?.fingerprint === fingerprint) return aiHealthInFlight.promise;
  const promise = (async () => {
    const result = await runAIConnectionCheck(request);
    aiHealthCache = { fingerprint, checkedAt: Date.now(), ok: result.ok, message: result.message };
    return result;
  })();
  aiHealthInFlight = { fingerprint, promise };
  try {
    return await promise;
  } finally {
    if (aiHealthInFlight?.fingerprint === fingerprint) aiHealthInFlight = null;
  }
}

/** Non-blocking health snapshot: starts a check when stale, never waits on the provider. */
export function aiHealthSnapshot(request: AIRequester = requestAI) {
  const config = aiConfig();
  if (!config.enabled) {
    return { enabled: false, configured: false, reachable: false, checked: true, provider: config.provider, mode: 'offline' as const };
  }
  const fingerprint = aiFingerprint(config);
  if (aiHealthCache?.fingerprint === fingerprint && Date.now() - aiHealthCache.checkedAt < AI_HEALTH_TTL_MS) {
    return {
      enabled: true,
      configured: true,
      reachable: aiHealthCache.ok,
      checked: true,
      provider: config.provider,
      mode: aiHealthCache.ok ? 'hybrid' as const : 'fallback' as const,
      last_checked_at: new Date(aiHealthCache.checkedAt).toISOString(),
    };
  }
  void checkAIConnection(request);
  return { enabled: true, configured: true, reachable: false, checked: false, provider: config.provider, mode: 'checking' as const };
}

export async function getAIHealth(request: AIRequester = requestAI, force = false) {
  if (force) await checkAIConnection(request, true);
  return aiHealthSnapshot(request);
}

export async function testAI(request: AIRequester = requestAI) {
  return checkAIConnection(request, true);
}
