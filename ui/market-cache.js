const MarketCache=(()=>{
 const SOURCE_LABELS={
  wm_statistics:'WM 成交统计',
  wm_ducats:'WM Ducats 统计',
  relics_run:'Relics.run 日统计',
  wfinfo:'WFInfo 备用估值',
  warframe_market_live_legacy:'旧版 WM 实时挂单缓存'
 }

 const BASIS_LABELS={
  weighted_median:'分时中位价按成交量加权',
  hour_median:'小时成交中位',
  day_median:'日成交中位',
  closed_median:'日成交中位',
  day_wa:'日加权均价',
  closed_wa:'日加权均价',
  sell_median:'卖单中位',
  custom_avg:'自定义均价',
  legacy_lowest_sell:'旧实时最低卖价'
 }

 // Only these fields and symbolic codes can reach the diagnostics UI and on-disk history.
 const sourceKeys=['relicsRun','statistics','ducats']
 const reasons=new Set(['ok','not_published','timeout','dns_error','tls_config','tls_error','connect_error','read_error','network_error','http_error','rate_limited','bandwidth_limited','server_error','not_found','invalid_content','invalid_structure','no_items','abnormally_small','older_date','response_limit','request_failed','unknown'])
 const timestamp=v=>Number.isSafeInteger(v)&&v>=0&&v<8640000000000000?v:0
 const isoDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v:''
 const http=v=>Number.isInteger(v)&&v>=100&&v<=599?v:0
 function legacyDetail(value){
  const code=typeof value==='string'&&/^HTTP ([1-5]\d\d)$/.exec(value)
  return code?{code:'http_error',http:+code[1]}:{code:'unknown',http:0}
 }
 function cleanEvent(x){
  if(!x||!sourceKeys.includes(x.source)||!reasons.has(x.code)||!timestamp(x.at))return null
  const event={source:x.source,at:x.at,date:isoDate(x.date),code:x.code,http:http(x.http)}
  for(const k of ['elapsedMs','bytes'])if(Number.isSafeInteger(x[k])&&x[k]>=0)event[k]=x[k]
  return event
 }
 function responseCode(r){
  const n=http(r?.status)
  if(n===429)return 'rate_limited'
  if(n===509)return 'bandwidth_limited'
  if(n===404)return 'not_found'
  if(n>=500)return 'server_error'
  if(n>=400)return 'http_error'
  return ['http_error','response_limit','timeout','dns_error','tls_config','tls_error','connect_error','read_error','network_error','invalid_content'].includes(r?.kind)?r.kind:'request_failed'
 }
 function create({wmItems={},rewardCatalog={},policy=MarketPolicy,history=MarketHistory,nowFn=Date.now}={}){
  const idx=history.indexCatalog(wmItems)
  const idByRewardName=new Map()
  if(rewardCatalog&&typeof rewardCatalog==='object'){
   for(const [name,meta] of Object.entries(rewardCatalog)){
    if(meta?.slug){
     const id=idx.bySlug.get(meta.slug.toLowerCase())
     if(id)idByRewardName.set(name,id)
    }
   }
  }

  // Separated stores: estimates, live quotes, activity, metadata.
  const estimates=new Map() // key = itemId|rank|subtype -> record
  const liveQuotes=new Map() // key = itemId|rank|subtype -> { lowestSell, highestBuy, verifiedAt, status, error }
  const activity=new Map() // key = itemId -> { lastNewOrderAt, ... }
  let metadata={
   version:1,
   relicsRun:{observedDate:'',observedAt:0,fetchedAt:0,lastAttemptAt:0,checkedUnpublishedDate:'',retryAfter:0,itemCount:0,status:'idle',error:''},
   ducats:{observedAt:0,fetchedAt:0,lastAttemptAt:0,retryAfter:0,itemCount:0,status:'idle'},
   statistics:{fetchedAt:0,lastAttemptAt:0,retryAfter:0,status:'idle'}
  }
  let journal=[]
  let volatileSet=new Set()
  let heatMap=new Map()
  let inflightRefresh=null

  function resolveItem(item,options={}){
   const rank=Number.isInteger(options.rank)&&options.rank>=0?options.rank:0
   const subtype=typeof options.subtype==='string'?options.subtype.trim().toLowerCase():''
   if(!item)return null
   const str=typeof item==='string'?item:(item.itemId||item.id||item.slug||item.name||'')
   if(!str)return null
   const forma=/forma|福马/i.test(str)
   let itemId=null
   if(idx.byId.has(str))itemId=str
   else if(idByRewardName.has(str))itemId=idByRewardName.get(str)
   else if(idx.bySlug.has(str.toLowerCase()))itemId=idx.bySlug.get(str.toLowerCase())
   else if(idx.byEn.has(str.toLowerCase()))itemId=idx.byEn.get(str.toLowerCase())
   else if(item?.slug&&idx.bySlug.has(item.slug.toLowerCase()))itemId=idx.bySlug.get(item.slug.toLowerCase())
   else if(item?.name&&idByRewardName.has(item.name))itemId=idByRewardName.get(item.name)
   else if(item?.name&&idx.byEn.has(item.name.toLowerCase()))itemId=idx.byEn.get(item.name.toLowerCase())
   return {itemId,name:typeof item==='string'?item:item.name||str,rank,subtype,forma}
  }

  function getEstimateInfo(item,options={}){
   const res=resolveItem(item,options)
   if(!res)return {price:null,source:null,basis:null,observedAt:0,fetchedAt:0,volume:0,status:'unknown',untradeable:false}
   if(res.forma)return {price:null,source:null,basis:null,observedAt:0,fetchedAt:0,volume:0,status:'untradeable',untradeable:true}
   if(!res.itemId)return {price:null,source:null,basis:null,observedAt:0,fetchedAt:0,volume:0,status:'unknown',untradeable:false}
   const vkey=history.buildVariantKey(res.itemId,res.rank,res.subtype)
   const rec=estimates.get(vkey)
   if(!rec||!rec.estimate||!(rec.estimate.price>0)){
    return {price:null,source:null,basis:null,observedAt:0,fetchedAt:0,volume:0,status:'unknown',untradeable:false}
   }
   const est=rec.estimate
   const ttl=policy.itemTtl({name:rec.name||res.name},heatMap.get(res.name)||heatMap.get(rec.name),volatileSet.has(vkey))
   const stale=nowFn()-(est.fetchedAt||est.observedAt||0)>=ttl
   // Preserve unverified or expired values on disk as references, never as current estimates.
   const referenceOnly=stale||!est.observedAt||est.source==='warframe_market_live_legacy'
   return {
    price:referenceOnly?null:est.price,
    referencePrice:referenceOnly?est.price:null,
    source:est.source,
    sourceLabel:SOURCE_LABELS[est.source]||est.source,
    basis:est.basis,
    basisLabel:BASIS_LABELS[est.basis]||est.basis,
    observedAt:est.observedAt||0,
    fetchedAt:est.fetchedAt||0,
    volume:est.volume||0,
    confidence:est.confidence||'normal',
    stale,
    status:stale?'stale':referenceOnly?'reference':'ok',
    untradeable:false
   }
  }

  function getEstimate(item,options={}){
   const info=getEstimateInfo(item,options)
   return info.price
  }

  function getLiveQuote(item,options={}){
   const res=resolveItem(item,options)
   if(!res?.itemId)return {lowestSell:null,highestBuy:null,verifiedAt:0,status:'unknown'}
   const vkey=history.buildVariantKey(res.itemId,res.rank,res.subtype)
   return liveQuotes.get(vkey)||{lowestSell:null,highestBuy:null,verifiedAt:0,status:'unknown'}
  }

  // Strictly isolated: never mutates estimates!
  function setLiveQuote(item,quote,options={}){
   const res=resolveItem(item,options)
   if(!res?.itemId)return
   const vkey=history.buildVariantKey(res.itemId,res.rank,res.subtype)
   liveQuotes.set(vkey,{
    lowestSell:history.positiveNumber(quote?.lowestSell),
    highestBuy:history.positiveNumber(quote?.highestBuy),
    verifiedAt:quote?.verifiedAt||nowFn(),
    status:quote?.status||'ok',
    error:quote?.error||''
   })
  }

  function getMarketActivity(item){
   const res=resolveItem(item)
   if(!res?.itemId)return null
   return activity.get(res.itemId)||null
  }

  function recordActivity(summary){
   if(!summary||typeof summary!=='object')return
   for(const [itemId,val] of Object.entries(summary)){
    if(!val||typeof val!=='object')continue
    activity.set(itemId,val)
   }
   while(activity.size>4500){
    const k=activity.keys().next().value
    if(k===undefined)break
    activity.delete(k)
   }
  }

  function updatePersonalHeat(rounds){
   heatMap=policy.computePersonalHeat(rounds,nowFn())
  }

  function loadSnapshot({metadata:savedMeta,estimates:savedEst}={}){
   if(savedMeta&&typeof savedMeta==='object'){
    for(const key of sourceKeys){
     const v=savedMeta[key]
     if(!v||typeof v!=='object')continue
     const m=metadata[key]
     for(const k of ['observedAt','fetchedAt','lastAttemptAt','retryAfter','itemCount','variantCount'])if(Object.hasOwn(v,k))m[k]=timestamp(v[k])
     for(const k of ['observedDate','checkedUnpublishedDate'])if(Object.hasOwn(v,k))m[k]=isoDate(v[k])
     if(Object.hasOwn(v,'status'))m.status=['idle','ok','error','unpublished','cached'].includes(v.status)?v.status:'idle'
     if(m.status==='error'){
      const legacy=legacyDetail(v.error)
      m.code=reasons.has(v.code)?v.code:legacy.code
      m.http=http(v.http)||legacy.http
     }else{m.code=reasons.has(v.code)?v.code:'';m.http=http(v.http)}
     m.error='' // Prior versions wrote arbitrary exception messages. Do not propagate them.
    }
    if(Array.isArray(savedMeta.journal))journal=savedMeta.journal.slice(-36).map(cleanEvent).filter(Boolean)
   }
   if(savedEst?.items&&typeof savedEst.items==='object'){
    for(const [vkey,rec] of Object.entries(savedEst.items)){
     if(!rec||typeof rec!=='object'||!rec.estimate||!(rec.estimate.price>0))continue
     estimates.set(vkey,rec)
     if(rec.volatile===true)volatileSet.add(vkey)
    }
   }
   // Older builds scheduled retries even after a successful bootstrap.
   // Keep failures in the journal, but do not advertise a retry that will never run.
   const r=metadata.relicsRun
   if(hasArchive()&&r.retryAfter){
    Object.assign(r,{status:'cached',code:'',http:0,retryAfter:0,checkedUnpublishedDate:''})
   }
  }

  function exportSnapshot(){
   const items={}
   for(const [vkey,rec] of estimates.entries()){
    if(rec?.estimate?.price>0)items[vkey]={...rec,volatile:volatileSet.has(vkey)}
   }
   return {metadata:exportMetadata(),estimates:{version:1,items}}
  }

  function exportMetadata(){
   return {version:1,...Object.fromEntries(sourceKeys.map(k=>[k,{...metadata[k]}])),journal:journal.map(e=>({...e}))}
  }

  function migrateLegacyRewardPrices(legacy){
   if(!legacy||typeof legacy!=='object'||!legacy.prices)return 0
   let migrated=0
   for(const [name,price] of Object.entries(legacy.prices)){
    const p=history.positiveNumber(price)
    if(p===null)continue
    const res=resolveItem(name)
    if(!res?.itemId)continue
    const vkey=history.buildVariantKey(res.itemId,0,'')
    if(estimates.has(vkey))continue
    const stamp=Number(legacy.times?.[name]||legacy.time||0)
    estimates.set(vkey,{
     itemId:res.itemId,
     slug:idx.slugById.get(res.itemId)||null,
     name:idx.enById.get(res.itemId)||name,
     rank:0,
     subtype:null,
     estimate:{
      price:p,
      source:'warframe_market_live_legacy',
      basis:'legacy_lowest_sell',
      observedAt:stamp,
      fetchedAt:stamp,
      volume:0,
      confidence:'legacy'
     }
    })
    migrated++
   }
   return migrated
  }

  function applyRelicsRun(parsed){
   const check=history.validateSnapshot(parsed,metadata.relicsRun)
   if(!check.ok)return {applied:false,reason:check.reason}
   const now=nowFn()
   let updated=0
   const nextVolatile=new Set(volatileSet)
   for(const [vkey,bucket] of parsed.variants.entries()){
    const existing=estimates.get(vkey)
    const prevEst=existing?.estimate||null
    const est=history.selectEstimate({
     relicsClosed:bucket.stats.closed,
     relicsSell:bucket.stats.sell
    },{now})
    if(!est?.observedAt||prevEst?.observedAt>=est.observedAt&&prevEst.source!=='warframe_market_live_legacy')continue
    if(prevEst&&policy.isVolatile(prevEst.price,est.price))nextVolatile.add(vkey)
    estimates.set(vkey,{
     itemId:bucket.itemId,
     slug:bucket.slug,
     name:bucket.name,
     rank:bucket.rank,
     subtype:bucket.subtype,
     estimate:est
    })
    updated++
   }
   if(!updated&&!estimates.size)return {applied:false,reason:'no_items'}
   volatileSet=nextVolatile
   metadata.relicsRun={
    ...metadata.relicsRun,
    observedDate:parsed.observedDate,
    observedAt:parsed.observedAt,
    fetchedAt:parsed.fetchedAt||now,
    lastAttemptAt:now,
    retryAfter:0,
    itemCount:parsed.itemCount,
    variantCount:parsed.variantCount,
    status:'ok',
    error:''
   }
   return {applied:true,updated,itemCount:parsed.itemCount}
  }

  function applyDucats(parsed){
   if(!parsed?.items||parsed.itemCount<=0)return {applied:false,reason:'no_items'}
   const now=nowFn()
   let updated=0
   for(const [itemId,d] of parsed.items.entries()){
    const vkey=history.buildVariantKey(itemId,0,'')
    const existing=estimates.get(vkey)
    const prevEst=existing?.estimate||null
    const est=history.selectEstimate({
     ducatsHour:d.hour,
     ducatsDay:d.day
    },{minHourlyVolume:policy.MIN_HOURLY_VOLUME,now})
    if(!est?.observedAt||prevEst?.observedAt>est.observedAt&&prevEst.source!=='warframe_market_live_legacy')continue
    if(prevEst&&policy.isVolatile(prevEst.price,est.price))volatileSet.add(vkey)
    estimates.set(vkey,{
     itemId,
     slug:d.slug||existing?.slug||null,
     name:d.name||existing?.name||null,
     rank:0,
     subtype:null,
     estimate:est
    })
    updated++
   }
   metadata.ducats={
    ...metadata.ducats,
    observedAt:parsed.observedAt,
    fetchedAt:parsed.fetchedAt||now,
    lastAttemptAt:now,
    retryAfter:0,
    itemCount:parsed.itemCount,
    status:'ok',
    error:''
   }
   return {applied:true,updated,itemCount:parsed.itemCount}
  }

  function hasArchive(){
   const m=metadata.relicsRun
   return !!(m.observedDate&&m.itemCount&&estimates.size)
  }

  function shouldFetchRelics(now=nowFn(),force=false){
   return !hasArchive()&&(force||now>=metadata.relicsRun.retryAfter)
  }

  function target(name,options={}){
   const res=resolveItem(name,options)
   if(!res?.itemId||res.forma)return null
   const slug=idx.slugById.get(res.itemId)
   if(!slug)return null
   const key=history.buildVariantKey(res.itemId,res.rank,res.subtype)
   return {...res,slug,key}
  }

  function applyStatistics(t,response){
   const now=nowFn(),m=metadata.statistics
   const previous=estimates.get(t.key)?.estimate
   const sample=history.closedPrice(response?.history,t,now,policy.MIN_HOURLY_VOLUME)
   const ok=sample&&(!previous?.observedAt||previous.source==='warframe_market_live_legacy'||sample.observedAt>=previous.observedAt)
   const code=ok?'ok':sample?'older_date':response?.history?'no_items':responseCode(response)
   const status=http(response?.status)||(response?.history?200:0)
   m.lastAttemptAt=now
   m.status=ok?'ok':'error'
   m.code=code
   m.http=status
   const limited=status===429||status===509
   m.retryAfter=limited?now+Math.max(60000,(Number(response.retryAfter)||0)*1000):0
   journal.push({source:'statistics',at:now,date:'',code,http:status})
   if(journal.length>36)journal.shift()
   if(!ok)return {changed:false,code,retryAfter:m.retryAfter}
   m.fetchedAt=now
   if(previous&&policy.isVolatile(previous.price,sample.price))volatileSet.add(t.key)
   else volatileSet.delete(t.key)
   estimates.set(t.key,{itemId:t.itemId,slug:t.slug,name:idx.enById.get(t.itemId),rank:t.rank,subtype:t.subtype,
    estimate:{...sample,source:'wm_statistics',basis:'weighted_median',fetchedAt:now}})
   return {changed:true,code}
  }

  async function refresh({fetcher,force=false,ducats=false,archive=false}={}){
   if(inflightRefresh)return inflightRefresh
   inflightRefresh=(async()=>{
    const now=nowFn()
    let changed=false
    const errors=[]

    let attempted=false
    function record(key,date,code,status,response){
     attempted=true
     const at=nowFn(),h=http(status)
     metadata[key].lastAttemptAt=at
     const entry=cleanEvent({source:key,date,at,code,http:h,elapsedMs:response?.elapsedMs,bytes:response?.bytes})
     if(entry){journal.push(entry);if(journal.length>36)journal.shift()}
    }
    async function attempt(key,source,date,apply){
     let r,code
     try{r=await fetcher({source,...(date?{date}:{})})}
     catch(e){code=['响应超出大小限制','响应不是有效 UTF-8','读取响应失败'].includes(e)?'response_limit':'request_failed'}
     if(!code){
      if(!r?.ok)code=responseCode(r)
      else if(!r.body)code='no_items'
      else try{
       const applied=apply(r.body,r.fetchedAt||now)
       code=applied.applied?'ok':reasons.has(applied.reason)?applied.reason:'no_items'
       if(code==='ok')changed=true
      }catch{code='invalid_structure'}
     }
     if(key==='relicsRun'&&code==='not_found')code='not_published'
     const status=http(r?.status)
     record(key,date,code,status,r)
     return {code,status,wait:Math.max(0,Number(r?.retryAfterSec)||0)*1000}
    }
    function outcome(key,r,delay=0){
     const m=metadata[key]
     m.status=r.code==='ok'?'ok':'error';m.code=r.code;m.http=r.status;m.error=''
     m.retryAfter=delay?now+Math.max(delay,r.wait||0):0
     if(m.status==='error')errors.push(key==='relicsRun'?'relics_run':key)
    }
    if(ducats&&now>=metadata.ducats.retryAfter){
     const r=await attempt('ducats','ducats','',(body,fetchedAt)=>applyDucats(history.parseDucats(body,{wmItems,fetchedAt})))
     outcome('ducats',r,r.status===429||r.status===509?60000:0)
    }else if(!ducats&&(archive||shouldFetchRelics(now,force))){
     const date=history.utcDateString(now-policy.DAY)
     const r=await attempt('relicsRun','relics_run',date,(body,fetchedAt)=>applyRelicsRun(history.parseRelicsRun(body,{wmItems,date,fetchedAt})))
     outcome('relicsRun',r,hasArchive()?0:r.code==='not_published'?policy.RELICS_RETRY_DELAY:30*60000)
    }
    return {changed,attempted,errors,itemCount:uniqueItemCount(),status:getMarketStatus()}
   })().finally(()=>{inflightRefresh=null})
   return inflightRefresh
  }

  function uniqueItemCount(){
   const ids=new Set()
   for(const rec of estimates.values())if(rec?.itemId)ids.add(rec.itemId)
   return ids.size
  }

  function getMarketStatus(){
   const count=uniqueItemCount()
   const r=metadata.relicsRun
   const d=metadata.statistics
   const busy=!!inflightRefresh
   const lastFetched=Math.max(r.fetchedAt||0,d.fetchedAt||0,metadata.ducats.fetchedAt||0)
   const hasError=r.status==='error'||d.status==='error'||metadata.ducats.status==='error'
   return {
    busy,
    initialized:hasArchive(),
    itemCount:count,
    observedDate:r.observedDate||'',
    lastFetchedAt:lastFetched,
    hasError,
    ...Object.fromEntries(sourceKeys.map(k=>[k,{...metadata[k]}])),
    journal:journal.map(e=>({...e})),
    activityCount:activity.size
   }
  }

  return {
   resolveItem,
   getEstimate,
   getEstimateInfo,
   getLiveQuote,
   setLiveQuote,
   getMarketActivity,
   recordActivity,
   updatePersonalHeat,
   loadSnapshot,
   exportSnapshot,
   exportMetadata,
   migrateLegacyRewardPrices,
   applyRelicsRun,
   target,
   applyStatistics,
   shouldFetchRelics,
   refresh,
   uniqueItemCount,
   getMarketStatus
  }
 }

 return {create,SOURCE_LABELS,BASIS_LABELS}
})()
if(typeof module!=='undefined')module.exports=MarketCache
