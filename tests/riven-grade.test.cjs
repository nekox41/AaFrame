const test=require('node:test')
const assert=require('node:assert/strict')
const {grade,letter,hint}=require('../ui/riven-grade.js')
const data='rifle'
function roll(p,n,m,penalty,scale=1){
 const attributes=Array.from({length:p},(_,i)=>({positive:true,url_name:['multishot','cold_damage','heat_damage'][i],value:90*1.2*m*scale}))
 if(n)attributes.push({positive:false,url_name:'status_chance',value:90*1.2*penalty*scale})
 return {weapon_url_name:'gun',attributes}
}
for(const [p,n,m,penalty] of [[2,0,.99],[2,1,1.2375,-.495],[3,0,.75],[3,1,.9375,-.75]]){
 test('评级组合 '+p+'+'+n,()=>{
  const r=roll(p,n,m,penalty)
  assert.deepEqual(grade(r,data).diffs.map(letter),Array(p+n).fill('B'))
  assert.deepEqual(grade({...roll(p,n,m,penalty,1/9),mod_rank:0},data).diffs.map(letter),Array(p+n).fill('B'))
  if(n){
   r.attributes.at(-1).value*=.9
   assert.equal(letter(grade(r,data).diffs.at(-1)),'S')
  }
 })
}
test('边界、反向后坐力、固定倾向与未知数值',()=>{
 assert.deepEqual([9.5,7.5,5.5,3.5,1.5,-1.5,-3.5,-5.5,-7.5,-9.5,-9.51,NaN].map(letter),['S','A+','A','A-','B+','B','B-','C+','C','C-','F','?'])
 const r=roll(2,0,.99)
 r.attributes[0].url_name='recoil';r.attributes[0].value*=-.92
 assert.equal(letter(grade(r,data).diffs[0]),'A+')
 assert.deepEqual(grade(r,data).diffs.map(letter),['A+','B'])
 assert.ok(!('overall' in grade(r,data)))
 assert.equal(grade(r,data).disposition,1.2)
 assert.deepEqual(grade(roll(2,0,.99,0,3),data).diffs.map(letter),['?','?'])
})
const {filters,matches,resolve}=require('../ui/riven-tools.js')
const {fresh,query}=require('../ui/riven-watch.js')
const worker=require('../worker/rivens.cjs')
const row={id:'a',owner:{status:'ingame'},buyout_price:40,starting_price:20,item:{weapon_url_name:'gun',re_rolls:0,attributes:[{url_name:'zoom',value:-25,positive:false},{url_name:'critical_chance',value:150,positive:true}]}}
test('循环与价格闭区间，兼容仅有起拍价，查询参数受白名单限制',()=>{
 const f=filters({min:'20',max:'40',roll:'zero'})
 assert.ok(matches(row,f))
 assert.ok(matches({...row,buyout_price:null},f))
 assert.ok(!matches(row,{...f,max:39}))
 assert.ok(!matches(row,{...f,roll:'rolled'}))
 assert.ok(matches({...row,item:{...row.item,re_rolls:3}},{...f,roll:'rolled'}))
 assert.throws(()=>filters({min:'22',max:'10'}))
 assert.match(worker.query(query({...f,weapon:'gun',stats:[]})),/re_rolls_max=0/)
 assert.throws(()=>worker.query({weapon_url_name:'gun',roll:'evil'}))
 assert.equal(resolve([{slug:'kuva_bramma',en:'Kuva Bramma'}],'KUVA BRAMMA'),'kuva_bramma')
})
test('监听组合条件、负词条绝对值上限与跨轮去重',()=>{
 const rule={weapon:'gun',online:'ingame',stats:[{slug:'critical_chance',positive:true,value:150},{slug:'zoom',positive:false,value:25}]}
 assert.match(worker.query(query(rule)),/negative_stats=zoom/)
 const seen=new Set()
 assert.equal(fresh([row,row],rule,seen,matches).length,1)
 assert.equal(fresh([row],rule,seen,matches).length,0)
 assert.ok(!matches({...row,owner:{status:'online'}},rule))
 rule.stats[1].value=24;assert.ok(!matches(row,rule))
 rule.stats[1].value='';assert.ok(matches(row,rule))
 rule.stats[0].value=151;assert.ok(!matches(row,rule))
})


test('R0、R4、R8 与缺省等级按固定倾向换算',()=>{
 for(const rank of [0,4,8,undefined]){
  const item=roll(2,1,1.2375,-.495,((rank??8)+1)/9)
  const g=grade({...item,mod_rank:rank},'rifle')
  assert.deepEqual(g.diffs.map(letter),['B','B','B'])
  assert.ok(Math.abs(g.details[0].max-133.65)<1e-8)
  assert.equal(g.details[0].estimate,false)
  if(rank===0)assert.match(hint(g,0),/R0 · 满级约 133.7%/)
 }
})
test('逐条识别满级直填与超界，阈值使用同一估算',()=>{
 const item={...roll(2,1,1.2375,-.495),mod_rank:0}
 item.attributes[0].value*=1.08
 item.attributes[1].value/=9
 const g=grade(item,'rifle')
 assert.equal(letter(g.diffs[0]),'A+')
 assert.match(hint(g,0),/按满级面板估算/)
 assert.equal(g.details[1].estimate,false)
 const rule={type:'rifle',stats:[{slug:'multishot',positive:true,value:145}]}
 assert.ok(!matches({...row,item},rule))
 item.attributes[0].value=133.65*1.11
 assert.equal(grade(item,'rifle').diffs[0],null)
})
test('监听按满级比较正词条及负词条绝对值',()=>{
 const r={...row,item:{...roll(2,1,1.2375,-.495,1/9),mod_rank:0}}
 const rule={type:'rifle',stats:[{slug:'multishot',positive:true,value:133.65},{slug:'status_chance',positive:false,value:54}]}
 assert.ok(matches(r,rule))
 rule.stats[1].value=53
 assert.ok(!matches(r,rule))
})
test('WM 元数据兼容两版字段及特殊武器分组',()=>{
 assert.equal(worker.weaponType({riven_type:'shotgun'}),'shotgun')
 assert.equal(worker.weaponType({rivenType:'rifle',group:'archgun'}),'archgun')
 assert.equal(worker.weaponType({group:'kitgun'}),'kitgun')
 assert.equal(worker.weaponType({group:'zaw'}),'zaw')
})
