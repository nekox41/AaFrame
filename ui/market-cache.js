const MarketCache=(()=>{
 const SOURCE_LABELS={
  wm_ducats:'WM Ducats 统计',
  relics_run:'Relics.run 日统计',
  wfinfo:'WFInfo 备用估值',
  warframe_market_live_legacy:'旧版 WM 实时挂单缓存'
 }

 const BASIS_LABELS={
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
 const sourceKeys=['ducats','relicsRun','wfinfo']
 const reasons=new Set(['ok','not_published','timeout','network_error','http_error','rate_limited','bandwidth_limited','server_error','not_found','invalid_content','invalid_structure','no_items','abnormally_small','older_date','response_limit','request_failed','unknown'])
 const timestamp=v=>Number.isSafeInteger(v)&&v>=0&&v<8640000000000000?v:0
 const isoDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v:''
 const http=v=>Number.isInteger(v)&&v>=100&&v<=599?v:0
 function legacyDetail(value){
  const code=typeof value==='string'&&/^HTTP ([1-5]\d\d)$/.exec(value)
  return code?{code:'http_error',http:+code[1]}:{code:'unknown',http:0}
 }
 function cleanEvent(x){
  if(!x||!sourceKeys.includes(x.source)||!reasons.has(x.code)||!timestamp(x.at))return null
  return {source:x.source,at:x.at,date:isoDate(x.date),code:x.code,http:http(x.http)}
 }
 function responseCode(r){
  const n=http(r?.status)
  if(n===429)return 'rate_limited'
  if(n===509)return 'bandwidth_limited'
  if(n===404)return 'not_found'
  if(n>=500)return 'server_error'
  if(n>=400)return 'http_error'
  return ['timeout','network_error','invalid_content'].includes(r?.kind)?r.kind:'request_failed'
 }
 function create({wmItems={},rewardCatalog={},policy=MarketPolicy,history=MarketHistory,nowFn=Date.now}={}){
  const idx=history.indexCatalog(wmItems)
  const slugByRewardName=new Map()
  const idByRewardName=new Map()
  if(rewardCatalog&&typeof rewardCatalog==='object'){
   for(const [name,meta] of Object.entries(rewardCatalog)){
    if(meta?.slug){
     slugByRewardName.set(name,meta.slug)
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
   ducats:{observedAt:0,fetchedAt:0,lastAttemptAt:0,retryAfter:0,itemCount:0,status:'idle',error:''},
   wfinfo:{fetchedAt:0,lastAttemptAt:0,itemCount:0,status:'idle',error:''}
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
   const stale=est.observedAt>0&&(nowFn()-est.observedAt>ttl)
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
    }
   }
  }

  function exportSnapshot(){
   const items={}
   for(const [vkey,rec] of estimates.entries()){
    if(rec?.estimate?.price>0)items[vkey]=rec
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
   const nextVolatile=new Set()
   for(const [vkey,bucket] of parsed.variants.entries()){
    const existing=estimates.get(vkey)
    const prevEst=existing?.estimate||null
    const prevDucats=existing?.ducats||null
    const est=history.selectEstimate({
     ducatsHour:prevDucats?.hour,
     ducatsDay:prevDucats?.day,
     relicsClosed:bucket.stats.closed,
     relicsSell:bucket.stats.sell,
     previous:prevEst
    },{minHourlyVolume:policy.MIN_HOURLY_VOLUME,now})
    if(!est)continue
    if(prevEst&&policy.isVolatile(prevEst.price,est.price))nextVolatile.add(vkey)
    estimates.set(vkey,{
     itemId:bucket.itemId,
     slug:bucket.slug,
     name:bucket.name,
     rank:bucket.rank,
     subtype:bucket.subtype,
     estimate:est,
     ducats:prevDucats||undefined
    })
    updated++
   }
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
   if(!parsed?.items||parsed.itemCount<=0)return {applied:false,reason:'empty_snapshot'}
   const now=nowFn()
   let updated=0
   for(const [itemId,d] of parsed.items.entries()){
    const vkey=history.buildVariantKey(itemId,0,'')
    const existing=estimates.get(vkey)
    const prevEst=existing?.estimate||null
    const est=history.selectEstimate({
     ducatsHour:d.hour,
     ducatsDay:d.day,
     previous:prevEst
    },{minHourlyVolume:policy.MIN_HOURLY_VOLUME,now})
    if(!est)continue
    if(prevEst&&policy.isVolatile(prevEst.price,est.price))volatileSet.add(vkey)
    estimates.set(vkey,{
     itemId,
     slug:d.slug||existing?.slug||null,
     name:d.name||existing?.name||null,
     rank:0,
     subtype:null,
     estimate:est,
     ducats:{hour:d.hour,day:d.day}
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

  function applyWfinfo(parsed){
   if(!parsed?.items||parsed.itemCount<=0)return {applied:false,reason:'empty_snapshot'}
   const now=nowFn()
   let updated=0
   for(const [itemId,w] of parsed.items.entries()){
    const vkey=history.buildVariantKey(itemId,0,'')
    const existing=estimates.get(vkey)
    // Never overwrite fresher/more reliable official or relics.run estimates.
    if(existing?.estimate?.price>0&&existing.estimate.source!=='wfinfo'&&existing.estimate.source!=='warframe_market_live_legacy')continue
    estimates.set(vkey,{
     itemId,
     slug:w.slug||existing?.slug||null,
     name:w.name||existing?.name||null,
     rank:0,
     subtype:null,
     estimate:{price:w.price,source:'wfinfo',basis:'custom_avg',observedAt:w.observedAt,fetchedAt:w.fetchedAt,volume:w.volume,confidence:'fallback'}
    })
    updated++
   }
   metadata.wfinfo={
    ...metadata.wfinfo,
    fetchedAt:parsed.fetchedAt||now,
    lastAttemptAt:now,
    itemCount:parsed.itemCount,
    status:'ok',
    error:''
   }
   return {applied:true,updated,itemCount:parsed.itemCount}
  }

  function shouldFetchRelics(now=nowFn(),force=false){
   if(force)return true
   const m=metadata.relicsRun
   const today=history.utcDateString(now)
   if(m.observedDate===today&&m.itemCount>0)return false
   if(m.checkedUnpublishedDate===today&&now<(m.retryAfter||0))return false
   if(m.retryAfter&&now<m.retryAfter)return false
   return true
  }

  function shouldFetchDucats(now=nowFn(),force=false){
   if(force)return true
   const m=metadata.ducats
   if(m.retryAfter&&now<m.retryAfter)return false
   if(m.fetchedAt>0&&now-m.fetchedAt<policy.DUCATS_INTERVAL&&m.itemCount>0)return false
   return true
  }

  // Coalesced batch refresh using provided fetcher({ source, date }) -> { ok, status, kind, body, fetchedAt, retryAfterSec, error }
  async function refresh({fetcher,force=false,onStage}={}){
   if(inflightRefresh)return inflightRefresh
   inflightRefresh=(async()=>{
    const now=nowFn()
    let changed=false
    const errors=[]

    let attempted=false
    function record(key,date,code,status){
     attempted=true
     const at=nowFn(),h=http(status)
     metadata[key].lastAttemptAt=at
     const entry=cleanEvent({source:key,date,at,code,http:h})
     if(entry){journal.push(entry);if(journal.length>36)journal.shift()}
    }
    async function attempt(key,source,date,apply){
     let r,code,received=false
     try{r=await fetcher({source,...(date?{date}:{})});received=true}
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
     record(key,date,code,status)
     return {code,status,wait:Math.max(0,Number(r?.retryAfterSec)||0)*1000,
      fallbackEligible:received&&!(r?.ok&&r.body)}
    }
    function outcome(key,r,delay=0){
     const m=metadata[key]
     m.status=r.code==='ok'?'ok':'error';m.code=r.code;m.http=r.status;m.error=''
     m.retryAfter=delay?now+Math.max(delay,r.wait||0):0
     if(m.status==='error'&&key!=='wfinfo')errors.push(key==='relicsRun'?'relics_run':key)
    }
    if(shouldFetchDucats(now,force)){
     onStage?.('正在更新 Prime 统计')
     const r=await attempt('ducats','ducats','',(body,fetchedAt)=>applyDucats(history.parseDucats(body,{wmItems,fetchedAt})))
     outcome('ducats',r,r.code==='ok'?0:r.status===429?60000:15*60000)
     // Preserve the historical fallback policy: not for malformed JSON, empty
     // parsed snapshots or a rejected invoke, and never when Ducats has a cache.
     if(r.fallbackEligible&&!metadata.ducats.itemCount){
      onStage?.('正在检查备用估值')
      const w=await attempt('wfinfo','wfinfo','',(body,fetchedAt)=>applyWfinfo(history.parseWfinfo(body,{wmItems,fetchedAt})))
      outcome('wfinfo',w)
     }
    }
    if(shouldFetchRelics(now,force)){
     onStage?.('正在下载每日行情')
     const today=history.utcDateString(now),m=metadata.relicsRun
     let sawToday404=false,accepted=false,lastFailure=null
     for(const date of history.candidateDates(now,3)){
      if(!force&&date===m.observedDate&&m.itemCount>0){accepted=true;break}
      const r=await attempt('relicsRun','relics_run',date,(body,fetchedAt)=>applyRelicsRun(history.parseRelicsRun(body,{wmItems,date,fetchedAt})))
      if(r.code==='ok'){accepted=true;break}
      if(r.code==='not_published'){if(date===today)sawToday404=true;continue}
      lastFailure=r
      if(!['invalid_structure','invalid_content','no_items','abnormally_small','older_date'].includes(r.code))break
     }
     const current=metadata.relicsRun
     if(accepted&&lastFailure){
      current.status='cached';current.code=lastFailure.code;current.http=lastFailure.status;current.error=''
      current.retryAfter=now+30*60000
     }else if(lastFailure){outcome('relicsRun',lastFailure,30*60000)}
     else if(sawToday404){
      current.checkedUnpublishedDate=today;current.retryAfter=now+policy.RELICS_RETRY_DELAY
      current.status=accepted||current.itemCount?'cached':'unpublished';current.code='not_published';current.http=404;current.error=''
     }else if(!accepted){outcome('relicsRun',lastFailure||{code:'request_failed',status:0},30*60000)}
     else{current.status='ok';current.code='ok';current.http=200;current.error=''}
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
   const d=metadata.ducats
   const busy=!!inflightRefresh
   const lastFetched=Math.max(r.fetchedAt||0,d.fetchedAt||0)
   const hasError=r.status==='error'||d.status==='error'
   return {
    busy,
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
   applyDucats,
   applyWfinfo,
   shouldFetchRelics,
   shouldFetchDucats,
   refresh,
   uniqueItemCount,
   getMarketStatus
  }
 }

 return {create,SOURCE_LABELS,BASIS_LABELS}
})()
if(typeof module!=='undefined')module.exports=MarketCache
