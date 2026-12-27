const rewardBook=(()=>{
 function summarize(rounds){
  const totals=new Map()
  let chosen=0,seen=0
  for(const round of rounds)round.names.forEach((name,i)=>{
   const row=totals.get(name)||{name,seen:0,chosen:0}
   row.seen++
   seen++
   if(round.pick===i){row.chosen++;chosen++}
   totals.set(name,row)
  })
  return {seen,chosen,rows:[...totals.values()].sort((a,b)=>b.chosen-a.chosen||b.seen-a.seen)}
 }
 const byName=new Map()
 if(typeof rewardCatalog!=='undefined')for(const [key,data] of Object.entries(rewardCatalog)){
  const meta={...data,key}
  byName.set(key,meta)
  if(data.zh)byName.set(data.zh,meta)
 }
 function mount(){
  const key='relicRounds.v1'
  let rounds=[],page=1,readable=true
  try{
   const saved=JSON.parse(localStorage.getItem(key)||'[]')
   if(!Array.isArray(saved)||!saved.every(r=>Array.isArray(r?.names)&&r.names.every(n=>typeof n==='string')))throw Error()
   rounds=saved
  }catch{readable=false}
  function save(){
   try{
    if(!readable)throw Error()
    localStorage.setItem(key,JSON.stringify(rounds))
    $('roundWarning').textContent=''
   }catch{$('roundWarning').textContent='本机记录无法保存，新改动仅在本次运行有效。'}
   render()
  }
  function node(tag,text){
   const el=document.createElement(tag)
   el.textContent=text
   return el
  }
  function render(){
   const {seen,chosen}=summarize(rounds)
   $('pendingRounds').textContent='待确认 '+(rounds.length-chosen)
   $('roundStats').textContent=rounds.length+' 轮　·　'+seen+' 个候选　·　已选 '+chosen+'　·　待确认 '+(rounds.length-chosen)
   const controls=['rewardSearch','gradeFilter','typeFilter','pickFilter','lowPrice','highPrice']
   const [q,g,t,p,min,max]=controls.map(id=>$(id).value||'')
   const entries=[]
   rounds.forEach((r,index)=>r.names.forEach((name,i)=>{
    const meta=byName.get(r.keys?.[i])||byName.get(name)||{}
    const forma=/forma|福马/i.test(name)
    const grade=forma?'Forma':r.grades?.[i]||meta.grade||'待定'
    const snap=r.priceSnapshots?.[i]
    const plat=snap?.price??r.prices?.[i]??(r.market?r.market[i]:null)??null
    const units=forma&&/2\s*[x×]|[x×]\s*2/i.test(name)?2:1
    entries.push({r,i,name,grade,units,type:meta.type||'其他',ducats:forma?null:meta.ducats,plat,snap,selected:r.pick===i,num:rounds.length-index})
   }))
   const selected=entries.filter(e=>e.selected&&e.grade!=='Forma')
   for(const [id,field] of [['roundPlat','plat'],['roundDucats','ducats']]){
    const known=selected.filter(e=>Number.isFinite(e[field]))
    const sum=known.reduce((n,e)=>n+e[field],0)
    $(id).textContent=sum.toLocaleString('zh-CN')+(known.length<selected.length?'（缺 '+(selected.length-known.length)+' 项）':'')
   }
   $('medals').replaceChildren(...['金','银','铜','Forma'].map((grade,j)=>{
    const group=entries.filter(e=>e.grade===grade)
    const card=node('button','')
    card.className='medal m'+j+(g===grade?' on':'')
    const count=group.reduce((n,e)=>n+e.units,0)
    const picked=group.reduce((n,e)=>n+(e.selected?e.units:0),0)
    card.append(node('span',j===3?'Forma 蓝图':grade+'部件'),node('strong',picked),node('small','共遇到 '+count))
    card.onclick=()=>{$('gradeFilter').value=g===grade?'':grade;resetPage()}
    return card
   }))
   const matches=entries.filter(e=>{
    const price=$('currency').value==='白金'?e.plat:e.ducats
    return (!g||g===e.grade)&&(!t||t===e.type)&&(!p||(p==='已选'?e.selected:e.r.pick===null))&&
     e.name.toLowerCase().includes(q.trim().toLowerCase())&&
     ((!min&&!max)||(price!=null&&(!min||price>=+min)&&(!max||price<=+max)))
   })
   const grouped=new Map()
   for(const e of matches)grouped.set(e.r,[])
   const hits=new Set(matches)
   for(const e of entries)grouped.get(e.r)?.push(e)
   $('matchCount').textContent=grouped.size+' / '+rounds.length+' 轮'
   $('noRounds').textContent=!entries.length?'暂无记录':!matches.length?'没有符合条件的奖励。':''
   const limit=Number($('roundSize').value)||5
   const pages=Math.max(1,Math.ceil(grouped.size/limit))
   page=Math.max(1,Math.min(page,pages))
   $('roundPage').textContent=page+' / '+pages
   $('roundPrev').disabled=page===1
   $('roundNext').disabled=page===pages
   $('roundPager').hidden=grouped.size<=5
   $('roundList').replaceChildren(...Array.from(grouped).slice((page-1)*limit,page*limit).map(([r,items])=>{
    const tr=node('tr','')
    const time=node('td','#'+items[0].num)
    time.append(node('small',new Date(r.time).toLocaleString('zh-CN',{hour12:false})))
    const rewards=node('td',''),group=node('div','')
    group.className='roundTags'
    for(const e of items){
     const b=node('button','')
     const tone=['金','银','铜','Forma'].indexOf(e.grade)
     b.className='roundTag m'+tone+(e.selected?' chosen':'')+(hits.has(e)?'':' dim')
     b.title='第 '+(e.i+1)+' 格 · '+e.type+' · '+e.grade
     b.setAttribute?.('aria-pressed',String(e.selected))
     b.setAttribute?.('aria-label',b.title+' · '+e.name)
     const title=node('span',(e.selected?'✓ ':'')+e.name)
     const quote=r.quotes?.[e.i]
     const snapInfo=e.snap
     if(snapInfo?.priceSource)b.title+=' · '+snapInfo.priceSource+(snapInfo.priceBasis?' ('+snapInfo.priceBasis+')':'')
     const obs=snapInfo?.observedAt||quote?.updated
     if(obs)b.title+=' · 行情 '+new Date(obs).toLocaleString('zh-CN')
     if(quote?.history)b.title+=' · '+quote.history
     const value=[e.plat!=null?e.plat+' 白金':e.grade==='Forma'?'':'— 白金',e.ducats!=null?e.ducats+' 杜卡德':''].filter(Boolean).join(' · ')
     const item=r.keys?.[e.i]||byName.get(e.name)?.key
     const info=item&&window.marketQuotes?.getEstimateInfo?.(item)
     if(item&&info&&!info.untradeable){
      b.setAttribute?.('data-quote',item)
      const price=info.price??info.referencePrice
      title.append(node('small',(info.referencePrice?'旧价参考 ':'当前参考 ')+(price?price+' 白金':'—')))
     }
     b.append(title,node('small',value||(e.grade==='Forma'?'不可交易':e.type)))
     b.onclick=()=>{
      r.pick=e.selected&&!r.inferred?null:e.i
      r.manual=true
      r.inferred=false
      save()
     }
     group.append(b)
    }
    rewards.append(group)
    tr.append(time,rewards,node('td',r.pick==null?'待确认':r.inferred?'推测已选':'已确认'))
    return tr
   }))
  }
  function resetPage(){page=1;render()}
  for(const id of ['rewardSearch','gradeFilter','typeFilter','pickFilter','lowPrice','highPrice','currency'])$(id).oninput=resetPage
  $('resetRewards').onclick=()=>{
   for(const id of ['rewardSearch','gradeFilter','typeFilter','pickFilter','lowPrice','highPrice'])$(id).value=''
   $('currency').value='杜卡德';resetPage()
  }
  $('pendingRounds').onclick=()=>{
   $('resetRewards').onclick()
   $('pickFilter').value='待确认'
   resetPage()
   $('roundList').scrollIntoView({block:'nearest'})
  }
  window.refreshRewards=render
  function turn(delta){
   page+=delta
   render()
   $('matchCount').closest?.('article')?.scrollIntoView({block:'start'})
  }
  $('roundSize').onchange=resetPage
  $('roundPrev').onclick=()=>turn(-1)
  $('roundNext').onclick=()=>turn(1)
  if(!readable)$('roundWarning').textContent='无法读取本机奖励记录。'
  window.marketQuotes?.updatePersonalHeat?.(rounds)
  render()
  return items=>{
   page=1
   const priceSnapshots=items.map(x=>{
    const info=window.marketQuotes?.getEstimateInfo?.(x.name)
    if(info)return {price:info.price??null,priceSource:info.source??null,priceBasis:info.basis??null,observedAt:info.observedAt||0}
    const p=window.rewardPrices?.[x.name]??null
    return {price:p,priceSource:p!=null?'cache':null,priceBasis:null,observedAt:window.rewardPriceTimes?.[x.name]||0}
   })
   rounds.unshift({time:Date.now(),keys:items.map(x=>x.name),quotes:items.map(x=>window.quoteInfo?.(x.name)),market:priceSnapshots.map(s=>s.price),priceSnapshots,names:items.map(x=>x.displayName),pick:null})
   const round=rounds[0]
   window.marketQuotes?.updatePersonalHeat?.(rounds)
   save()
   const applyPick=index=>{
    if(round.manual||!Number.isInteger(index)||index<0||index>=round.names.length)return
    round.pick=index
    round.inferred=true
    save()
   }
   return applyPick
  }
 }
 return {summarize,mount}
})()
if(typeof module!=='undefined')module.exports=rewardBook
else window.recordRound=rewardBook.mount()
