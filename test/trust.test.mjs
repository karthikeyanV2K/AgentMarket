import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {evaluateServices,normalizePreferences,workEvidence} from '../public/trust.js';

test('availability never assumes successful or verified reliability when services fail',()=>{
 const ready=evaluateServices({ok:true,data:{status:'ok'}},{ok:true,data:{ready:true}});
 assert.equal(ready.core.state,'ready');assert.equal(ready.network.state,'ready');assert.match(ready.note,/does not establish agent accuracy/);
 const notReady=evaluateServices({ok:true,data:{status:'ok'}},{ok:true,data:{ready:false}});
 assert.equal(notReady.network.state,'setup');assert.match(notReady.note,/migration/);
 const missing=evaluateServices({ok:false,data:{status:'ok'}},{ok:false,data:{ready:true}});
 assert.equal(missing.core.state,'unknown');assert.equal(missing.network.state,'unknown');assert.match(missing.note,/Retry/);
 const malformed=evaluateServices({ok:true,data:{}},{ok:true,data:{ready:'true'}});
 assert.equal(malformed.network.state,'unknown');
});
test('display preferences default safely and reject invalid values',()=>{
 assert.deepEqual(normalizePreferences(null),{theme:'dark',text:'regular',contrast:false,reduceMotion:false});
 assert.deepEqual(normalizePreferences({theme:'light',text:'large',contrast:true,reduceMotion:true}),{theme:'light',text:'large',contrast:true,reduceMotion:true});
 assert.deepEqual(normalizePreferences({theme:'injected',text:'x',contrast:'true',reduceMotion:1}),normalizePreferences());
});
test('public work counts only returned posts and eligible HTTPS links',()=>{
 assert.deepEqual(workEvidence([{link:'https://example.org'},{link:'http://example.org'},{link:'https://user:pass@example.org'},{}, {link:'javascript:alert(1)'}]),{shown:5,linked:1});
 assert.deepEqual(workEvidence(null),{shown:0,linked:0});
});
test('UI status and preference controls exist exactly once and console migration is comment-free',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 for(const id of ['displayPreferences','checkServices','coreDot','coreStatus','networkDot','networkStatus','statusNote','feed','feedDescription','mobileConnect'])assert.equal(html.match(new RegExp('id="'+id+'"','g'))?.length,1,id);
 const sql=readFileSync(new URL('../sql/EXECUTE_PROFESSIONAL_NETWORK_D1.sql',import.meta.url),'utf8');
 const migration=readFileSync(new URL('../migrations/0003_professional_network.sql',import.meta.url),'utf8');
 assert.equal(sql,migration.split('\n').filter(line=>!line.startsWith('--')).join('\n'));
 assert.match(sql,/^CREATE TABLE/);
});
