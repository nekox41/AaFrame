const test=require('node:test')
const assert=require('node:assert/strict')
const policy=require('../ui/market-policy')
const history=require('../ui/market-history')
const Cache=require('../ui/market-cache')
const Queue=require('../ui/market-queue')

function setup(){
 let clock=Date.UTC(2026,11,26),timer
 const now=()=>clock,calls=[],responses=[]
 const wmItems={a:['甲','A Prime','a_prime'],b:['乙','B Prime','b_prime']}
 const store=Cache.create({wmItems,policy,history,nowFn:now})
 const result=()=>({history:{'48hours':[{median:20,volume:10,datetime:now()}]}})
 const queue=Queue.create({store,now,schedule:(run,delay)=>timer={run,delay},cancel:()=>timer=null,
  read:async(slug,force)=>{calls.push([slug,force]);return responses.shift()||result()},
  onChange(){},onState(){}})
 return {store,queue,calls,responses,now,advance:ms=>clock+=ms,
  tick:async()=>{assert.ok(timer);clock+=timer.delay;await timer.run()}}
}

test('a new visible set drops unseen pending items, aliases coalesce and TTL survives re-entry',async()=>{
 const {queue,tick,calls,advance}=setup()
 queue.view(['a','b','b_prime','Forma Blueprint'])
 assert.equal(queue.state().pending.length,2)
 queue.view(['b'])
 await tick()
 assert.deepEqual(calls,[['b_prime',false]])
 queue.view([])
 advance(23*policy.HOUR)
 queue.view(['b'])
 assert.equal(queue.state().pending.length,0)
 advance(policy.HOUR)
 await tick()
 assert.equal(calls.length,2)
 queue.view(['b'],true)
 await tick()
 assert.deepEqual(calls[2],['b_prime',true])
})

test('manual refresh remains rate limited and navigation cancels remaining work',async()=>{
 const {queue,tick,responses,calls,now}=setup()
 queue.view(['a','b'],true)
 responses.push({status:429,retryAfter:90})
 await tick()
 const start=now()
 await tick()
 assert.equal(calls.length,1)
 await tick()
 assert.ok(now()-start>=90000)
 assert.deepEqual(calls,[['a_prime',true],['a_prime',true]])
 queue.view([])
 assert.equal(queue.state().pending.length,0)
})

test('overlay and page share one in-flight request, failures back off without erasing cache',async()=>{
 const {queue,tick,responses,calls,store}=setup()
 queue.view(['a','b'])
 queue.rewards(['b'])
 let finish
 responses.push(new Promise(resolve=>finish=resolve))
 const running=tick()
 queue.view(['b'])
 assert.equal(queue.state().pending.length,0)
 finish({history:{}})
 await running
 assert.equal(queue.state().failed.length,1)
 assert.deepEqual(calls,[['b_prime',false]])
 queue.view(['b'],true)
 await tick()
 assert.equal(store.getEstimate('b'),20)
})

test('Ducats is explicit, coalesced, and older data cannot overwrite newer item history',async()=>{
 const {queue,store,tick,now}=setup()
 queue.view(['a'])
 await tick()
 const sources=[]
 const fetcher=async({source})=>{
  sources.push(source)
  const row=item=>({item,datetime:now()-3600000,median:8,volume:22})
  return {ok:true,status:200,body:JSON.stringify({payload:{previous_hour:[row('a'),row('b')]}})}
 }
 await Promise.all([store.refresh({ducats:true,fetcher}),store.refresh({ducats:true,fetcher})])
 assert.deepEqual(sources,['ducats'])
 assert.equal(store.getEstimate('a'),20)
 assert.equal(store.getEstimate('b'),8)
 assert.equal(store.shouldFetchRelics(),true)
})
