import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('project footer includes both authors and their majors in three languages', async ()=>{
 const app=await readFile(new URL('../app.js',import.meta.url),'utf8');
 for (const name of ['Мықтибек Бейбарыссұлтан','Дүйсембек Аслан']) assert.match(app,new RegExp(name,'u'));
 for (const label of ['Жоба авторлары','Авторы проекта','Project authors']) assert.ok(app.includes(label));
 for (const major of ['Әлеуметтану','Менеджмент','Sociology','Management']) assert.ok(app.includes(major));
 assert.match(app,/function foot\(\)/);
 assert.match(app,/PROJECT_CREDITS\[S\.lang\]/);
});

test('README documents named coauthors, instructor is not invented', async ()=>{
 const readme=await readFile(new URL('../README.md',import.meta.url),'utf8');
 assert.ok(readme.includes('Мықтибек Бейбарыссұлтан'));
 assert.ok(readme.includes('Дүйсембек Аслан'));
 assert.ok(readme.includes('аты-жөні әзірге нақтыланбаған'));
 assert.ok(readme.includes('DEFENSE_SPEAKER_NOTES_2026_KK.md'));
});
