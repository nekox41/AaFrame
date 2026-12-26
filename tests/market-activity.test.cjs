const test=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path')
const {EventEmitter}=require('node:events')
const publicMarket=require(path.resolve(__dirname,'..','worker','wm-public.cjs'))

test('public WS deduplicates order IDs, bounds queue, summarizes activity and makes 0 HTTP calls',async()=>{
 let socket,httpCalls=0
 class FakeSocket extends EventEmitter{
  constructor(){super();socket=this}
  send(s){this.sent=JSON.parse(s)}
  terminate(){this.emit('close')}
 }
 const market=publicMarket(FakeSocket,async()=>{httpCalls++;return {ok:true,json:async()=>({data:[]})}},'test',()=>'uuid-1')
 const first=await market({action:'feed'})
 assert.equal(first.live,false)
 socket.emit('open')
 assert.equal(socket.sent.route,'@wfm|cmd/subscribe/newOrders')
 socket.emit('message',JSON.stringify({route:'@wfm|cmd/subscribe/newOrders:ok'}))
 for(let i=0;i<320;i++){
  socket.emit('message',JSON.stringify({route:'@wfm|event/subscriptions/newOrder',payload:{id:'o'+i,itemId:'item1',type:i%2?'sell':'buy',platinum:10+i}}))
 }
 // Duplicate order ID should be ignored.
 socket.emit('message',JSON.stringify({route:'@wfm|event/subscriptions/newOrder',payload:{id:'o319',itemId:'item1',type:'sell',platinum:999}}))
 const polled=await market({action:'feed'})
 assert.equal(polled.live,true)
 assert.equal(polled.rows.length,300)
 assert.equal(polled.activity.item1.newSellCount5m+polled.activity.item1.newBuyCount5m,120)
 assert.equal(httpCalls,0)
 // Pause closes socket cleanly.
 const paused=await market({action:'feed',pause:true})
 assert.equal(paused.paused,true)
 assert.equal(paused.live,false)
})

test('book handles 404 empty book separately from 429 rate limit',async()=>{
 let status=404
 const market=publicMarket(class extends EventEmitter{terminate(){}},async()=>({
  ok:false,status,headers:{get:k=>k==='retry-after'?'12':null}
 }),'test','uuid-2')
 const empty=await market({action:'book',slug:'ash_prime_blueprint'})
 assert.equal(empty.status,404)
 assert.deepEqual(empty.rows,[])
 assert.equal(empty.error,undefined)
 status=429
 const limited=await market({action:'book',slug:'ash_prime_blueprint'})
 assert.equal(limited.status,429)
 assert.equal(limited.retryAfter,12)
 assert.match(limited.error,/限速/)
})
