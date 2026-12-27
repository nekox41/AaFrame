const stockGrid=(()=>{
 const inventoryState={tab:'战甲',group:'全部',query:'',ownership:'全部物品',sort:'名称',page:1}
 const foundryState={...inventoryState,tab:'全部'}
 const foundryTabs=['全部','制作中','战甲','武器','部件','同伴','资源','其他']
 const tabs=['战甲','武器','遗物','资源','Prime 部件','其他','全部']
 const weapons=['全部','主要武器','次要武器','近战','重武器','Archwing 近战','守护武器','组合枪','其他']
 function classify(item,data,catalog){
  const [name,label,group,img]=data[item.category+'|'+item.name]||[item.name,item.name]
  const part=['misc','recipes','allParts'].includes(item.category)&&(group==='Prime'||/\bPrime\s+\S/i.test(name)||/\bPrime\s+\S/i.test(item.name))
  const tab=part?'Prime 部件':({frames:'战甲',weapons:'武器',relics:'遗物',misc:'资源'})[item.category]||'其他'
  const built=part&&!catalog[name]&&catalog[name+' Blueprint']
  const reward=part?(catalog[name]||catalog[item.name]):null
  return {...item,original:item.name,name,label:reward?.zh||built?.zh?.replace(/\s*蓝图$/,'')||label,tab,img,group:tab==='武器'&&!weapons.includes(group)?'其他':group,ducats:reward?.ducats}
 }
 function inventory(items,data,catalog,gear){
  const list=items.map(x=>classify(x,data,catalog))
  const id=x=>x.tab+'|'+x.name.toLowerCase()
  const seen=new Set(list.map(id))
  const equipment=new Set(gear.map(x=>x.name))
  for(const [key,[name,,group]] of Object.entries(data)){
   const category=key.split('|')[0]
   if(!['frames','weapons','relics','misc','companions','gear'].includes(category))continue
   if(['frames','weapons','companions'].includes(category)&&!equipment.has(name))continue
   if(group==='Prime'&&!catalog[name])continue
   const row=classify({name,category,count:0},data,catalog)
   if(seen.has(id(row)))continue
   seen.add(id(row))
   list.push(row)
  }
  return list
 }
 function foundry(items,data){
  const aliases=new Map(),rows=[]
  const key=s=>s.toLowerCase().replace(/\s/g,'')
  for(const [id,name,label,group,img,seconds] of data){
   const tab=weapons.slice(1,-1).includes(group)?'武器':group==='Archwing'?'战甲':foundryTabs.includes(group)?group:'其他'
   const row={name:name+' Blueprint',label:label+' 蓝图',group,img,seconds,tab,category:'recipes',count:0}
   rows.push(row)
   for(const alias of [row.name,row.label])if(!aliases.has(key(alias)))aliases.set(key(alias),row)
   aliases.set(key(id),row)
  }
  for(const item of items){
   if(!['recipes','crafting','allParts'].includes(item.category))continue
   const row=aliases.get(key(item.name))
   if(item.category==='recipes'&&row){row.count+=item.count;continue}
   const tab=item.category==='crafting'?'制作中':item.category==='allParts'?'部件':'其他'
   rows.push({...item,tab,label:row?.label.replace(/ 蓝图$/,'')||item.name.replace(/ Blueprint$/i,''),img:row?.img,group:row?.group})
  }
  return rows
 }
 function duration(s){
  return [Math.floor(s/3600)+' 小时',Math.floor(s%3600/60)+' 分钟',s%60+' 秒'].filter(x=>!x.startsWith('0 ')).join(' ')
 }
 function capacity(width,height){
  const cols=Math.max(1,Math.floor((width+12)/184))
  const rows=Math.max(1,Math.floor((height+12)/178))
  return {size:cols*rows,height:Math.max(166,Math.min(190,Math.floor((height+12)/rows)-12))}
 }
 let relicBook,resize
 function show(doc,isFoundry=false){
  const state=isFoundry?foundryState:inventoryState
  const all=isFoundry?foundry(doc.items,foundryData):inventory(doc.items,stockData,rewardCatalog,masteryData.gear)
  if(!isFoundry)relicBook??=InventoryRelics.create(masteryData.relics,rewardCatalog)
  $('page').innerHTML=`<div class="warehouse"><div class="bar"><div id="stockTabs"></div><button id="stockManage">管理同步</button></div>
  <div id="weaponTabs"></div><div class="stockTools"><input type="search" id="stockQuery" placeholder="搜索中英文名称"><select id="stockOwned" aria-label="持有状态"><option>全部物品</option><option>已拥有</option><option>未拥有</option></select><select id="stockSort" aria-label="库存排序"><option>名称</option><option>数量从高到低</option><option>数量从低到高</option></select><span class="tag" id="stockTotal"></span><div id="stockPager"><button id="stockPrev">上一页</button><span id="stockPage"></span><button id="stockNext">下一页</button></div></div>
  <div id="stockGrid"></div><p id="stockEmpty"></p><small id="asOf"></small>${isFoundry?'':InventoryRelics.dialogHtml()}</div>`
  $('stockManage').onclick=openStock
  $('asOf').textContent=stockLabel()
  function nav(id,values,field){
   $(id).replaceChildren(...values.map(value=>{
    const b=document.createElement('button')
    b.textContent=value
    b.setAttribute('aria-pressed',state[field]===value)
    b.onclick=()=>{
     state[field]=value
     if(field==='tab'){state.group='全部';state.query=$('stockQuery').value=''}
     reset()
    }
    return b
   }))
  }
  let size=0
  function draw(resizing=false){
   nav('stockTabs',isFoundry?foundryTabs:tabs,'tab')
   nav('weaponTabs',state.tab==='武器'?weapons:[],'group')
   const pending=isFoundry&&state.tab==='制作中'
   $('stockOwned').hidden=pending
   const relicTab=!isFoundry&&state.tab==='遗物'
   $('stockQuery').placeholder=relicTab?'搜索遗物或掉落部件（中英文）':'搜索中英文名称'
   $('stockQuery').setAttribute('aria-label',$('stockQuery').placeholder)
   const q=state.query.trim().toLowerCase()
   const byReward=relicTab&&q?relicBook.matching(q):null
   const list=all.filter(x=>(pending||state.ownership==='全部物品'||(state.ownership==='已拥有')===(x.count>0))&&(state.tab==='全部'||x.tab===state.tab)&&(state.group==='全部'||x.group===state.group)&&
    ([x.original,x.name,x.label,x.group,categories[x.category]].join(' ').toLowerCase().includes(q)||byReward?.has(x.name)))
   list.sort((a,b)=>(state.sort==='名称'?0:(a.count-b.count)*(state.sort==='数量从高到低'?-1:1))||a.label.localeCompare(b.label,'zh-CN',{numeric:true}))
   const grid=$('stockGrid')
   $('stockTotal').textContent=list.length+' 项'
   const layout=capacity(grid.clientWidth,window.innerHeight-grid.getBoundingClientRect().top-window.scrollY-60)
   if(resizing&&size)state.page=1+Math.floor((state.page-1)*size/layout.size)
   size=layout.size
   grid.style.setProperty('--tileHeight',layout.height+'px')
   const pages=Math.max(1,Math.ceil(list.length/size))
   state.page=Math.max(1,Math.min(state.page,pages))
   $('stockTotal').textContent=list.length+' 项'
   $('stockEmpty').textContent=list.length?'':'没有匹配的库存物品'
   $('stockPager').hidden=false
   $('stockPage').textContent=state.page+' / '+pages
   $('stockPrev').disabled=state.page===1
   $('stockNext').disabled=state.page===pages
   $('stockGrid').innerHTML=list.slice(size*(state.page-1),size*state.page).map(x=>{
    const estInfo=window.marketQuotes?.getEstimateInfo?.(x.name)
    const price=estInfo?estInfo.price:window.rewardPrices?.[x.name]
    const quote=window.quoteInfo?.(x.name)
    const tipMeta=[quote?.history||[estInfo?.sourceLabel,estInfo?.basisLabel].filter(Boolean).join(' · '),
      quote?.updated?'行情 '+new Date(quote.updated).toLocaleString('zh-CN'):''].filter(Boolean).join(' · ')
    const info=isFoundry?[categories[x.category],x.seconds?duration(x.seconds):x.group].filter(Boolean).join(' · '):x.tab==='Prime 部件'?[price?price+' 白金':'— 白金',estInfo?.referencePrice>0?'旧价参考':'',x.ducats?x.ducats+' 杜卡德':''].filter(Boolean).join(' · '):''
    const picture=x.img?'<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" src="https://cdn.warframestat.us/img/'+encodeURIComponent(x.img)+'">':''
    const eligible=!isFoundry&&['战甲','武器'].includes(x.tab)
    const relicAction=!isFoundry&&x.tab==='遗物'?'<button type="button" class="stockRelicOpen" data-relic="'+safe(x.name)+'" aria-haspopup="dialog" aria-label="'+safe('查看 '+x.label+' 的掉落与价格')+'"></button>':''
    const action=eligible?(planningData.recipes[planningData.gear[x.name]]?
     '<button class="planAdd" title="添加或移出铸造规划" data-plan="'+safe(x.name)+'" aria-label="铸造规划 '+safe(x.label)+'" aria-pressed="'+planner.targets.has(x.name)+'">'+(planner.targets.has(x.name)?'✓':'＋')+'</button>':'<span class="noRecipe">无配方</span>'):''
    return '<article class="stockTile'+(x.count?'':' missing')+'" title="'+safe([x.name,tipMeta].filter(Boolean).join(' · '))+'">'+relicAction+action+'<div class="stockArt">'+icon(({战甲:1,武器:9,遗物:5,资源:4,'Prime 部件':6})[x.tab]||1)+picture+'</div><b>'+safe(x.label)+'</b><div><strong>'+Number(x.count).toLocaleString()+'</strong> '+(x.category==='crafting'?'制作中':x.count?'已拥有':'未拥有')+'</div><small>'+safe(info||x.group||categories[x.category])+'</small></article>'
   }).join('')
  }
  $('stockGrid').addEventListener('load',e=>e.target.parentElement.classList.add('loaded'),true)
  $('stockGrid').addEventListener('error',e=>e.target.remove(),true)
  const dialog=$('stockRelicDetail')
  let selectedRelic=null
  function paintRelic(){
   if(!selectedRelic)return
   $('stockRelicTitle').textContent=selectedRelic.label
   $('stockRelicBody').innerHTML=InventoryRelics.render(relicBook.rewards(selectedRelic.name),window.marketQuotes)
  }
  async function refreshRelic(view){
   const market=window.marketQuotes,status=$('stockRelicStatus')
   status.textContent=''
   if(!market?.refresh||!relicBook.rewards(view.name).some(row=>row.listed&&!market.getEstimateInfo(row.name)?.price))return
   status.textContent='正在检查市场行情…'
   let failed
   try{
    // The public cache coalesces batch refreshes and enforces source TTL and backoff.
    const result=await market.refresh({force:false})
    failed=!!(result?.errors?.length||result?.status?.hasError)
   }catch{failed=true}
   if(!dialog.open||selectedRelic!==view||!dialog.isConnected)return
   paintRelic()
   status.textContent=failed?'部分行情源暂不可用，已保留本地数据。':''
  }
  if(dialog)dialog.onclose=()=>{
   if(selectedRelic&&!dialog.open){
    const previous=selectedRelic
    selectedRelic=null
    if(!previous.button.isConnected)grid.querySelector('[data-relic="'+CSS.escape(previous.name)+'"]')?.focus()
   }
  }
  $('stockGrid').onclick=e=>{
   const relic=e.target.closest('[data-relic]')
   if(relic&&dialog){
    selectedRelic={name:relic.dataset.relic,label:relic.closest('article').querySelector('b').textContent,button:relic}
    paintRelic()
    dialog.showModal()
    void refreshRelic(selectedRelic)
    return
   }
   const b=e.target.closest('[data-plan]')
   if(!b)return
   planner.toggle(b.dataset.plan)
   const added=planner.targets.has(b.dataset.plan)
   b.setAttribute('aria-pressed',added)
   b.textContent=added?'✓':'＋'
  }
  function reset(){state.page=1;draw()}
  $('stockQuery').value=state.query
  function setInventoryQuery(value,global=false){
   if(global){
    state.tab=state.group='全部'
    $('stockOwned').value=state.ownership='全部物品'
   }
   $('stockQuery').value=state.query=value
   reset()
  }
  $('stockQuery').oninput=e=>setInventoryQuery(e.target.value)
  $('stockQuery').setInventoryQuery=setInventoryQuery
  window.refreshStockPrices=()=>{if($('stockGrid')===grid){if(dialog?.open)paintRelic();else draw()}}
  $('stockOwned').value=state.ownership
  $('stockOwned').onchange=e=>{state.ownership=e.target.value;reset()}
  $('stockSort').value=state.sort
  $('stockSort').onchange=e=>{state.sort=e.target.value;reset()}
  for(const [id,d] of [['stockPrev',-1],['stockNext',1]])$(id).onclick=()=>{state.page+=d;draw();window.scrollTo(0,0)}
  if(resize)window.removeEventListener('resize',resize)
  const grid=$('stockGrid')
  let frame
  resize=()=>{
   cancelAnimationFrame(frame)
   frame=requestAnimationFrame(()=>{
    if(grid.isConnected)draw(true)
    else window.removeEventListener('resize',resize)
   })
  }
  window.addEventListener('resize',resize)
  draw()
 }
 return {classify,show,inventory,foundry,capacity}
})()
if(typeof module!=='undefined')module.exports=stockGrid
