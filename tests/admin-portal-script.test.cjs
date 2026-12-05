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
 assert.equal(vm.runInContext("usageRow({model:'gpt-image-2.6-sunburst',operation:'edit',usage_details:{responses_api:1,context_reused:1}}).session",context),'Reused');
});
