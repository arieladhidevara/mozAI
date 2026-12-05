const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
test('admin portal script parses and initializes without duplicate declarations',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../admin.js'),'utf8');
 const nodes=new Map();
 const node=id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id)};
 const window={MosaicAccount:{current:()=>null,ready:()=>Promise.resolve(null)},addEventListener(){}};
 const context=vm.createContext({window,document:{getElementById:node}});
 const script=new vm.Script(source,{filename:'admin.js'});
 script.runInContext(context);
 await Promise.resolve();
 assert.equal(typeof node('adminRefresh').onclick,'function');
 assert.equal(vm.runInContext('prettyMoney(0.123456)',context),'$0.12346');
 assert.equal(vm.runInContext('costSummary({estimated_cost_usd:0.12,unknown_cost_records:2})',context),'$0.12000 + unknown (2)');
 assert.equal(vm.runInContext("usageRow({model:'gpt-image-2.6-sunburst',operation:'edit',usage_details:{responses_api:1,context_reused:1}}).api",context),'Responses (historical)');
});

test('usage history preserves historical API labels and estimate status in eight columns',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../admin.js'),'utf8');
 const context=vm.createContext({window:{MosaicAccount:{current:()=>null,ready:()=>Promise.resolve(null)},addEventListener(){}},document:{getElementById:()=>({})}});
 new vm.Script(source).runInContext(context);
 const result=vm.runInContext("usageRow({operation:'edit',model:'gpt-image-2.6-sunburst',quality:'high',status:'success',duration_ms:1234,total_tokens:5000,input_tokens:3000,output_tokens:2000,estimated_cost_usd:0.1,usage_details:{responses_api:1,context_reused:0,anchor_miss_reason:2,anchor_changed_fields:8,anchor_candidates:2,cost_upper_estimate:1}})",context);
 assert.equal(result.api,'Responses (historical)');
 assert.equal(result.estimated_cost,'$0.10000 (standard rates)');
 assert.equal(result.duration,'1.23s');
 assert.equal(Object.keys(result).filter(key=>!key.startsWith('_')).length,8);
 assert.match(result._details,/Input: 3,000/);
});

test('admin timestamps display local time with daylight saving and correct date rollover',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../admin.js'),'utf8');
 const context=vm.createContext({window:{MosaicAccount:{current:()=>null,ready:()=>Promise.resolve(null)},addEventListener(){}},document:{getElementById:()=>({})}});
 new vm.Script(source).runInContext(context);
 assert.match(vm.runInContext("localTime('2026-12-05T07:30:00Z','America/Los_Angeles')",context),/Dec 4, 2026.*11:30:00 PM PST/);
 assert.match(vm.runInContext("localTime('2026-07-05T06:30:00Z','America/Los_Angeles')",context),/Jul 4, 2026.*11:30:00 PM PDT/);
 assert.equal(vm.runInContext('localTime(null)',context),'—');
});

test('directory sorting uses raw numeric values and leaves unknown costs last',()=>{const source=fs.readFileSync(path.join(__dirname,'../admin.js'),'utf8');const context=vm.createContext({window:{MosaicAccount:{current:()=>null,ready:()=>Promise.resolve(null)},addEventListener(){}},document:{getElementById:()=>({})}});new vm.Script(source).runInContext(context);assert.equal(vm.runInContext("numericOrder([{id:'a',_sort:{cost:null}},{id:'b',_sort:{cost:2}},{id:'c',_sort:{cost:10}}],'cost').map(r=>r.id).join(',')",context),'c,b,a');});
