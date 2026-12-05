/* Real Chromium smoke tests. The server uses local dev auth and a fake AI provider. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
      const context=await browser.newContext({viewport,isMobile:viewport.width<500,hasTouch:viewport.width<500});
      await context.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:8765/')?route.continue():route.abort());
      const page=await context.newPage();
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('dialog',dialog=>dialog.accept());
      await page.addInitScript(()=>{
        localStorage.setItem('mozai.guide.v1:guest','done');
      });
      await page.goto('http://127.0.0.1:8765/',{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>window.MosaicCore&&window.MosaicProjects&&window.MozAIArchive&&window.MosaicDiskCache?.stats().ready&&window.MosaicRecovery?.status().ready,{},{timeout:30000});
      const result=await page.evaluate(async()=>{
        const core=window.MosaicCore,{state,makeCanvas}=core;
        const frame=(w,h,color)=>{const c=makeCanvas(w,h),ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,w,h);return c;};
        state.reference=frame(128,128,'#ffffff');state.rawBase=state.reference;
        core.setMaster(frame(128,128,'#ffffff'),'Optimization smoke',false);
        const mask=makeCanvas(128,128),mc=mask.getContext('2d');mc.fillStyle='#fff';mc.fillRect(20,20,50,50);
        const group=core.newGroup(mask,'Region');group.name='Test object';group.manualName=true;
        for(const [id,color] of [['p1','#ff0000'],['p2','#0000ff']]){
          const sourceId='source-'+id;
          state.sources.set(sourceId,{id:sourceId,name:id,canvas:frame(50,50,color),crop:{x:20,y:20,width:50,height:50},revealComplete:true});
          state.patches.set(id,{id,sourceId,groupId:group.id,mask,bbox:{x:20,y:20,w:50,h:50},name:id,manualName:true});
          group.patchIds.push(id);group.active=id;
          core.refreshGroupFootprint(group);core.renderGroups();core.render();
        }
        group.active='p1';state.selectedPatchId=null;state.selectionTargetPatchId=null;state.editingPatchId=null;state.undo=[];state.redo=[];
        core.refreshGroupFootprint(group);core.renderGroups();core.render();
        const pixel=()=>Array.from(core.composeApprovedCanvas().getContext('2d').getImageData(40,40,1,1).data);
        const before=pixel();
        const data=await window.MosaicProjects.buildProjectData({binary:true});
        const v2=await window.MozAIArchive.encode(data);
        const restored=await window.MosaicProjects.loadProjectFile(new File([v2],'smoke.moz'),{recovery:true});
        if(!restored)throw Error('V2 load: '+document.getElementById('toast').textContent);
        const initial=pixel(),active=state.groups[0].active;
        const inactive=state.sources.get('source-p2');
        const lazy=inactive?.canvas===null&&Boolean(inactive.canvasDiskKey);
        const chosen=await core.chooseGroupOption(state.groups[0],'p2');
        const switched=pixel();
        const v1=await window.MosaicProjects.buildProjectData();
        const legacy=await window.MosaicProjects.loadProjectFile(new File([JSON.stringify(v1)],'legacy.moz'),{recovery:true});
        const legacyPixel=pixel();
        const large=frame(1100,1100,'transparent'),lc=large.getContext('2d');lc.fillStyle='#fff';lc.fillRect(20,30,40,50);
        const box=await window.MozAIMaskBounds.bounds(large,core.exactMaskBoundingBox);
        return {before,initial,active,lazy,chosen,switched,legacy,legacyPixel,box,versions:[v1.version,data.version]};
      });
      assert.deepEqual(result.before,[255,0,0,255]);assert.deepEqual(result.initial,result.before);
      assert.equal(result.active,'p1');assert.equal(result.chosen,true);assert.deepEqual(result.switched,[0,0,255,255]);
      assert.equal(result.legacy,true);assert.deepEqual(result.legacyPixel,result.switched);
      assert.deepEqual(result.box,{x:20,y:30,w:40,h:50});
      assert.equal(result.lazy,true,'Inactive asset was not deferred');
      assert.deepEqual(errors,[],'Browser script errors');
      console.log(JSON.stringify({viewport,...result}));
      await context.close();
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
