// Strictly offline baseline from a reviewed legacy checkout. No actual WS,
// fetch, vault, child process or filesystem access from the loaded worker.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {createHash}=require('node:crypto')
const path=require('node:path')
const vm=require('node:vm')
const {EventEmitter}=require('node:events')
assert.ok(process.argv[2], 'Pass a separate legacy checkout at f170bd9; never run a live application')
const root=path.resolve(process.argv[2])
// Verify the entire reviewed set before executing any module, then run only
// those exact in-memory strings. A Node VM is not a security sandbox for
// arbitrary source. Permit Git's Windows CRLF checkout conversion only.
const baseline={
 'wm-worker.cjs':'ecf1237e762b09a8ae04c8a7ff4e8b58a4ca0e3481de97c43eff91d511426dd7',
 'wm-public.cjs':'571bd2387d79c0e9fd1814c323869db2825c3b71f8dc32f1bec11a452adb1dcb',
 'rivens.cjs':'714da9f56c37e1ee49aac3dc8fbe8a85a01b2cf158cd3970f0dcbb6ff1a9257d'
}
const sources=new Map()
for(const [name,sha] of Object.entries(baseline)){
 const source=readFileSync(path.join(root,'worker',name),'utf8').replace(/\r\n/g,'\n')
 if(createHash('sha256').update(source).digest('hex')!==sha)throw Error('Unexpected legacy baseline source: '+name)
 sources.set(name,source)
}
const token='TEST_ONLY_SYNTHETIC_TOKEN' 
const id='a'.repeat(24), rival='b'.repeat(24), auction='c'.repeat(24)
const item={name:'Visi-critacan',type:'riven',weapon_url_name:'braton',polarity:'madurai',mod_rank:8,mastery_level:12,re_rolls:4,attributes:[{url_name:'multishot',value:12.5,positive:true},{url_name:'critical_chance',value:25,positive:true}]}
const sockets=[]
class FakeSocket extends EventEmitter {
 constructor(url,protocol){super();assert.equal(url,'wss://ws.warframe.market/socket');assert.equal(protocol,'wfm');this.readyState=1;this.sent=[];sockets.push(this)}
 send(s){this.sent.push(JSON.parse(s))}
 terminate(){this.readyState=3;this.emit('close')}
 incoming(route,payload,id){this.emit('message',JSON.stringify({route,payload,id}))}
}
const timers=new Set()
const bad=()=>{throw Error('unexpected ambient request')}
const scope={Module:undefined,URLSearchParams,AbortSignal:{timeout:ms=>({ms})},fetch:bad,
 setTimeout:()=>{const id={};timers.add(id);return id},clearTimeout:id=>timers.delete(id)}
const files=new Map()
function load(name){
 assert.ok(sources.has(name))
 if(files.has(name))return files.get(name)
 const module={exports:{}}
 const req=s=>s==='ws'?FakeSocket:s==='node:crypto'?{randomUUID:()=> 'synthetic-id'}:s==='./rivens.cjs'?load('rivens.cjs'):bad()
 vm.runInNewContext('(function(require,module){'+sources.get(name)+'\n})',scope)(req,module)
 files.set(name,module.exports);return module.exports
}
const clone=v=>JSON.parse(JSON.stringify(v))
const traces=[]
const expectations=[]
const request=async(url,o)=>{
 const exp=expectations.shift()
 assert.ok(exp,'unexpected network attempt')
 assert.equal(url,'https://api.warframe.market'+exp.path)
 assert.equal(o.method||'GET',exp.method||'GET')
 assert.equal(o.redirect,'error')
 assert.equal(o.headers.Authorization,exp.auth)
 assert.equal(o.headers.Platform,exp.platform||'pc')
 if (exp.body)assert.deepEqual(JSON.parse(o.body),exp.body)
 traces.at(-1).http=exp
 return {ok:exp.status>=200&&exp.status<300,status:exp.status,headers:{get:n=>n==='authorization'?exp.fresh:n==='retry-after'?exp.retry:undefined},json:async()=>clone(exp.response)}
}
const saved={data:null,load(){return this.data&&clone(this.data)},save(v){this.data=clone(v)},clear(){this.data=null}}
const market=load('wm-public.cjs')(FakeSocket,request,'synthetic-agent',()=> 'synthetic-id')
const call=load('wm-worker.cjs')(request,FakeSocket,saved,market)
async function run(name,input,http,check,after){
 const trace={name,input};traces.push(trace);if(http)expectations.push(http)
 const pending=call(input)
 if(after)after()
 const reply=clone(await pending)
 assert.equal(expectations.length,0)
 assert.ok(!JSON.stringify(reply).includes(token),'response leaked synthetic token')
 check(reply);trace.output=reply
}
function eq(v){return actual=>assert.deepEqual(actual,v)}
function error(v){return actual=>assert.equal(actual.error,v)}
const base=(p,status,response,extras={})=>({path:p,status,response,...extras})
async function main(){
 await run('restore_empty',{action:'restore'},null,eq({connected:false,user:'',status:'',warning:''}))
 await run('orders_logged_out',{action:'orders'},null,error('请先登录'))
 await run('riven_private_logged_out',{action:'rivenMine'},null,eq({login:true,error:'请先登录 WM'}))
 await run('login',{action:'login',email:'fake@example.invalid',password:'SYNTHETIC_PASSWORD'},base('/v1/auth/signin',200,{payload:{user:{ingame_name:'Demo',platform:'pc'}}},{method:'POST',auth:'JWT',fresh:'JWT '+token,body:{email:'fake@example.invalid',password:'SYNTHETIC_PASSWORD',device_id:'aa-warframe-tools',auth_type:'header'}}),r=>assert.equal(r.connected,true))
 assert.equal(saved.data.token,token)
 sockets[0].emit('open')
 assert.equal(sockets[0].sent[0].payload.token,token)
 sockets[0].incoming('@wfm|event/status/set',{status:'online'})
 await run('state_online',{action:'state'},null,r=>assert.equal(r.status,'online'))
 await run('status_confirm',{action:'ingame'},null,r=>assert.equal(r.status,'ingame'),()=>sockets[0].incoming('@wfm|cmd/status/set:ok',{status:'ingame'},'synthetic-id'))
 const order={id,perTrade:2,itemId:'test-item',type:'sell',platinum:20,quantity:4,visible:true}
 await run('orders',{action:'orders'},base('/v2/orders/my',200,{data:[{...order,unsafe:token}]},{auth:'Bearer '+token}),r=>assert.deepEqual(r.orders,[order]))
 await run('edit_invalid_quantity',{action:'edit',change:{id,quantity:3}},null,error('请检查价格、数量和交易份数'))
 await run('edit_foreign',{action:'edit',change:{id:rival,platinum:1}},null,error('请刷新订单'))
 await run('edit_http_failed',{action:'edit',change:{id,platinum:19}},base('/v2/order/'+id,503,{}, {auth:'Bearer '+token,method:'PATCH',body:{platinum:19}}),error('订单请求失败（503）'))
 await run('edit_success',{action:'edit',change:{id,platinum:19}},base('/v2/order/'+id,200,{}, {auth:'Bearer '+token,method:'PATCH',body:{platinum:19}}),r=>assert.equal(r.ok,true))
 await run('pin_ingame',{action:'pin',change:{id,platinum:18}},base('/v2/order/'+id,200,{}, {auth:'Bearer '+token,method:'PATCH',body:{platinum:18}}),r=>assert.equal(r.ok,true))
 await run('delete_success',{action:'delete',change:{id}},base('/v2/order/'+id,200,{}, {auth:'Bearer '+token,method:'DELETE'}),r=>assert.equal(r.ok,true))
 await run('delete_again',{action:'delete',change:{id}},null,error('请刷新订单'))
 await run('ordinary_order_create_unsupported',{action:'create',change:{itemId:'test-item'}},null,error('请先登录'))
 await run('riven_private_mine',{action:'rivenMine'},base('/v1/profile/demo/auctions',200,{payload:{auctions:[{id:auction,item,owner:{ingame_name:'Demo',status:'online'},starting_price:10,buyout_price:null,visible:true},{id:rival,item,owner:{ingame_name:'Other'}}]}},{auth:'JWT '+token}),r=>assert.equal(r.rows.length,1))
 const {type,...draft}=item
 await run('riven_create',{action:'rivenCreate',change:{item:draft,starting_price:10,buyout_price:null}},base('/v1/auctions/create',201,{}, {auth:'JWT '+token,method:'POST',body:{item,starting_price:10,buyout_price:null,minimal_reputation:0,note:'',private:false}}),eq({ok:true}))
 await run('riven_update_foreign',{action:'rivenUpdate',change:{id:rival,visible:true,starting_price:10,buyout_price:null}},null,error('紫卡参数无效'))
 await run('riven_update',{action:'rivenUpdate',change:{id:auction,visible:false,starting_price:10,buyout_price:12}},base('/v1/auctions/entry/'+auction,200,{}, {auth:'JWT '+token,method:'PUT',body:{visible:false,starting_price:10,buyout_price:12}}),eq({ok:true}))
 await run('riven_close',{action:'rivenClose',change:{id:auction}},base('/v1/auctions/entry/'+auction+'/close',200,{}, {auth:'JWT '+token,method:'PUT'}),eq({ok:true}))
 await run('riven_close_again',{action:'rivenClose',change:{id:auction}},null,error('紫卡参数无效'))
 sockets[0].terminate()
 await run('state_socket_disconnected',{action:'state'},null,r=>assert.equal(r.status,''))
 await run('orders_429',{action:'orders'},base('/v2/orders/my',429,{}, {auth:'Bearer '+token,retry:'3'}),error('请求过于频繁，请稍后再试'))
 await run('orders_401',{action:'orders'},base('/v2/orders/my',401,{}, {auth:'Bearer '+token}),r=>{assert.equal(r.connected,false);assert.equal(r.error,'登录已失效')})
 assert.equal(saved.data,null)
 saved.data={user:'Restore',token,platform:'pc'}
 await run('restore_valid',{action:'restore'},null,r=>{assert.equal(r.connected,true);assert.equal(r.user,'Restore')})
 await run('logout',{action:'logout'},null,r=>assert.equal(r.connected,false))
 assert.equal(saved.data,null)
 await run('restore_after_logout',{action:'restore'},null,r=>assert.equal(r.connected,false))
 process.stdout.write(JSON.stringify({schema:'synthetic-private-legacy-v1',traces},null,2)+'\n')
}
main().catch(e=>{console.error(e);process.exitCode=1})
