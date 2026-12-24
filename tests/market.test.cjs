const path = require('node:path')
const root = path.resolve(__dirname, '..')
const test=require('node:test'),assert=require('node:assert/strict')
const {EventEmitter}=require('node:events'),fs=require('node:fs'),vm=require('node:vm')
const mod={}
vm.runInNewContext(fs.readFileSync(path.join(root, 'worker', 'wm-worker.cjs'),'utf8'),{module:mod,require:id=>id==='ws'?null:require(id),AbortSignal,setTimeout,clearTimeout})
test('account login, private orders, status acknowledgement, expiration',async()=>{
 let socket,auth,expired=false
 class Socket extends EventEmitter{
  constructor(){super();socket=this;this.readyState=1}
  send(s){this.sent=JSON.parse(s)}
  terminate(){this.emit('close')}
  push(route,payload,id){this.emit('message',JSON.stringify({route,id,payload}))}
 }
 const run=mod.exports(async(url,opts)=>{
  auth=opts.headers.Authorization
  const login=url.endsWith('/v1/auth/signin')
  if(!login)assert.equal(url,'https://api.warframe.market/v2/orders/my')
  return {ok:!expired,status:expired?401:200,headers:{get:()=>login?'JWT fake-session':null},json:async()=>login?{payload:{user:{ingame_name:'Example'}}}:{data:[{type:'sell',visible:false,itemId:'x',platinum:8,private:'omit'},{type:'buy',visible:true}]}}
 },Socket)
 const login=await run({action:'login',email:'example@example.org',password:'example'})
 assert.equal(login.user,'Example')
 assert.equal(JSON.stringify(login).includes('fake-session'),false)
 socket.emit('open')
 assert.equal(socket.sent.route,'@wfm|cmd/auth/signIn')
 assert.ok((await run({action:'online'})).error)
 socket.push('@wfm|event/status/set',{status:'invisible'})
 const change=run({action:'online'})
 assert.equal((await run({action:'state'})).status,'invisible')
 socket.push('@wfm|cmd/status/set:ok',{status:'online'},socket.sent.id)
 assert.equal((await change).status,'online')
 const result=await run({action:'orders'})
 assert.equal(auth,'Bearer fake-session')
 assert.equal(result.orders.length,2)
 assert.equal(result.orders[0].visible,false)
 assert.equal(result.orders[0].private,undefined)
 expired=true
 assert.equal((await run({action:'orders'})).connected,false)
})
test('market is first in trading and no fake listings remain',()=>{
 const desk=fs.readFileSync(path.join(root, 'ui', 'desk.js'),'utf8')
 assert.match(desk,/4,7,5,6,8/)
 assert.doesNotMatch(desk,/Wisp Prime 套装/)
})
test('market search finds localized and English names without network calls',()=>{
 const ctx=vm.createContext({setInterval(){}})
 const search=vm.runInContext(['wm-items','market-home'].map(p=>fs.readFileSync(path.join(root, 'ui', p+'.js'),'utf8')).join('\n')+'\nwmHome.search',ctx)
 assert.equal(search('保障 史特').length,0)
 assert.equal(search('保障 双枪')[0],search('secura dual cestra')[0])
 assert.ok(search('akjagara_prime_barrel').length)
})
test('session restore does not expose stored tokens and logout clears vault',async()=>{
 let saved={token:'fake',user:'test',platform:'pc'}
 class Socket extends EventEmitter{terminate(){this.emit('close')}}
 const run=mod.exports(null,Socket,{load:()=>saved,clear(){saved=null}})
 const state=await run({action:'restore'})
 assert.equal(state.user,'test')
 assert.equal(state.token,undefined)
 assert.equal((await run({action:'logout'})).connected,false)
 assert.equal(saved,null)
})
test('private writes are restricted to fetched order IDs and valid quantities',async()=>{
 const id='a'.repeat(24),calls=[]
 const run=mod.exports(async(url,opts)=>{
  calls.push(opts)
  return {ok:true,headers:{get:()=>null},json:async()=>({data:[{id,perTrade:2,quantity:6}]})}
 },class extends EventEmitter{terminate(){this.emit('close')}},{load:()=>({token:'demo',user:'test',platform:'pc'}),clear(){}})
 await run({action:'restore'})
 await run({action:'orders'})
 assert.ok((await run({action:'edit',change:{id,quantity:3}})).error)
 assert.ok((await run({action:'delete',change:{id:'b'.repeat(24)}})).error)
 assert.equal(calls.length,1)
 assert.ok((await run({action:'edit',change:{id,platinum:5,quantity:4,visible:false}})).ok)
 assert.deepEqual(JSON.parse(calls.at(-1).body),{platinum:5,quantity:4,visible:false})
 assert.ok((await run({action:'delete',change:{id}})).ok)
 assert.equal(calls.at(-1).method,'DELETE')
 await run({action:'logout'})
})
test('price priority respects online competition, rank and direction limits',()=>{
 const {price,position,groups}=require(path.join(root, 'ui', 'wm-orders'))
 assert.deepEqual(groups(['mod','melee']),['MOD','近战'])
 for(const type of ['sell','buy']){
  const sell=type==='sell'
  const o={id:'a',itemId:'x',type,visible:true,platinum:sell?12:8,rank:3,user:{status:'ingame',id:1}}
  const peer={...o,id:'b',platinum:10,user:{status:'ingame',id:2}}
  const p=position(o,[o,peer,{...peer,id:'c',rank:2}])
  assert.equal(p.rank,2)
  assert.equal(price(o,p,10),null)
  assert.equal(price(o,p,sell?9:11),sell?9:11)
  assert.equal(price(o,position(o,[o]),o.platinum),null)
 }
})
test('ingame has priority over site presence and prevents pointless repricing',()=>{
 const {compare,position,price}=require(path.join(root, 'ui', 'wm-orders'))
 for(const type of ['buy','sell']){
  const order=(status,platinum)=>({user:{status,id:status},id:status,itemId:'item',type,visible:true,platinum})
  const own=order('online',20),inGame=order('ingame',type==='sell'?40:10)
  const sorted=[order('offline',1),own,inGame].sort(compare)
  assert.equal(sorted[0],inGame)
  assert.equal(sorted[1],own)
  const pos=position(own,sorted)
  assert.equal(pos.rank,2)
  assert.equal(pos.blocked,true)
  assert.equal(price(own,pos,type==='sell'?1:100),null)
 }
})
test('pin writes require a live ingame status and a visible order',async()=>{
 const id='a'.repeat(24),hidden='b'.repeat(24)
 let socket,writes=0
 class Socket extends EventEmitter{
  constructor(){super();socket=this;this.readyState=1}
  terminate(){this.emit('close')}
  status(status){this.emit('message',JSON.stringify({route:'@wfm|event/status/set',payload:{status}}))}
 }
 const run=mod.exports(async(url,opt)=>{
  if(opt.method==='PATCH')writes++
  return {ok:true,headers:{get:()=>null},json:async()=>({data:[{id,visible:true},{id:hidden,visible:false}]})}
 },Socket,{load:()=>({token:'fake',user:'test'}),clear(){}})
 await run({action:'restore'})
 await run({action:'orders'})
 const pin=(order=id)=>run({action:'pin',change:{id:order,platinum:15}})
 for(const status of ['online','invisible']){socket.status(status);assert.ok((await pin()).paused)}
 socket.status('ingame')
 assert.ok((await pin(hidden)).paused)
 assert.ok((await pin()).ok)
 socket.terminate()
 assert.ok((await pin()).paused)
 assert.equal(writes,1)
})
test('pin and default limit ignore site-only and offline quotes at any price',()=>{
 const {position,price}=require(path.join(root, 'ui', 'wm-orders'))
 for(const type of ['sell','buy']){
  const sell=type==='sell'
  const quote=(id,status,platinum)=>({id,type,itemId:'item',visible:true,user:{id,status},platinum})
  const own=quote('me','ingame',50),bound=sell?1:9999
  const rows=[own,quote('site','online',bound),quote('away','offline',bound)]
  const alone=position(own,rows)
  assert.equal(alone.best,undefined)
  assert.equal(price(own,alone,bound),null)
  const peer=quote('other','ingame',sell?42:58)
  const pos=position(own,[...rows,peer])
  assert.equal(pos.best,peer.platinum)
  assert.equal(price(own,pos,bound),sell?41:59)
 }
})
test('market quote preview caps each side independently without truncating rank',()=>{
 const {quotes,position,price}=require(path.join(root, 'ui', 'wm-orders'))
 for(const type of ['sell','buy']){
  const make=(id,status,platinum)=>({id,user:{id,status},visible:true,type,itemId:'a',platinum})
  const others=[make('away','offline',1),make('site','online',2)]
  const playing=Array.from({length:14},(_,i)=>make(String(i),'ingame',10+i))
  const rows=[...others,...playing, {...playing[0],visible:false}]
  const sorted=quotes(rows,type)
  assert.equal(sorted.length,14)
  assert.deepEqual(sorted.slice(0,10).map(x=>x.platinum),Array.from({length:10},(_,i)=>type==='sell'?10+i:23-i))
  assert.equal(position(sorted[13],rows).displayRank,14)
  assert.equal(position(others[1],rows).displayRank,0)
  assert.deepEqual(quotes(others,type),[others[1],others[0]])
  assert.equal(price(others[1],position(others[1],others),10),null)
 }
})
