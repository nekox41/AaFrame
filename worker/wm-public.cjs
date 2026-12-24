module.exports=function publicMarket(Socket,request,agent,randomUUID){
 let live=null,ready=false,retry=0,idle,queue=[]
 function listen(){
  clearTimeout(idle)
  idle=setTimeout(()=>{live?.terminate();queue=[]},20000)
  if(live||Date.now()<retry)return
  retry=Date.now()+10000
  const ws=live=new Socket('wss://ws.warframe.market/socket','wfm',{origin:'https://warframe.market',headers:{'User-Agent':agent},handshakeTimeout:9000,maxPayload:1048576,perMessageDeflate:false})
  const timer=setTimeout(()=>{if(!ready)ws.terminate()},14000)
  ws.on('open',()=>ws.send(JSON.stringify({id:randomUUID(),route:'@wfm|cmd/subscribe/newOrders',payload:{platform:'pc',crossplay:true}})))
  ws.on('message',raw=>{
   let m
   try{m=JSON.parse(raw)}catch{return}
   if(m?.route==='@wfm|cmd/subscribe/newOrders:ok'){ready=true;clearTimeout(timer)}
   if(m?.route==='@wfm|event/subscriptions/newOrder'&&m.payload?.id){
    queue.unshift(m.payload)
    if(queue.length>120)queue.pop()
   }
  })
  ws.on('error',()=>ws.terminate())
  ws.on('close',()=>{clearTimeout(timer);live=null;ready=false})
 }
 return async({action,slug})=>{
  if(action==='feed'){listen();return {live:ready,rows:queue.splice(0)}}
  if(action!=='recent'&&!/^[a-z0-9_-]{1,160}$/.test(slug||''))return {error:'无效物品'}
  const path=action==='recent'?'v2/orders/recent':action==='book'?'v2/orders/item/'+slug:'v1/items/'+slug+'/statistics'
  const response=await request('https://api.warframe.market/'+path,{headers:{Platform:'pc',Language:'en','User-Agent':agent},redirect:'error',signal:AbortSignal.timeout(12000)})
  if(!response.ok)return {error:response.status===429?'WM 请求限速，请稍后重试':'WM 查询失败（'+response.status+'）'}
  const doc=await response.json()
  if(action==='history')return {history:doc.payload?.statistics_closed||{}}
  return Array.isArray(doc.data)?{rows:doc.data}:{error:'订单格式异常'}
 }
}
