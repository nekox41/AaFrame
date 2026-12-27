const wmMarket=(()=>{
 const legacyKey='rewardPrices.v1'
 let stageText='',diskState=''
 const times=window.rewardPriceTimes={}
 const prices=window.rewardPrices={}

 const store=MarketCache.create({
  wmItems:typeof wmItems==='undefined'?{}:wmItems,
  rewardCatalog:typeof rewardCatalog==='undefined'?{}:rewardCatalog,
  policy:MarketPolicy,
  history:MarketHistory
 })

 const rewardNames=typeof rewardCatalog==='undefined'?[]:Object.keys(rewardCatalog).filter(k=>rewardCatalog[k].slug)

 function syncCompatMaps(){
  for(const name of rewardNames){
   const info=store.getEstimateInfo(name)
   if(info.price>0){
    prices[name]=info.price
    times[name]=info.observedAt||info.fetchedAt||0
   }else{
    delete prices[name]
    delete times[name]
   }
  }
 }

 window.marketQuotes={
  getEstimate:(item,options)=>store.getEstimate(item,options),
  getEstimateInfo:(item,options)=>store.getEstimateInfo(item,options),
  getLiveQuote:(item,options)=>store.getLiveQuote(item,options),
  setLiveQuote:(item,quote,options)=>store.setLiveQuote(item,quote,options),
  getMarketActivity:item=>store.getMarketActivity(item),
  recordActivity:summary=>store.recordActivity(summary),
  updatePersonalHeat:rounds=>store.updatePersonalHeat(rounds),
  getMarketStatus:()=>store.getMarketStatus(),
  getDiagnostics:()=>({...store.getMarketStatus(),stageText,diskState,queue:queue?.state()}),
  rewards:names=>queue?.rewards(names),
  recordHistory:(id,result)=>{
   const target=store.target(id)
   if(target&&result?.history)acceptUpdate(store.applyStatistics(target,result))
  },
  refresh:(opts={})=>runRefresh(opts)
 }

 window.quoteInfo=name=>{
  const info=store.getEstimateInfo(name)
  if(info.untradeable)return {state:'不可交易',history:'',updated:0,source:null,basis:null}
  if(info.price>0){
   const sourceTag=[info.sourceLabel,info.basisLabel].filter(Boolean).join(' · ')
   return {
    state:info.stale?'参考价较旧':'',
    history:sourceTag,
    updated:info.observedAt||info.fetchedAt||0,
    source:info.source,
    basis:info.basis,
    volume:info.volume
   }
  }
  if(info.referencePrice>0){
   const refs=['旧价参考 '+info.referencePrice+' 白金',info.sourceLabel,info.basisLabel].filter(Boolean)
   return {state:'仅供参考',history:refs.join(' · '),updated:info.observedAt||info.fetchedAt||0,source:info.source,basis:info.basis}
  }
  return {state:'暂无行情',history:'',updated:0,source:null,basis:null}
 }

 function paint(stage=''){
  stageText=stage
  window.AaSettings?.paint()
 }

 async function invokeFetch({source,date}){
  if(!window.__TAURI__?.core?.invoke)return {ok:false,status:0,error:'离线环境'}
  return window.__TAURI__.core.invoke('market_fetch_batch',{source,date:date??null})
 }

 async function persistToDisk(withEstimates=true){
  if(!window.__TAURI__?.core?.invoke)return
  try{
   const args=withEstimates?store.exportSnapshot():{metadata:store.exportMetadata(),estimates:null}
   const res=await window.__TAURI__.core.invoke('market_cache_save',args)
   diskState=res?.ok===false?'save_failed':''
  }catch{diskState='save_failed'}
 }

 let queue,saveTimer,retryTimer,refreshPromise
 let writes=Promise.resolve()
 function save(){
  clearTimeout(saveTimer)
  saveTimer=null
  writes=writes.then(()=>persistToDisk()).then(()=>window.AaSettings?.paint())
  return writes
 }
 function repaint(){
  syncCompatMaps()
  window.refreshRewards?.()
  window.refreshStockPrices?.()
  window.refreshMasteryPrices?.()
 }
 // Page renderers replace their DOM. Keep the visible rows stable during
 // a forced batch so an intermediate layout cannot drop the remaining keys.
 let pendingPaint=false
 function display({active,pending,failed,blocked,count,manualCount}){
  if(pendingPaint&&!active&&!manualCount){
   pendingPaint=false
   repaint()
  }
  const modal=document.querySelector('dialog:modal')
  for(const btn of document.querySelectorAll('[data-refresh-quotes]')){
   const scope=btn.closest('article,dialog')||$('page')
   btn.hidden=!count||!!(modal&&!modal.contains(btn))||!scope.querySelector('[data-quote]')
   const busy=!!active||pending.length>0
   btn.disabled=busy
   btn.textContent=busy?(blocked>Date.now()+1000?'限流等待':'更新中 · '+(pending.length+Number(!!active))):failed.length?'重试 · '+failed.length:'刷新行情'
   btn.title='仅刷新当前可见物品的市场参考价'
  }
  window.AaSettings?.paint()
 }
 function acceptUpdate({changed},force=false){
  if(changed&&force)pendingPaint=true
  else if(changed)repaint()
  if(!saveTimer)saveTimer=setTimeout(save,3000)
 }
 function startQueue(){
  if(typeof IntersectionObserver==='undefined'||!window.__TAURI__?.core?.invoke)return
  queue=MarketQueue.create({store,
   read:(slug,force)=>window.__TAURI__.core.invoke('wm_account',{action:'history',slug,force}),
   onState:display,
   onChange:acceptUpdate})
  MarketQueue.observe(queue)
  window.addEventListener('pagehide',()=>{if(saveTimer)save()})
 }
 function runRefresh({force=false,ducats=false,archive=false}={}){
  if(refreshPromise)return refreshPromise
  if(!ducats&&!archive&&!store.shouldFetchRelics(Date.now(),force))return
  clearTimeout(retryTimer)
  paint(ducats?'正在更新 Prime 部件':archive?'正在刷新昨日行情':'正在初始化昨日行情')
  refreshPromise=store.refresh({fetcher:invokeFetch,force,ducats,archive}).then(async result=>{
   if(result.changed)repaint()
   await save()
   return result
  }).finally(()=>{
   refreshPromise=null
   paint('')
   const retry=store.getMarketStatus().relicsRun.retryAfter
   if(retry&&store.shouldFetchRelics(Date.now(),true))retryTimer=setTimeout(()=>runRefresh(),Math.max(50,retry-Date.now()+50))
  })
  return refreshPromise
 }

 async function init(){
  paint('正在初始化本地行情')

  // Load persisted local cache first (never blocks OCR or UI).
  try{
   if(window.__TAURI__?.core?.invoke){
    const saved=await window.__TAURI__.core.invoke('market_cache_load')
    if(saved?.ok){
     store.loadSnapshot({metadata:saved.metadata,estimates:saved.estimates})
    }else if(saved?.ok===false)diskState='load_failed'
   }
  }catch{diskState='load_failed'}

  // One-time migration from legacy localStorage rewardPrices.v1 preserving original semantics.
  try{
   const raw=localStorage.getItem(legacyKey)
   if(raw){
    const legacy=JSON.parse(raw)
    if(legacy?.prices&&store.migrateLegacyRewardPrices(legacy)>0){
     await persistToDisk()
    }
   }
  }catch{}

  repaint()
  paint('')
  if(!window.__TAURI__?.core?.invoke)return
  if(store.shouldFetchRelics())await runRefresh()
  else if(store.shouldFetchRelics(Date.now(),true)){
   const retry=store.getMarketStatus().relicsRun.retryAfter
   retryTimer=setTimeout(()=>runRefresh(),Math.max(0,retry-Date.now()+50))
  }
  startQueue()
  const buttons=[$('refreshParts'),$('settingsParts')].filter(Boolean)
  function enable(){
   const delay=store.getMarketStatus().ducats.retryAfter-Date.now()
   if(delay>0){setTimeout(enable,delay+50);return}
   for(const b of buttons)b.disabled=false
  }
  for(const button of buttons)button.onclick=async()=>{
   for(const b of buttons){b.disabled=true;b.setAttribute('aria-busy','true')}
   try{
    if(refreshPromise)await refreshPromise
    const result=await runRefresh({ducats:true})
    const ok=result?.changed
    for(const b of buttons){
     b.title=ok?'部件行情已更新':'更新失败，已保留缓存'
     b.dataset.result=ok?'ok':'error'
    }
   }finally{
    for(const b of buttons)b.removeAttribute('aria-busy')
    enable()
   }
  }
  enable()
 }

 return {init,refresh:runRefresh,store}
})()
wmMarket.init()
