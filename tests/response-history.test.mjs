import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {historyDescriptor,captureHistory,cleanContextTokens,rememberContextToken,contextCandidates} from '../response-history.mjs';
const crop={x:1,y:2,width:128,height:128,imageWidth:512,imageHeight:512};
const patches=new Map([['2',{id:'2',sourceId:'s2'}],['3',{id:'3',sourceId:'s3'}],['4',{id:'4',sourceId:'s4',awaitingResult:true}]]);
const frame=value=>({width:2,height:2,getContext:()=>({getImageData:()=>({data:new Uint8ClampedArray(16).fill(value)})})});
const frames=(value=1,mask=2)=>({target:frame(value),base:frame(0),context:frame(value),mask:frame(mask)});
const history=(option,value=1,mask=2)=>captureHistory(historyDescriptor([{id:'sofa',active:option}],patches,new Set(),crop),frames(value,mask),webcrypto);
test('logical history branches from the selected option, not the newest option',async()=>{
 const original=await history(null,0),two=await history('2'),three=await history('3',3);
 const pending=await captureHistory(historyDescriptor([{id:'sofa',active:'2'},{id:'pending',active:'4'}],patches,new Set(),crop),frames(),webcrypto);
 assert.equal(pending.stateId,two.stateId);
 assert.notEqual(original.stateId,two.stateId);
 assert.notEqual(three.stateId,two.stateId);
 assert.deepEqual(await history('2'),two);
 assert.deepEqual(await history(null,0),original);
 assert.notEqual((await history('2',1,3)).stateId,two.stateId);
 const changed=await history('2',8);
 assert.equal(changed.stateId,two.stateId);
 assert.notEqual(changed.guards.context.pixels,two.guards.context.pixels);
});

test('anchor history retains more than 64 unique states and only sends relevant live candidates',()=>{
 const now=1700000000000;
 const token=(index,state,expiry=now+10000)=>['resp_root'+index,index.toString(16).padStart(64,'0'),expiry,'a'.repeat(64),'b'.repeat(96),state.repeat(64)].join('.');
 const oldest=token(1,'1');
 let all=[oldest];
 for(let i=2;i<=200;i++)all=rememberContextToken(all,token(i,'2'),now);
 assert.equal(all.length,200);
 assert.deepEqual(contextCandidates(all,{stateId:'1'.repeat(64)},0,now),[oldest]);
 assert.equal(contextCandidates(all,{stateId:'2'.repeat(64)},0,now).length,199);
 assert.equal(contextCandidates(all,null,0,now).length,0);
 assert.equal(cleanContextTokens([...all,oldest,token(201,'3',now-1)],now).length,200);
 assert.deepEqual(contextCandidates(all,{stateId:'1'.repeat(64)},3900000,now),[]);
 assert.equal(all.length,200);
});
