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
    metadata={
     version:1,
     relicsRun:{...metadata.relicsRun,...(savedMeta.relicsRun||{})},
     ducats:{...metadata.ducats,...(savedMeta.ducats||{})},
     wfinfo:{...metadata.wfinfo,...(savedMeta.wfinfo||{})}
    }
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
   return {metadata,estimates:{version:1,items}}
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

  function applyRelicsRun(parsed,{force=false}={}){
   const check=history.validateSnapshot(parsed,force?null:metadata.relicsRun)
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

    if(shouldFetchDucats(now,force)){
     onStage?.('正在更新 Prime 统计')
     metadata.ducats.lastAttemptAt=now
     try{
      const res=await fetcher({source:'ducats'})
      if(res?.ok&&res.body){
       const parsed=history.parseDucats(res.body,{wmItems,fetchedAt:res.fetchedAt||now})
       if(applyDucats(parsed).applied)changed=true
      }else{
       const waitSec=res?.retryAfterSec||0
       metadata.ducats.status='error'
       metadata.ducats.error=res?.error||'Ducats 请求失败'
       metadata.ducats.retryAfter=now+Math.max(waitSec*1000,res?.status===429?60000:15*60000)
       errors.push('ducats')
       // WFInfo fallback only if Ducats failed and we have no usable Ducats cache.
       if(!metadata.ducats.itemCount){
        try{
         const wf=await fetcher({source:'wfinfo'})
         if(wf?.ok&&wf.body){
          const parsedWf=history.parseWfinfo(wf.body,{wmItems,fetchedAt:wf.fetchedAt||now})
          if(applyWfinfo(parsedWf).applied)changed=true
         }
        }catch{}
       }
      }
     }catch(e){
      metadata.ducats.status='error'
      metadata.ducats.error=String(e?.message||e||'Ducats 解析失败')
      metadata.ducats.retryAfter=now+15*60000
      errors.push('ducats')
     }
    }

    if(shouldFetchRelics(now,force)){
     onStage?.('正在下载每日行情')
     const today=history.utcDateString(now)
     const dates=history.candidateDates(now,3)
     metadata.relicsRun.lastAttemptAt=now
     let gotArchive=false,sawToday404=false,lastErr=''
     for(const date of dates){
      if(!force&&date===metadata.relicsRun.observedDate&&metadata.relicsRun.itemCount>0){
       gotArchive=true
       break
      }
      try{
       const res=await fetcher({source:'relics_run',date})
       if(res?.ok&&res.body){
        const parsed=history.parseRelicsRun(res.body,{wmItems,date,fetchedAt:res.fetchedAt||now})
        const applied=applyRelicsRun(parsed,{force})
        if(applied.applied){
         changed=true
         gotArchive=true
         if(date!==today){
          metadata.relicsRun.checkedUnpublishedDate=today
          metadata.relicsRun.retryAfter=now+policy.RELICS_RETRY_DELAY
         }
         break
        }else{
         lastErr='快照校验未通过（'+applied.reason+'）'
        }
       }else if(res?.status===404){
        if(date===today)sawToday404=true
        continue
       }else{
        lastErr=res?.error||'每日行情下载失败'
        break
       }
      }catch(e){
       lastErr=String(e?.message||e||'每日行情解析失败')
       break
      }
     }
     if(!gotArchive){
      if(sawToday404&&!lastErr){
       metadata.relicsRun.checkedUnpublishedDate=today
       metadata.relicsRun.retryAfter=now+policy.RELICS_RETRY_DELAY
       metadata.relicsRun.status=metadata.relicsRun.itemCount>0?'ok':'idle'
       metadata.relicsRun.error=''
      }else{
       metadata.relicsRun.status='error'
       metadata.relicsRun.error=lastErr||'每日行情暂不可用'
       metadata.relicsRun.retryAfter=now+30*60000
       errors.push('relics_run')
      }
     }
    }

    return {changed,errors,itemCount:uniqueItemCount(),status:getMarketStatus()}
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
    relicsRun:{status:r.status,observedDate:r.observedDate,fetchedAt:r.fetchedAt,itemCount:r.itemCount,error:r.error},
    ducats:{status:d.status,observedAt:d.observedAt,fetchedAt:d.fetchedAt,itemCount:d.itemCount,error:d.error},
    wfinfo:{status:metadata.wfinfo.status,fetchedAt:metadata.wfinfo.fetchedAt,itemCount:metadata.wfinfo.itemCount},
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
