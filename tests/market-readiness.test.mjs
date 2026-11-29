import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';

const sample=[
  { id:'1',name:'Junior Python Developer',employer:{name:'Mock Employer A'},alternate_url:'https://hh.kz/vacancy/1',snippet:{requirement:'<b>Python</b>, SQL and Git'}, published_at:'2026-11-28T12:00:00+0500',salary:{from:200000,to:300000,currency:'KZT',gross:false} },
  { id:'2',name:'Data Analyst',employer:{name:'Mock Employer B'},alternate_url:'https://hh.kz/vacancy/2',snippet:{requirement:'Excel, SQL, Power BI'},published_at:'2026-11-28T12:00:00+0500',salary:null },
  { id:'3',name:'JavaScript Engineer',employer:{name:'Mock Employer C'},alternate_url:'https://malicious.invalid/offer',snippet:{requirement:'JavaScript, React'},published_at:'2026-11-28T12:00:00+0500',salary:null}
];
async function serve(handler){const s=http.createServer(handler);await new Promise(r=>s.listen(0,'127.0.0.1',r));return {server:s,url:`http://127.0.0.1:${s.address().port}`};}
async function launch(env){
  const probe=await serve((_req,res)=>res.end());
  const port=Number(new URL(probe.url).port);
  await new Promise(r=>probe.server.close(r));
  const url=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,[new URL('../server.mjs',import.meta.url).pathname],{env:{...process.env,PORT:String(port),HOST:'127.0.0.1',NODE_ENV:'test',AI_PROVIDER:'openai',OPENAI_API_KEY:'',HH_TOKEN:'',DEMO_ACCESS_CODE:'',...env},stdio:['ignore','pipe','pipe']});
  let out='';child.stdout.on('data',d=>out+=String(d));child.stderr.on('data',d=>out+=String(d));
  for(let i=0;i<70;i++){
    try{const r=await fetch(url+'/api/health');if(r.ok)return {child,url,logs:()=>out};}catch{}
    await new Promise(r=>setTimeout(r,60));
  }
  child.kill();throw new Error(`server did not start: ${out}`);
}

test('jobs endpoint validates location, limits output, and agent does not pretend to be AI without key',async()=>{
  const mock=await serve((req,res)=>{
    const url = new URL(req.url,'http://test');
    assert.equal(url.pathname,'/vacancies');
    assert.equal(url.searchParams.get('area'),'160');
    assert.equal(url.searchParams.get('host'),'hh.kz');
    assert.equal(req.headers.authorization,'Bearer mock-hh-test-token');
    assert.match(req.headers['hh-user-agent'], /test@example\.edu/);
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({found:3,items:sample}));
  });
  const p=await launch({TEST_HH_ENDPOINT:mock.url+'/vacancies',HH_CONTACT_EMAIL:'test@example.edu',HH_TOKEN:'mock-hh-test-token'});
  try{
    const rr=await fetch(`${p.url}/api/jobs?query=Python&area=160`);assert.equal(rr.status,200);
    const jobs=await rr.json();assert.equal(jobs.found,3);assert.equal(jobs.sampleSize,3);
    assert.equal(jobs.vacancies[0].requirements,'Python, SQL and Git');
    assert.equal(jobs.vacancies[2].link,null,'unexpected domain should not be surfaced');
    assert.equal(jobs.analysis.matchedSkills.find(x=>x.name==='SQL').count,2);
    const ar=await fetch(`${p.url}/api/agent`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query:'Python',area:'160',lang:'kk',profile:{skills:'Python'}})});
    assert.equal(ar.status,200);
    const agent=await ar.json();assert.equal(agent.aiStatus,'not_configured');assert.equal(agent.aiNarrative,null);
    assert.ok(agent.analysis.overlaps.some(x=>x.name==='Python'));
    assert.ok(agent.analysis.possibleGaps.some(x=>x.name==='SQL'));
    assert.equal(agent.analysis.sampleSize,3);
  }finally{p.child.kill();await new Promise(r=>mock.server.close(r));}
});

test('configured model replies in all three languages and agent includes grounded AI summary',async()=>{
  let calls=[];
  const upstream=await serve(async(req,res)=>{
    const path=new URL(req.url,'http://test').pathname;
    if(path==='/vacancies'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({found:3,items:sample}));}
    if(path==='/v1/responses'){
      let chunks=[];for await(const c of req)chunks.push(c);
      const payload=JSON.parse(Buffer.concat(chunks).toString());calls.push(payload);
      res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({output:[{content:[{type:'output_text',text:'Бұл тек 3 бос орыннан алынған шағын іріктеме. [1]'}]}]}));
    }
    res.writeHead(404);res.end();
  });
  const p=await launch({TEST_HH_ENDPOINT:upstream.url+'/vacancies',TEST_OPENAI_ENDPOINT:upstream.url+'/v1/responses',OPENAI_API_KEY:'mock-test-only'});
  try{
    for(const lang of ['kk','ru','en']){
      const response=await fetch(`${p.url}/api/chat`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({lang,profile:{role:'Student'},messages:[{role:'user',content:'Help with my CV'}]})});
      assert.equal(response.status,200);assert.equal((await response.json()).lang,lang);
    }
    const response=await fetch(`${p.url}/api/agent`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query:'Python',area:'160',lang:'kk',profile:{skills:'Python',role:'Student'}})});
    assert.equal(response.status,200);const agent=await response.json();
    assert.equal(agent.aiStatus,'completed');assert.match(agent.aiNarrative,/3 бос орыннан/);
    assert.equal(agent.source,'HeadHunter API');
    assert.equal(calls.length,4);assert.ok(calls.every(c=>c.store===false));
    assert.match(calls[3].instructions,/strictly evidence-grounded/i);
    assert.match(calls[0].instructions,/Қазақ тілінде/);
    assert.match(calls[1].instructions,/на русском языке/);
    assert.match(calls[2].instructions,/in clear, professional, natural English/);
    assert.match(calls[3].instructions,/Қазақ тілінде/);
  }finally{p.child.kill();await new Promise(r=>upstream.server.close(r));}
});

const marker = 'sensitive-provider-payload-fixture';
const diagnosticsCases = [
  {query:'missing credentials',status:401,code:'HH_TOKEN_MISSING'},
  {query:'oauth missing',status:403,code:'HH_TOKEN_MISSING',error:{type:'oauth',value:'bad_authorization'}},
  {query:'forbidden',status:403,code:'HH_ACCESS_DENIED',contentType:'text/html'},
  {query:'captcha challenge',status:403,code:'HH_CAPTCHA_REQUIRED',
    error:{type:'captcha_required',value:'captcha_required',captcha_url:`https://hh.ru/account/captcha?state=${marker}`}},
  {query:'captcha redirect',status:302,code:'HH_CAPTCHA_REQUIRED',
    location:`https://hh.ru/account/captcha?state=${marker}`},
  {query:'untrusted redirect',status:302,code:'HH_REDIRECT',location:`/must-not-follow?${marker}`},
  {query:'limited',status:429,code:'HH_RATE_LIMIT',retryAfterSeconds:35},
  {query:'user agent',status:400,code:'HH_BAD_USER_AGENT',error:{type:'bad_user_agent',value:'blacklisted'}},
  {query:'broken',status:200,code:'HH_BAD_RESPONSE',payload:{message:marker}},
  {query:'invalid items',status:200,code:'HH_BAD_RESPONSE',payload:{items:[null]}}
];

test('HeadHunter statuses, CAPTCHA, and rate limits stay distinct from no results', async () => {
  let redirected = false;
  const mock = await serve((req, res) => {
    const url = new URL(req.url, 'http://test');
    redirected ||= url.pathname === '/must-not-follow';
    const current = diagnosticsCases.find(entry => entry.query === url.searchParams.get('text'));
    const headers = {'Content-Type':current?.contentType || 'application/json'};
    if (current?.location) headers.Location = current.location;
    if (current?.retryAfterSeconds) headers['Retry-After'] = String(current.retryAfterSeconds);
    res.writeHead(current?.status || 200, headers);
    res.end(current?.contentType ? `<html>${marker}</html>`
      : JSON.stringify(current?.payload || (current?.error ? {errors:[current.error],description:marker}
        : {found:0,items:[]})));
  });
  const {child, url, logs} = await launch({TEST_HH_ENDPOINT:mock.url+'/vacancies'});
  try {
    for (const {query,status,code,retryAfterSeconds} of diagnosticsCases) {
      const response = await fetch(`${url}/api/jobs?query=${encodeURIComponent(query)}`);
      assert.equal(response.status, 502, query);
      assert.deepEqual(await response.json(),{
        code,httpStatus:status,tokenConfigured:false,
        ...(retryAfterSeconds === undefined ? {} : {retryAfterSeconds})
      },query);
    }
    assert.equal(redirected, false);
    const empty = await fetch(url+'/api/jobs?query=empty');
    assert.equal(empty.status, 200);
    assert.equal((await empty.json()).sampleSize, 0);
    assert.match(logs(), /careerbrand_headhunter_failure/);
    assert.doesNotMatch(logs(), new RegExp(marker));
  } finally {
    child.kill();
    await new Promise(resolve => mock.server.close(resolve));
  }
});

test('OAuth errors and the fresh Almaty probe preserve only sanitized diagnostics', async () => {
  let checked = 0;
  const secret = 'mock-headhunter-private-token';
  const contact = 'private-contact@example.edu';
  const failures = new Map([
    ['rejected',['bad_authorization','HH_TOKEN_REJECTED']],
    ['expired',['token_expired','HH_TOKEN_EXPIRED']],
    ['revoked',['token_revoked','HH_TOKEN_REVOKED']],
    ['removed application',['application_not_found','HH_APPLICATION_NOT_FOUND']],
    ['scope',['user_auth_expected','HH_TOKEN_SCOPE']]
  ]);
  const mock = await serve((req,res)=>{
    assert.equal(req.headers.authorization,`Bearer ${secret}`);
    const url = new URL(req.url,'http://test');
    const query = url.searchParams.get('text');
    const error = failures.get(query)?.[0];
    if (query === 'Python Developer') {
      assert.equal(url.searchParams.get('area'),'160');
      assert.equal(url.searchParams.get('host'),'hh.kz');
      checked++;
    }
    res.writeHead(error || checked === 2 ? 403 : 200,{'Content-Type':'application/json'});
    res.end(JSON.stringify(error || checked === 2
      ? {errors:[{type:'oauth',value:error||'token_expired',extra:secret}], contact, request:query}
      : {found:0,items:[]}));
  });
  const {child,url,logs} = await launch({
    TEST_HH_ENDPOINT:mock.url+'/vacancies',HH_CONTACT_EMAIL:contact,HH_TOKEN:secret
  });
  try {
    for (const [query,[,code]] of failures) {
      const response = await fetch(url+'/api/jobs?query='+encodeURIComponent(query));
      assert.deepEqual(await response.json(), {code,httpStatus:403,tokenConfigured:true});
    }
    const first = await fetch(url+'/api/jobs?query=Python%20Developer&area=160');
    assert.equal(first.status,200);
    const probe = await (await fetch(url+'/api/check-services')).json();
    assert.equal(checked,2,'probe should bypass the successful cache entry');
    assert.equal(probe.jobsStatus,'unavailable');
    assert.deepEqual(probe.jobsDiagnostic,{code:'HH_TOKEN_EXPIRED',httpStatus:403,tokenConfigured:true});
    assert.match(logs(), /HH_TOKEN_EXPIRED/);
    for (const privateValue of [secret,contact,'Python Developer']) {
      assert.ok(!logs().includes(privateValue));
      assert.ok(!JSON.stringify(probe).includes(privateValue));
    }
  } finally {
    child.kill();
    await new Promise(resolve=>mock.server.close(resolve));
  }
});
