import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('no guest banner or admin code field on public CV and advisor pages',async()=>{
 const s=await readFile(new URL('../app.js',import.meta.url),'utf8');
 const access=s.slice(s.indexOf('function accessPanel(){'),s.indexOf('function aiProbeMarkup(){'));
 assert.match(access,/if\(!demoProtected \|\| publicGuestMode\) return ''/);
 assert.doesNotMatch(access,/guestWelcome|guestExhausted|notice.*guest/);
 assert.match(access,/function adminControlsPanel\(\)/);
 assert.match(access,/if\(!publicGuestMode \|\| !demoProtected\)return ''/);
 const start=s.indexOf('function assistant(){');
 const end=s.indexOf('function apiHeaders(',start);
 assert.ok(start>=0&&end>start);
 const advisor=s.slice(start,end);
 assert.match(advisor,/accessPanel\(\)/);
 assert.doesNotMatch(advisor,/adminControlsPanel\(\)/);
 const main=s.slice(s.indexOf('function overview(){'),s.indexOf('function brandStatement(){'));
 assert.match(main,/adminControlsPanel\(\)/);
 assert.ok(s.includes("assistantSub:'Түйіндемеңді жақсартып, кәсіби дамуыңа қатысты сұрақтар қой.'"));
 assert.doesNotMatch(s,/assistantSub:'Ережелер бойынша тексеру және API қосылған кезде толыққанды ЖИ әңгімесі.'/);
});

test('guest messaging keeps rate-limit errors but not unsolicited informational banners',async()=>{
 const s=await readFile(new URL('../app.js',import.meta.url),'utf8');
 assert.match(s,/errorGUEST_LIMIT:/);
 assert.match(s,/errorGUEST_RATE_LIMIT:/);
 assert.match(s,/function apiError\(code\)/);
 assert.match(s,/function adminControlsPanel\(\)/);
});
