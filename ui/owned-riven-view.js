// "我的紫卡" is a view of owned cards, not the account's public auction listings.
const ownedRivenView=(()=>{
 const storageKey='aa.ownedRivens.manual.v1'
 const example={rivens:[{weapon_name:'示例步枪',weapon_url_name:'example_rifle',name:'Visi-crita',riven_type:'rifle',variant:'示例基础版',disposition:1,mod_rank:8,
  attributes:[{url_name:'critical_chance',label:'暴击几率',positive:true,value:148.5,unit:'%'},{url_name:'multishot',label:'多重射击',positive:true,value:89.1,unit:'%'}]}]}
 // Public catalogues carry names only; a search sends only the weapon and stat slugs after a click.
 const catalog=async action=>{
  try{return new Map(((await rivenMarket.api(action))?.rows?.map(r=>[r.slug,r]))||[])}catch{return new Map()}
 }
 const label=(cat,key)=>cat.get(key)?.zh||cat.get(key)?.en||key
 const num=n=>Number.isFinite(n)?(n>0?'+':'')+n:'未知'
 function mount(doc){
  const root=$('page')
  root.innerHTML='<article id="ownedRivens"><div class="bar"><h2>我的紫卡</h2><button id="stockManage">管理同步</button></div><p id="asOf"></p><div class="row"><input type="search" aria-label="搜索紫卡" placeholder="搜索武器、词缀或词条"><button data-entry>手动录入</button><button data-import>导入逐卡明细</button><button data-clear hidden>清除补充明细</button><input type="file" accept=".json,application/json" hidden></div><details><summary>明细格式与评级说明</summary><p>可选择含 rivens 数组的本地 JSON。每项代表一张卡，词条使用 WM 标识和实际面板数值。评级另需武器类别、变体实际倾向性以及 MOD 等级。缺字段不会猜测。手动维护明细仅保存在本机，独立于库存快照和账号，不上传、不与库存汇总相加；切换账号后请自行核对。导入追加记录；可修改或删除单卡。</p><pre style="white-space:pre-wrap"></pre></details><p role="status"></p><div class="rvGrid" data-cards></div><section data-counts></section><dialog aria-label="同词条紫卡市场查询"></dialog></article>'
  const box=$('ownedRivens'),q=box.querySelector('[type=search]'),file=box.querySelector('[type=file]'),grid=box.querySelector('[data-cards]'),counts=box.querySelector('[data-counts]'),note=box.querySelector('[role=status]'),d=box.querySelector('dialog'),clear=box.querySelector('[data-clear]')
  $('stockManage').onclick=openStock
  $('asOf').textContent=stockLabel()
  box.querySelector('pre').textContent=JSON.stringify(example,null,2)
  const aggregate=(doc.items||[]).filter(x=>x.category==='rivens'&&!Array.isArray(x.attributes))
  const native=[...(Array.isArray(doc.rivens)?doc.rivens:[]),...(doc.items||[]).filter(x=>x.category==='rivens'&&Array.isArray(x.attributes))].map(ownedRivenData.card).filter(Boolean)
  let supplement=[], storageError=''
  try{
   const saved=localStorage.getItem(storageKey)
   if(saved!==null){
    const raw=JSON.parse(saved)
    if(!Array.isArray(raw))throw Error('无效保存格式')
    supplement=raw.length?ownedRivenData.importCards(raw):[]
   }
  }catch{storageError='本地明细读取失败；已保留原数据，未覆盖。请在确认后清除明细。'}
  function persist(next,reset=false){
   if(storageError&&!reset)throw Error(storageError)
   if(next.length>2000)throw Error('最多保存 2000 张手动明细')
   try{localStorage.setItem(storageKey,JSON.stringify(next))}catch{throw Error('本地保存失败，未修改原有明细')}
   supplement=next;storageError=''
  }
  const weapons=new Map(),attrs=new Map()
  let catalogReady,seq=0,importSeq=0
  const loadCatalog=()=>{
   return catalogReady??=Promise.all([catalog('rivenItems'),catalog('rivenAttrs')]).then(([w,a])=>{
    for(const [s,x] of w)weapons.set(s,x)
    for(const [s,x] of a)attrs.set(s,x)
    draw()
   })
  }
  const wname=c=>c.weapon_name||label(weapons,c.weapon_url_name)||'武器未知'
  const sname=a=>a.name||label(attrs,a.url_name)||'未知词条'
  function draw(){
   if(!box.isConnected)return
   const all=[...native,...supplement],term=q.value.trim().toLowerCase()
   const list=all.filter(c=>[wname(c),c.name,c.weapon_url_name,...c.attributes.flatMap(a=>[sname(a),a.url_name])].join(' ').toLowerCase().includes(term))
   clear.hidden=!supplement.length&&!storageError
   note.textContent=storageError|| (list.length?('逐卡明细 '+list.length+' / '+all.length+' 张'+(supplement.length?'（含手动维护）':'')):all.length?'没有匹配的紫卡':'此快照没有逐卡明细；仅凭类别和数量不能推断武器、词条或评级。')
   grid.innerHTML=list.map((c,i)=>{
    const grades=ownedRivenData.grades(c,rvGrade,c.riven_type)
    const stats=c.attributes.map((a,j)=>{
     const g=grades[j],dir=a.positive===null?'方向未知':a.positive?'正词条':'负词条'
     return '<div class="'+(a.positive===false?'rvMinus':'rvPlus')+'"><span>'+safe(dir)+' · '+safe(sname(a))+'</span><b>'+safe(num(a.value)+(a.value===null?'':a.unit))+'　'+(g?'<span class="rvGrade" data-tier="'+safe(g.letter[0])+'" title="'+safe(g.hint)+'">'+safe(g.letter)+'</span>':'<small>不可评级</small>')+'</b></div>'
    }).join('')
    const manual=supplement.indexOf(c)
    return '<section><h3>'+safe(wname(c))+' · '+safe(c.name||'词缀未知')+'</h3><small>'+safe([manual>=0?'手动维护（非同步）':'快照明细',c.variant,c.disposition===null?'':'倾向性 '+c.disposition,c.mod_rank===null?'':'R'+c.mod_rank].filter(Boolean).join(' · '))+'</small><div>'+ (stats||'未提供词条')+'</div><div class="bar">'+(ownedRivenData.query(c)?'<button type="button" data-compare="'+i+'">查询 WM 同词条紫卡</button>':'<small>武器或正负词条不完整，无法精确查询</small>')+(manual>=0?'<button type="button" data-edit="'+manual+'">修改</button><button type="button" data-delete="'+manual+'">删除</button>':'')+'</div></section>'
   }).join('')
   grid.onclick=e=>{
    const b=e.target.closest('button');if(!b)return
    if(b.dataset.compare!==undefined)compare(list[Number(b.dataset.compare)])
    else if(b.dataset.edit!==undefined){
     const index=Number(b.dataset.edit)
     edit(index)
    }else if(b.dataset.delete!==undefined&&window.confirm('删除这张手动维护的紫卡？')){
     try{persist(supplement.filter((_,i)=>i!==Number(b.dataset.delete)));draw()}catch(e){note.textContent=e.message}
    }
   }
   const groups=aggregate.filter(a=>String(a.name||'').toLowerCase().includes(term))
   counts.innerHTML=groups.length?'<h3>库存类别汇总</h3><p>以下为快照中的类别数量，不代表逐张属性，也不与上方明细相加。</p><ul>'+groups.map(a=>'<li>'+safe(a.name)+' × '+safe(a.count)+'</li>').join('')+'</ul>':''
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
   d.querySelector('[data-query]').textContent=wname(c)+' · '+c.attributes.map(a=>(a.positive?'正 ':'负 ')+sname(a)).join(' / ')
   const msg=d.querySelector('[role=status]');msg.textContent='正在查询 Warframe Market 公开挂牌…'
   d.showModal()
   let data
   try{data=await rivenMarket.api('rivenSearch',request)}catch{data={error:'无法连接 Warframe Market'}}
   if(ticket!==seq||!box.isConnected||!d.open)return
   if(data?.error||!Array.isArray(data?.rows)){msg.textContent=data?.error||'市场数据暂不可用';return}
   const hits=data.rows.filter(row=>ownedRivenData.same(request,row?.item))
   msg.textContent=hits.length?'本次公开查询中有 '+hits.length+' 条武器、正负词条完全匹配的挂牌（非成交价）':'本次公开查询未返回完全匹配的挂牌'
   d.querySelector('.rvGrid').innerHTML=hits.map(r=>'<section><h3>'+safe(r.item.name||wname(c))+'</h3><div>'+r.item.attributes.map(a=>safe((a.positive?'正 ':'负 ')+sname(a)+' '+num(a.value))).join('<br>')+'</div><small>起拍 '+safe(r.starting_price??'未设')+' · 一口价 '+safe(r.buyout_price??'未设')+' 白金</small></section>').join('')
  }
  box.querySelector('[data-entry]').onfocus=loadCatalog
  function edit(index){
   ownedRivenEntry.open(d,weapons,attrs,c=>{
    const next=[...supplement]
    if(index===undefined)next.push(c);else next[index]=c
    persist(next);q.value='';draw()
   },loadCatalog(),supplement[index])
  }
  box.querySelector('[data-entry]').onclick=()=>edit()
  box.querySelector('[data-import]').onclick=()=>file.click()
  file.onchange=async()=>{
   const f=file.files[0],ticket=++importSeq
   file.value=''
   if(!f)return
   try{
    if(f.size>2*1024*1024)throw Error('明细文件超过 2 MiB')
    const parsed=ownedRivenData.importCards(JSON.parse((await f.text()).replace(/^\uFEFF/,'')))
    if(ticket!==importSeq||!box.isConnected)return
    persist([...supplement,...parsed]);q.value='';draw()
   }catch(e){if(ticket===importSeq&&box.isConnected)note.textContent=e instanceof SyntaxError?'明细 JSON 格式错误，未替换之前的明细':e.message}
  }
  clear.onclick=()=>{if(!window.confirm('清除所有本地手动明细？此操作不影响库存快照。'))return;importSeq++;try{persist([],true);draw()}catch(e){note.textContent=e.message}}
  q.oninput=draw
  draw()
 }
 return {mount}
})()
