import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const source=await readFile(new URL('../app.js',import.meta.url),'utf8');

test('public pages omit defense tools, administration and author setup',()=>{
 assert.doesNotMatch(source,/MVP v13|data-action="(?:check-services|probe-ai|save-demo-code|defense-demo|export-backup)"|id="meta-\$\{/);
 const media=source.slice(source.indexOf('function media(){'),source.indexOf('function research(){'));
 assert.doesNotMatch(media,/ambientNote|authorIntro/);
 for(const asset of ['career-story.mp4','careerbrand-tour.mp4','career-ambient.mp3'])assert.ok(media.includes(asset));
});

test('public assistant retains chat, consent and rate-limit handling',()=>{
 assert.match(source,/id="chat-form"/);
 assert.match(source,/id="chat-share"/);
 assert.match(source,/errorGUEST_LIMIT:/);
 assert.match(source,/errorGUEST_RATE_LIMIT:/);
});
