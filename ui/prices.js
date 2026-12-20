const wmMarket=(()=>{
 const key='rewardPrices.v1',partial=key+'.wm',interval=6*3600000
 const names=Object.keys(rewardCatalog).filter(k=>rewardCatalog[k].slug)
 const dialog=$('priceInit'),dock=$('priceDock')
 const times=window.rewardPriceTimes={}
 const prices=window.rewardPrices={},requests=new Map()
 let busy=false,next=0,completedAt=0,done={},count=0,compact=false,phase='',dirty=false
 function read(k){try{return JSON.parse(localStorage.getItem(k))}catch{return null}}
 function save(k,value){localStorage.setItem(k,JSON.stringify(value))}
 function persist(){
  save(key,{prices,times,source:'Warframe Market',time:completedAt})
 }
 function checkpoint(){
  if(!dirty)return
  save(partial,{time:Date.now(),done,times})
  dirty=false
 }
 function paint(status){
  phase=status
  const finished=status==='完成',failed=status==='暂停'
  const label=finished?'价格已更新':failed?'价格更新暂停':completedAt?'正在更新价格':'正在初始化奖励价格'
  const amount=count+' / '+names.length
  $('priceTitle').textContent=label
  $('priceStage').textContent=failed?'稍后自动重试':'Warframe Market'
  $('priceCount').textContent=amount
  $('dockState').textContent=label
  $('dockCount').textContent=amount
  $('priceOffline').hidden=!failed
  for(const id of ['priceProgress','dockProgress']){
   const bar=$(id)
   if(bar.style)bar.style.transform='scaleX('+(count/Math.max(1,names.length))+')'
  }
  if(finished&&dialog.open)dialog.close()
  dock.hidden=!compact
 }
 function minimize(){
  compact=true
  if(dialog.open)dialog.close()
  dock.hidden=false
 }
 function query(name){
  if(requests.has(name))return requests.get(name)
  const request=window.__TAURI__.core.invoke('wm_price',{name}).then(value=>{
   if(value!==null&&(!Number.isFinite(value)||value<=0))throw Error('无效报价')
   if(value!==null){prices[name]=value;times[name]=Date.now()}
   if(busy){
    if(!Object.hasOwn(done,name))count++
    done[name]=value
    dirty=true
   }
   return value
  }).finally(()=>requests.delete(name))
  requests.set(name,request)
  return request
 }
 async function live(items){
  const unique=[...new Set(items.map(x=>x.name).filter(n=>rewardCatalog[n]?.slug))]
  if(!unique.length)return false
  // Queue this round together, ahead of the next background request.
  const results=await Promise.allSettled(unique.map(query))
  if(!results.some(r=>r.status==='fulfilled'&&r.value>0))return false
  try{persist();checkpoint()}catch{$('roundWarning').textContent='价格缓存保存失败'}
  return true
 }
 async function update(){
  if(busy)return
  busy=true
  const saved=read(partial)
  done=saved?.done&&Date.now()-saved.time<interval? saved.done:{}
  const remaining=names.filter(name=>!Object.hasOwn(done,name))
  count=names.length-remaining.length
  for(const name of names)if(done[name]>0){
   const stamp=saved.times?.[name]??saved.time
   if(stamp>=(times[name]||0)){prices[name]=done[name];times[name]=stamp}
  }
  if(completedAt)compact=true
  paint('更新')
  if(!compact&&!dialog.open)dialog.showModal?.()
  let failures=0
  const retried=new Set()
  try{
   for(const name of remaining){
    if(Object.hasOwn(done,name))continue
    try{await query(name)}
    catch{
     if(++failures>=4)break
     if(!retried.has(name)){retried.add(name);remaining.push(name)}
     continue
    }
    failures=0
    paint('更新')
    if(count%10===0)checkpoint()
   }
   if(count<names.length||!Object.values(done).some(n=>n>0)){
    if(count===names.length){done={};dirty=true}
    checkpoint()
    throw Error('未完成')
   }
   completedAt=Date.now()
   persist()
   dirty=false
   localStorage.removeItem?.(partial)
   next=completedAt+interval
   paint('完成')
   if($('mrRows')&&typeof renderMastery==='function')renderMastery(stock.snapshot)
  }catch{
   next=Date.now()+30*60000
   paint('暂停')
  }finally{busy=false;window.refreshRewards()}
 }
 function init(){
  dialog.oncancel=e=>{e.preventDefault();minimize()}
  $('priceMin').onclick=$('priceOffline').onclick=minimize
  dock.onclick=()=>{
   compact=false;dock.hidden=true
   if(phase!=='完成')dialog.showModal?.()
  }
  const cache=read(key)
  if(cache?.source==='Warframe Market'&&cache.prices){
   for(const name of names)if(Number.isFinite(cache.prices[name])&&cache.prices[name]>0){prices[name]=cache.prices[name];times[name]=cache.times?.[name]||cache.time}
   if(Object.keys(prices).length&&cache.time>0&&cache.time<=Date.now()){
    completedAt=cache.time;next=completedAt+interval
   }
   window.refreshRewards()
  }
  const check=()=>{if(Date.now()>=next)update()}
  check()
  window.setInterval?.(check,60000)
  window.addEventListener?.('pagehide',checkpoint)
 }
 return {init,live}
})()
wmMarket.init()
