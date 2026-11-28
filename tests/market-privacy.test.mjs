import test from 'node:test';
import assert from 'node:assert/strict';
import {demoCode, mockGemini} from './helpers/gemini-fixture.mjs';

function post(base, path, body) {
  return fetch(base + path, {
    method:'POST',
    headers:{'Content-Type':'application/json','X-CareerBrand-Access':demoCode},
    body:JSON.stringify(body)
  });
}

test('chat requires a separate, boolean market consent and sends only the listed fields', async t => {
  const fixture = await mockGemini(() => ({text:'Synthetic reply'}));
  t.after(fixture.stop);
  const market = Array.from({length:6}, (_, index) => ({
    title:`market-title-${index}`,
    requirements:`market-requirements-${index}`,
    employer:'excluded-employer',
    link:'https://example.invalid/excluded-link'
  }));
  const body = {
    lang:'kk', messages:[{role:'user',content:'Түйіндеме туралы кеңес бер'}],
    market, shareProfile:true, profile:{name:'Synthetic profile'}
  };

  for (const shareMarket of [undefined, false, 'true', true]) {
    const response = await post(fixture.base, '/api/chat', {...body,shareMarket});
    assert.equal(response.status, 200);
    const input = fixture.requests.at(-1).contents.at(-1).parts[0].text;
    const context = JSON.parse(input.slice(input.lastIndexOf('\n') + 1).split('): ')[1]);
    assert.equal(context.profile.name, 'Synthetic profile');
    assert.deepEqual(context.market, shareMarket === true
      ? market.slice(0,5).map(({title,requirements}) => ({title,requirements}))
      : []);
    assert.doesNotMatch(input, /excluded-employer|excluded-link|market-title-5/);
  }
});

test('imported vacancies reach the AI agent only after consent for that analysis', async t => {
  const fixture = await mockGemini(() => ({text:'Synthetic market analysis'}));
  t.after(fixture.stop);
  const body = {
    vacancies:[
      {title:'Python analyst',requirements:'Python and SQL for analysis'},
      {title:'Spreadsheet analyst',requirements:'Excel and SQL for reporting'}
    ]
  };
  const invalid = await post(fixture.base, '/api/analyze-dataset', {...body,useAI:true,aiConsent:'true'});
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).code, 'AI_CONSENT_REQUIRED');

  const rulesOnly = await post(fixture.base, '/api/analyze-dataset', {...body,useAI:false,aiConsent:false});
  assert.equal(rulesOnly.status, 200);
  assert.equal((await rulesOnly.json()).aiStatus, 'not_requested');
  assert.equal(fixture.requests.length, 0);

  const allowed = await post(fixture.base, '/api/analyze-dataset', {...body,useAI:true,aiConsent:true});
  assert.equal(allowed.status, 200);
  assert.equal((await allowed.json()).aiStatus, 'completed');
  assert.equal(fixture.requests.length, 1);
  assert.match(JSON.stringify(fixture.requests[0]), /Python analyst/);
});
