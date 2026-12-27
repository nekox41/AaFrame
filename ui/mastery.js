const masteryHelper=(()=>{
 const threshold=r=>r<=30?2500*r*r:2250000+(r-30)*147500
 const sum=(rows,f)=>rows.reduce((n,x)=>n+f(x),0)
 const key=s=>s.toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]/g,'')
 function calculate(doc,data,prices){
  const profile=doc.mastery||{},stock=new Map(),owned=new Set(),drops=new Map()
  for(const item of doc.items){
   const k=key(item.name)
   if(['frames','weapons','companions'].includes(item.category))owned.add(k)
   if(['misc','recipes','allParts'].includes(item.category))stock.set(k,(stock.get(k)||0)+item.count)
   if(item.category!=='relics')continue
   const name=item.name.replace(/ Relic/i,'').replace(/[()]/g,'').trim()
   const pool=data.relics[name]||data.relics[name+' Intact']
   if(!pool)continue
   for(const [part,p] of Object.entries(pool)){
    if(!drops.has(part))drops.set(part,[])
    drops.get(part).push({name,p,n:item.count})
   }
  }
  const rows=data.gear.map((g,i)=>{
   const level=profile.levels?.[g.id]??(profile.history?0:null)
   const has=owned.has(key(g.name))||owned.has(key(g.zh))
   const missing=[]
   let cost=0,prob=1
   if(!has)for(const [part,n] of Object.entries(g.parts)){
    const crafted=part.endsWith(' Blueprint')&&part!==g.name+' Blueprint'?stock.get(key(part.slice(0,-10)))||0:0
    const need=n-(stock.get(key(part))||0)-crafted
    if(need<=0)continue
    const relics=drops.get(part)||[]
    let distribution=[1,...Array(need).fill(0)]
    for(const {p,n:count} of relics){
     // Binomial probabilities truncated at the requested quantity.
     const q=[Math.pow(1-p,count)]
     for(let j=1;j<need;j++)q.push(j>count?0:q[j-1]*(count-j+1)/j*p/(1-p))
     distribution=distribution.map((_,j)=>j===need?0:q.slice(0,j+1).reduce((v,x,k)=>v+x*distribution[j-k],0))
    }
    const chance=Math.max(0,1-sum(distribution,x=>x))
    prob*=chance
    cost+=need*(prices[part]||NaN)
    missing.push({part,need,relics,chance})
   }
   const recipe=Object.keys(g.parts).length>0
   return {...g,i,has,level,missing,ready:recipe&&!has&&!missing.length,
    left:level==null?null:(g.cap-level)*g.rate,earned:(level||0)*g.rate,
    cost:missing.length&&Number.isFinite(cost)?cost:null,prob:missing.length?prob:0}
  })
  const sources=profile.sources||[]
  const estimate=profile.history?sum(rows,x=>x.earned)+sum(sources,x=>x||0):null
  const xp=profile.xp??estimate
  let rank=profile.rank??null
  if(rank==null&&xp!=null){rank=0;while(rank<60&&threshold(rank+1)<=xp)rank++}
  return {rows,sources,xp,rank,estimated:profile.xp==null}
 }
 return {calculate,threshold,sum,key}
})()
if(typeof module!=='undefined')module.exports=masteryHelper

function renderMastery(doc){
 const {calculate,threshold,sum,key}=masteryHelper
 const {rows,sources,xp,rank,estimated}=calculate(doc,masteryData,window.rewardPrices||{})
 const fmt=x=>x==null?'—':x.toLocaleString('zh-CN')
 const title=r=>r==null?'段位未知':r>30?'传奇 '+(r-30):'段位 '+r
 const base=threshold(rank),next=threshold(rank+1)
 const pct=n=>Math.max(0,Math.min(100,100*(n-base)/(next-base)))
 const favorites=new Set(JSON.parse(localStorage.getItem('mastery.favorites')||'[]'))
 const groups=[...new Set(rows.map(x=>x.group))]
 const previous=id=>$(id)?.value||''
 const state=['mrMode','mrGroup','mrStatus','mrQuery'].map(previous)
 const earned=sum(rows,x=>x.earned),max=sum(rows,x=>x.rate*x.cap)
 const known=doc.mastery?.history
 const total=(a,b)=>a==null?'—':fmt(a)+' / '+fmt(b)
 const limits=[0,0,0,0,75000,60000]
 for(const [n,j] of Object.values(masteryData.regions)){limits[j*2]+=n;limits[j*2+1]+=n}
 const tiles=[['装备',known?earned:null,max],...['普通星图','钢铁之路','普通接合点','钢铁接合点','航道星舰','漂泊者'].map((s,i)=>[s,sources[i],limits[i]])]
 const options=a=>a.map(x=>`<option>${safe(x)}</option>`).join('')
 $('page').innerHTML=`<div class="mastery">
 <article class="mrHero"><div class="mrLine"><div><small>段位经验</small><h2>${title(rank)} ${rank==null?'':' → '+title(rank+1)}</h2></div>
 <div class="mrNumbers"><b>${xp==null?'缺少经验数据':(estimated?'估算 ':'')+fmt(xp)+' XP'}</b><small>${rank==null?'同步含精通数据的库存':xp==null?'目标 '+fmt(next):xp>=next?'已达到晋级经验':'还需 '+fmt(next-xp)+' XP'}</small></div>
 <button id="mrSync">管理同步</button></div>
 <div class="mrTrack"><i id="mrPreview"></i><i id="mrSaved"></i><i style="width:${xp==null?0:pct(xp)}%"></i></div>
 <div class="mrLine"><span id="mrPlan"></span><span id="mrHint"></span></div></article>
 <article class="mrTiles">${tiles.map(([s,n,m])=>`<div>${s}<strong>${n==null?'—':Math.floor(n/m*100)+'%'}</strong><small>${total(n,m)}</small></div>`).join('')}</article>
 <article><div class="mrLine"><h2>精通规划</h2><span id="mrCount"></span><button type="button" data-refresh-quotes hidden>刷新行情</button>
 <select id="mrMode" aria-label="推荐方式">${options(['简单优先','从遗物获取','用白金补齐','剩余经验优先'])}</select></div>
 <div id="mrFamilies">${[['战甲'],['主要武器','次要武器','近战','重武器','Archwing 近战','组合枪'],['守护','宠物','守护武器'],['Archwing','殁世机甲','K 式悬浮板']].map((family,i)=>{
   const entries=rows.filter(x=>family.includes(x.group))
   return '<div>'+['战甲','武器','同伴','其他'][i]+' · '+(known?entries.filter(x=>x.left===0).length:'—')+' / '+entries.length+'<small>'+total(known?sum(entries,x=>x.earned):null,sum(entries,x=>x.cap*x.rate))+' XP</small></div>'
 }).join('')}</div>
 <div class="mrTools"><input id="mrQuery" placeholder="搜索中英文装备名"><select id="mrGroup" aria-label="装备类别">${options(['全部类别',...groups])}</select>
 <select id="mrStatus" aria-label="精通状态">${options(['待精通','全部状态','已持有','已精通','未持有','我的收藏','经验未知'])}</select><div class="planPager"><button id="mrPrev">上一页</button><span id="mrPage"></span><button id="mrNext">下一页</button></div></div>
 <div id="mrRows"></div></article></div>`
 $('mrSync').onclick=()=>openStock()
 let page=1
 function preview(item){
  const saved=rows.filter(x=>favorites.has(x.id))
  const gain=sum(saved,x=>x.left||0)
  const extra=item&&!favorites.has(item.id)?item.left||0:0
  $('mrSaved').style.width=(xp==null?0:pct(xp+gain))+'%'
  $('mrPreview').style.width=(xp==null?0:pct(xp+gain+extra))+'%'
  $('mrPlan').textContent='★ 收藏 '+saved.length+' · 可得 +'+fmt(gain)+' XP'+(saved.some(x=>x.left==null)?'（不含未知）':'')
  $('mrHint').textContent=item?item.zh+' · '+(item.left==null?'经验未知':'+'+fmt(item.left)+' XP'):xp==null?'':'收藏练满后还需 '+fmt(Math.max(0,next-xp-gain))+' XP'
 }
 function paint(){
  const q=key($('mrQuery').value),group=$('mrGroup'),status=$('mrStatus').selectedIndex,mode=$('mrMode').selectedIndex
  const ease=x=>x.has?0:x.ready?1:x.missing.length?1+sum(x.missing,m=>m.need):100
  const list=rows.filter(x=>(!group.selectedIndex||x.group===group.value)&&key(x.zh+x.name).includes(q)&&
   [x.left!==0,true,x.has,x.left===0,!x.has,favorites.has(x.id),x.left==null][status]&&
   (mode!==1||x.prob>0)&&(mode!==2||x.missing.some(m=>rewardCatalog[m.part]?.slug)))
  list.sort((a,b)=>[ease(a)-ease(b),b.prob-a.prob,(a.cost??Infinity)-(b.cost??Infinity),0][mode]||(b.left??-1)-(a.left??-1)||a.mr-b.mr||a.zh.localeCompare(b.zh,'zh'))
  $('mrCount').textContent=list.length+' 件'
  const grid=$('mrRows')
  const size=stockGrid.capacity(grid.clientWidth,Math.max(180,innerHeight-grid.getBoundingClientRect().top-scrollY-42)).size
  const pages=Math.max(1,Math.ceil(list.length/size))
  page=Math.max(1,Math.min(page,pages))
  $('mrPage').textContent=page+' / '+pages
  $('mrPrev').disabled=page===1
  $('mrNext').disabled=page===pages
  grid.innerHTML=list.slice((page-1)*size,page*size).map(x=>{
   const art=['frames','weapons','companions','misc'].map(c=>stockData[c+'|'+x.name]).find(Boolean)
   const star=favorites.has(x.id)
   const info=x.has?'已持有':x.ready?'部件齐全':x.missing.length?'缺 '+sum(x.missing,m=>m.need)+' 件':'未持有'
   const parts=x.missing.map(m=>{const quote=window.marketQuotes?.getEstimateInfo?.(m.part),p=quote?.price??window.rewardPrices?.[m.part];return `<span ${mode===2?'data-quote="'+safe(m.part)+'"':''}>${safe(rewardCatalog[m.part]?.zh||m.part)} × ${m.need}${mode===2?' · '+(p!=null?p+' 白金':quote?.referencePrice?'旧价参考 '+quote.referencePrice+' 白金':'暂无行情'):mode===1?' · '+m.relics.map(r=>safe(r.name)+' × '+r.n).join('、'):''}</span>`}).join('')
   return `<div class="mrItem" data-index="${x.i}"><button class="link" aria-label="收藏 ${safe(x.zh)}" aria-pressed="${star}">${star?'★':'☆'}</button>
${planner.image({img:art?.[3]})}
   <div><b>${safe(x.zh)}</b><small>${x.group} · MR ${x.mr} · ${info}</small></div>
   <div class="mrLevel"><progress max="${x.cap}" value="${x.level||0}"></progress>${x.level==null?'未知':x.level+' / '+x.cap}</div>
   <div class="mrValue">${mode===1?'约 '+(x.prob*100).toFixed(1)+'%':mode===2?(x.cost==null?'暂无行情':x.cost+' 白金'):x.left==null?'—':'+'+fmt(x.left)+' XP'}<small>${mode===1?'补齐概率估算':mode===2?'补齐参考价':'剩余经验'}</small></div>
   ${parts?'<div class="mrParts">'+parts+'</div>':''}</div>`
  }).join('')||'<p>没有符合条件的装备</p>'

  preview()
 }
 for(const [i,id] of ['mrMode','mrGroup','mrStatus','mrQuery'].entries()){
  if(state[i])$(id).value=state[i]
  $(id).oninput=()=>{page=1;paint()}
 }
 $('mrRows').onclick=e=>{
  const btn=e.target.closest('button')
  if(!btn)return
  const x=rows[btn.parentElement.dataset.index]
  if(favorites.has(x.id))favorites.delete(x.id);else favorites.add(x.id)
  localStorage.setItem('mastery.favorites',JSON.stringify([...favorites]))
  paint()
 }
 $('mrRows').onmouseover=$('mrRows').onfocusin=e=>preview(rows[e.target.closest('.mrItem')?.dataset.index])
 $('mrRows').onmouseleave=$('mrRows').onfocusout=()=>preview()
 $('mrPrev').onclick=()=>{page--;paint()}
 $('mrNext').onclick=()=>{page++;paint()}
 const grid=$('mrRows')
 window.refreshMasteryPrices=()=>{
  if(!grid.isConnected)return
  for(const x of rows){
   const cost=sum(x.missing,m=>m.need*(window.rewardPrices[m.part]||NaN))
   x.cost=x.missing.length&&Number.isFinite(cost)?cost:null
  }
  if($('mrMode').selectedIndex===2)paint()
 }
 function resize(){if(grid.isConnected)paint();else window.removeEventListener('resize',resize)}
 window.addEventListener('resize',resize)
 paint()
}
