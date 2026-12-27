const test=require('node:test')
const assert=require('node:assert/strict')
const D=require('../ui/owned-rivens.js'),G=require('../ui/riven-grade.js')
const raw={weapon_name:'例',weapon_url_name:'sample',variant:'base',riven_type:'rifle',mod_rank:8,disposition:1,name:'Test',attributes:[
 {url_name:'critical_chance',positive:true,value:149.99*.99},{url_name:'multishot',positive:true,value:90*.99}]}
test('one source row is one card; no inference from class/quantity or extra fields',()=>{
 assert.equal(D.card({name:'RawRifleRandomMod',count:90}),null)
 const [a,b]=D.importCards({rivens:[{...raw,external_id:'drop'},raw]})
 assert.deepEqual(a,b);assert.equal(a.external_id,undefined)
 assert.throws(()=>D.importCards({items:[raw]}));assert.throws(()=>D.importCards([raw,null]))
})
test('actual signed set, order independent, values are NOT search criteria',()=>{
 const a=D.card(raw),q=D.query(a);assert.equal(q.negative_stats,'')
 const reverse={...raw,attributes:[...raw.attributes].reverse().map(x=>({...x,value:1}))}
 assert.ok(D.same(q,reverse));assert.ok(!D.same(q,{...reverse,weapon_url_name:'other'}))
 assert.ok(!D.same(q,{...raw,attributes:[...raw.attributes,{url_name:'zoom',positive:false,value:-1}]}))
 const c=D.card({...raw,attributes:[...raw.attributes,{url_name:'recoil',positive:false,value:22}]})
 assert.equal(D.query(c).negative_stats,'recoil')
 assert.ok(!D.same(D.query(c),{...c,attributes:c.attributes.map(a=>({...a,positive:true}))}))
 assert.equal(D.query(D.card({...raw,attributes:[raw.attributes[0],raw.attributes[0]]})),null)
 assert.equal(D.query(D.card({...raw,attributes:[raw.attributes[0],{url_name:'recoil',value:-23}]})),null)
})
test('grade by actual disposition, rank and variant only; no letter on missing or out of range',()=>{
 const c=D.card(raw)
 assert.deepEqual(D.grades(c,G,'rifle').map(x=>x?.letter),['B','B'])
 assert.deepEqual(D.grades({...c,variant:''},G,'rifle'),[])
 assert.deepEqual(D.grades({...c,disposition:null},G,'rifle'),[])
 assert.deepEqual(D.grades({...c,mod_rank:null},G,'rifle'),[])
 const partial=D.card({...raw,attributes:[{...raw.attributes[0],value:null},raw.attributes[1]]})
 assert.equal(partial.attributes[0].value,null)
 assert.deepEqual(D.grades(partial,G,'rifle').map(x=>x?.letter),[undefined,'B'])
 assert.deepEqual(D.grades({...c,mod_rank:0},G,'rifle').filter(Boolean),[])
})
