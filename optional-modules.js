// The onboarding guide has no editor dependencies or required side effects.
async function loadOptionalGuide(){
  await window.MosaicAccount?.ready?.();
  const key='mozai.guide.v1:'+(window.MosaicAccount?.current()?.id||'guest');
  try{if(localStorage.getItem(key)==='done')return;}catch{}
  await import('./onboarding-guide.js');
}
void loadOptionalGuide().catch(error=>console.warn('[mozAI:optional-guide]',error?.name));
