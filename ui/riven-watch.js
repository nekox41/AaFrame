const rvWatch=(()=>{
 function fresh(rows,rule,seen,matches){
  return rows.filter(r=>{
   if(!r.id||seen.has(r.id)||!matches(r,rule))return false
   seen.add(r.id);return true
  })
 }
 function query(rule){
  const {weapon,roll,min,max,stats}=rule
  return {weapon_url_name:weapon,roll,min,max,positive_stats:stats.filter(t=>t.positive).map(t=>t.slug),negative_stats:stats.find(t=>!t.positive)?.slug||'',sort_by:'price_asc'}
 }
 function queryKey(rule){
  const q=query(rule)
  const pos=[...q.positive_stats].sort().join(',')
  return [q.weapon_url_name,q.roll||'',q.min??'',q.max??'',pos,q.negative_stats||'',q.sort_by].join('|')
 }
 function groupEquivalent(rules){
  const groups=new Map()
  for(const r of rules){
   const k=queryKey(r)
   if(!groups.has(k))groups.set(k,{key:k,query:query(r),rules:[]})
   groups.get(k).rules.push(r)
  }
  return [...groups.values()]
 }
 if(typeof module!=='undefined')return {fresh,query,queryKey,groupEquivalent}
 const key='aa.rvWatch.v1'
 let state
 try{state=JSON.parse(localStorage.getItem(key))}catch{}
 const {rules,hits}=state||{rules:[],hits:[]}
 const seen=new Set(state?.seen||[]),status=new Map(),due=new Map()
 let busy=false,next=0,backoff=0
 function save(){
  try{localStorage.setItem(key,JSON.stringify({rules,hits,seen:[...seen].slice(-5000)}))}
  catch{if($('rvWarn'))$('rvWarn').textContent='无法保存，请检查本地存储空间'}
 }
 async function migrateTypes(){
  const pending=[...rules,...hits].filter(entry=>!entry.type)
  if(!pending.length)return
  const catalog=await rivenMarket.api('rivenItems')
  if(!catalog.rows)return
  const types=new Map(catalog.rows.map(x=>[x.slug,x.riven_type]))
  for(const entry of pending)entry.type=types.get(entry.weapon||entry.row?.item.weapon_url_name)
  save();render()
 }
 const statText=(x,labels)=>x.attributes.map(a=>(labels[a.url_name]||a.url_name)+' '+a.value).join(' · ')
 async function tick(){
  const now=Date.now()
  if(busy||now<next)return
  const dueRules=rules.filter(r=>r.enabled&&(due.get(r.id)||0)<=now).sort((a,b)=>(due.get(a.id)||0)-(due.get(b.id)||0))
  const first=dueRules[0]
  if(!first)return
  const groupKey=queryKey(first)
  const batch=dueRules.filter(r=>queryKey(r)===groupKey)
  busy=true
  for(const r of batch)status.set(r.id,'正在检测…')
  render()
  try{
   if(batch.some(r=>!r.type))await migrateTypes()
   const activeBatch=batch.filter(r=>rules.includes(r)&&r.enabled)
   if(!activeBatch.length)return
   const result=await rivenMarket.api('rivenSearch',query(activeBatch[0]))
   if(result.status===429){
    const waitMs=result.retryAfter?result.retryAfter*1000:Math.min(900000,backoff?backoff*2:120000)
    backoff=waitMs
    next=Date.now()+backoff
    for(const r of activeBatch)status.set(r.id,'WM 限流，'+(backoff/60000).toFixed(1)+' 分钟后重试')
    return
   }
   const stillActive=activeBatch.filter(r=>rules.includes(r)&&r.enabled)
   if(!stillActive.length)return
   for(const r of stillActive)due.set(r.id,Date.now()+75000)
   if(!result.rows){
    for(const r of stillActive)status.set(r.id,result.error||'检测失败')
    return
   }
   backoff=0
   const time=new Date().toLocaleString('zh-CN',{hour12:false})
   const alerts=[]
   let dirty=false
   for(const rule of stillActive){
    const list=fresh(result.rows,rule,seen,rvTools.matches)
    status.set(rule.id,time+' · 新命中 '+list.length)
    if(!list.length)continue
    dirty=true
    for(const r of list){
     const grade=rvGrade.grade(r.item,rule.type)
     alerts.push({key:'riven:'+r.id,title:rule.name+' · '+rvTools.price(r)+' 白金 · '+grade.overall,body:statText(r.item,rule.labels)})
    }
    hits.unshift(...list.map(row=>({row,time,type:rule.type,name:rule.name,en:rule.en,labels:rule.labels})))
   }
   if(dirty){hits.splice(50);save();notifications.publish(alerts)}
  }finally{busy=false;next=Math.max(next,Date.now()+4000);render()}
 }
 function render(){
  if(!$('rvRules'))return
  $('rvRules').innerHTML=rules.map((r,i)=>`<section>
    <div class="bar"><h2>${safe(r.name)}</h2><label><input type="checkbox" data-enable="${i}" ${r.enabled?'checked':''}> 启用</label></div>
    <p>${safe(r.stats.map(t=>(t.positive?'正 ':'负 ')+r.labels[t.slug]+(t.value===''?'':(t.positive?' ≥ ':' 绝对值 ≤ ')+t.value)).join(' · '))}</p>
    <small>${safe(r.min??0)} – ${safe(r.max??'不限')} 白金 · ${r.roll==='zero'?'未循环':r.roll?'已循环':'不限循环'} · ${r.online==='ingame'?'游戏中':r.online?'在线及以上':'全部状态'}</small>
    <small>${r.enabled?safe(status.get(r.id)||'等待检测'):'已暂停'}</small>
    <div class="bar"><button data-run="${i}" ${r.enabled?'':'disabled'}>立即检测</button><button data-edit="${i}">编辑</button><button data-remove="${i}">删除</button></div></section>`).join('')||'<p>暂无监听规则</p>'
  $('rvHits').innerHTML=hits.map(({row:r,time,name,labels,type},i)=>{
   const g=rvGrade.grade(r.item,type)
   return `<section><h2>${rvGrade.badge(g)} ${safe(name)} · ${safe(r.item.name)}</h2><small>${safe(time)} · ${safe(r.owner.ingame_name)}</small>
   ${r.item.attributes.map((a,k)=>`<div class="${a.positive?'rvPlus':'rvMinus'}">${safe(labels[a.url_name]||a.url_name)} <b>${safe(a.value)} ${rvGrade.badge(g,k)}</b></div>`).join('')}
   <div class="bar"><b>${rvTools.price(r)} 白金</b><button data-copy="${i}">复制私聊</button></div></section>`
  }).join('')||'<p>暂无命中记录</p>'
 }
 async function editor(old){
  const page=$('rvWatch'),warn=$('rvWarn')
  warn.textContent='正在加载武器与词条…'
  const [w,a]=await Promise.all(['rivenItems','rivenAttrs'].map(k=>rivenMarket.api(k)))
  if(!page.isConnected)return
  if(!w.rows||!a.rows){warn.textContent=w.error||a.error;return}
  warn.textContent=''
  const d=document.createElement('dialog');d.className='rvDialog'
  const labels=Object.fromEntries(a.rows.map(x=>[x.slug,x.zh||x.en]))
  const options=a.rows.map(x=>`<option value="${safe(x.slug)}">${safe(labels[x.slug])}</option>`).join('')
  d.innerHTML=`<form><div class="bar"><h2>${old?'编辑':'新建'}紫卡监听</h2><button type="button">取消</button></div>
  ${rvTools.weapon}
  ${[1,2,3,0].map(i=>`<div class="rvPair"><select name="s${i}" ${i===1?'required':''}><option value="">${i?'正词条 '+i:'负词条（可选）'}</option>${options}</select><input type="number" step="any" name="v${i}" ${i?'':'min="0"'} placeholder="${i?'满级最低 ≥':'满级绝对值 ≤'}（可选）"></div>`).join('')}
  <div class="rvFields">${rvTools.fields}</div><p role="status"></p><button class="pink">保存监听</button></form>`
  document.body.append(d);d.onclose=()=>d.remove()
  const form=d.firstElementChild,fields=form.elements
  form.querySelector('button').onclick=()=>d.close()
  rvTools.combo(form,w.rows)
  if(old){
   fields.weapon.value=old.weapon
   for(const k of ['online','roll','min','max'])fields[k].value=old[k]??''
   old.stats.forEach((t,j)=>{const i=t.positive?j+1:0;fields['s'+i].value=t.slug;fields['v'+i].value=t.value})
  }
  form.onsubmit=e=>{
   e.preventDefault()
   try{
    const v=Object.fromEntries(new FormData(form)),weapon=rvTools.resolve(w.rows,v.weapon)
    const x=w.rows.find(x=>x.slug===weapon)
    if(!x)throw Error('请选择有效武器')
    const stats=[1,2,3,0].filter(i=>v['s'+i]||v['v'+i]).map(i=>({slug:v['s'+i],positive:!!i,value:v['v'+i]===''?'':Number(v['v'+i])}))
    if(stats.some(t=>!t.slug)||new Set(stats.map(t=>t.slug)).size!==stats.length)throw Error('请补全词条并避免重复')
    const rule={...rvTools.filters(v),id:old?.id||crypto.randomUUID(),enabled:old?.enabled??true,weapon,stats,type:x.riven_type,name:x.zh||x.en,en:x.en,labels}
    if(old)rules.splice(rules.indexOf(old),1,rule);else rules.push(rule)
    due.delete(rule.id);status.delete(rule.id);save();d.close();render();tick()
   }catch(err){form.querySelector('p').textContent=err.message}
  }
  d.showModal()
 }
 function mount(){
  if(hits.some(h=>!h.type))migrateTypes()
  $('page').innerHTML=`<article id="rvWatch"><div class="bar"><h2>监听规则</h2><button id="rvAll">立即检测全部</button><button class="pink" id="rvAdd">新建规则</button></div><p id="rvWarn" role="status"></p><div class="rvGrid" id="rvRules"></div><h2>最近命中</h2><div class="rvGrid" id="rvHits"></div></article>`
  $('rvAdd').onclick=()=>editor()
  function run(list){
   for(const r of list)if(r.enabled){due.set(r.id,-1);status.set(r.id,'已加入检测队列')}
   render();tick()
  }
  $('rvAll').onclick=()=>run(rules)
  $('rvRules').onchange=e=>{
   const r=rules[e.target.dataset.enable]
   r.enabled=e.target.checked;due.delete(r.id);status.delete(r.id);save();render();tick()
  }
  $('rvRules').onclick=e=>{
   const {edit,remove,run:i}=e.target.dataset
   if(edit!=null)editor(rules[edit])
   if(i!=null)run([rules[i]])
   if(remove!=null){rules.splice(remove,1);save();render()}
  }
  $('rvHits').onclick=async e=>{
   const h=hits[e.target.dataset.copy]
   if(!h)return
   try{await navigator.clipboard.writeText(rivenMarket.whisper(h.row,h.en));e.target.textContent='已复制'}catch{e.target.textContent='复制失败'}
  }
  render()
 }
 window.__TAURI__?.event?.listen('background-tick',tick)
 setInterval(tick,1000)
 return {mount}
})()
if(typeof module!=='undefined')module.exports=rvWatch
