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
async function scan(path,kind){
 if(busy)return false
 busy=true
 window.paintModelBusy?.()
 $('cards').replaceChildren()
 $('info').textContent='正在识别…'
 if(kind==='reward')data=null
 try{
 const result=await window.__TAURI__.core.invoke('recognize',{path,kind})
 if(kind!=='reward'){
 const pre=document.createElement('pre')
 pre.textContent=JSON.stringify(result,null,2)
 $('cards').append(pre)
 }else{
 const names=(result.replacements||[]).filter(n=>typeof n==='string'&&n.trim())
 if(!names.length)throw Error('未找到奖励名称')
 data={relicRewards:names.map((name,i)=>({name,displayName:result.labels?.[i]||name})),globalData:{platinum:-1,ducats:-1}}
 expires=Date.now()+15000
 api.onRelicOpenRequest.fire()
 if(!path)await window.__TAURI__.core.invoke('overlay',{labels:data.relicRewards.map(r=>r.displayName)})
 }
 $('info').textContent='识别完成 · '+new Date().toLocaleTimeString()
 return true
 }catch(e){$('info').textContent=String(e);return false}
 finally{busy=false;window.checkModel?.()}
}
api.onRelicOpenRequest.addListener(()=>api.GetRelicWindowData(false,(ok,str)=>{
 if(ok)for(const item of JSON.parse(str).relicRewards){
 const card=document.createElement('article')
 card.textContent=item.displayName
 $('cards').append(card)
 }
}))
api.onRelicScreenshotRequest.addListener(()=>api.SetNewRelicScreenshot('',false))
window.__TAURI__?.event.listen('reward',()=>{
 if($('auto').checked)setTimeout(()=>{if($('auto').checked)api.onRelicScreenshotRequest.fire()},650)
})
$('run').onclick=()=>{
 const path=$('file').value.trim().replace(/^"|"$/g,''),kind=$('mode').value
 if(path)return scan(path,kind)
 $('info').textContent='请在 3 秒内切换至 Warframe'
 setTimeout(()=>scan('',kind),3000)
}



