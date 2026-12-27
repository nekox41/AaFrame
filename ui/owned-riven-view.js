// "我的紫卡" is a view of owned cards, not the account's public auction listings.
const ownedRivenView=(()=>{
 // Public catalogues carry names only; a search sends only the weapon and stat slugs after a click.
 const catalog=async action=>{
  try{return new Map(((await rivenMarket.api(action))?.rows?.map(r=>[r.slug,r]))||[])}catch{return new Map()}
 }
 const label=(cat,key)=>cat.get(key)?.zh||cat.get(key)?.en||key
 function mount(doc){
  const root=$('page')
  root.innerHTML='<article id="ownedRivens"><div class="bar"><input type="search" aria-label="搜索紫卡" placeholder="搜索武器、词缀或词条"><span class="tag" data-count></span><button id="stockManage">管理同步</button></div><div class="rvGrid" data-cards></div><p role="status"></p><dialog aria-label="同词条紫卡市场查询"></dialog></article>'
  const box=$('ownedRivens'),q=box.querySelector('input'),grid=box.querySelector('[data-cards]'),note=box.querySelector('[role=status]'),d=box.querySelector('dialog')
  $('stockManage').onclick=openStock
  const gear=new Map(masteryData.gear.map(x=>[x.id,x]))
  const all=(doc.source==='游戏内存'?doc.rivens||[]:[]).map(row=>{
   if(!row.name)return null
   const fallbackName=String(row.weapon||'').split('/').pop()||'未知武器'
   const weapon=gear.get(row.weapon)||{name:fallbackName,zh:fallbackName}
   const card=ownedRivenData.card({...row,weapon_name:weapon.zh||weapon.name,variant:weapon.name})
   if(!card||card.attributes.length<2||!card.attributes.every(a=>a.positive!==null&&Number.isFinite(a.value)&&a.url_name))return null
   return card
  }).filter(Boolean)
  const weapons=new Map(),attrs=new Map()
  let catalogReady,seq=0
  const loadCatalog=()=>{
   return catalogReady??=Promise.all([catalog('rivenItems'),catalog('rivenAttrs')]).then(([w,a])=>{
    for(const [s,x] of w)weapons.set(s,x)
    for(const [s,x] of a)attrs.set(s,x)
    const slugs=new Map()
    for(const x of w.values()){
     const en=x.en?.toLowerCase()
     if(en)slugs.set(en,slugs.has(en)?'':x.slug)
    }
    for(const c of all)c.weapon_url_name=slugs.get(c.variant.toLowerCase())||''
    draw()
   })
  }
  const wname=c=>c.weapon_name||label(weapons,c.weapon_url_name)||'武器未知'
  const sname=a=>a.name||label(attrs,a.url_name)||'未知词条'
  function draw(){
   if(!box.isConnected)return
   const term=q.value.trim().toLowerCase()
   const list=all.filter(c=>[wname(c),c.variant,c.name,c.weapon_url_name,...c.attributes.flatMap(a=>[sname(a),a.url_name])].join(' ').toLowerCase().includes(term))
   box.querySelector('[data-count]').textContent=list.length+' 张'
   note.textContent=list.length?'':all.length?'没有匹配的紫卡':'暂无数据'
   note.hidden=!!list.length
   grid.innerHTML=list.map((c,i)=>{
    const grades=c.attributes.map(a=>{
     if(!Number.isFinite(a.roll))return null
     const diff=(a.positive?1:-1)*(a.roll*20-10)
     return {letter:rvGrade.letter(diff),hint:(diff>0?'+':'')+diff.toFixed(2)+'%'}
    })
    const compare=ownedRivenData.query(c)?'<button type="button" data-compare="'+i+'" aria-label="查询 WM 同词条紫卡">同词条</button>':'<small>无法精确查询</small>'
    return '<section class="rvCard">'+rivenCards.body(c,wname(c),sname,j=>grades[j])+
     '<div class="bar"><span>'+safe(c.variant||'')+'</span>'+compare+'</div></section>'
   }).join('')
   grid.onclick=e=>{
    const button=e.target.closest('[data-compare]')
    if(button)compare(list[Number(button.dataset.compare)])
   }
   if(all.length)loadCatalog()
  }
  async function compare(c){
   const request=ownedRivenData.query(c)
   if(!request)return
   const ticket=++seq
   d.setAttribute('aria-label','同词条紫卡市场查询')
   d.innerHTML='<div class="bar"><h2>同词条紫卡</h2><button aria-label="关闭查询">关闭</button></div><p data-query></p><p role="status"></p><div class="rvGrid"></div>'
   d.querySelector('button').onclick=()=>d.close()
   d.onclose=()=>{seq++}
   d.querySelector('[data-query]').textContent=wname(c)
   const msg=d.querySelector('[role=status]');msg.textContent='正在查询 Warframe Market 公开挂牌…'
   d.showModal()
   let data
   try{data=await rivenMarket.api('rivenSearch',request)}catch{data={error:'无法连接 Warframe Market'}}
   if(ticket!==seq||!box.isConnected||!d.open)return
   if(data?.error||!Array.isArray(data?.rows)){msg.textContent=data?.error||'市场数据暂不可用';return}
   const hits=data.rows.filter(row=>ownedRivenData.same(request,row?.item))
   msg.textContent=hits.length?hits.length+' 条匹配挂单':'未返回匹配挂单'
   d.querySelector('.rvGrid').innerHTML=hits.map(r=>{
    const g=rvGrade.grade(r.item,c.riven_type)
    return '<section class="rvCard">'+rivenCards.body(r.item,wname(c),sname,j=>rivenCards.rating(g,j),g.details)+rivenCards.offer(r)+'</section>'
   }).join('')
  }
  q.oninput=draw
  draw()
 }
 return {mount}
})()
