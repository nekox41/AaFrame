// Loaded by the desktop app over private pipes. No credentials in args or logs.
const WS=require('ws')
const {randomUUID}=require('node:crypto')
const agent='AaWarframeTools/0.2.21'
const states=['ingame','online','invisible']
function session(request=fetch,Socket=WS,vault,market){
 let token='',user='',socket,status='',waiting,platform='pc',retryAt=0
 const mine=new Map()
 let warning=''
 function persist(){
  try{vault?.save({token,user,platform});warning=''}catch{warning='无法保存登录状态，本次会话仍可使用'}
 }
 const state=()=>({connected:!!token,user,status,warning})
 const finish=result=>{if(waiting){clearTimeout(waiting.timer);waiting.resolve(result);waiting=null}}
 function connect(){
  if(!token||socket||Date.now()<retryAt)return
  retryAt=Date.now()+30000
  const ws=socket=new Socket('wss://ws.warframe.market/socket','wfm',{origin:'https://warframe.market',headers:{'User-Agent':agent},handshakeTimeout:10000,maxPayload:1048576,perMessageDeflate:false})
  const timer=setTimeout(()=>{if(socket===ws&&!status)ws.terminate()},15000)
  ws.on('error',()=>ws.terminate())
  ws.on('close',()=>{
   clearTimeout(timer)
   if(socket!==ws)return
   socket=null;status='';finish({error:'状态通道已断开'})
  })
  ws.on('open',()=>ws.send(JSON.stringify({route:'@wfm|cmd/auth/signIn',id:randomUUID(),payload:{token}})))
  ws.on('message',raw=>{
   if(socket!==ws)return
   let m
   try{m=JSON.parse(raw)}catch{return}
   const s=m?.payload?.status
   if(m?.route==='@wfm|event/status/set'&&states.includes(s)){status=s;clearTimeout(timer)}
   if(m?.route==='@wfm|cmd/auth/signIn:error'){ws.terminate();if(/invalid.token|expired/i.test(String(m.payload))){clear();try{vault?.clear()}catch{}}}
   if(waiting&&m?.id===waiting.id){
    if(m.route==='@wfm|cmd/status/set:ok'&&states.includes(s)){status=s;finish({})}
    if(m.route==='@wfm|cmd/status/set:error')finish({error:'WM 未接受该状态'})
   }
  })
 }
 function clear(){
  mine.clear()
  token='';user='';status='';retryAt=0;platform='pc'
  const old=socket;socket=null;old?.terminate()
 }
 async function handle({action,email,password,slug,change,force,pause}){
  if(action.startsWith('riven'))return market({action,change,force},{user,token,platform})
  if(['recent','book','history','feed'].includes(action))return market({action,slug,force,pause})
  if(action==='restore'){
   if(!token){
    let saved
    try{saved=vault?.load()}catch{return {...state(),error:'无法恢复登录，请重新登录'}}
    if(saved?.token){
     token=saved.token;user=saved.user;platform=saved.platform
     connect()
    }
   }
   return state()
  }
  if(action==='logout'){clear();try{vault?.clear();warning=''}catch{warning='无法清除本地会话'}return state()}
  if(action==='state'){connect();return state()}
  if(states.includes(action)){
   if(!status||socket?.readyState!==1)return {...state(),error:'等待 WM 状态连接'}
   const id=randomUUID()
   const result=await new Promise(resolve=>{
    waiting={id,resolve,timer:setTimeout(()=>finish({error:'状态确认超时'}),8000)}
    socket.send(JSON.stringify({route:'@wfm|cmd/status/set',id,payload:{status:action,duration:null}}))
   })
   return {...state(),...result}
  }
  const login=action==='login'
  if(action==='pin'){
   if(status!=='ingame'||socket?.readyState!==1||waiting||mine.get(change?.id)?.visible!==true)return {...state(),paused:true}
   if(!Number.isInteger(change.platinum)||Object.keys(change).length!==2)return {...state(),error:'无效置顶价格'}
   action='edit'
  }
  const write=action==='edit'||action==='delete'
  const order=mine.get(change?.id),patch={}
  if(write){
   if(!order||!token||!/^[a-f0-9]{24}$/i.test(change.id))return {...state(),error:'请刷新订单'}
   if(action==='edit'){
    if(change.platinum!==undefined&&Number.isInteger(change.platinum)&&change.platinum>=1&&change.platinum<=900000)patch.platinum=change.platinum
    if(change.quantity!==undefined&&Number.isInteger(change.quantity)&&change.quantity>=1&&change.quantity<=9999&&change.quantity%(order.perTrade||1)===0)patch.quantity=change.quantity
    if(typeof change.visible==='boolean')patch.visible=change.visible
    if(!Object.keys(patch).length||Object.keys(change).length!==1+Object.keys(patch).length)return {...state(),error:'请检查价格、数量和交易份数'}
   }
  }
  if(!login&&(!write&&action!=='orders'||!token))return {...state(),error:'请先登录'}
  if(login&&(!email||!password||token))return {...state(),error:'请检查登录信息'}
  const response=await request('https://api.warframe.market/'+(login?'v1/auth/signin':write?'v2/order/'+change.id:'v2/orders/my'),{
   method:login?'POST':action==='edit'?'PATCH':action==='delete'?'DELETE':'GET',redirect:'error',signal:AbortSignal.timeout(15000),
   headers:{'User-Agent':agent,Accept:'application/json',Language:'en',Platform:platform,Authorization:login?'JWT':'Bearer '+token,auth_type:'header','Content-Type':'application/json'},
   body:login?JSON.stringify({email,password,device_id:'aa-warframe-tools',auth_type:'header'}):action==='edit'?JSON.stringify(patch):undefined
  })
  if(!response.ok){
   if(response.status===401&&!login){clear();vault?.clear()}
   return {...state(),error:response.status===429?'请求过于频繁，请稍后再试':response.status===401&&!login?'登录已失效':login?'登录失败，请核对邮箱与密码或网站验证':'订单请求失败（'+response.status+'）'}
  }
  const doc=write?null:await response.json()
  const fresh=(response.headers.get('authorization')||'').replace(/^(JWT|Bearer)\s+/i,'').trim()
  if(login){
   const player=doc.payload?.user||doc.data?.user
   if(!fresh||!player)return {...state(),error:'WM 未返回可用会话，请检查账号验证'}
   user=player.ingame_name||player.ingameName||player.name||'WM'
   platform=['pc','ps4','xbox','switch'].includes(player.platform)?player.platform:'pc'
   token=fresh;persist();connect();return state()
  }
  if(fresh&&fresh!==token){token=fresh;persist()}
  if(write){
   if(action==='delete')mine.delete(change.id)
   else Object.assign(order,patch)
   return {...state(),ok:true}
  }
  if(!Array.isArray(doc.data))return {...state(),error:'订单数据格式异常'}
  const orders=doc.data.map(({id,perTrade,itemId,type,platinum,quantity,visible,rank,subtype,updatedAt})=>({id,perTrade,itemId,type,platinum,quantity,visible,rank,subtype,updatedAt}))
  mine.clear();for(const o of orders)mine.set(o.id,o)
  return {...state(),orders}
 }
 return async input=>{try{return await handle(input)}catch{return {...state(),error:'WM 网络异常，请稍后重试'}}}
}
module.exports=session
if(require.main===module){
 const run=session(fetch,WS,require('./wm-vault.cjs')(),require('./wm-public.cjs')(WS,fetch,agent,randomUUID))
 const lines=require('node:readline').createInterface({input:process.stdin})
 lines.on('close',()=>process.exit(0))
 lines.on('line',async line=>{
  const result=await run(JSON.parse(line))
  process.stdout.write(JSON.stringify(result)+'\n')
 })
}
