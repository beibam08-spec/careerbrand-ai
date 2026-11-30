import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const src = await readFile(new URL('../app.js', import.meta.url), 'utf8');
const guide = await readFile(new URL('../FINAL_DEFENSE_GUIDE_KK.md', import.meta.url), 'utf8');
const exam = await readFile(new URL('../EXAM_CHECKLIST_KK.md', import.meta.url), 'utf8');
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');

test('final dashboard labels use language-selected translations and current version', () => {
  for (const lang of ['kk','ru','en']) assert.match(src, new RegExp('\\\\b'+lang+':\\\\{toolsDataEyebrow:'));
  assert.match(src, /tr\('toolsDataEyebrow'\)/);
  assert.match(src, /tr\('careerHeroEyebrow'\)/);
  assert.match(src, /tr\('demoAccessBadge'\)/);
  assert.ok(!src.includes('MVP v11'));
  assert.ok(!src.includes('CB / 09.0'));
});

test('defense guide documents actual provider, HeadHunter failure and honest AI contribution', () => {
  for (const word of ['Gemini','HeadHunter','HTTP 403','Taylor.kz','Codex','ChatGPT','Node.js','PDF']) assert.ok(guide.includes(word), word);
  assert.match(guide, /7–10 минут/);
  assert.match(exam, /генеративті ЖИ музыкасын/);
  assert.match(readme, /FINAL_DEFENSE_GUIDE_KK\.md/);
});
