import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {demoCode, emptyDraft, mockGemini} from '../tests/helpers/gemini-fixture.mjs';

async function until(check, message) {
  const deadline = Date.now() + 8000;
  do {
    const result = await check();
    if (result) return result;
    await delay(40);
  } while (Date.now() < deadline);
  throw Error(message);
}

function devTools(socket) {
  const pending = new Map();
  let serial = 0;
  socket.addEventListener('message', ({data}) => {
    const {id, error, result} = JSON.parse(data);
    const callback = pending.get(id);
    if (!callback) return;
    pending.delete(id);
    if (error) callback.reject(Error(error.message));
    else callback.resolve(result);
  });
  socket.addEventListener('close', () => {
    for (const callback of pending.values()) callback.reject(Error('Chromium disconnected'));
    pending.clear();
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    pending.set(id, {resolve,reject});
    socket.send(JSON.stringify({id,method,params}));
  });
}

const synthetic = '1-курс студентімін. Деректер талдаушысы болғым келеді. Python білемін. Python үйренуім керек пе? I have zero experience with Excel. Tech Cup алсам ше? Жобам: сату кестесін талдау.';
const reply = '**Кәсіби түйіндеме**\n1. Қай мамандықта оқисың?\n2. Жоба нәтижесі қандай?\n[Resource](https://example.com/guide)\n[Blocked](javascript:alert(1))\n```\n<unsafe>\n```\n<img src=x onerror="window.__injected=true">';
const marketMarker='PRIVATE_IMPORT_CONTEXT_FIXTURE';
const challengeMarker='PRIVATE_CAPTCHA_STATE_FIXTURE';
let headhunterCalls = 0;
let failing = true;
const fixture = await mockGemini(({generationConfig, contents}) => {
  if (generationConfig.responseSchema) return {text:JSON.stringify({
    ...emptyDraft, jobTitle:'Деректер талдаушысы', education:'1-курс студентімін',
    skills:'Python, Excel', projects:'сату кестесін талдау', experience:'Invented Corp', achievements:'Tech Cup', professionalSummary:'Tech Cup'
  })};
  if (failing && contents.at(-1).parts[0].text.includes('Тексеру 503')) return {status:503};
  const text=contents.at(-1).parts[0].text;
  return {text:text.includes(marketMarker)?`${reply}\n${marketMarker}`:reply};
}, {headhunter:(req,res)=>{
  const query = new URL(req.url,'http://fixture').searchParams;
  assert.equal(query.get('text'),'Python Developer');
  assert.equal(query.get('area'),'160');
  headhunterCalls++;
  res.writeHead(403,{'Content-Type':'application/json'});
  res.end(JSON.stringify({errors:[{
    type:'captcha_required',value:'captcha_required',
    captcha_url:`https://hh.ru/account/captcha?state=${challengeMarker}`
  }]}));
}});

const profile = await mkdtemp(join(tmpdir(),'careerbrand-browser-'));
const browser = spawn(process.env.CHROMIUM_BIN || 'chromium', [
  '--headless', '--disable-dev-shm-usage', '--disable-background-networking', '--no-first-run',
  '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${join(profile,'chrome')}`,
  ...(process.env.CAREERBRAND_BROWSER_NO_SANDBOX==='1' ? ['--no-sandbox'] : []), 'about:blank'
], {stdio:'ignore', env:{...process.env, XDG_CONFIG_HOME:profile}});
browser.on('error', error => { console.error(error.message); });
let socket;
try {
  const port = (await until(
    () => readFile(join(profile,'chrome','DevToolsActivePort'),'utf8').catch(() => ''),
    'Chromium debugging port was not available'
  )).split('\n')[0];
  const [tab] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject) => {
    socket.addEventListener('open',resolve,{once:true});
    socket.addEventListener('error',reject,{once:true});
  });
  const command = devTools(socket);
  const evaluate = async (expression, awaitPromise=false) => {
    const {result, exceptionDetails} = await command('Runtime.evaluate', {expression,returnByValue:true,awaitPromise});
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const css = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${css(selector)}.click()`);
  const set = (selector,value,event = 'input') => evaluate(`(() => {
    const element=${css(selector)};
    element.value=${JSON.stringify(value)};
    element.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));
  })()`);
  const wait = (expression, message) => until(() => evaluate(expression), message);
  const action = name => `[data-action="${name}"]`;

  await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await command('Page.navigate',{url:fixture.base+'/assistant'});
  await wait(css('#chat-input'), 'Assistant chat did not render');
  await evaluate(`sessionStorage.setItem('careerbrand-demo-code',${JSON.stringify(demoCode)});
    const state=JSON.parse(localStorage.getItem('careerbrand-v1')||'null');
    if(state) {
      state.profile.name='Сақталған есім';
      state.profile.role='Сақталған мамандық';
      state.profile.experience='Сақталған тәжірибе';
      localStorage.setItem('careerbrand-v1',JSON.stringify(state));
    } else {
      localStorage.setItem('careerbrand-v1',JSON.stringify({lang:'kk',profile:{
        name:'Сақталған есім',role:'Сақталған мамандық',experience:'Сақталған тәжірибе'
      }}));
    }`);
  await command('Page.reload');
  await wait(`${css('#chat-input')} && document.fonts.status==='loaded'`, 'Assistant did not reload');

  await set('#chat-input','Тексеру 503');
  await click('#chat-form button');
  await wait(css('#chat-body [role="status"]'), 'Chat loading indicator did not render');
  assert.equal(await evaluate(`${css('#chat-input')}.disabled`),false);
  await wait(`${css('#chat-body [role="alert"]')}?.textContent.includes('503')`, '503 did not render');
  assert.equal(await evaluate(`${css('#chat-input')}.value`),'Тексеру 503');
  failing=false;
  await click(action('retry-chat'));
  await wait(css('#chat-body strong'), 'Retry did not render Markdown');
  assert.equal(await evaluate(`${css('#chat-input')}.value`),'');
  assert.equal(await evaluate(`Boolean(${css('#chat-body ol')})`),true);
  assert.equal(await evaluate(`${css('#chat-body a')}.href`),'https://example.com/guide');
  assert.equal(await evaluate('document.querySelectorAll("#chat-body a").length'),1);
  assert.equal(await evaluate(`${css('#chat-body pre code')}.textContent`),'<unsafe>');
  assert.equal(await evaluate(`Boolean(${css('#chat-body img')}) || Boolean(window.__injected)`),false);

  await click(action('clear-chat'));
  assert.equal(await evaluate(`Boolean(${css('#chat-body strong')})`),false);
  await set('#chat-input',synthetic);
  await click('#chat-form button');
  await wait(css('#chat-body strong'), 'Student conversation did not complete');
  await click(action('generate-draft'));
  await wait(`${css('.cv-ai-section [role="alert"]')}?.textContent.includes('келісім')`, 'Consent was not enforced in the UI');
  await click('#draft-consent');
  await click(action('generate-draft'));
  await wait(css(action('review-draft')), 'Generated CV preview did not appear');
  assert.match(await evaluate(`${css('.draft-preview')}.textContent`),/сату кестесін талдау/);
  assert.match(await evaluate(`${css('.draft-preview')}.textContent`),/Python/);
  assert.doesNotMatch(await evaluate(`${css('.draft-preview')}.textContent`),/Invented Corp|Excel|Tech Cup/);
  assert.match(await evaluate(`${css('.cv-ai-section [role="status"]')}.textContent`),/Күмәнді немесе қайшы деректер/);
  await click(action('review-draft'));
  assert.match(await evaluate(`${css('.draft-conflict')}.textContent`),/Сақталған мамандық/);
  assert.equal(await evaluate(`${css('[data-draft-replace="role"]')}.checked`),false);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'),true);
  await click(action('cancel-draft'));
  await click(action('review-draft'));
  await click(action('confirm-draft'));
  await wait(css('#cv-paper'), 'CV editor did not open');
  assert.equal(await evaluate(`${css('#field-skills')}.value`),'Python');
  assert.equal(await evaluate(`${css('#field-achievements')}.value`),'');
  assert.equal(await evaluate(`${css('#field-name')}.value`),'Сақталған есім');
  assert.equal(await evaluate(`${css('#field-role')}.value`),'Сақталған мамандық');
  assert.equal(await evaluate(`${css('#field-experience')}.value`),'Сақталған тәжірибе');
  assert.equal(await evaluate(`${css('#field-cvProjects')}.value`),'сату кестесін талдау');

  await set('#field-role','Junior Data Analyst');
  await set('#cv-lang','en','change');
  await set('#language','ru','change');
  assert.equal(await evaluate('document.documentElement.lang'),'ru');
  assert.equal(await evaluate(`${css('#cv-lang')}.value`),'en');
  await command('Page.reload');
  await wait(css('#cv-paper'), 'CV editor did not reload');
  assert.equal(await evaluate(`${css('#field-role')}.value`),'Junior Data Analyst');
  await evaluate('window.print = () => { window.printInvoked = true; }');
  await click(action('print'));
  assert.equal(await evaluate('window.printInvoked'),true);
  const {data} = await command('Page.printToPDF',{preferCSSPageSize:true});
  const pdf = join(profile,'resume.pdf');
  await writeFile(pdf,Buffer.from(data,'base64'));
  const pdfText = execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8'});
  assert.match(pdfText,/Junior Data Analyst/);
  assert.match(pdfText,/сату кестесін талдау/);
  assert.match(pdfText,/Python/);
  assert.doesNotMatch(pdfText,/Сохранить|Excel|Tech Cup|Invented Corp/);

  await set('#language','en','change');
  await click('[data-page="assistant"]');
  assert.match(await evaluate(`${css(action('generate-draft'))}.textContent`),/Generate CV draft/);
  await set('#language','ru','change');
  assert.match(await evaluate(`${css(action('generate-draft'))}.textContent`),/Создать черновик/);
  await click(action('toggle-theme'));
  assert.equal(await evaluate('document.documentElement.dataset.theme'),'light');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'),true);

  await click('[data-page="portfolio"]');
  await set('#project-name','Synthetic portfolio project');
  await set('#project-desc','A local browser test');
  await click(action('add-project'));
  assert.match(await evaluate('document.querySelector(".project").textContent'),/Synthetic portfolio project/);
  await click('[data-page="video"]');
  assert.match(await evaluate(`${css('#video-script')}.textContent`),/Junior Data Analyst/);
  await evaluate(`(async () => {
    const input=document.querySelector('#video-preview-file');
    const blob=await (await fetch('/assets/careerbrand-intro.mp4')).blob();
    const transfer=new DataTransfer();
    transfer.items.add(new File([blob],'intro.mp4',{type:'video/mp4'}));
    input.files=transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`, true);
  await wait(`${css('#video-preview-player')}?.readyState >= 1`, 'Personal video did not load metadata');
  assert.ok(await evaluate(`${css('#video-preview-player')}.duration`) > 0);
  await click(action('remove-video-preview'));
  assert.equal(await evaluate(`Boolean(${css('#video-preview-player')})`),false);

  await set('#language','kk','change');
  await click('[data-page="market"]');
  await set('#job-query','Python Developer');
  await click(action('jobs'));
  await wait(`${css('#market-results [role="alert"]')}?.textContent.includes('CAPTCHA')`, 'Kazakh CAPTCHA warning did not render');
  assert.equal(await evaluate('document.querySelectorAll("#market-results .job").length'),0);
  assert.equal(await evaluate('Boolean(document.querySelector("#market-results .empty"))'),false);
  assert.doesNotMatch(await evaluate(`${css('#market-results')}.textContent`),new RegExp(challengeMarker));

  await click('[data-page="overview"]');
  await click(action('check-services'));
  await wait(`${css('#diagnostic-output')}?.textContent.includes('403')`,'HeadHunter status did not render');
  assert.match(await evaluate(`${css('#diagnostic-output')}.textContent`),/OAuth токені бапталмаған/);
  assert.doesNotMatch(await evaluate(`${css('#diagnostic-output')}.textContent`),new RegExp(challengeMarker));
  assert.equal(headhunterCalls,2);

  await click('[data-page="market"]');
  const callsBeforeDemo = fixture.requests.length;
  await click(action('defense-demo'));
  assert.equal(await evaluate('document.querySelectorAll("#market-results .job").length'),4);
  assert.match(await evaluate(`${css('#market-results')}.textContent`),/Excel/);
  assert.equal(await evaluate('document.querySelectorAll("#market-results .job a").length'),0);
  assert.equal(fixture.requests.length,callsBeforeDemo);

  const uploadDataset = (title, requirements, synthetic=true) => evaluate(`(() => {
    const input=document.querySelector('#dataset-file');
    const file=new File([JSON.stringify({
      synthetic:${synthetic}, source:'Chromium regression dataset source', vacancies:[
        {title:${JSON.stringify(title)},requirements:${JSON.stringify(requirements)}},
        {title:'Spreadsheet specialist',requirements:'Excel and SQL for reports'}
      ]
    })],'synthetic.json',{type:'application/json'});
    const transfer=new DataTransfer();
    transfer.items.add(file);
    input.files=transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const waitForMarket = title => wait(
    `${css('#market-results')}?.textContent.includes(${JSON.stringify(title)})`, 'Imported dataset did not render'
  );

  await uploadDataset('Private sample', marketMarker+' Python and SQL',false);
  await waitForMarket('Private sample');
  assert.match(await evaluate(`${css('#market-results')}.textContent`),/Chromium regression dataset source/);
  assert.equal(fixture.requests.length,callsBeforeDemo);
  assert.equal(await evaluate(`Boolean(${css('#market-results .agent-ai-body')})`),false);

  await click('[data-page="assistant"]');
  const send = async message => {
    const before = fixture.requests.length;
    await set('#chat-input',message);
    await click('#chat-form button');
    await until(()=>fixture.requests.length===before+1,'Chat did not reach the local mock');
    await wait(`!${css('#chat-form button')}.disabled`,'Chat response did not finish');
    return JSON.stringify(fixture.requests.at(-1));
  };
  assert.equal(await evaluate(`${css('#chat-market-share')}.checked`),false);
  assert.doesNotMatch(await send('One request without consent'),new RegExp(marketMarker));
  await click('#chat-market-share');
  assert.match(await send('One request with explicit consent'),new RegExp(marketMarker));
  assert.match(await evaluate(`${css('#chat-body')}.textContent`),new RegExp(marketMarker));
  assert.equal(await evaluate(`${css('#chat-market-share')}.checked`),false);
  assert.doesNotMatch(await send('A follow-up without fresh consent'),new RegExp(marketMarker));

  // A grant for one sample cannot carry over to a newly imported file.
  await click('#chat-market-share');
  await click('[data-page="market"]');
  const callsBeforeApprovedImport = fixture.requests.length;
  await click('#dataset-ai-consent');
  await uploadDataset('Approved analysis sample', 'Another sample with Python and SQL');
  await wait(css('#market-results .agent-ai-body'), 'Mock AI market report did not render');
  assert.equal(await evaluate('document.querySelectorAll("#market-results .job").length'),2);
  assert.equal(fixture.requests.length,callsBeforeApprovedImport+1);
  await click('[data-page="assistant"]');
  assert.equal(await evaluate(`${css('#chat-market-share')}.checked`),false);
  assert.doesNotMatch(await send('A new dataset needs fresh chat consent'),/Approved analysis sample|PRIVATE_IMPORT_CONTEXT_FIXTURE/);

  const personalData = () => evaluate(`(() => {
    const {profile,projects,messages}=JSON.parse(localStorage.getItem('careerbrand-v1'));
    return {profile,projects,messages,draft:sessionStorage.getItem('careerbrand-chat-draft')};
  })()`);
  const pendingDraft = 'Keep my unsent personal chat';
  await set('#chat-input',pendingDraft);
  const original = await personalData();
  assert.equal(original.draft,pendingDraft);
  assert.ok(original.messages.length > 0);
  await click('[data-page="overview"]');
  await click(action('demo'));
  await wait(css('#demo-workspace-banner'), 'Sample workspace did not open');
  assert.equal(await evaluate(`${css('#field-name')}.value`),'Айдана Әли');
  await set('#field-name','Edited example only');
  await click('[data-page="assistant"]');
  assert.equal(await evaluate(`${css('#chat-input')}.value`),'');
  assert.doesNotMatch(await evaluate(`${css('#chat-body')}.textContent`),/One request with explicit consent/);
  await set('#chat-input','Sample draft');
  assert.deepEqual(await personalData(),original);
  await click(action('exit-demo'));
  await wait(`!${css('#demo-workspace-banner')} && ${css('#chat-input')}`,'Personal workspace did not reopen');
  assert.equal(await evaluate(`${css('#chat-input')}.value`),pendingDraft);
  assert.deepEqual(await personalData(),original);

  await click('[data-page="resume"]');
  assert.equal(await evaluate(`${css('#field-role')}.value`),'Junior Data Analyst');
  await click('[data-page="portfolio"]');
  assert.match(await evaluate(`${css('.project')}.textContent`),/Synthetic portfolio project/);
  await click('[data-page="media"]');
  assert.match(await evaluate(`${css('.promo-video source')}.src`),/careerbrand-intro\.mp4$/);

  console.log('Chromium passed: 503, editable chat, retry, safe Markdown, clear, consent, draft, denied fact exclusion, conflict protection, persistent CV edits, PDF text, 390px layout, languages, theme, portfolio, video script and local playback, HeadHunter CAPTCHA diagnostics, sourced and AI market reports, per-request market consent, isolated sample workspace, and media.');
} finally {
  socket?.close();
  if (browser.pid && browser.exitCode===null && browser.signalCode===null) {
    const exit = once(browser,'exit');
    browser.kill();
    await exit;
  }
  await fixture.stop();
  await rm(profile,{recursive:true,force:true});
}
