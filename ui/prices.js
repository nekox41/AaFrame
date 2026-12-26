const wmMarket=(()=>{
 const legacyKey='rewardPrices.v1'
 const dialog=$('priceInit'),dock=$('priceDock')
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

 function formatTime(ms){
  if(!ms)return '—'
  try{return new Date(ms).toLocaleString('zh-CN',{hour12:false})}catch{return '—'}
 }

 function paint(stage=''){
  const st=store.getMarketStatus()
  const busy=st.busy||!!stage
  const count=st.itemCount
  const label=stage?stage:st.hasError?(count?'网络异常，已保留本地行情':'行情获取失败'):count?'已缓存 '+count+' 件物品':'正在初始化本地行情'
  const metaText=[
   st.observedDate?'统计日期 '+st.observedDate:'',
   st.lastFetchedAt?'更新 '+formatTime(st.lastFetchedAt):''
  ].filter(Boolean).join(' · ')
  const amount=count?count+' 件':'—'
  if($('priceTitle'))$('priceTitle').textContent=label
  if($('priceStage'))$('priceStage').textContent=metaText||(busy?'后台批量更新中':'离线可用')
  if($('priceCount'))$('priceCount').textContent=amount
  if($('dockState'))$('dockState').textContent=label
  if($('dockCount'))$('dockCount').textContent=amount
  if($('priceOffline'))$('priceOffline').hidden=busy
  if($('priceOffline'))$('priceOffline').textContent=st.hasError?'重试':'刷新行情'
  const ratio=busy?0.6:count?1:0
  for(const id of ['priceProgress','dockProgress']){
   const bar=$(id)
   if(bar?.style)bar.style.transform='scaleX('+ratio+')'
  }
 }

 function expand(open){
  if(dialog)dialog.hidden=!open
  dock?.setAttribute?.('aria-expanded',String(open))
 }

 async function invokeFetch({source,date}){
  if(!window.__TAURI__?.core?.invoke)return {ok:false,status:0,error:'离线环境'}
  return window.__TAURI__.core.invoke('market_fetch_batch',{source,date:date??null})
 }

 async function persistToDisk(){
  if(!window.__TAURI__?.core?.invoke)return
  const snap=store.exportSnapshot()
  await window.__TAURI__.core.invoke('market_cache_save',{metadata:snap.metadata,estimates:snap.estimates}).catch(()=>{})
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
    if(result.changed){
     await persistToDisk()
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
  expand(false)
  if($('priceMin'))$('priceMin').onclick=()=>expand(false)
  if($('priceOffline'))$('priceOffline').onclick=()=>runRefresh({force:true})
  if(dock)dock.onclick=()=>expand(dialog.hidden)
  paint('正在初始化本地行情')

  // Load persisted local cache first (never blocks OCR or UI).
  try{
   if(window.__TAURI__?.core?.invoke){
    const saved=await window.__TAURI__.core.invoke('market_cache_load')
    if(saved?.ok){
     store.loadSnapshot({metadata:saved.metadata,estimates:saved.estimates})
    }
   }
  }catch{}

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
