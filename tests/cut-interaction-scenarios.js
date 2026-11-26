// Real editor pointer events, using an isolated local browser with fixture data.
window.runCutInteractionChecks=async function(){
  const core=window.MosaicCore,{state,canvas,overlay,makeCanvas}=core,cut=window.MosaicObjectCreateCut,checks=[];
  const assert=(value,message)=>{if(!value)throw Error(message)};
  const capture=Element.prototype.setPointerCapture;Element.prototype.setPointerCapture=()=>{};
  const at=(type,x,y,extra={})=>{const r=overlay.getBoundingClientRect();overlay.dispatchEvent(new PointerEvent(type,{bubbles:true,button:0,pointerType:'mouse',pointerId:71,clientX:r.left+x/canvas.width*r.width,clientY:r.top+y/canvas.height*r.height,...extra}))};
  const click=(x,y)=>{at('pointerdown',x,y);at('pointerup',x,y)};
  const key=value=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key:value,bubbles:true}));
  const setup=()=>{
    const frame=makeCanvas(500,400),x=frame.getContext('2d');x.fillStyle='#5080b0';x.fillRect(0,0,500,400);
    state.reference=frame;core.setMaster(frame,'Cut fixture',false);core.updateZoomFit();
    const mask=makeCanvas(500,400),m=mask.getContext('2d');m.fillStyle='#fff';m.fillRect(100,100,240,200);
    const group=core.newGroup(mask,'Furniture');group.name='Table';group.mapPrepared=true;
    core.selectGroupMask(group,{showOutline:true});core.selectTool('cut');return {group,mask};
  };
  const verify=({group,mask})=>{
    const children=state.groups.filter(g=>g.cutParentId===group.id);
    assert(children.length===2,'Cut must create exactly two object masks');
    const rgba=m=>m.getContext('2d').getImageData(0,0,500,400).data;
    const a=rgba(core.groupMask(children[0])),b=rgba(core.groupMask(children[1])),original=rgba(mask);
    for(let i=3;i<a.length;i+=4){assert(!(a[i]&&b[i]),'Cut masks overlap');assert(Boolean(a[i]||b[i])===Boolean(original[i]),'Cut lost or added object pixels')}
  };
  try{
    let fixture=setup(),before=core.composeApprovedCanvas().toDataURL();
    click(210,60);assert(cut.isCutting()&&!fixture.group.mergedInto,'First click committed the cut');
    assert(document.getElementById('cutStartPoint').style.display!=='none','The first clicked point is invisible');
    at('pointermove',350,200);at('pointermove',210,180);click(210,180);
    assert(cut.isCutting()&&!fixture.group.mergedInto,'Intermediate click committed the cut');
    click(210,340);click(210,340);overlay.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    verify(fixture);assert(!cut.isCutting()&&core.composeApprovedCanvas().toDataURL()===before,'Cut changed pixels or left a draft');
    checks.push('Click points stay pending, hover is preview-only, and double-click splits exactly once without changing pixels');
    fixture=setup();at('pointerdown',210,60);at('pointermove',200,130);at('pointermove',220,240);at('pointerup',210,340);verify(fixture);
    checks.push('Holding and dragging records freehand points and splits on release');
    for(const cancel of ['escape','tool','pointercancel','reset']){
      fixture=setup();click(210,60);click(210,340);
      if(cancel==='escape')key('Escape');else if(cancel==='tool')core.selectTool('select');else if(cancel==='reset')core.resetSelection();else at('pointercancel',210,340);
      assert(!cut.isCutting()&&!fixture.group.mergedInto,'Cancellation committed or retained the cut: '+cancel);
    }
    checks.push('Escape, tool change, pointer cancellation and selection reset discard an unfinished cut');
    fixture=setup();click(210,60);click(210,340);key('Enter');verify(fixture);
    checks.push('Enter also finishes a point-based cut');
    fixture=setup();click(210,60);at('pointermove',210,340);at('pointerup',210,340);
    assert(!fixture.group.mergedInto&&cut.isCutting(),'Hover or unrelated release cut an object');key('Escape');
    at('pointerdown',210,60,{pointerType:'touch',pointerId:99});at('pointerdown',210,150,{pointerType:'touch',pointerId:100});at('pointermove',210,220,{pointerType:'touch',pointerId:100});at('pointerup',210,340,{pointerType:'touch',pointerId:100});
    assert(!fixture.group.mergedInto&&cut.isCutting(),'Second touch changed the active cut');at('pointercancel',210,60,{pointerType:'touch',pointerId:99});
    checks.push('Released mouse movement and a different touch pointer cannot accidentally complete a cut');
    fixture=setup();
    const {group}=fixture,paint=window.MosaicPaint;
    const red=await paint.paint(group,'#c52b2b'),blue=await paint.duplicate(group);
    await paint.paint(group,'#285bd1');
    await paint.adjust(group,35,75);
    // Shape metadata and a transformed, adjusted option must also stay clipped.
    state.patches.get(red).geometryObjectMask=fixture.mask;
    const transformed=state.patches.get(blue),b=transformed.bbox;
    transformed.corners=[{x:b.x,y:b.y},{x:b.x+b.w,y:b.y},{x:b.x+b.w,y:b.y+b.h},{x:b.x,y:b.y+b.h}];
    core.invalidateDisplayedMask(transformed);
    core.renderGroups();
    assert(state.patches.get(red).maskOffset,'Fixture must exercise compact option masks');
    const looks=new Map();
    for(const id of [red,blue]){await core.chooseGroupOption(group,id);looks.set(id,core.composeApprovedCanvas().toDataURL())}
    core.selectGroupMask(group);core.selectTool('cut');click(210,60);click(210,340);
    const source=state.sources.get(state.patches.get(red).sourceId),pixels=source.canvas,ensure=window.MosaicDiskCache.ensure;
    let restored=false;source.canvas=null;
    window.MosaicDiskCache.ensure=async(target,field)=>{
      if(target!==source)return ensure(target,field);
      await Promise.resolve();target.canvas=pixels;restored=true;
    };
    try{await cut.endCut()}finally{window.MosaicDiskCache.ensure=ensure}
    assert(restored,'Cut did not restore an inactive option from disk');verify(fixture);
    const children=state.groups.filter(g=>g.cutParentId===group.id);
    const pieceMasks=new Map(children.map(child=>[child.id,core.groupMask(child)]));
    for(const child of children){
      assert(child.patchIds.length===2,'Cut discarded or added an option');
      assert(state.patches.get(child.active).cutFromPatchId===blue,'Cut did not preserve the active option');
    }
    for(const oldId of [red,blue]){
      for(const child of children){
        const patch=child.patchIds.map(id=>state.patches.get(id)).find(p=>p.cutFromPatchId===oldId);
        assert(patch.paintColor===state.patches.get(oldId).paintColor,'Cut lost the option paint color');
        await core.chooseGroupOption(child,patch.id);
        const rgba=m=>m.getContext('2d').getImageData(0,0,500,400).data;
        const actual=rgba(core.displayedPatchMask(patch)),piece=rgba(pieceMasks.get(child.id));
        for(let i=3;i<actual.length;i+=4)assert(!actual[i]||piece[i],'An option escaped its cut piece');
      }
      assert(core.composeApprovedCanvas().toDataURL()===looks.get(oldId),'Inherited options changed the original appearance or position');
    }
    const first=children[0],second=children[1],secondSource=state.patches.get(second.active).sourceId;
    await paint.paint(first,'#31b14b');
    assert(state.patches.get(second.active).sourceId===secondSource,'Painting one child changed the sibling option');
    checks.push('Every compact Paint option survives on both cut children with matching pixels, adjustments and independent editing');
    return {passed:checks.length,checks};
  }finally{cut.cancelCut();Element.prototype.setPointerCapture=capture}
};
