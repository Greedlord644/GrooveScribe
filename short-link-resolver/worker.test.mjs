import {test} from 'node:test';
import assert from 'node:assert/strict';
import {expandShort} from './worker.mjs';
const synthetic='https://gscribe.com/share/Test123';
const dest='https://www.mikeslessons.com/groove/?TimeSig=4/4&Div=16&Tempo=90&S=|o---------------|';
const redirect=location=>new Response(null,{status:302,headers:{Location:location}});
test('takes the cross-origin redirect without fetching the editor page',async()=>{
 let calls=[]; const result=await expandShort(synthetic,async (url,options)=>{calls.push(url);assert.equal(options.redirect,'manual');return redirect(dest);});
 assert.equal(result,new URL(dest).href);assert.deepEqual(calls,[synthetic]);
});
test('blocks arbitrary domains and access to private endpoints',async()=>{
 let calls=[]; const fetcher=async url=>{calls.push(url);return redirect('https://127.0.0.1/');};
 await assert.rejects(expandShort('https://example.com/share/123',fetcher)); assert.equal(calls.length,0);
 await assert.rejects(expandShort(synthetic,fetcher));assert.equal(calls.length,1);
});
test('rejects repeated redirects and failed links',async()=>{
 await assert.rejects(expandShort(synthetic,async()=>redirect(synthetic)));
 await assert.rejects(expandShort(synthetic,async()=>new Response(null,{status:404})));
});
