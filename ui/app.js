const $=id=>document.getElementById(id)
function signal(){
 const subscribers=new Set()
 return {addListener:f=>subscribers.add(f),removeListener:f=>subscribers.delete(f),
 fire:(...args)=>subscribers.forEach(f=>f(...args))}
}
let data=null,expires=0,busy=false
const api={
 onRelicScreenshotRequest:signal(),onRelicOpenRequest:signal(),
 SetNewRelicScreenshot(path,debug,cb){return scan(path,'reward').then(ok=>cb?.(ok))},
 GetRelicWindowData(test,cb){
 const left=Math.max(0,Math.ceil((expires-Date.now())/1000))
 cb(!!data&&left>0,left&&data?JSON.stringify(data):'{}',left)
 }}
window.plugin={get:()=>api}
function rewardStatus(state){
 window.__TAURI__?.core.invoke('reward_status',{state}).catch(()=>{})
}
let activeReward=false
async function scan(path,kind,trigger=null){
 if(kind==='refinement'&&!refreshGuide())return false
 const liveReward=kind==='reward'&&!path
 if(activeReward||busy&&!trigger)return false
 if(liveReward)activeReward=true
 busy=true
 window.paintModelBusy?.()

 $('info').textContent='正在识别…'
 if(kind==='reward')data=null
 try{
 const result=await window.__TAURI__.core.invoke('recognize',{path,kind,trigger})
 if(kind==='refinement'){
 await guideRelics(result.era,!path,true)
 }else if(kind==='reward'){
 const relicRewards=(result.replacements||[]).map((name,i)=>({name,displayName:result.labels?.[i]||name}))
  .filter(x=>typeof x.name==='string'&&x.name.trim())
 if(!relicRewards.length)throw Error('未找到奖励名称')
 data={relicRewards,globalData:{platinum:-1,ducats:-1}}
 expires=Date.now()+15000
 let applyPick
 if(!path)try{
  applyPick=window.recordRound?.(relicRewards)
  if(trigger&&typeof applyPick==='function'){
   window.__TAURI__.core.invoke('selection',{id:trigger,count:relicRewards.length})
    .then(index=>{if($('auto').checked)applyPick(index)})
    .catch(()=>{$('info').textContent='未能推测选取项，请在明细中确认。'})
  }
 }catch{rewardStatus("history_failed")}
 api.onRelicOpenRequest.fire()
 if(!path){
  const labels=()=>guide.rewards(relicRewards)
  const id=await showGuide(labels())
  if(typeof wmMarket!=='undefined'){
   wmMarket.live(relicRewards).then(updated=>{
    if(!updated)return
    applyPick?.updatePrices?.()
    return window.__TAURI__.core.invoke('refresh_overlay',{id,labels:labels()})
   }).catch(()=>rewardStatus('overlay_failed'))
  }
 }
 }
 $('info').textContent='识别完成 · '+new Date().toLocaleTimeString()
 return true
 }catch(e){$('info').textContent=String(e);return false}
 finally{if(liveReward)activeReward=false;busy=false;window.checkModel?.()}
}
api.onRelicScreenshotRequest.addListener(()=>api.SetNewRelicScreenshot('',false))
let lastRewardTrigger=0
window.__TAURI__?.event.listen('reward',({payload})=>{
 if(!$('auto').checked){rewardStatus('skipped_disabled');return}
 if(activeReward||payload<=lastRewardTrigger){rewardStatus('duplicate');return}
 lastRewardTrigger=payload
 rewardStatus('received')
 return scan('','reward',payload)
})
$('run').onclick=()=>{
 const kind='refinement'
 if(kind==='refinement'&&!refreshGuide())return
 $('info').textContent='请在 3 秒内切换至 Warframe'
 setTimeout(()=>scan('','refinement'),3000)
}



const guide=typeof module==='undefined'?RelicGuide:require('./relic-guide.js')
let guideSnapshot=null
const guideItems=()=>guideSnapshot?.items
const showGuide=labels=>window.__TAURI__.core.invoke('overlay',{labels}).catch(e=>{rewardStatus('overlay_failed');throw e})
function setGuideSnapshot(doc){guideSnapshot=doc;refreshGuide()}
function refreshGuide(){
 const ready=!!guideItems()?.some(x=>x.category==='relics'&&x.count>0)
 $('guideShow').disabled=$('guideRefine').disabled=$('guideEra').disabled=!ready
 $('run').disabled=!ready
 return ready
}
refreshGuide()
async function guideRelics(era,live,refine=false){
 if(!refreshGuide())throw Error('请先同步遗物库存')
 const labels=(refine?guide.refine:guide.recommend)(era,guideItems())

 if(!labels.length)throw Error(!guideItems()?'请先同步库存':!era?'未识别时代，请手动选择':'库存中没有匹配该时代的遗物名称')
 if(live)await showGuide(labels)
}
for(const id of ['guideShow','guideRefine'])$(id).onclick=async()=>{
 try{
  await guideRelics($('guideEra').value,true,id==='guideRefine')
  $('info').textContent=$(id).textContent+' · 12 秒'
 }catch(e){$('info').textContent=String(e)}
}
