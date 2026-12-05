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
