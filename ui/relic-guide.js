const RelicGuide=(()=>{
 const eras={Lith:'古纪',Meso:'前纪',Neo:'中纪',Axi:'后纪',Requiem:'安魂'}
 const key=s=>String(s).normalize('NFKC').toLowerCase().replace(/\s/g,'')
 function targets(input){
  const words=input.split(/[,，、]/).map(key).filter(Boolean)
  return (...names)=>words.some(w=>names.some(n=>key(n).includes(w)))
 }
 function recommend(era,items,input=''){
  if(!eras[era])return []
  const match=targets(input)
  return (items||[]).filter(x=>x.category==='relics'&&x.count>0&&
   (key(x.name).includes(eras[era])||key(x.name).startsWith(key(era))))
   .map(x=>({title:x.name,goal:match(x.name),detail:'持有 × '+x.count,count:x.count}))
   .sort((a,b)=>b.goal-a.goal||b.count-a.count||a.title.localeCompare(b.title))
   .slice(0,4).map((x,i)=>({...x,tag:eras[era]+' · '+(x.goal?'目标遗物':i?'备选':'库存最多'),highlight:x.goal||i===0}))
 }
 function refine(era,items,input=''){
  const traces=items?.find(x=>['虚空光体','voidtraces','voidtrace','projectiondust'].includes(key(x.name)))
  const levels=['完整','优良','无暇','光辉']
  const costs=[0,25,50,100]
  return recommend(era,items,input).map(card=>{
   const rank=[/完整|intact/i,/优良|exceptional/i,/无暇|flawless/i,/光辉|radiant/i].findIndex(re=>re.test(card.title))
   let advice='品质未知 · 暂缓'
   if(rank===3)advice='已光辉'
   else if(rank>=0){
    if(!traces)advice='光体未知 · 暂缓'
    else{
     const next=costs.findLastIndex(cost=>cost-costs[rank]<=Number(traces.count))
     advice=next>rank?'升至'+levels[next]+' · '+(costs[next]-costs[rank])+' 光体':'光体不足 · 保留'
    }
   }
   return {...card,tag:'精炼 · 持有 × '+card.count,detail:advice}
  })
 }
 function rewards(rows){
  const cards=rows.map(({name,displayName})=>{
   const meta=typeof rewardCatalog==='undefined'?null:rewardCatalog[name]
   const forma=/forma|福马/i.test(name)
   const info=forma?null:window.marketQuotes?.getEstimateInfo?.(name)
   const plat=forma?null:(info?info.price:window.rewardPrices?.[name]??null)
   const ducats=forma?null:meta?.ducats??null
   return {reward:true,title:displayName,grade:forma?'Forma':meta?.grade,forma,plat,referencePlat:info?.referencePrice??null,referenceObservedAt:info?.referencePrice>0?info.observedAt||0:0,ducats}
  })
  const tradeable=cards.filter(c=>!c.forma)
  const knownPlat=tradeable.filter(c=>c.plat>0)
  const hasUnknownPlat=tradeable.length>knownPlat.length&&knownPlat.length>0
  const maxPlat=knownPlat.length?Math.max(...knownPlat.map(c=>c.plat)):0
  const maxDucats=Math.max(0,...cards.map(c=>c.ducats||0))
  const tiePlat=maxPlat>0&&knownPlat.filter(c=>c.plat===maxPlat).length>1
  const tieDucats=maxDucats>0&&cards.filter(c=>c.ducats===maxDucats).length>1
  return cards.map(c=>({
   ...c,
   tiePlat,
   tieDucats,
   knownOnlyPlat:hasUnknownPlat,
   bestPlat:maxPlat>0&&c.plat===maxPlat,
   bestDucats:maxDucats>0&&c.ducats===maxDucats
  }))
 }
 return {recommend,refine,rewards}
})()
if(typeof module!=='undefined')module.exports=RelicGuide
