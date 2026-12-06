const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const mobile=read('workspace-mobile.js');
const css=read('workspace-mobile.css');
const header=read('index.html');
const app=read('app.js');
const auth=read('auth.js');

test('mobile navigation includes Groups, Materials and Assistant, no Settings or panel expand',()=>{
  assert.match(mobile,/const tabs=\['groups','materials','ai'\]/);
  const nav=mobile.slice(mobile.indexOf('nav.innerHTML=[',mobile.indexOf('/* Mobile v2:')),mobile.indexOf('function syncAssistantContext()'));
  assert.equal((nav.match(/data-mobile-tab=/g)||[]).length,3);
  assert.match(nav,/Materials/);
  assert.match(read('materials.css'),/data-mobile-tab=materials/);
  assert.match(mobile,/MosaicMaterials\?\.setTab/);
  assert.match(nav,/Groups/);
  assert.match(nav,/Assistant/);
  assert.doesNotMatch(nav,/Settings|selected area|mobileExpandPane/i);
  assert.doesNotMatch(mobile,/const aiChoices|function aiView|const expandButton|toggleExpand\(/);
});

test('contextual Assistant switches between the saved selection and the full-image composer without tabs',()=>{
  assert.match(mobile,/function syncAssistantContext\(\)/);
  assert.match(mobile,/showQuickPrompt\?\.\(undefined,true,false\)/);
  assert.match(mobile,/editPane\.dataset\.composer=/);
  assert.match(css,/#mobileEditPane\[data-composer=area\]>\.composition-chat\{display:none!important\}/);
  assert.match(css,/#mobileEditPane\[data-composer=full\]>#quickAreaPromptForm\{display:none!important\}/);
  assert.match(css,/#mobileEditPane \.chat-prompt-row,\s*#mobileEditPane #quickAreaPromptForm \.prompt-input-row/);
});

test('keyboard relocates only the composer while the canvas viewport keeps its stable height',()=>{
  assert.match(mobile,/let restingHeight=window\.innerHeight/);
  assert.match(mobile,/--moz-mobile-visible-bottom/);
  assert.match(mobile,/--moz-mobile-screen-height/);
  assert.match(css,/top:calc\(var\(--moz-mobile-visible-bottom,100svh\) - 101px\)!important/);
  assert.match(css,/html\.moz-keyboard-open #inspectorPanel\s*\{\s*position:fixed!important/);
  assert.match(css,/html\.moz-keyboard-open #mobileEditPane \.quick-group-options/);
  assert.doesNotMatch(mobile,/requestAnimationFrame\(keepComposerVisible\)/);
});

test('project rename uses icon and autosaves on blur or Enter, without extra rename button',()=>{
  assert.match(header,/id="projectRenameToggle"[^>]*aria-label="Rename project"/);
  assert.match(header,/id="projectNameInput"[^>]*hidden/);
  assert.doesNotMatch(header,/id="projectRenameForm"|>Rename<\/button>/);
  assert.match(app,/projectNameInput\.addEventListener\('blur',finishProjectRename\)/);
  assert.match(app,/setProjectTitle\(name,true\)/);
  assert.match(app,/MosaicRecovery\?\.markChanged\?\.\(\)/);
  assert.match(app,/projectNameInput\.blur\(\)/);
});

test('top-bar Image AI text is removed but encrypted-key management remains keyboard accessible',()=>{
  assert.doesNotMatch(header,/>Image AI<\/button>/);
  assert.match(header,/id="apiKeyStatusBtn"[^>]*aria-label="Manage OpenAI API key"/);
  assert.match(auth,/button\.innerHTML=/);
  assert.match(auth,/button\.setAttribute\('aria-label',button\.title\)/);
});

test('mobile layout keeps progress in flow and preserves desktop mounts',()=>{
  const polish=read('mobile-layout-polish.css');
  assert.ok(header.indexOf('mobile-layout-polish.css')>header.indexOf('materials.css'));
  assert.match(mobile,/mainPanel\.append\(mobileStatus\)/);
  assert.match(mobile,/mobileStatus\.prepend\(maskHud\)/);
  assert.match(mobile,/maskHud,addGroup,autoCreate,mobileStatus\]\.map\(restorePoint\)/);
  assert.match(polish,/#mobileStatus\{\s*position:static!important/);
  assert.match(polish,/--moz-mobile-panel-height:clamp\(280px,40svh,360px\)/);
  assert.match(polish,/data-mobile-tab=groups\]>\.inspector-bar\{display:none!important\}/);
  assert.match(mobile,/groupSearch\.append\(autoCreate\)/);
  assert.match(mobile,/groupSearch\.append\(addGroup\)/);
});
test('mobile toolbar defaults closed, supports vertical swipe and accessible tap',()=>{
  const polish=read('mobile-layout-polish.css');
  assert.match(mobile,/let toolbarOpen=false/);
  assert.match(mobile,/setToolbarOpen\(dy>0\)/);
  assert.match(mobile,/setToolbarOpen\(!toolbarOpen\)/);
  assert.match(mobile,/aria-expanded/);
  assert.match(polish,/html:not\(\.moz-mobile-tools-open\).*#tools\{display:none!important\}/);
});
test('material rows snap vertically and touch sphere center matches drop point',()=>{
  const polish=read('mobile-layout-polish.css'),materials=read('materials.js');
  assert.match(polish,/scroll-snap-type:y mandatory/);
  assert.match(polish,/nth-child\(3n\+1\)/);
  assert.match(polish,/scroll-snap-stop:always/);
  assert.match(polish,/width:32px!important;height:32px!important/);
  const fn=materials.match(/function materialDragPoint\(e,touch=false\)\{[\s\S]*?\n\}/)[0];
  const dragPoint=new Function(fn+';return materialDragPoint')();
  assert.deepEqual(dragPoint({clientX:120,clientY:200},true),{x:108,y:136});
  assert.deepEqual(dragPoint({clientX:120,clientY:200}),{x:120,y:200});
  assert.match(materials,/completeDrop\(pointerTarget\(e,p.touch\)\)/);
  assert.match(materials,/updateDrag\(pointerTarget\(e,p.touch\)\)/);
});

test('mobile material pickup waits for hold, permits scroll and restores source',()=>{
  const materials=read('materials.js'),polish=read('mobile-layout-polish.css');
  assert.match(materials,/MATERIAL_HOLD_MS=650/);
  assert.match(materials,/hold\.timer=setTimeout/);
  assert.match(materials,/Math\.hypot\(t\.clientX-h\.x,t\.clientY-h\.y\)>9\)cancelTouchHold/);
  assert.match(materials,/b\.classList\.add\('material-picked-up'\)/);
  assert.match(materials,/heldTile\?\.classList\.remove\('material-picked-up'\)/);
  assert.match(materials,/completeDrop\(pointerTarget\(t,true\)\)/);
  assert.match(materials,/touchcancel/);
  assert.match(polish,/material-tile\.material-picked-up img\{\s*transform:scale\(\.32\);opacity:0/);
  assert.match(polish,/touch-action:pan-y!important/);
});
test('mobile assistant, upload and groups use simplified layouts',()=>{
  const polish=read('mobile-layout-polish.css');
  assert.match(polish,/#mobileAssistantContext\{display:none!important\}/);
  assert.match(polish,/#quickAreaPromptForm #quickPromptMorePanel\{\s*position:static!important;inset:auto!important;order:9!important/);
  assert.match(polish,/grid-template-columns:minmax\(0,1fr\) 40px 40px!important/);
  assert.match(polish,/#addRegionBtn\{display:none!important\}/);
  assert.match(polish,/#aiAccountTools\{display:none!important\}/);
  assert.match(polish,/#welcome>#welcomeTitle,#welcome>#welcomeDescription/);
  assert.match(polish,/width:92px!important;min-width:92px!important;height:74px!important/);
  assert.match(header,/id="saveCompactProjectBtn" type="button"><svg/);
  assert.doesNotMatch(read('project-recovery.js'),/Previous session available · Load project to restore/);
  assert.match(read('account.js'),/aiSettings\.textContent='OpenAI API key'/);
});

test('mobile assistant matches selection composer position and uses real arrow',()=>{
  const polish=read('mobile-layout-polish.css');
  assert.match(mobile,/areaSubmit\.textContent='↑'/);
  assert.match(mobile,/areaSubmit\.textContent=areaSubmitDesktopText/);
  assert.match(mobile,/chatForm\.after\(chatThread\)/);
  assert.match(mobile,/chat\.insertBefore\(chatThread,chatForm\)/);
  assert.match(polish,/\.copilot-empty,\s*#inspectorPanel #mobileEditPane \.copilot-context,/);
  assert.match(polish,/\.copilot-thread:not\(:has\(>\.copilot-message,>#copilotGenerationProgress\)\)/);
  assert.match(polish,/#compositionChatForm>\.chat-prompt-row,\s*#inspectorPanel #mobileEditPane #quickAreaPromptForm>\.prompt-input-row\{\s*flex:0 0 68px!important;height:68px!important;min-height:68px!important/);
  assert.match(polish,/\.quick-generate::after\{display:none!important;content:none!important\}/);
  assert.match(mobile,/editPane\.scrollTop=0/);
});
