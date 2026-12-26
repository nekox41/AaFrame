const MarketHistory=(()=>{
 function positiveNumber(v){
  if(v===null||v===undefined||v==='')return null
  const n=Number(v)
  if(!Number.isFinite(n)||n<=0)return null
  return Math.round(n*100)/100
 }

 function nonNegativeInt(v){
  const n=Number(v)
  if(!Number.isFinite(n)||n<0)return 0
  return Math.floor(n)
 }

 function parseTimestamp(v){
  if(typeof v==='number'&&Number.isFinite(v)&&v>0)return v
  if(typeof v==='string'){
   const t=Date.parse(v)
   if(Number.isFinite(t)&&t>0)return t
  }
  return 0
 }

 function utcDateString(ms=Date.now()){
  return new Date(ms).toISOString().slice(0,10)
 }

 function candidateDates(nowMs=Date.now(),maxBackDays=3){
  const d=new Date(nowMs)
  const out=[]
  for(let i=0;i<=maxBackDays;i++){
   const t=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()-i)
   out.push(new Date(t).toISOString().slice(0,10))
  }
  return out
 }

 function normalizeSubtype(row){
  if(!row)return ''
  if(typeof row.subtype==='string'&&row.subtype.trim())return row.subtype.trim().toLowerCase()
  const parts=[]
  if(Number.isInteger(row.amber_stars))parts.push('amber:'+row.amber_stars)
  if(Number.isInteger(row.cyan_stars))parts.push('cyan:'+row.cyan_stars)
  return parts.join(',')
 }

 function buildVariantKey(itemId,rank=0,subtype=''){
  const r=Number.isInteger(rank)&&rank>=0?rank:0
  const sub=typeof subtype==='string'?subtype.trim().toLowerCase():''
  return `${itemId}|${r}|${sub}`
 }

 function indexCatalog(wmItems){
  const byId=new Set()
  const bySlug=new Map()
  const byEn=new Map()
  const slugById=new Map()
  const enById=new Map()
  if(wmItems&&typeof wmItems==='object'){
   for(const [id,arr] of Object.entries(wmItems)){
    if(!Array.isArray(arr))continue
    byId.add(id)
    const en=arr[1],slug=arr[2]
    if(en){byEn.set(String(en).toLowerCase(),id);enById.set(id,String(en))}
    if(slug){bySlug.set(String(slug).toLowerCase(),id);slugById.set(id,String(slug))}
   }
  }
  return {byId,bySlug,byEn,slugById,enById}
 }

 // Parses Relics.run price_history_YYYY-MM-DD.json into normalized variant buckets.
 function parseRelicsRun(raw,{wmItems={},date='',fetchedAt=Date.now()}={}){
  let doc=raw
  if(typeof raw==='string'){
   const trimmed=raw.trimStart()
   if(!trimmed||trimmed.startsWith('<'))throw Error('invalid_relics_content')
   doc=JSON.parse(raw)
  }
  if(!doc||typeof doc!=='object'||Array.isArray(doc))throw Error('invalid_relics_structure')
  const idx=indexCatalog(wmItems)
  const variants=new Map()
  let recordCount=0,matchedItems=new Set(),unmatched=0,observedAt=0

  for(const [itemName,rows] of Object.entries(doc)){
   if(!Array.isArray(rows))continue
   for(const row of rows){
    if(!row||typeof row!=='object')continue
    const orderType=row.order_type
    if(orderType!=='closed'&&orderType!=='buy'&&orderType!=='sell')continue
    const itemId=(typeof row.item_id==='string'&&row.item_id)||idx.byEn.get(itemName.toLowerCase())||null
    if(!itemId){unmatched++;continue}
    if(idx.byId.size&&!idx.byId.has(itemId)){
     const fallbackId=idx.byEn.get(itemName.toLowerCase())
     if(!fallbackId){unmatched++;continue}
    }
    const rank=Number.isInteger(row.mod_rank)&&row.mod_rank>=0?row.mod_rank:0
    const subtype=normalizeSubtype(row)
    const vkey=buildVariantKey(itemId,rank,subtype)
    const median=positiveNumber(row.median)
    const wa=positiveNumber(row.wa_price)
    const avg=positiveNumber(row.avg_price)
    const volume=nonNegativeInt(row.volume)
    const ts=parseTimestamp(row.datetime)||(date?parseTimestamp(date+'T00:00:00.000Z'):0)
    if(ts>observedAt)observedAt=ts
    if(median===null&&wa===null&&avg===null)continue

    let bucket=variants.get(vkey)
    if(!bucket){
     bucket={itemId,slug:idx.slugById.get(itemId)||null,name:idx.enById.get(itemId)||itemName,rank,subtype:subtype||null,stats:{}}
     variants.set(vkey,bucket)
    }
    const prev=bucket.stats[orderType]
    if(!prev||ts>=prev.observedAt){
     bucket.stats[orderType]={median,wa,avg,volume,observedAt:ts,fetchedAt}
    }
    matchedItems.add(itemId)
    recordCount++
   }
  }

  return {
   source:'relics_run',
   observedDate:date||(observedAt?utcDateString(observedAt):''),
   observedAt,
   fetchedAt,
   itemCount:matchedItems.size,
   variantCount:variants.size,
   recordCount,
   unmatched,
   variants
  }
 }

 function parseDucats(raw,{wmItems={},fetchedAt=Date.now()}={}){
  let doc=raw
  if(typeof raw==='string'){
   const trimmed=raw.trimStart()
   if(!trimmed||trimmed.startsWith('<'))throw Error('invalid_ducats_content')
   doc=JSON.parse(raw)
  }
  const payload=doc?.payload
  if(!payload||typeof payload!=='object')throw Error('invalid_ducats_structure')
  const idx=indexCatalog(wmItems)
  const items=new Map()
  let observedAt=0

  const ingest=(rows,bucketName)=>{
   if(!Array.isArray(rows))return
   for(const row of rows){
    if(!row||typeof row!=='object'||typeof row.item!=='string')continue
    const itemId=row.item
    const median=positiveNumber(row.median)
    const wa=positiveNumber(row.wa_price)
    const volume=nonNegativeInt(row.volume)
    const ts=parseTimestamp(row.datetime)
    if(ts>observedAt)observedAt=ts
    if(median===null&&wa===null)continue
    // Never use plat_worth as the single item price.
    let entry=items.get(itemId)
    if(!entry){
     entry={itemId,slug:idx.slugById.get(itemId)||null,name:idx.enById.get(itemId)||null,hour:null,day:null}
     items.set(itemId,entry)
    }
    entry[bucketName]={median,wa,volume,observedAt:ts,fetchedAt,ducats:Number.isFinite(Number(row.ducats))?Number(row.ducats):null}
   }
  }
  ingest(payload.previous_hour,'hour')
  ingest(payload.previous_day,'day')

  return {
   source:'wm_ducats',
   observedAt,
   fetchedAt,
   itemCount:items.size,
   items
  }
 }

 function parseWfinfo(raw,{wmItems={},fetchedAt=Date.now()}={}){
  let doc=raw
  if(typeof raw==='string'){
   const trimmed=raw.trimStart()
   if(!trimmed||trimmed.startsWith('<'))throw Error('invalid_wfinfo_content')
   doc=JSON.parse(raw)
  }
  if(!Array.isArray(doc))throw Error('invalid_wfinfo_structure')
  const idx=indexCatalog(wmItems)
  const items=new Map()
  for(const row of doc){
   if(!row||typeof row!=='object'||typeof row.name!=='string')continue
   const itemId=idx.byEn.get(row.name.toLowerCase())
   if(!itemId)continue
   const customAvg=positiveNumber(row.custom_avg)
   if(customAvg===null)continue
   const volume=nonNegativeInt(row.today_vol)+nonNegativeInt(row.yesterday_vol)
   items.set(itemId,{
    itemId,
    slug:idx.slugById.get(itemId)||null,
    name:row.name,
    price:customAvg,
    volume,
    observedAt:fetchedAt,
    fetchedAt
   })
  }
  return {
   source:'wfinfo',
   observedAt:fetchedAt,
   fetchedAt,
   itemCount:items.size,
   items
  }
 }

 // Strict priority order:
 // 1. Ducats previous_hour median (volume >= minHourlyVolume)
 // 2. Ducats previous_day median
 // 3. Relics.run closed median
 // 4. Reliable weighted average (wa_price)
 // 5. Relics.run sell median (clearly marked)
 // 6. WFInfo custom_avg fallback
 // 7. Previous valid estimate within retention window
 // 8. null
 function selectEstimate(candidates,{minHourlyVolume=5,maxAgeMs=30*86400000,now=Date.now()}={}){
  if(!candidates||typeof candidates!=='object')return null
  const fresh=c=>c&&c.price>0&&(!maxAgeMs||!c.observedAt||now-c.observedAt<=maxAgeMs)
  const {ducatsHour,ducatsDay,relicsClosed,relicsSell,wfinfo,previous}=candidates

  const list=[]
  if(ducatsHour&&ducatsHour.volume>=minHourlyVolume&&ducatsHour.median>0){
   list.push({price:ducatsHour.median,source:'wm_ducats',basis:'hour_median',observedAt:ducatsHour.observedAt,fetchedAt:ducatsHour.fetchedAt,volume:ducatsHour.volume,confidence:'high'})
  }
  if(ducatsDay&&ducatsDay.median>0){
   list.push({price:ducatsDay.median,source:'wm_ducats',basis:'day_median',observedAt:ducatsDay.observedAt,fetchedAt:ducatsDay.fetchedAt,volume:ducatsDay.volume,confidence:'normal'})
  }
  if(relicsClosed&&relicsClosed.median>0){
   list.push({price:relicsClosed.median,source:'relics_run',basis:'closed_median',observedAt:relicsClosed.observedAt,fetchedAt:relicsClosed.fetchedAt,volume:relicsClosed.volume,confidence:'normal'})
  }
  if(ducatsDay&&ducatsDay.wa>0){
   list.push({price:ducatsDay.wa,source:'wm_ducats',basis:'day_wa',observedAt:ducatsDay.observedAt,fetchedAt:ducatsDay.fetchedAt,volume:ducatsDay.volume,confidence:'low'})
  }else if(relicsClosed&&relicsClosed.wa>0){
   list.push({price:relicsClosed.wa,source:'relics_run',basis:'closed_wa',observedAt:relicsClosed.observedAt,fetchedAt:relicsClosed.fetchedAt,volume:relicsClosed.volume,confidence:'low'})
  }
  if(relicsSell&&relicsSell.median>0){
   list.push({price:relicsSell.median,source:'relics_run',basis:'sell_median',observedAt:relicsSell.observedAt,fetchedAt:relicsSell.fetchedAt,volume:relicsSell.volume,confidence:'low'})
  }
  if(wfinfo&&wfinfo.price>0){
   list.push({price:wfinfo.price,source:'wfinfo',basis:'custom_avg',observedAt:wfinfo.observedAt,fetchedAt:wfinfo.fetchedAt,volume:wfinfo.volume,confidence:'fallback'})
  }

  for(const c of list){
   if(fresh(c))return c
  }
  if(previous&&fresh(previous)){
   return {...previous,confidence:previous.confidence||'stale'}
  }
  return null
 }

 function validateSnapshot(next,prev){
  if(!next||typeof next!=='object')return {ok:false,reason:'empty_snapshot'}
  if(!Number.isFinite(next.itemCount)||next.itemCount<=0)return {ok:false,reason:'no_items'}
  if(prev&&prev.itemCount>=100&&next.itemCount<Math.floor(prev.itemCount*0.5)){
   return {ok:false,reason:'abnormally_small'}
  }
  if(prev?.observedDate&&next.observedDate&&next.observedDate<prev.observedDate){
   return {ok:false,reason:'older_date'}
  }
  return {ok:true}
 }

 return {
  positiveNumber,
  nonNegativeInt,
  utcDateString,
  candidateDates,
  buildVariantKey,
  indexCatalog,
  parseRelicsRun,
  parseDucats,
  parseWfinfo,
  selectEstimate,
  validateSnapshot
 }
})()
if(typeof module!=='undefined')module.exports=MarketHistory
