const test=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path')
const root=path.resolve(__dirname,'..')
const MarketPolicy=require(path.join(root,'ui','market-policy.js'))
const MarketHistory=require(path.join(root,'ui','market-history.js'))
const MarketCache=require(path.join(root,'ui','market-cache.js'))

const wmItems={
 'id_a':['物品A','Item A','item_a'],
 'id_b':['物品B','Item B','item_b'],
 'id_c':['物品C','Item C','item_c']
}
const rewardCatalog={
 'Item A':{slug:'item_a',ducats:100},
 'Item B':{slug:'item_b',ducats:15},
 'Forma Blueprint':{ducats:null}
}

test('batch refresh handles 404 fallback, same-day dedup, 6h ducats TTL and request coalescing',async()=>{
 let now=Date.parse('2026-12-26T12:00:00Z')
 const cache=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 const calls=[]
 const fetcher=async({source,date})=>{
  calls.push(source+(date?':'+date:''))
  if(source==='ducats'){
   return {ok:true,fetchedAt:now,body:JSON.stringify({payload:{previous_hour:[{item:'id_a',datetime:new Date(now).toISOString(),median:50,volume:10}],previous_day:[]}})}
  }
  if(source==='relics_run'){
   if(date==='2026-12-26')return {ok:false,status:404}
   return {ok:true,fetchedAt:now,body:JSON.stringify({'Item B':[{datetime:date+'T00:00:00Z',median:7,volume:12,item_id:'id_b',order_type:'closed'}]})}
  }
  return {ok:false,status:500}
 }
 // Concurrent refresh calls coalesce into one batch.
 const [r1,r2]=await Promise.all([cache.refresh({fetcher}),cache.refresh({fetcher})])
 assert.equal(r1.changed,true)
 assert.equal(r2.changed,true)
 assert.deepEqual(calls,['ducats','relics_run:2026-12-26','relics_run:2026-12-25'])
 assert.equal(cache.getEstimate('Item A'),50)
 assert.equal(cache.getEstimate('Item B'),7)
 assert.equal(cache.getEstimateInfo('Forma Blueprint').untradeable,true)
 assert.equal(cache.getEstimate('Unknown'),null)

 // Within 6h, neither ducats nor relics_run should be fetched again.
 calls.length=0
 now+=3600000
 await cache.refresh({fetcher})
 assert.deepEqual(calls,[])

 // After 6h, ducats refreshes; today 404 retry delay elapsed so checks relics once more.
 now+=6*3600000
 await cache.refresh({fetcher})
 assert.equal(calls[0],'ducats')
})

test('live quotes stay isolated from statistical estimates and outages keep old cache',async()=>{
 let now=Date.parse('2026-12-26T12:00:00Z')
 const cache=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 await cache.refresh({fetcher:async({source})=>source==='ducats'
  ?{ok:true,fetchedAt:now,body:JSON.stringify({payload:{previous_day:[{item:'id_a',datetime:new Date(now).toISOString(),median:50,volume:20}]}})}
  :{ok:false,status:503,error:'offline'}
 })
 assert.equal(cache.getEstimate('Item A'),50)
 cache.setLiveQuote('Item A',{lowestSell:null,highestBuy:40,status:'empty'})
 assert.equal(cache.getEstimate('Item A'),50)
 assert.equal(cache.getLiveQuote('Item A').lowestSell,null)
 assert.equal(cache.getLiveQuote('Item A').highestBuy,40)
 // Force refresh while offline must retain existing estimate.
 await cache.refresh({force:true,fetcher:async()=>({ok:false,status:0,error:'network'})})
 assert.equal(cache.getEstimate('Item A'),50)
})

test('migrates legacy rewardPrices.v1 as a non-current historical reference',()=>{
 const cache=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>5000})
 const n=cache.migrateLegacyRewardPrices({time:4000,prices:{'Item A':25,'Unknown':99},times:{'Item A':3500}})
 assert.equal(n,1)
 const info=cache.getEstimateInfo('Item A')
 assert.equal(info.price,null)
 assert.equal(info.referencePrice,25)
 assert.equal(cache.getEstimate('Item A'),null)
 assert.equal(cache.exportSnapshot().estimates.items[MarketHistory.buildVariantKey('id_a')].estimate.price,25)
 assert.equal(info.source,'warframe_market_live_legacy')
 assert.equal(info.basis,'legacy_lowest_sell')
 assert.equal(info.observedAt,3500)
})


test('expired and legacy estimates are historical, current statistics and outages remain distinct', async()=>{
 let now=Date.parse('2026-12-26T12:00:00Z')
 const cache=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 cache.migrateLegacyRewardPrices({time:now-35*86400000,prices:{'Item A':50,'Item B':5}})
 await cache.refresh({force:true,fetcher:async({source})=>source==='ducats'
  ?{ok:true,fetchedAt:now,body:JSON.stringify({payload:{previous_day:[{item:'id_b',datetime:new Date(now).toISOString(),median:8,volume:20}]}})}
  :{ok:false,status:503,error:'fixture'}
 })
 cache.setLiveQuote('Item A',{lowestSell:null,highestBuy:null,status:'empty'})
 assert.equal(cache.getEstimate('Item A'),null)
 assert.equal(cache.getEstimateInfo('Item A').referencePrice,50)
 assert.equal(cache.getEstimate('Item B'),8)
 await cache.refresh({force:true,fetcher:async()=>({ok:false,status:0,error:'network'})})
 assert.equal(cache.getEstimate('Item B'),8)
 const vm=require('node:vm'),fs=require('node:fs')
 const ctx=vm.createContext({window:{marketQuotes:cache},rewardCatalog})
 vm.runInContext(fs.readFileSync(path.join(root,'ui','relic-guide.js'),'utf8'),ctx)
 const cards=vm.runInContext("RelicGuide.rewards(['Item A','Item B','Item C'].map(name=>({name,displayName:name})))",ctx)
 assert.deepEqual(Array.from(cards,c=>c.plat),[null,8,null])
 assert.deepEqual(Array.from(cards,c=>c.referencePlat),[50,null,null])
 assert.deepEqual(Array.from(cards,c=>c.bestPlat),[false,true,false])
 assert.deepEqual(Array.from(cards,c=>c.bestDucats),[true,false,false])
 assert.equal(cards[1].knownOnlyPlat,true)
 now+=31*86400000
 assert.equal(cache.getEstimate('Item B'),null)
 assert.equal(cache.getEstimateInfo('Item B').referencePrice,8)
 const restored=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 restored.loadSnapshot(cache.exportSnapshot())
 assert.equal(restored.getEstimateInfo('Item A').referencePrice,50)
 assert.equal(restored.getEstimateInfo('Item B').referencePrice,8)
})

test('public diagnostics: partial failure, HTTP 404 archive fallback, bounds and reload',async()=>{
 let now=Date.parse('2026-12-27T03:51:01Z')
 const cache=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 const raw='PRIVATE-TEST-CANARY',today='2026-12-27',yesterday='2026-12-26'
 const fetcher=async({source,date})=>{
  if(source==='ducats')return {ok:false,status:403,kind:'http_error',error:'private '+raw}
  if(source==='wfinfo')throw Error('private '+raw)
  if(date===today)return {ok:false,status:404,error:raw}
  return {ok:true,status:200,fetchedAt:now,body:JSON.stringify({'Item B':[{datetime:yesterday+'T00:00:00Z',median:7,volume:12,item_id:'id_b',order_type:'closed'}]})}
 }
 const result=await cache.refresh({fetcher})
 assert.equal(result.attempted,true);assert.equal(result.changed,true)
 const st=cache.getMarketStatus()
 assert.equal(st.itemCount,1);assert.equal(st.ducats.http,403);assert.equal(st.ducats.code,'http_error')
 assert.equal(st.ducats.fetchedAt,0);assert.equal(st.ducats.lastAttemptAt,now)
 assert.equal(st.relicsRun.status,'cached');assert.equal(st.relicsRun.observedDate,yesterday)
 assert.equal(st.relicsRun.checkedUnpublishedDate,today);assert.ok(st.relicsRun.retryAfter>now)
 assert.deepEqual(st.journal.map(e=>e.code),['http_error','request_failed','not_published','ok'])
 assert.doesNotMatch(JSON.stringify(cache.exportMetadata()),/PRIVATE-TEST-CANARY/)
 now+=3600000
 await cache.refresh({fetcher:async()=>({ok:true,status:200,body:'{}'})})
 const m=cache.exportMetadata()
 const restored=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 restored.loadSnapshot({metadata:{...m,ducats:{...m.ducats,rawSecret:raw,error:raw},journal:[{source:raw,code:'ok',at:1},...m.journal]},estimates:cache.exportSnapshot().estimates})
 assert.equal(restored.getMarketStatus().ducats.code,'invalid_structure')
 assert.equal(restored.getMarketStatus().relicsRun.code,'not_published')
 assert.doesNotMatch(JSON.stringify(restored.exportMetadata()),/PRIVATE-TEST-CANARY/)
 for(let i=0;i<14;i++)await restored.refresh({force:true,fetcher:async()=>({ok:false,status:429,retryAfterSec:70,error:raw})})
 assert.equal(restored.getMarketStatus().journal.length,36)
 assert.equal(restored.getMarketStatus().ducats.code,'rate_limited')
 assert.equal(restored.getEstimate('Item B'),7)
})
test('empty valid response / rejected JSON is not silently recorded as a successful update',async()=>{
 const now=Date.parse('2026-12-27T04:00:00Z'),cache=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 const r=await cache.refresh({fetcher:async({source})=>({ok:true,status:200,body:source==='ducats'?'{"payload":{}}':'{"secret": PRIVATE-TEST-CANARY}'})})
 assert.equal(r.changed,false);assert.equal(r.attempted,true)
 assert.equal(r.status.ducats.code,'no_items');assert.equal(r.status.relicsRun.code,'invalid_structure')
 assert.equal(r.status.relicsRun.fetchedAt,0)
 assert.doesNotMatch(JSON.stringify(cache.exportMetadata()),/PRIVATE-TEST-CANARY/)
})
test('validated older archive is usable even when the newest reply is malformed; no extra WFInfo calls',async()=>{
 const now=Date.parse('2026-12-27T04:00:00Z'),cache=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 const seen=[]
 const r=await cache.refresh({fetcher:async({source,date})=>{
  seen.push(source)
  return {ok:true,status:200,body:source==='ducats'?'{"payload":{}}':date==='2026-12-27'?'{}':JSON.stringify({'Item A':[{datetime:date+'T00:00:00Z',median:14,volume:3,item_id:'id_a',order_type:'closed'}]})}
 }})
 assert.equal(r.status.relicsRun.status,'cached');assert.equal(r.status.relicsRun.code,'no_items')
 assert.equal(r.status.relicsRun.observedDate,'2026-12-26');assert.equal(r.status.relicsRun.fetchedAt,now)
 assert.equal(cache.getEstimate('Item A'),14);assert.deepEqual(r.errors,['ducats'])
 assert.ok(!seen.includes('wfinfo'))
 const failed=await cache.refresh({force:true,fetcher:async()=>{throw Error('failure')}})
 assert.deepEqual(failed.errors,['ducats','relics_run']);assert.equal(failed.status.wfinfo.lastAttemptAt,0)
})
