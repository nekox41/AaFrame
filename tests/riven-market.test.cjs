const test=require('node:test')
const assert=require('node:assert/strict')
const {query,payload,service}=require('../worker/rivens.cjs')
const {params,whisper}=require('../ui/riven-market.js')
test('紫卡筛选、私聊、非法输入',()=>{
 const c=params('braton',['critical_chance','multishot',''],'zoom','madurai','price_desc')
 const q=new URLSearchParams(query(c))
 assert.equal(q.get('positive_stats'),'critical_chance,multishot')
 assert.equal(q.get('type'),'riven')
 assert.equal(q.get('negative_stats'),'zoom')
 assert.throws(()=>params('a',['a','b','c','d']))
 for(const patch of [{weapon_url_name:'../x'},{positive_stats:['zoom']},{negative_stats:'x&y'},{sort_by:'other'},{url:'x'}])assert.throws(()=>query({...c,...patch}))
 assert.match(whisper({owner:{ingame_name:'Seller'},item:{name:'Visi'},buyout_price:80},'Braton'),/^\/w Seller Hi! I want to buy: Braton Visi for 80 platinum/)
 assert.throws(()=>payload({starting_price:100,buyout_price:50},true))
})
test('公开目录缓存且不发送凭据，挂单写入需要所有权',async()=>{
 const calls=[],session={token:'mock',user:'ABC',platform:'pc'},id='a'.repeat(24)
 const run=service(async(url,opt)=>{
  calls.push({url,opt})
  return {ok:true,json:async()=>({data:[{slug:'braton'}],payload:{auctions:[{id,item:{type:'riven'}}]}})}
 },'test')
 for(let i=0;i<2;i++)assert.equal((await run({action:'rivenItems'},session)).rows.length,1)
 assert.equal(calls.length,1)
 assert.equal(calls[0].opt.headers.Authorization,undefined)
 assert.equal(calls[0].opt.redirect,'error')
 const close={action:'rivenClose',change:{id}}
 assert.ok((await run(close,session)).error)
 assert.ok((await run(close,{})).login)
 await run({action:'rivenMine'},session)
 assert.match(calls[1].url,/profile\/abc\/auctions$/)
 assert.ok((await run(close,session)).ok)
 assert.ok((await run(close,session)).error)
})

