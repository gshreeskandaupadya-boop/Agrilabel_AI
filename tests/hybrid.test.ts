import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {scanOcr, shutdownOcrWorkers} from '../server/ocr.js';

test.after(async () => {
  await shutdownOcrWorkers();
});
import {reportFromOcr} from '../server/pipeline.js';
import {assistScan,mergeVision} from '../server/hybridVision.js';
import {answerWithAI} from '../server/openaiQa.js';
import {testAI,aiConfig} from '../server/aiClient.js';
import {FieldStatus,ProductCategory} from '../shared/types.js';

test('hybrid SDK transport with mock Responses server: images, grounded merge, Q&A, fallback, opt-out',async()=>{
  const originalEnv={...process.env};
  const calls:any[]=[];
  let failed=false;
  const mock=http.createServer(async(req,res)=>{
    const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
    const body=JSON.parse(Buffer.concat(chunks).toString());
    calls.push({body,authorization:req.headers.authorization,path:req.url});
    res.setHeader('Content-Type','application/json');
    if(failed){res.statusCode=429;res.end(JSON.stringify({error:{message:'mock quota',code:'insufficient_quota',type:'insufficient_quota'}}));return;}
    let result:unknown;
    const name=body.text.format.name;
    if(name==='connection_test')result={ok:true};
    else if(name==='label_vision')result={fields:[{field:'product_name',source_id:sourceId,quote:'YaraVita Safe K'},{field:'first_aid',source_id:sourceId,quote:'Unverified synthetic candidate text'},{field:'manufacturer',source_id:'fake_page',quote:'invented'}]};
    else result={intent:'label_question',fields:['manufacturer','composition'],passages:[]};
    res.end(JSON.stringify({id:'resp_mock',object:'response',status:'completed',output:[{type:'message',role:'assistant',id:'msg_mock',status:'completed',content:[{type:'output_text',text:JSON.stringify(result),annotations:[]}]}]}));
  });
  let sourceId='';
  await new Promise<void>(resolve=>mock.listen(0,'127.0.0.1',resolve));
  try{
    const address=mock.address();assert.ok(address&&typeof address!=='string');
    process.env.OPENAI_API_KEY='test-only-not-a-real-key';
    process.env.OPENAI_BASE_URL='http://127.0.0.1:'+address.port+'/v1';
    process.env.OPENAI_MODEL='gpt-6.1-terra';
    process.env.AI_PROVIDER='openai';
    assert.equal(aiConfig().enabled,true);
    assert.equal((await testAI()).ok,true);
    const files=[1,2].map(page=>({buffer:readFileSync('tests/fixtures/yaravita-safe-k-page'+page+'.png'),filename:'page'+page+'.png',page}));
    const {ocrResult,loadedPages}=await scanOcr({pages:files,rotationDeg:0,originalPdf:readFileSync('tests/fixtures/yaravita-safe-k.pdf')},null,ProductCategory.FERTILIZER,['eng']);
    const report=reportFromOcr(ocrResult).report;
    sourceId=ocrResult.sources[1].source_id;
    const enhanced=await assistScan(report,ocrResult,loadedPages);
    assert.equal(enhanced.ai_analysis?.mode,'hybrid');
    assert.equal(enhanced.fields.first_aid.status,FieldStatus.AMBIGUOUS);
    assert.equal(enhanced.fields.first_aid.value,null);
    assert.equal(enhanced.fields.manufacturer.value,report.fields.manufacturer.value);
    const request=calls.find(c=>c.body.text.format.name==='label_vision');
    assert.equal(request.path,'/v1/responses');
    assert.equal(request.authorization,'Bearer test-only-not-a-real-key');
    assert.equal(request.body.store,false);
    assert.equal(request.body.input[0].content.filter((x:any)=>x.type==='input_image').length,2);
    assert.match(request.body.input[0].content.find((x:any)=>x.type==='input_image').image_url,/^data:image\/jpeg;base64,/);
    const noName={...report,fields:{...report.fields,product_name:{...report.fields.product_name,value:null,status:FieldStatus.NOT_DETECTED}}};
    const merged=mergeVision(noName,ocrResult,{fields:[{field:'product_name',source_id:sourceId,quote:'YaraVita Safe K'}]});
    assert.equal(merged.fields.product_name.status,FieldStatus.READ_OK);
    assert.equal(merged.fields.product_name.value,'YaraVita Safe K');
    const answer=await answerWithAI('Who supplies this and what is in it?',enhanced,'en');
    assert.equal(answer.ai_mode,'hybrid');
    assert.equal(answer.evidence?.length,2);
    assert.ok(answer.answer.includes(report.fields.manufacturer.value!));
    const before=calls.length;
    assert.equal((await answerWithAI('calculate dose for 2 acres',enhanced,'en')).refused,true);
    assert.equal(calls.length,before);
    assert.equal((await assistScan(report,ocrResult,loadedPages,false)).ai_analysis?.mode,'offline');
    assert.equal(calls.length,before);
    const maliciousAnswer=await answerWithAI('What is the first aid?',enhanced,'en',true,async()=>({intent:'label_question',fields:['first_aid'],passages:[{field:'first_aid',quote:'Invented'}]}));
    assert.notEqual(maliciousAnswer.status,FieldStatus.READ_OK);
    failed=true;
    assert.equal((await assistScan(report,ocrResult,loadedPages)).ai_analysis?.mode,'fallback');
    assert.equal((await answerWithAI('what is the product name',report,'en')).ai_mode,'fallback');
    assert.match((await testAI()).message,/credit, billing or spending allowance/);
    process.env.AI_PROVIDER='none';
    assert.equal(aiConfig().enabled,false);
  }finally{
    for(const key of ['OPENAI_API_KEY','OPENAI_BASE_URL','OPENAI_MODEL','AI_PROVIDER']){if(originalEnv[key]===undefined)delete process.env[key];else process.env[key]=originalEnv[key];}
    await new Promise<void>(resolve=>mock.close(()=>resolve()));
  }
});
