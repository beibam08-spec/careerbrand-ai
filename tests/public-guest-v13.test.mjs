import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';

const DEMO_CODE='synthetic-demo-secret-for-tests';
const demoBody={lang:'kk',messages:[{role:'user',content:'Сәлем!'}]};
async function startPublicGuestFixture(){
 const mock=createServer(async(req,res)=>{
  for await(const _ of req){}
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({candidates:[{content:{parts:[{text:'Қазақша жауап'}]}}]}));
 });
 mock.listen(0,'127.0.0.1');
 await once(mock,'listening');
 const app=spawn(process.execPath,[new URL('../server.mjs',import.meta.url).pathname],{
  env:{...process.env,HOST:'0.0.0.0',PORT:'0',NODE_ENV:'test',AI_PROVIDER:'gemini',
   GEMINI_API_KEY:'synthetic-not-real',GEMINI_MODEL:'fixture-model',
   TEST_GEMINI_ENDPOINT:`http://127.0.0.1:${mock.address().port}/gemini`,
   DEMO_ACCESS_CODE:DEMO_CODE,AI_DAILY_CALL_LIMIT:'20',PUBLIC_GUEST_AI_LIMIT:'2',
   PUBLIC_GUEST_MODE:'true',HH_CONTACT_EMAIL:'',HH_TOKEN:'',OPENAI_API_KEY:''},
  stdio:['ignore','pipe','pipe']
 });
 let captured='';
 app.stdout.on('data',d=>{captured+=d.toString()});
 let errText='';
 app.stderr.on('data',d=>{errText+=d.toString()});
 const stop=async()=>{
  app.kill();
  if(app.exitCode===null)await once(app,'exit').catch(()=>{});
  mock.closeAllConnections();
  await new Promise(resolve=>mock.close(resolve));
 };
 let base='';
 for(let i=0;i<100;i++){
  const port=/http:\/\/0\.0\.0\.0:(\d+)/.exec(captured)?.[1];
  if(port){base=`http://127.0.0.1:${port}`;break}
  if(app.exitCode!==null)break;
  await new Promise(resolve=>setTimeout(resolve,40));
 }
 if(!base){await stop();throw Error('Server did not start: '+errText)}
 return {base,stop};
}
const post=(base,path,body,code='')=>fetch(base+path,{method:'POST',
 headers:{'Content-Type':'application/json',...(code?{'X-CareerBrand-Access':code}:{})},body:JSON.stringify(body)});

test('public guest mode allows chat and safe rules-only imported data, but not privileged routes',async t=>{
 const {base,stop}=await startPublicGuestFixture();
 t.after(stop);
 const health=await(await fetch(base+'/api/health')).json();
 assert.equal(health.guestMode,true);
 assert.equal(health.guestRemaining,2);
 assert.equal(health.accessRequired,true);
 const first=await post(base,'/api/chat',demoBody);
 assert.equal(first.status,200);
 assert.match((await first.json()).reply,/Қазақша жауап/);
 const dataset=await post(base,'/api/analyze-dataset',{lang:'kk',useAI:false,
  vacancies:[{title:'Junior Python',requirements:'Python SQL Excel практикалық талдау'},
   {title:'Junior Data',requirements:'Power BI SQL Excel and reports'}]});
 assert.equal(dataset.status,200);
 assert.equal((await dataset.json()).aiStatus,'not_requested');
 assert.equal((await(await fetch(base+'/api/health')).json()).guestRemaining,1);
 const second=await post(base,'/api/chat',demoBody);
 assert.equal(second.status,200);
 const limited=await post(base,'/api/chat',demoBody);
 assert.equal(limited.status,429);
 assert.equal((await limited.json()).code,'GUEST_LIMIT');
 const probe=await post(base,'/api/probe-ai',{});
 assert.equal(probe.status,401);
 const agent=await post(base,'/api/agent',{query:'Python',area:'160'});
 assert.equal(agent.status,401);
 const admin=await post(base,'/api/chat',demoBody,DEMO_CODE);
 assert.equal(admin.status,200);
});

test('guest UI is translated, limits shown, and guest mode can be switched off',async()=>{
 const [client,server]=await Promise.all([
  readFile(new URL('../app.js',import.meta.url),'utf8'),
  readFile(new URL('../server.mjs',import.meta.url),'utf8')
 ]);
 assert.match(client,/guestMode/);
 for(const word of ['Қонақ режимі қосулы','Гостевой режим активен','Guest mode is enabled'])assert.ok(client.includes(word));
 assert.match(server,/PUBLIC_GUEST_MODE !== 'false'/);
 assert.match(server,/const PUBLIC_GUEST_ROUTES = new Set/);
 assert.match(server,/guestRemaining/);
});
