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
  getDiagnostics:()=>({...store.getMarketStatus(),stageText,diskState}),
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

 let refreshPromise=null
 async function runRefresh({force=false}={}){
  if(refreshPromise)return refreshPromise
  refreshPromise=(async()=>{
   paint(force?'正在刷新行情':'正在更新行情')
   try{
    const result=await store.refresh({
     fetcher:invokeFetch,
     force,
     onStage:stage=>paint(stage)
    })
    syncCompatMaps()
    if(result.attempted)await persistToDisk(result.changed)
    if(result.changed){
     window.refreshRewards?.()
     window.refreshStockPrices?.()
     if($('mrRows')&&typeof renderMastery==='function'&&typeof stock!=='undefined'&&stock.snapshot)renderMastery(stock.snapshot)
    }
    paint('')
    return result
   }catch{
    paint('')
    return {changed:false,errors:['refresh_failed'],status:store.getMarketStatus()}
   }
  })().finally(()=>{refreshPromise=null})
  return refreshPromise
 }

 // Kept for API compatibility only. Never queries wm_price or live order books.
 async function live(){
  return false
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

  syncCompatMaps()
  window.refreshRewards?.()
  window.refreshStockPrices?.()
  paint('')

  // Background batch update (respects UTC day & 6h Ducats TTL).
  if(store.shouldFetchDucats()||store.shouldFetchRelics()){
   runRefresh({force:false})
  }

  // Periodic lightweight check for cross-day rollover (no per-item timers).
  window.setInterval?.(()=>{
   if(store.shouldFetchDucats()||store.shouldFetchRelics()){
    runRefresh({force:false})
   }
  },15*60000)
 }

 return {init,live,refresh:runRefresh,store}
})()
wmMarket.init()
