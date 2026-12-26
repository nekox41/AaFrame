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

test('migrates legacy rewardPrices.v1 preserving original live semantics',()=>{
 const cache=MarketCache.create({wmItems,rewardCatalog,policy:MarketPolicy,history:MarketHistory,nowFn:()=>5000})
 const n=cache.migrateLegacyRewardPrices({time:4000,prices:{'Item A':25,'Unknown':99},times:{'Item A':3500}})
 assert.equal(n,1)
 const info=cache.getEstimateInfo('Item A')
 assert.equal(info.price,25)
 assert.equal(info.source,'warframe_market_live_legacy')
 assert.equal(info.basis,'legacy_lowest_sell')
 assert.equal(info.observedAt,3500)
})
