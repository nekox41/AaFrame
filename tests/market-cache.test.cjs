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

const archive=(date,id='id_a',price=50)=>({ok:true,status:200,body:JSON.stringify({'Item A':[
 {datetime:date+'T00:00:00Z',median:price,volume:20,item_id:id,order_type:'closed'}]})})

test('bootstrap requests UTC yesterday only, coalesces and persists across days and forced refresh',async()=>{
 let now=Date.parse('2026-12-26T00:01:00Z')
 const create=()=>MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 const cache=create(),calls=[]
 const fetcher=async args=>{calls.push(args);return archive(args.date)}
 await Promise.all([cache.refresh({fetcher}),cache.refresh({fetcher})])
 assert.equal(cache.getEstimate('Item A'),50)
 now+=10*MarketPolicy.DAY
 const restored=create()
 restored.loadSnapshot(cache.exportSnapshot())
 await restored.refresh({fetcher,force:true})
 assert.deepEqual(calls,[{source:'relics_run',date:'2026-12-25'}])
 assert.equal(restored.getEstimateInfo('Item A').referencePrice,50)
})

test('live quotes stay isolated from statistical estimates and outages keep old cache',async()=>{
 let now=Date.parse('2026-12-26T12:00:00Z')
 const cache=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 await cache.refresh({fetcher:async({date})=>archive(date)})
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
 await cache.refresh({fetcher:async({date})=>archive(date,'id_b',8)})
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

test('failed initialization backs off, sanitizes diagnostics and retries after restart',async()=>{
 let now=Date.parse('2026-12-26T12:00:00Z')
 const create=()=>MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 const cache=create()
 let calls=0
 const fetcher=async()=>{calls++;return {ok:false,status:404,error:'PRIVATE-CANARY'}}
 await cache.refresh({fetcher})
 await cache.refresh({fetcher})
 assert.equal(calls,1)
 assert.equal(cache.getMarketStatus().relicsRun.code,'not_published')
 const saved=cache.exportSnapshot()
 saved.metadata.relicsRun.raw='PRIVATE-CANARY'
 const restored=create()
 restored.loadSnapshot(saved)
 assert.ok(!JSON.stringify(restored.exportSnapshot()).includes('PRIVATE-CANARY'))
 now+=6*3600000
 await restored.refresh({fetcher:async()=>({ok:true,status:200,body:'bad'})})
 assert.equal(restored.getMarketStatus().relicsRun.code,'invalid_structure')
 for(let i=0;i<40;i++)await restored.refresh({force:true,fetcher:async()=>({ok:false,status:429,retryAfterSec:70})})
 assert.equal(restored.getMarketStatus().journal.length,36)
 assert.equal(restored.getMarketStatus().relicsRun.code,'rate_limited')
})

test('history replaces old estimate, empty and failed updates retain price and success time',()=>{
 let now=Date.parse('2026-12-26T12:00:00Z')
 const store=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 const target=store.target('Item A')
 assert.equal(store.target('Forma Blueprint'),null)
 assert.equal(store.target('unknown'),null)
 const response={history:{'48hours':[{median:9,volume:12,datetime:new Date(now).toISOString()}]}}
 assert.ok(store.applyStatistics(target,response).changed)
 const stamp=now
 now+=1000
 assert.equal(store.applyStatistics(target,{history:{}}).code,'no_items')
 assert.equal(store.applyStatistics(target,{status:509,retryAfter:100}).retryAfter,now+100000)
 assert.equal(store.getEstimate('Item A'),9)
 assert.equal(store.getEstimateInfo('Item A').fetchedAt,stamp)
 assert.equal(store.getEstimate('Item A',{rank:1}),null)
})

test('legacy failed retries become historical, explicit archive refresh preserves good prices and diagnoses TLS',async()=>{
 let now=Date.parse('2026-12-27T05:00:00Z')
 const create=()=>MarketCache.create({wmItems,policy:MarketPolicy,history:MarketHistory,nowFn:()=>now})
 const cache=create()
 cache.loadSnapshot({metadata:{relicsRun:{observedDate:'2026-12-25',itemCount:1,fetchedAt:now-1000,status:'error',retryAfter:now+5000,code:'network_error'},
  journal:[{source:'relicsRun',at:now-100,date:'2026-12-27',code:'network_error',http:0}]},
  estimates:{items:{'id_a|0|':{itemId:'id_a',estimate:{price:40,observedAt:now-2*MarketPolicy.DAY}}}}})
 assert.equal(cache.getMarketStatus().hasError,false)
 assert.equal(cache.getMarketStatus().relicsRun.retryAfter,0)
 assert.equal(cache.getMarketStatus().journal.length,1)
 assert.equal(cache.shouldFetchRelics(),false)
 const fail=await cache.refresh({archive:true,fetcher:async()=>({ok:false,status:0,kind:'tls_error',elapsedMs:12,bytes:0,error:'PRIVATE-CANARY'})})
 assert.equal(fail.status.relicsRun.code,'tls_error')
 assert.equal(fail.status.relicsRun.retryAfter,0)
 const saved=cache.exportSnapshot()
 assert.equal(saved.estimates.items['id_a|0|'].estimate.price,40)
 assert.ok(!JSON.stringify(saved).includes('PRIVATE-CANARY'))
 const restored=create()
 restored.loadSnapshot(saved)
 assert.equal(restored.getMarketStatus().journal.at(-1).elapsedMs,12)
 assert.equal(restored.getMarketStatus().hasError,true)
 const result=await restored.refresh({archive:true,fetcher:async({date})=>archive(date)})
 assert.equal(result.status.observedDate,'2026-12-26')
 assert.equal(result.status.hasError,false)
 assert.equal(restored.getEstimate('Item A'),50)
 assert.equal(restored.shouldFetchRelics(now+MarketPolicy.DAY),false)
})
