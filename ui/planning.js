const planner=(()=>{
 const key='craft.targets.v1'
 const targets=new Set()
 if(typeof window!=='undefined'){
  try{for(const name of JSON.parse(localStorage.getItem(key)||'[]'))if(planningData.gear[name])targets.add(name)}catch{}
 }
 function toggle(name){
  if(targets.has(name))targets.delete(name)
  else targets.add(name)
  localStorage.setItem(key,JSON.stringify([...targets]))
 }
 function calculate(items,{nodes,recipes,gear},names){
  const aliases=new Map(),counts=new Map(),total=new Map(),needs=new Map(),surplus=new Map()
  const add=(map,k,n)=>map.set(k,(map.get(k)||0)+n)
  for(const [id,x] of Object.entries(nodes)){
   for(const alias of [x.name,x.label,...(x.aliases||[])])if(!aliases.has(alias))aliases.set(alias,id)
   aliases.set(id.split('/').pop(),id)
  }
  for(const item of items){
   if(!['frames','weapons','misc','gear','allParts','companions'].includes(item.category))continue
   const id=aliases.get(item.name)
   if(id)add(counts,id,item.count)
  }
  for(const recipe of Object.values(recipes))for(const [id,n] of recipe.inputs)add(total,id,n)
  function requirePart(id,n,chain){
   const previous=needs.get(id)||0
   add(needs,id,n)
   const available=(counts.get(id)||0)+(surplus.get(id)||0)
   const missing=n-Math.min(n,Math.max(0,available-previous))
   const recipe=recipes[id]
   if(!missing||!recipe||recipe.optional||chain.has(id))return
   const batches=Math.ceil(missing/recipe.yield)
   add(surplus,id,batches*recipe.yield)
   chain.add(id)
   for(const [part,qty] of recipe.inputs)requirePart(part,batches*qty,chain)
   chain.delete(id)
  }
  for(const name of names){
   const id=gear[name]
   for(const [part,n] of recipes[id]?.inputs||[])requirePart(part,n,new Set([id]))
  }
  return Object.entries(nodes).map(([id,x])=>{
   const have=counts.get(id)||0,need=needs.get(id)||0
   return {...x,id,have,need,total:total.get(id)||0,short:Math.max(0,need-have),craft:!!recipes[id]&&!recipes[id].optional}
  })
 }
 function image(x){
  return '<div class="stockArt">'+icon(4)+(x.img?'<img loading="lazy" alt="" referrerpolicy="no-referrer" src="https://cdn.warframestat.us/img/'+encodeURIComponent(x.img)+'" onload="this.previousElementSibling.hidden=true;this.previousElementSibling.style.visibility=\'hidden\'" onerror="this.remove()">':'')+'</div>'
 }
 let selected=''
 function render(doc,plan){
  if(!targets.has(selected))selected=''
  const rows=calculate(doc.items,planningData,plan&&selected?[selected]:targets).filter(x=>plan?x.need:x.resource)
  const fmt=n=>n.toLocaleString('zh-CN')
  const options=plan?['全部材料','仍需获取','需要制作','库存足够']:['全部资源','已拥有','未拥有','计划所需']
  $('page').innerHTML=`<div class="warehouse">
   <div class="bar"><div class="planLinks"><button data-go="4" aria-pressed="${!plan}">资源总览</button><button data-go="12" aria-pressed="${plan}">铸造规划 · ${targets.size}</button></div><button id="planSync">管理同步</button></div>
   <div class="stockTools"><input id="matQuery" type="search" placeholder="搜索资源或材料"><select id="matFilter" aria-label="筛选材料">${options.map(x=>'<option>'+x+'</option>').join('')}</select>
   <span id="matCount" class="tag"></span><div class="planPager"><button id="matPrev">上一页</button><span id="matPage"></span><button id="matNext">下一页</button></div></div>
   <div class="${plan?'craftLayout':''}">
   ${plan?'<div id="planTargets"><button data-target="" aria-pressed="'+(!selected)+'">全部装备 <span>'+targets.size+'</span></button><div class="targetScroll">'+[...targets].map(name=>{
    const item=planningData.nodes[planningData.gear[name]]
    return '<div class="targetRow"><button data-target="'+safe(name)+'" aria-pressed="'+(selected===name)+'" title="'+safe(item.label)+'">'+image(item)+'<span>'+safe(item.label)+'</span></button><button data-remove="'+safe(name)+'" aria-label="移除 '+safe(item.label)+'" title="移出计划">×</button></div>'
   }).join('')+'</div><button data-go="1">＋ 添加装备</button></div>':''}
   <div id="stockGrid"></div></div><small id="asOf">${plan?'材料按每件装备制作一次计算，不含蓝图与现金。':'制作总需 · 每种收录配方各制作一批，统计直接用量'}</small></div>`
  $('planSync').onclick=openStock
  if(plan)$('planTargets').onclick=e=>{
   const button=e.target.closest('button')
   if(!button)return
   const {remove,target}=button.dataset
   if(remove)toggle(remove)
   else if(target!==undefined)selected=target
   else return
   const scroll=$('planTargets').querySelector('.targetScroll').scrollTop
   render(doc,true)
   $('planTargets').querySelector('.targetScroll').scrollTop=scroll
  }
  let page=1
  const grid=$('stockGrid')
  function paint(){
   const q=$('matQuery').value.trim().toLowerCase(),f=$('matFilter').selectedIndex
   const list=rows.filter(x=>(plan?[true,x.short&&!x.craft,x.short&&x.craft,!x.short]:[true,x.have,!x.have,x.need])[f]&&
    (x.name+x.label).toLowerCase().includes(q))
   list.sort((a,b)=>(plan?Number(!!b.short)-Number(!!a.short):Number(!!b.total)-Number(!!a.total))||a.label.localeCompare(b.label,'zh'))
   $('matCount').textContent=list.length+' 项'
   const {size,height}=stockGrid.capacity(grid.clientWidth,innerHeight-grid.getBoundingClientRect().top-scrollY-60)
   if(plan)$('planTargets').style.height=Math.max(166,innerHeight-grid.getBoundingClientRect().top-scrollY-60)+'px'
   grid.style.setProperty('--tileHeight',height+'px')
   const pages=Math.max(1,Math.ceil(list.length/size))
   page=Math.max(1,Math.min(page,pages))
   $('matPage').textContent=page+' / '+pages
   $('matPrev').disabled=page===1
   $('matNext').disabled=page===pages
   grid.innerHTML=list.slice((page-1)*size,page*size).map(x=>`<article class="stockTile" title="${safe(x.name)}">${image(x)}<b>${safe(x.label)}</b>
    <div>库存 <strong>${fmt(x.have)}</strong>${plan?' / '+fmt(x.need):''}</div>
    <small class="${plan&&x.short?'needMore':''}">${plan?(x.short?(x.craft?'待制作 ':'还缺 ')+fmt(x.short):'库存足够'):'制作总需 '+fmt(x.total)}</small></article>`).join('')||'<p class="planEmpty">'+(plan&&!targets.size?'选择装备，查看材料缺口':'无匹配材料')+'</p>'
  }
  $('matQuery').oninput=$('matFilter').onchange=()=>{page=1;paint()}
  $('matPrev').onclick=()=>{page--;paint()}
  $('matNext').onclick=()=>{page++;paint()}
  paint()
  function resize(){if(grid.isConnected)paint();else window.removeEventListener('resize',resize)}
  window.addEventListener('resize',resize)
 }
 return {calculate,render,targets,toggle,image}
})()
if(typeof module!=='undefined')module.exports=planner
