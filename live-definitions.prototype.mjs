// Throwaway: can one live Copilot route delegate both protocols to Harness?
// ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --experimental-import-meta-resolve live-definitions.prototype.mjs
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const anchor = pathToFileURL(`${process.env.DSH_INSTALL_DIR}/package.json`).href;
const load = id => import(import.meta.resolve(id, anchor));
const { PiAiAdapter } = await load('@deepseek-ai/dsh-llm-pi-ai');
const { createProvider, InMemoryCredentialStore, defaultProviderAuthContext } = await load('@earendil-works/pi-ai');
const { openAIResponsesApi } = await load('@earendil-works/pi-ai/api/openai-responses.lazy');
const { anthropicMessagesApi } = await load('@earendil-works/pi-ai/api/anthropic-messages.lazy');
const { githubCopilotProvider } = await load('@earendil-works/pi-ai/providers/github-copilot');
const route = 'copilot-bridge', R = 'probe-live-responses', M = 'probe-live-messages';
const installed = githubCopilotProvider().getModels();
assert(!installed.some(m => [R,M].includes(m.id)));
const account = { a: [[R,'openai-responses',32000],[M,'anthropic-messages',64000]], b: [[R,'anthropic-messages',96000]] };
let wire;
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init), url = new URL(req.url);
  assert.equal(url.host, 'probe.invalid'); // no external I/O
  if (req.method === 'GET') return Response.json(account[url.pathname.split('/')[1]]);
  const body = await req.json();
  wire = {path:url.pathname, model:body.model, history:body.input ?? body.messages};
  const usage = {input_tokens:8,output_tokens:1};
  const events = url.pathname.endsWith('/responses') ? [
    {type:'response.created',response:{id:'resp_probe',model:body.model}},
    {type:'response.completed',response:{id:'resp_probe',model:body.model,status:'completed',usage}},
  ] : [
    {type:'message_start',message:{id:'msg_probe',model:body.model,content:[],usage}},
    {type:'message_delta',delta:{stop_reason:'end_turn'},usage}, {type:'message_stop'},
  ];
  return new Response(events.map(e=>`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), {headers:{'content-type':'text/event-stream'}});
};
// Bridge-owned: turn one account's discovery response into a replacement profile map.
// No bridge stream implementation. Pi dispatches by model.api using its public transports.
let profiles;
function publish(rows) {
  const models = rows.map(([id,api,contextWindow]) => ({id,name:id,api,provider:route,baseUrl:'https://probe.invalid',
    contextWindow,maxTokens:1024,input:['text'],reasoning:false,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}));
  const piProvider = createProvider({id:route,name:'Probe',models,auth:{apiKey:{name:'fixture',resolve:async ({credential})=>({auth:{apiKey:credential.key},source:'fixture'})}},
    api:{'openai-responses':openAIResponsesApi(),'anthropic-messages':anthropicMessagesApi()}});
  profiles = new Map([[route,{provider:route,displayName:'Probe',piProvider,modelErrors:new Map(),configuredMaxTokens:new Map(),
    streamIdleTimeoutMs:5000,requestImagePixelBudget:4194304,requestImageMaxBytes:1048576,maxRequestImageBytes:20971520,
    maxRequestImages:50,imageOffloadCountQuantum:10,retryPolicy:{mode:'normal',maxRetries:0}}]]);
}
const adapter = new PiAiAdapter({profiles:()=>profiles,resolveApiKey:async ()=>'fixture-only',
  auth:{credentials:new InMemoryCredentialStore(),authContext:defaultProviderAuthContext()}});
const refresh = async key => publish(await (await fetch(`https://probe.invalid/${key}/models`)).json());
const list = async () => (await adapter.listModels(route)).map(x=>x.id);
const text = s => ({type:'text',text:s});
async function call(prepared, model, path) {
  wire = undefined;
  const messages=[{role:'user',content:[text('Look it up')]},
    {role:'assistant',source:{provider:route,model},content:[{type:'tool-call',id:'call_probe',name:'lookup',arguments:'{"n":7}'}]},
    {role:'tool',toolCallId:'call_probe',content:[text('seven')]}];
  const chunks=[];
  for await (const c of prepared.stream({provider:route,model,messages,tools:[{name:'lookup',description:'lookup',parameters:{type:'object',properties:{n:{type:'number'}}}}]})) chunks.push(c.type);
  console.log(JSON.stringify({wire,chunks}));
  assert.equal(wire.path,path); assert.equal(wire.model,model);
  if(path.endsWith('/responses')) {
    const call=wire.history.find(i=>i.type==='function_call'), result=wire.history.find(i=>i.type==='function_call_output');
    assert.equal(call.name,'lookup'); assert.equal(result.call_id,call.call_id); assert.match(JSON.stringify(result.output),/seven/);
  } else {
    const blocks=wire.history.flatMap(m=>m.content), call=blocks.find(b=>b.type==='tool_use'), result=blocks.find(b=>b.type==='tool_result');
    assert.equal(call.name,'lookup'); assert.equal(result.tool_use_id,call.id); assert.match(JSON.stringify(result.content),/seven/);
  }
}
publish([]); assert.deepEqual(await list(),[]);
await refresh('a'); assert.deepEqual(await list(),[R,M]);
for(const [id,,cap] of account.a) assert.equal((await adapter.resolveModel(route,id)).context.contextWindow,cap);
const frozen = await adapter.prepareCall(route,R);
await call(frozen,R,'/responses'); await call(await adapter.prepareCall(route,M),M,'/v1/messages');
await refresh('b'); assert.deepEqual(await list(),[R]);
assert.equal((await adapter.resolveModel(route,R)).context.contextWindow,96000);
await assert.rejects(adapter.resolveModel(route,M),{code:'UNKNOWN_MODEL'});
await call(await adapter.prepareCall(route,R),R,'/v1/messages'); await call(frozen,R,'/responses');
console.log('PASS: absent → two models → one changed model; prepared call retained the original route.');
