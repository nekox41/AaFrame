const BACKOFF_MS=[5000,15000,30000,60000,120000]
const MAX_QUEUE=300
const MAX_SEEN=1000
const MAX_ACTIVITY_ITEMS=4500
const HOUR_MS=3600000
const HALF_HOUR_MS=1800000
const FIVE_MIN_MS=300000

module.exports=function publicMarket(Socket,request,agent,randomUUID){
 const rivens=require('./rivens.cjs').service(request,agent)
 let live=null,ready=false,retryAt=0,attempt=0,idle=null,paused=false
 const queue=[]
 const seenIds=new Set()
 const seenOrder=[]
 const activity=new Map()

 function markSeen(id){
  if(!id||seenIds.has(id))return false
  seenIds.add(id)
  seenOrder.push(id)
  while(seenOrder.length>MAX_SEEN){
   const old=seenOrder.shift()
   seenIds.delete(old)
  }
  return true
 }

 function recordActivity(order,now=Date.now()){
  const itemId=order?.itemId
  if(!itemId)return
  let entry=activity.get(itemId)
  if(!entry){
   if(activity.size>=MAX_ACTIVITY_ITEMS){
    const oldestKey=activity.keys().next().value
    if(oldestKey!==undefined)activity.delete(oldestKey)
   }
   entry={events:[],lastNewOrderAt:0,recentMinSell:null,recentMaxBuy:null}
   activity.set(itemId,entry)
  }
  const side=order.type==='sell'?'sell':'buy'
  const plat=Number(order.platinum)
  entry.events.push([now,side,Number.isFinite(plat)&&plat>0?plat:0])
  entry.lastNewOrderAt=now
  const cutoff=now-HOUR_MS
  while(entry.events.length&&entry.events[0][0]<cutoff)entry.events.shift()
  if(entry.events.length>120)entry.events.splice(0,entry.events.length-120)
  let minSell=null,maxBuy=null
  for(const [,s,p] of entry.events){
   if(p<=0)continue
   if(s==='sell'&&(minSell===null||p<minSell))minSell=p
   if(s==='buy'&&(maxBuy===null||p>maxBuy))maxBuy=p
  }
  entry.recentMinSell=minSell
  entry.recentMaxBuy=maxBuy
 }

 function summarizeActivity(itemIds,now=Date.now()){
  const out={}
  for(const id of itemIds){
   const entry=activity.get(id)
   if(!entry)continue
   const cutoff=now-HOUR_MS
   while(entry.events.length&&entry.events[0][0]<cutoff)entry.events.shift()
   let buy5=0,sell5=0,buy30=0,sell30=0,buy60=0,sell60=0
   for(const [ts,side] of entry.events){
    const age=now-ts
    if(age>HOUR_MS)continue
    if(side==='buy'){
     buy60++
     if(age<=HALF_HOUR_MS)buy30++
     if(age<=FIVE_MIN_MS)buy5++
    }else{
     sell60++
     if(age<=HALF_HOUR_MS)sell30++
     if(age<=FIVE_MIN_MS)sell5++
    }
   }
   out[id]={
    lastNewOrderAt:entry.lastNewOrderAt,
    newBuyCount5m:buy5,newSellCount5m:sell5,
    newBuyCount30m:buy30,newSellCount30m:sell30,
    newBuyCount1h:buy60,newSellCount1h:sell60,
    recentMinSell:entry.recentMinSell,
    recentMaxBuy:entry.recentMaxBuy
   }
  }
  return out
 }

 function nextBackoff(){
  const base=BACKOFF_MS[Math.min(attempt,BACKOFF_MS.length-1)]
  attempt=Math.min(attempt+1,BACKOFF_MS.length-1)
  const jitter=Math.floor(Math.random()*Math.min(1500,base*0.2))
  return base+jitter
 }

 function closeSocket(){
  clearTimeout(idle);idle=null
  const ws=live;live=null;ready=false
  if(ws){
   try{ws.terminate()}catch{}
  }
 }

 function listen(){
  paused=false
  clearTimeout(idle)
  idle=setTimeout(()=>{closeSocket();queue.length=0},60000)
  if(live||Date.now()<retryAt)return
  const ws=live=new Socket('wss://ws.warframe.market/socket','wfm',{origin:'https://warframe.market',headers:{'User-Agent':agent},handshakeTimeout:9000,maxPayload:1048576,perMessageDeflate:false})
  const timer=setTimeout(()=>{if(live===ws&&!ready)ws.terminate()},14000)
  ws.on('open',()=>{
   if(live!==ws)return
   ws.send(JSON.stringify({id:randomUUID(),route:'@wfm|cmd/subscribe/newOrders',payload:{platform:'pc',crossplay:true}}))
  })
  ws.on('message',raw=>{
   if(live!==ws)return
   let m
   try{m=JSON.parse(raw)}catch{return}
   if(m?.route==='@wfm|cmd/subscribe/newOrders:ok'){
    ready=true;attempt=0;clearTimeout(timer)
   }
   if(m?.route==='@wfm|event/subscriptions/newOrder'&&m.payload?.id){
    if(!markSeen(m.payload.id))return
    recordActivity(m.payload)
    queue.unshift(m.payload)
    if(queue.length>MAX_QUEUE)queue.pop()
   }
  })
  ws.on('error',()=>{if(live===ws)ws.terminate()})
  ws.on('close',()=>{
   clearTimeout(timer)
   if(live!==ws)return
   live=null;ready=false
   if(!paused)retryAt=Date.now()+nextBackoff()
  })
 }

 return async({action,slug,change,force,pause},account)=>{
  if(action.startsWith('riven'))return rivens({action,change,force},account)
  if(action==='feed'){
   if(pause){
    paused=true
    closeSocket()
    return {live:false,paused:true,rows:[],activity:{}}
   }
   listen()
   const rows=queue.splice(0)
   const itemIds=[...new Set(rows.map(r=>r?.itemId).filter(Boolean))]
   return {live:ready,paused:false,rows,activity:summarizeActivity(itemIds)}
  }
  if(action!=='recent'&&!/^[a-z0-9_-]{1,160}$/.test(slug||''))return {error:'无效物品'}
  const path=action==='recent'?'v2/orders/recent':action==='book'?'v2/orders/item/'+slug:'v1/items/'+slug+'/statistics'
  const response=await request('https://api.warframe.market/'+path,{headers:{Platform:'pc',Language:'en','User-Agent':agent},redirect:'error',signal:AbortSignal.timeout(12000)})
  if(!response.ok){
   const retryAfter=Number(response.headers?.get?.('retry-after'))||undefined
   if(response.status===404&&action==='book')return {status:404,rows:[]}
   return {
    status:response.status,
    retryAfter,
    error:response.status===429?'WM 请求限速，请稍后重试':response.status===509?'WM 带宽受限，请稍后重试':'WM 查询失败（'+response.status+'）'
   }
  }
  const doc=await response.json()
  if(action==='history')return {history:doc.payload?.statistics_closed||{}}
  return Array.isArray(doc.data)?{rows:doc.data}:{error:'订单格式异常'}
 }
}
