import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyzeVacancies } from '../agent.mjs';

const assetURL = new URL('../assets/vacancies-almaty-python-2026-11-29.json', import.meta.url);
const appURL = new URL('../app.js', import.meta.url);
const serverURL = new URL('../server.mjs', import.meta.url);

async function sample() {
  return JSON.parse(await readFile(assetURL, 'utf8'));
}

test('dated manual vacancy sample carries provenance and avoids live or synthetic claims', async () => {
  const d=await sample();
  assert.equal(d.synthetic, false);
  assert.equal(d.collectedAt, '2026-11-29');
  assert.match(d.source, /Taylor\\.kz/);
  assert.equal(d.vacancies.length, 7);
  const links=new Set();
  for(const job of d.vacancies) {
    assert.ok(job.title.length >= 3);
    assert.ok(job.employer.length >= 2);
    assert.ok(job.requirements.length >= 12);
    const url=new URL(job.link);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'taylor.kz');
    assert.ok(!links.has(url.href), 'Each source should be unique');
    links.add(url.href);
    assert.equal(job.salary, undefined, 'Do not present estimated salaries as observed');
  }
});

test('existing deterministic analyzer accepts manual sample without making market-wide claims', async () => {
  const d=await sample();
  const result=analyzeVacancies(d.vacancies,{skills:'Python, Git'});
  assert.equal(result.sampleSize, 7);
  assert.ok(result.matchedSkills.some(s=>s.name==='Python'));
  assert.ok(result.matchedSkills.some(s=>s.name==='SQL'));
  assert.equal(result.profileCompared, true);
  assert.equal(result.jobsWithPublishedSalary, 0);
  assert.match(result.method, /Not proficiency/);
});

test('one-click sample uses the same consent-aware import and server asset allowlist', async () => {
  const [app,server]=await Promise.all([readFile(appURL,'utf8'),readFile(serverURL,'utf8')]);
  assert.match(app, /data-action="curated-dataset"/);
  assert.match(app, /async function loadCuratedDataset/);
  assert.match(app, /await importDataset\\(new Blob/);
  assert.match(app, /const aiConsent=document\\.getElementById\\('dataset-ai-consent'\\)/);
  assert.match(server, /files\\.set\\('\/assets\/vacancies-almaty-python-2026-11-29\\.json'/);
});
