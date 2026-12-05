const test=require('node:test');
const assert=require('node:assert/strict');
const {normalize,imageURL}=require('../lib/material-library-handler');
const host='https://acg-img.sfo3.cdn.digitaloceanspaces.com/';
test('normalizes library images and prefers a flat color reference',()=>{
  const asset={assetId:'Wood001',title:'Wood',previews:{'512':host+'Wood001.png'},maps:{baseColor:host+'Wood001_Color.jpg'}};
  assert.deepEqual(normalize({assets:[asset]}),[{id:'Wood001',title:'Wood',thumbnail:host+'Wood001.png',reference:host+'Wood001_Color.jpg'}]);
});
test('rejects arbitrary image proxy URLs',()=>{
  for(const url of ['http://ambientcg.com/a.png','https://localhost/a.png','https://ambientcg.com.evil.com/a.png','https://ambientcg.com/a.zip','https://user@ambientcg.com/a.png'])assert.equal(imageURL(url),null);
});
test('v2 metadata fallback and malformed assets',()=>{
  assert.equal(normalize({foundAssets:[{assetId:'Stone001',previewData:{'512-PNG':host+'Stone001.png'}},{assetId:'invalid!',previewData:{url:host+'bad.png'}}]}).length,1);
  assert.throws(()=>normalize({error:'bad'}));
});

test('accepts current ambientCG media CDN thumbnails and prefers them for the grid',()=>{
  const url='https://acg-media.struffelproductions.com/file/ambientCG-Web/media/thumbnail/512-PNG/Metal063.png';
  assert.equal(imageURL(url),url);
  assert.deepEqual(normalize({assets:[{id:'Metal063',title:'Metal 063',thumbnails:{'512-PNG':{url}}}]}),[{id:'Metal063',title:'Metal 063',thumbnail:url,reference:null}]);
  assert.equal(imageURL('https://acg-media.struffelproductions.com.evil.org/file/Metal063.png'),null);
});

test('extracts real flat color map from v3 preview metadata, never a sphere',()=>{
  const thumbnail='https://acg-media.struffelproductions.com/file/ambientCG-Web/media/thumbnail/256-PNG/Wood099.png';
  const color='https://f003.backblazeb2.com/file/ambientCG-Web/media/surface-preview/Wood099/Wood099_SQ_Color.jpg?66781';
  const preview={type:'pbr-one-material-shading',url:'https://releases.pbr.one/main/material-shading.html#normal_type=directx&color_url='+color+'&normal_url='+color.replace('_Color','_NormalDX')};
  assert.deepEqual(normalize({assets:[{id:'Wood099',thumbnails:{'256-PNG':thumbnail},previews:[preview],maps:['color','normal']}]}),[{id:'Wood099',title:'Wood099',thumbnail,reference:color}]);
  assert.equal(imageURL(color.replace('_Color','_NormalDX')),null);
  assert.equal(imageURL('https://f003.backblazeb2.com/file/other/private_Color.jpg'),null);
});

test('material drag uses pointer capture and a standalone circular ghost, never a native tile snapshot',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const js=fs.readFileSync(path.join(__dirname,'../materials.js'),'utf8');
  const css=fs.readFileSync(path.join(__dirname,'../materials.css'),'utf8');
  assert.match(js,/b\.draggable=false/);
  assert.match(js,/b\.setPointerCapture/);
  assert.match(js,/ghost=document\.createElement\('img'\)/);
  assert.doesNotMatch(js,/setDragImage/);
  assert.match(css,/clip-path:circle\(50% at 50% 50%\)!important/);
  assert.match(css,/background:transparent!important/);
});

test('unified catalog keeps descriptive names, matches tags, and never mixes asset IDs',()=>{
  const {polyMatches,polyColor,combineMaterials}=require('../lib/material-library-handler');
  const catalog={walnut_veneer:{type:1,name:'Walnut Veneer',tags:['wood'],download_count:100},oak:{type:1,name:'Oak',tags:['wood']},model:{type:2,name:'Walnut Table',tags:['wood']}};
  const p=polyMatches(catalog,'walnut wood');
  assert.equal(p.length,1);assert.equal(p[0].id,'ph_walnut_veneer');assert.equal(p[0].reference,null);
  const url='https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/walnut_veneer/walnut_veneer_diff_1k.jpg';
  assert.equal(polyColor({diff:{'1k':{jpg:{url,size:123}}}}),url);
  assert.equal(polyColor({nor_gl:{'1k':{jpg:{url}}}}),null);
  assert.equal(combineMaterials([{id:'Wood001',title:'Wood 001'}],p,'walnut')[0].id,'ph_walnut_veneer');
});

test('touch starts on the material thumbnail, not only the small handle, and movement survives capture changes',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const js=fs.readFileSync(path.join(__dirname,'../materials.js'),'utf8');
  const css=fs.readFileSync(path.join(__dirname,'../materials.css'),'utf8');
  assert.doesNotMatch(js,/e\.pointerType!=='mouse'&&!e\.target\.closest/);
  assert.match(js,/document\.addEventListener\('pointermove'/);
  assert.match(js,/document\.addEventListener\('pointerup'/);
  assert.match(css,/\.material-tile img\{pointer-events:auto!important;touch-action:none!important/);
});

test('material tap opens the flat image preview, while a drag only performs the drop',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const js=fs.readFileSync(path.join(__dirname,'../materials.js'),'utf8');
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  assert.match(html,/id="materialPreviewDialog"/);
  assert.match(js,/const item=await resolveFlat\(asset\)/);
  assert.match(js,/if\(!p\.started\)\{[\s\S]*?showMaterialPreview\(p\.asset\)[\s\S]*?return;[\s\S]*?\}\s*void completeDrop/);
  assert.match(js,/materialDialog\.showModal\(\)/);
});

test('material dimensions normalize to meters, never invent missing dimensions',()=>{
  const {normalize,polyMatches}=require('../lib/material-library-handler');
  const a={assetId:'Brick1',thumbnailData:{url:host+'Brick1.png'},dimensionX:120,dimensionY:60};
  assert.deepEqual(normalize([a])[0].size,{widthM:1.2,heightM:0.6});
  assert.equal(normalize([{...a,dimensionY:null}])[0].size,undefined);
  const p=polyMatches({brick:{name:'Brick',type:1,dimensions:[1200,600]}},'brick');
  assert.deepEqual(p[0].size,{widthM:1.2,heightM:0.6});
});
test('material scale accompanies regional prompt and manual reference generation',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const js=fs.readFileSync(path.join(__dirname,'../premium.js'),'utf8');
  assert.match(js,/createRegionRequest\(withMaterialScale\(prompt,\[file\]\)/);
  assert.match(js,/createRegionRequest\(withMaterialScale\(prompt,referenceFiles\)/);
  assert.match(js,/tile\/repeat the texture naturally/);
});

test('ambientCG v3 dimensions are centimeters, zero means unknown',()=>{
  const a={id:'Wood092',thumbnailData:{url:host+'Wood092.png'},dimensions:{width:80,height:80,depth:0}};
  assert.deepEqual(normalize([a])[0].size,{widthM:0.8,heightM:0.8});
  assert.equal(normalize([{...a,dimensions:{width:0,height:0,depth:0}}])[0].size,undefined);
});

test('material import reads only saved material lists and promotes used imports',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const project=fs.readFileSync(path.join(__dirname,'../project-file.js'),'utf8');
  const ui=fs.readFileSync(path.join(__dirname,'../materials.js'),'utf8');
  const read=project.slice(project.indexOf('async function readProjectMaterials('),project.indexOf('async function loadProjectFile('));
  assert.match(read,/data\.state\.projectMaterials/);
  assert.match(read,/data\.state\.importedMaterials/);
  assert.doesNotMatch(read,/decodeImages|restoreUI|loadProjectFile|Object\.assign/);
  assert.match(project,/'projectMaterials','importedMaterials'/);
  assert.match(ui,/state\.importedMaterials=importedItems\(\)\.filter\(x=>!used\.has\(x\.id\)\)/);
  assert.match(ui,/new Set\(\[\.\.\.projectItems\(\),\.\.\.importedItems\(\)\]/);
});
