import test from 'node:test';
import assert from 'node:assert/strict';
import {generatedImageStats,generatedRegionStats} from '../generated-image.mjs';
test('fully black or transparent provider frames are rejected',()=>{
  assert.equal(generatedImageStats(new Uint8Array(400)).reason,'transparent');
  const black=new Uint8Array(400);for(let i=3;i<black.length;i+=4)black[i]=255;
  assert.equal(generatedImageStats(black).reason,'black');
});
test('dark scenes with detail and black objects in a visible scene remain valid',()=>{
  const image=new Uint8Array(400);for(let i=0;i<100;i++)image.set([0,0,0,255],i*4);
  image.set([24,24,24,255],40);assert.equal(generatedImageStats(image).invalid,false);
  for(let i=0;i<50;i++)image.set([120,100,80,255],i*4);assert.equal(generatedImageStats(image).invalid,false);
});

const pixels=(n,color)=>Uint8Array.from({length:n*4},(_,i)=>color[i%4]);
test('rejects unexpected partial black objects despite valid scene context',()=>{
  const before=pixels(400,[140,90,40,255]),after=before.slice(),mask=pixels(400,[0,0,0,0]);
  for(let i=100;i<200;i++){mask.set([255,255,255,255],i*4);if(i<135)after.set([0,0,0,255],i*4)}
  assert.equal(generatedImageStats(after).invalid,false);
  assert.equal(generatedRegionStats(before,after,mask,{prompt:'make it wood'}).reason,'black-region');
  assert.equal(generatedRegionStats(before,after,mask,{prompt:'ubah jadi hitam'}).invalid,false);
  assert.equal(generatedRegionStats(before,after,mask,{prompt:'black metal'}).invalid,false);
  assert.equal(generatedRegionStats(after,after,mask).invalid,false,'existing dark pixels are not a failure');
});
test('rejects transparent selected pixels even when black was requested',()=>{
  const before=pixels(100,[140,90,40,255]),after=before.slice(),mask=pixels(100,[255,255,255,255]);
  for(let i=0;i<30;i++)after[i*4+3]=0;
  assert.equal(generatedRegionStats(before,after,mask,{prompt:'black metal'}).reason,'transparent-region');
});
test('ignores black pixels outside selection and accepts detailed dark materials',()=>{
  const before=pixels(100,[140,90,40,255]),after=pixels(100,[0,0,0,255]),mask=pixels(100,[0,0,0,0]);
  for(let i=0;i<40;i++){mask.set([255,255,255,255],i*4);after.set([12+i%20,12+i%20,12+i%20,255],i*4)}
  assert.equal(generatedRegionStats(before,after,mask).invalid,false);
});


// Exercise the actual browser crop planner with synthetic canvas dimensions.
import {readFileSync} from 'node:fs';
const premiumSource=readFileSync(new URL('../premium.js',import.meta.url),'utf8');
const cropPlannerSource=premiumSource.slice(
  premiumSource.indexOf('function regionalCropWindow('),
  premiumSource.indexOf('function cropFrame(')
);
const createCropPlanner=new Function('canvas','core',cropPlannerSource+';return {regionalCropWindow,balanceRegionalCrop}');
const cropPlanner=(width,height)=>createCropPlanner({width,height},{exactMaskBoundingBox:mask=>mask});
const contains=(outer,inner)=>outer.x<=inner.x&&outer.y<=inner.y&&outer.x+outer.w>=inner.x+inner.w&&outer.y+outer.h>=inner.y+inner.h;
const within=(box,w,h)=>box.x>=0&&box.y>=0&&box.x+box.w<=w&&box.y+box.h<=h;

test('elongated horizontal and vertical crops use additional real image context',()=>{
  const {balanceRegionalCrop}=cropPlanner(2400,1600);
  const horizontal={x:0,y:1400,w:2400,h:200};
  const vertical={x:2200,y:0,w:200,h:1600};
  for(const original of [horizontal,vertical]){
    const result=balanceRegionalCrop(original,2400,1600);
    assert(contains(result,original));
    assert(within(result,2400,1600));
    assert(Math.max(result.w/result.h,result.h/result.w)<=2);
  }
  assert.deepEqual(balanceRegionalCrop(horizontal,2400,1600),{x:0,y:400,w:2400,h:1200});
  assert.deepEqual(balanceRegionalCrop(vertical,2400,1600),{x:1600,y:0,w:800,h:1600});
});
test('ordinary crops are unchanged and impossible aspect ratios stay in image bounds',()=>{
  const {balanceRegionalCrop}=cropPlanner(2400,1600);
  const normal={x:200,y:300,w:640,h:480};
  assert.deepEqual(balanceRegionalCrop(normal,2400,1600),normal);
  const strip={x:20,y:10,w:1800,h:60};
  const result=balanceRegionalCrop(strip,2400,180);
  assert.deepEqual(result,{x:20,y:0,w:1800,h:180});
  assert(contains(result,strip));
  assert(within(result,2400,180));
});
test('mask bounds are unchanged, edge crops are balanced, and Create framing is preserved',()=>{
  const {regionalCropWindow}=cropPlanner(2400,1600);
  const mask={x:50,y:1530,w:2200,h:40};
  const original={...mask};
  const result=regionalCropWindow(mask);
  assert.deepEqual(mask,original);
  assert(contains(result,mask));
  assert(within(result,2400,1600));
  assert(result.w/result.h<=2);
  const createMask={x:900,y:500,w:300,h:100};
  assert.deepEqual(regionalCropWindow(createMask,true),{x:750,y:350,w:600,h:400});
});
