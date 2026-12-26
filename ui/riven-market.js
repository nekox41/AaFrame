const rivenMarket=(()=>{
 const api=(action,change)=>window.__TAURI__.core.invoke('wm_account',{action,change}).catch(()=>({error:'无法连接 WM'}))
 const poles={madurai:'Madurai · V',vazarin:'Vazarin · D',naramon:'Naramon · —'}
 const states={ingame:'游戏中',online:'在线',offline:'离线'}
 const quote=r=>r.buyout_price??r.starting_price
 function whisper(r,weapon){
  return '/w '+r.owner.ingame_name+' Hi! I want to buy: '+weapon+' '+r.item.name+' for '+quote(r)+' platinum. (warframe.market)'
 }
 function params(w,p,n,pol,sort){
  const positive_stats=p.filter(Boolean)
  if(!w||positive_stats.length>3||new Set([...positive_stats,n].filter(Boolean)).size!==positive_stats.length+Number(!!n))throw Error('请选择武器并避免重复词条')
  return {weapon_url_name:w,positive_stats,negative_stats:n,polarity:pol,sort_by:sort}
 }
 async function mount(){
  $('page').innerHTML=`<article id="riven"><div class="bar"><div class="tabs"><button aria-pressed="true">紫卡市场搜索</button><button>我的紫卡挂单</button></div><button id="rvNew" hidden>发布挂单</button></div><div id="rvFilters"></div><p role="status">正在读取武器和词条…</p><div class="rvGrid"></div></article>`
  const box=$('riven'),tabs=box.querySelectorAll('.tabs button'),note=box.querySelector('p'),grid=box.lastElementChild
  let mine=false,seq=0,rows=[]
  const [w,a]=await Promise.all([api('rivenItems'),api('rivenAttrs')])
  if(!box.isConnected)return
  if(!w.rows||!a.rows){
   note.textContent=w.error||a.error||'目录加载失败'
   const retry=document.createElement('button');retry.textContent='重试';retry.onclick=mount;note.append(retry);return
  }
  const map=xs=>new Map(xs.map(x=>[x.slug,x]))
  const weapons=map(w.rows),attrs=map(a.rows)
  const label=x=>x.zh||x.en||x.slug
  const resolve=v=>rvTools.resolve(w.rows,v)
  const options=xs=>xs.map(([k,v])=>`<option value="${safe(k)}">${safe(v)}</option>`).join('')
  const statOptions=options(a.rows.map(x=>[x.slug,label(x)]))
  const stat=i=>`<select aria-label="${i?'正词条'+i:'负词条'}" name="s${i}"><option value="">${i?'正词条 '+i:'负词条'}</option>${statOptions}</select>`
  const weapon=rvTools.weapon
  const polarity=`<select name="pol" aria-label="极性"><option value="">全部极性</option>${options(Object.entries(poles))}</select>`
  $('rvFilters').innerHTML=`<form class="rvFields">${weapon}${[1,2,3,0].map(stat).join('')}${polarity}${rvTools.fields}<select name="sort"><option value="price_asc">价格从低到高</option><option value="price_desc">价格从高到低</option></select><button class="pink">搜索紫卡</button></form>`
  const form=$('rvFilters').firstElementChild
  rvTools.combo(form,w.rows)
  function draw(){
   let filter
   try{filter=rvTools.filters(Object.fromEntries(new FormData(form)))}catch(e){note.textContent=e.message;grid.replaceChildren();return}
   const asc=form.elements.sort.value==='price_asc'
   const list=mine?rows:rows.filter(r=>rvTools.matches(r,filter)).sort((x,y)=>(asc?1:-1)*(quote(x)-quote(y)))
   note.textContent=list.length?'共 '+list.length+' 条挂单':'暂无匹配挂单'
   grid.innerHTML=list.map((r,i)=>{
    const x=r.item,u=r.owner,g=rvGrade.grade(x,weapons.get(x.weapon_url_name)?.riven_type)
    return `<section><h2>${rvGrade.badge(g)} ${safe(weapons.get(x.weapon_url_name)?.zh||x.weapon_url_name)} · ${safe(x.name)}</h2>
    <small>洗卡 ${safe(x.re_rolls)} 次 · MR ${safe(x.mastery_level)} · R${safe(x.mod_rank)} · ${safe(poles[x.polarity]||x.polarity)}</small>
    <div>${x.attributes.map((z,j)=>`<div class="${z.positive?'rvPlus':'rvMinus'}">${z.positive?'正':'负'} · ${safe(attrs.get(z.url_name)?.zh||z.url_name)} <b>${z.value>0?'+':''}${safe(z.value)} ${rvGrade.badge(g,j)}</b></div>`).join('')}</div>
    <div>起拍 ${safe(r.starting_price)}　·　一口价 <b>${safe(r.buyout_price??'未设')}</b> 白金</div>
    <div class="bar">${mine?`<span>${r.visible?'公开':'隐藏'}</span><button data-edit="${i}">编辑</button><button data-close="${i}">关闭挂单</button>`:`<span>${safe(u.ingame_name)} · ${states[u.status]||'离线'}</span><button data-copy="${i}">复制私聊</button>`}</div></section>`
   }).join('')
   grid.onclick=async e=>{
    const b=e.target.closest('button')
    if(!b)return
    const {edit,close,copy}=b.dataset,r=list[edit??close??copy]
    if(copy!==undefined){
     try{await navigator.clipboard.writeText(whisper(r,weapons.get(r.item.weapon_url_name)?.en||r.item.weapon_url_name));b.textContent='已复制'}catch{b.textContent='复制失败'}
    }else editor(r,close!==undefined)
   }
  }
  async function load(){
   const ticket=++seq
   let change
   if(!mine){
    const v=Object.fromEntries(new FormData(form))
    try{const {online,...filters}=rvTools.filters(v);change={...filters,...params(resolve(v.weapon),[v.s1,v.s2,v.s3],v.s0,v.pol,v.sort)}}catch(e){note.textContent=e.message;return}
   }
   note.textContent='正在获取挂单…';grid.replaceChildren();rows=[]
   const data=await api(mine?'rivenMine':'rivenSearch',change)
   if(ticket!==seq||!box.isConnected)return
   if(data.login){
    note.innerHTML='<button>前往市场交易登录 WM</button>';note.firstChild.onclick=()=>{go(7);$('wmMine')?.click()};return
   }
   if(data.error){note.textContent=data.error;return}
   rows=data.rows
   if(mine)$('rvNew').hidden=false
   draw()
  }
  function editor(r,closing=false){
   const d=document.createElement('dialog')
   const num=(title,key,val,min,max,optional=false)=>`<label>${title}<input name="${key}" type="number" min="${min}" max="${max}" value="${safe(val??'')}" ${optional?'':'required'}></label>`
   d.className='rvDialog'
   d.innerHTML=`<form><div class="bar"><h2>${closing?'确认关闭挂单':r?'编辑挂单':'发布紫卡'}</h2><button type="button">取消</button></div>
   ${r?safe(r.item.weapon_url_name+' '+r.item.name):`<div class="rvFields">${weapon}<input required name="title" placeholder="紫卡名，例如 Visi-critacan">${polarity.replace('全部极性','请选择极性').replace('<select','<select required')}${num('洗卡次数','rolls',0,0,99999)}${num('段位','mr',8,8,16)}${num('模组等级','rank',8,0,8)}</div>
   ${[1,2,3,0].map(i=>`<div class="rvPair">${stat(i)}<input type="number" step="any" placeholder="带正负号的数值" name="v${i}"></div>`).join('')}`}
   ${closing?'':`<div class="rvPair">${num('起拍价','start',r?.starting_price,1,900000)}${num('一口价（可留空）','buy',r?.buyout_price,1,900000,true)}</div>${r?`<label><input type="checkbox" name="visible" ${r.visible?'checked':''}> 公开挂单</label>`:''}`}
   <p role="status"></p><button class="pink">${closing?'确认关闭':r?'保存修改':'确认发布'}</button></form>`
   document.body.append(d);d.onclose=()=>d.remove();d.querySelector('button').onclick=()=>d.close()
   d.onsubmit=async e=>{
    e.preventDefault()
    const v=Object.fromEntries(new FormData(e.target)),msg=d.querySelector('p')
    const c={starting_price:+v.start,buyout_price:v.buy?+v.buy:null}
    if(r)Object.assign(c,{id:r.id,visible:!!v.visible})
    else{
     const attributes=[1,2,3,0].filter(i=>v['s'+i]||v['v'+i]).map(i=>({url_name:v['s'+i],value:+v['v'+i],positive:!!i}))
     c.item={name:v.title.trim(),weapon_url_name:resolve(v.weapon),polarity:v.pol,mastery_level:+v.mr,mod_rank:+v.rank,re_rolls:+v.rolls,attributes}
    }
    const button=d.querySelector('.pink')
    if(button.disabled)return
    button.disabled=true
    const result=await api(closing?'rivenClose':r?'rivenUpdate':'rivenCreate',closing?{id:r.id}:c)
    button.disabled=false
    if(!result.ok){msg.textContent=result.error||'提交失败';return}
    d.close();if(box.isConnected&&mine)load()
   }
   if(!r)rvTools.combo(d.firstElementChild,w.rows)
   d.showModal()
  }
  form.onsubmit=e=>{e.preventDefault();load()}
  form.onchange=()=>{if(rows.length)draw()}
  $('rvNew').onclick=()=>editor()
  tabs.forEach((b,i)=>b.onclick=()=>{
   seq++;mine=!!i;rows=[];grid.replaceChildren();note.textContent=''
   $('rvFilters').hidden=mine;$('rvNew').hidden=true
   tabs.forEach(t=>t.setAttribute('aria-pressed',t===b))
   if(mine||form.elements.weapon.value)load()
  })
  note.textContent=''
 }
 return {mount,params,whisper,api}
})()
if(typeof module!=='undefined')module.exports=rivenMarket
