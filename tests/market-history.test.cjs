const test=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path')
const H=require(path.resolve(__dirname,'..','ui','market-history.js'))

const wmItems={
 'id_ash':['Ash Prime 蓝图','Ash Prime Blueprint','ash_prime_blueprint'],
 'id_mod':['盲怒','Blind Rage','blind_rage'],
 'id_arc':['赋能·充沛','Arcane Energize','arcane_energize'],
 'id_statue':['Anasa 雕像','Ayatan Anasa Sculpture','ayatan_anasa_sculpture'],
 'id_forma':['Forma','Forma Blueprint','forma_blueprint']
}

test('parses Relics.run separating order_type, mod_rank and subtypes/stars',()=>{
 const raw={
  'Ash Prime Blueprint':[
   {datetime:'2026-12-25T00:00:00.000+00:00',volume:26,median:8,wa_price:8.35,avg_price:8,item_id:'id_ash',order_type:'closed'},
   {datetime:'2026-12-25T00:00:00.000+00:00',volume:12,median:10,item_id:'id_ash',order_type:'sell'},
   {datetime:'2026-12-25T00:00:00.000+00:00',volume:5,median:6,item_id:'id_ash',order_type:'buy'}
  ],
  'Blind Rage':[
   {datetime:'2026-12-25T00:00:00.000+00:00',volume:40,median:15,mod_rank:0,item_id:'id_mod',order_type:'closed'},
   {datetime:'2026-12-25T00:00:00.000+00:00',volume:20,median:120,mod_rank:10,item_id:'id_mod',order_type:'closed'}
  ],
  'Arcane Energize':[
   {datetime:'2026-12-25T00:00:00.000+00:00',volume:10,median:35,mod_rank:0,item_id:'id_arc',order_type:'closed'},
   {datetime:'2026-12-25T00:00:00.000+00:00',volume:5,median:700,mod_rank:5,item_id:'id_arc',order_type:'closed'}
  ],
  'Ayatan Anasa Sculpture':[
   {datetime:'2026-12-25T00:00:00.000+00:00',volume:50,median:5,amber_stars:0,cyan_stars:0,item_id:'id_statue',order_type:'closed'},
   {datetime:'2026-12-25T00:00:00.000+00:00',volume:30,median:12,amber_stars:2,cyan_stars:2,item_id:'id_statue',order_type:'closed'}
  ]
 }
 const parsed=H.parseRelicsRun(raw,{wmItems,date:'2026-12-25',fetchedAt:1000})
 assert.equal(parsed.itemCount,4)
 assert.equal(parsed.variants.get('id_ash|0|').stats.closed.median,8)
 assert.equal(parsed.variants.get('id_ash|0|').stats.sell.median,10)
 assert.equal(parsed.variants.get('id_ash|0|').stats.buy.median,6)
 assert.equal(parsed.variants.get('id_mod|0|').stats.closed.median,15)
 assert.equal(parsed.variants.get('id_mod|10|').stats.closed.median,120)
 assert.equal(parsed.variants.get('id_arc|0|').stats.closed.median,35)
 assert.equal(parsed.variants.get('id_arc|5|').stats.closed.median,700)
 assert.equal(parsed.variants.get('id_statue|0|amber:0,cyan:0').stats.closed.median,5)
 assert.equal(parsed.variants.get('id_statue|0|amber:2,cyan:2').stats.closed.median,12)
})

test('matches Relics.run by English alias when item_id missing and rejects HTML',()=>{
 const parsed=H.parseRelicsRun({'Ash Prime Blueprint':[{datetime:'2026-12-25T00:00:00Z',volume:3,median:9,order_type:'closed'}]},{wmItems,date:'2026-12-25'})
 assert.equal(parsed.itemCount,1)
 assert.equal(parsed.variants.get('id_ash|0|').stats.closed.median,9)
 assert.throws(()=>H.parseRelicsRun('<html>502 Bad Gateway</html>',{wmItems}))
})

test('parses Ducats API ignoring plat_worth',()=>{
 const ducats=H.parseDucats({
  payload:{
   previous_hour:[{item:'id_ash',datetime:'2026-12-26T12:00:00Z',median:14,wa_price:14.5,volume:8,plat_worth:999,ducats:45}],
   previous_day:[{item:'id_ash',datetime:'2026-12-25T00:00:00Z',median:12,wa_price:12.2,volume:50,plat_worth:888,ducats:45}]
  }
 },{wmItems,fetchedAt:2000})
 assert.equal(ducats.items.get('id_ash').hour.median,14)
 assert.equal(ducats.items.get('id_ash').day.median,12)
 assert.equal(ducats.items.get('id_ash').hour.plat_worth,undefined)

})

test('selectEstimate follows priority order and falls back on low hourly volume',()=>{
 const now=Date.parse('2026-12-26T13:00:00Z')
 const high=H.selectEstimate({
  ducatsHour:{median:20,volume:8,observedAt:now-3600000},
  ducatsDay:{median:15,volume:40,observedAt:now-86400000},
  relicsClosed:{median:12,volume:25,observedAt:now-86400000}
 },{minHourlyVolume:5,now})
 assert.equal(high.basis,'hour_median')
 assert.equal(high.price,20)

 const lowVol=H.selectEstimate({
  ducatsHour:{median:99,volume:2,observedAt:now-3600000},
  ducatsDay:{median:15,volume:40,observedAt:now-86400000}
 },{minHourlyVolume:5,now})
 assert.equal(lowVol.basis,'day_median')
 assert.equal(lowVol.price,15)

 const sellOnly=H.selectEstimate({relicsSell:{median:18,volume:10,observedAt:now}},{now})
 assert.equal(sellOnly.basis,'sell_median')

 const none=H.selectEstimate({},{now})
 assert.equal(none,null)
})

test('closed statistics use volume-weighted median and isolate ranks, subtypes and time windows',()=>{
 const now=Date.parse('2026-12-26T13:00:00Z')
 const row=(median,volume,h,extra={})=>({median,volume,datetime:new Date(now-h*3600000).toISOString(),...extra})
 const data={'48hours':[row(4,3,1),row(80,2,2),row(99,10,25),row(50,200,2,{mod_rank:1}),row(77,80,1,{subtype:'a'})],
  '90days':[row(30,1,90),row(60,90,190)]}
 const target={rank:0,subtype:''}
 assert.equal(H.closedPrice(data,target,now).price,4)
 assert.equal(H.closedPrice(data,{...target,rank:1},now).price,50)
 data['48hours'].shift()
 assert.equal(H.closedPrice(data,target,now).price,99)
 data['48hours']=[]
 assert.equal(H.closedPrice(data,target,now).price,30)
 assert.equal(H.closedPrice({},target,now),null)
 assert.equal(H.selectEstimate({relicsClosed:{median:12,volume:25,observedAt:now}},{now}).price,12)
 const sellOnly=H.selectEstimate({relicsSell:{median:18,volume:10,observedAt:now}},{now})
 assert.equal(sellOnly.basis,'sell_median')

 const none=H.selectEstimate({},{now})
 assert.equal(none,null)
})

test('validateSnapshot rejects abnormally small or older snapshots',()=>{
 assert.equal(H.validateSnapshot({itemCount:10,observedDate:'2026-12-25'},{itemCount:4000,observedDate:'2026-12-24'}).ok,false)
 assert.equal(H.validateSnapshot({itemCount:4000,observedDate:'2026-12-23'},{itemCount:4000,observedDate:'2026-12-24'}).ok,false)
 assert.equal(H.validateSnapshot({itemCount:3950,observedDate:'2026-12-25'},{itemCount:4000,observedDate:'2026-12-24'}).ok,true)
})
