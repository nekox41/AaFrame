const notifications=(()=>{
 const event=(key,title,body)=>({key,title,body})
 function match(c,s,now){
  const out=[],phase=s.cycles[c.region]
  if(c.cycle&&phase){
   const [current,next,left,length]=phase,active=current===c.phase
   if(active||next===c.phase&&left<=Number(c.advance)*60000){
    const start=now+left-(active?length:0)
    out.push(event(`cycle:${c.region}:${c.phase}:${start}`,s.regionName+' · '+c.phase,active?'当前阶段已开始':Math.ceil(left/60000)+' 分钟后开始'))
   }
  }
  const keywords=(c.keyword||'').toLowerCase().split(/[,，]/).map(x=>x.trim()).filter(Boolean)
  if(c.bounty)for(const j of s.jobs){
   if(keywords.some(x=>j.name.toLowerCase().includes(x)))out.push(event('bounty:'+j.id,'赏金轮换',j.name))
  }
  if(c.fissure)for(const f of s.fissures){
   if(['group','type','era'].every(k=>!c[k]||c[k]===f[k])&&(f.place+' '+f.node).toLowerCase().includes((c.location||'').trim().toLowerCase()))
    out.push(event('fissure:'+f.id,f.group+' · '+f.era,f.type+' · '+f.place))
  }
  return out
 }
 function changes(before,after){
  if(!before||before.user!==after.user)return []
  const index=xs=>new Map(xs.map(x=>[x.id,x])),a=index(before.orders),b=index(after.orders)
  const sig=x=>x?[x.platinum,x.quantity,x.visible].join('/'):'-'
  const out=[]
  for(const id of new Set([...a.keys(),...b.keys()])){
   const old=a.get(id),row=b.get(id)
   if(sig(old)===sig(row))continue
   const x=row||old
   const state=r=>r.platinum+' 白金 × '+r.quantity+(r.visible?' 公开':' 隐藏')
   out.push(event(['market',id,x.updatedAt,sig(old),sig(row)].join(':'),'市场订单 · '+(typeof wmItems!=='undefined'&&wmItems[x.itemId]?.[0]||x.itemId),
    !row?'已移除':!old?'新增 '+state(row):state(old)+' → '+state(row)))
  }
  return out
 }
 function unique(events,seen){
  return events.filter(x=>{if(seen.has(x.key))return false;seen.add(x.key);return true})
 }
 if(typeof module!=='undefined')return {match,changes,unique}
 function read(k,fallback){try{return JSON.parse(localStorage.getItem('aa.notify.'+k))??fallback}catch{return fallback}}
 function save(k,v){try{localStorage.setItem('aa.notify.'+k,JSON.stringify(v))}catch{$('notifyBtn').title='通知设置保存失败'}}
 const c={region:'0',phase:'夜晚',advance:'5',...read('config',{})}
 const seen=new Set(read('seen',[])),history=read('history',[])
 const dlg=$('notifyCenter'),bell=$('notifyBtn'),toast=$('notifyToast')
 const phasesByRegion=[['白昼','夜晚'],['温暖','寒冷'],['Fass','Vome'],moods]
 const names={cycle:'平原状态',bounty:'特定赏金',market:'我的 WM 订单变化',fissure:'虚空裂缝'}
 let baseline,lastPoll=0,polling=false,timer
 function badge(){
  const count=Object.keys(names).filter(k=>c[k]).length
  bell.lastElementChild.textContent=count;bell.lastElementChild.hidden=!count
 }
 function log(){
  if(dlg.open)$('noticeLog').innerHTML=history.map(x=>`<div><small>${safe(x.time)}</small><b>${safe(x.title)}</b> · ${safe(x.body)}</div>`).join('')||'暂无通知'
 }
 async function publish(events){
  const list=unique(events,seen)
  if(!list.length)return
  save('seen',[...seen].slice(-3000))
  const time=new Date().toLocaleString('zh-CN',{hour12:false})
  history.unshift(...list.map(x=>({...x,time})));history.splice(50);save('history',history);log()
  const {title,body}=list.length===1?list[0]:{title:list.length+' 条新通知',body:list.slice(0,3).map(x=>x.title+' '+x.body).join(' • ')}
  toast.textContent=title+' · '+body;toast.hidden=false
  clearTimeout(timer);timer=setTimeout(()=>toast.hidden=true,5000)
  try{await window.__TAURI__.core.invoke('send_notification',{title,body:body.slice(0,450)})}
  catch{toast.textContent+='（系统通知不可用）'}
 }
 async function tick(){
  const now=Date.now()
  if(now-world.last>=60000&&!world.busy)refreshWorld()
  if(c.cycle||c.bounty||c.fissure){
   const {cycles,groups}=snapshot(world.data,now)
   const jobs=groups.flatMap(m=>(m?.Jobs||[]).map(j=>({name:jobName(j),id:[m.Tag,stamp(m.Expiry),j.jobType||jobName(j)].join(':')})))
   publish(match(c,{cycles,regionName:regions[c.region],jobs,fissures:fissures.parse(world.data,now)},now))
  }
  if(!c.market||polling||now-lastPoll<60000)return
  polling=true;lastPoll=now
  try{
   const data=await window.__TAURI__.core.invoke('wm_account',{action:'orders'})
   if(!c.market)return
   if(Array.isArray(data.orders)){publish(changes(baseline,data));baseline=data}
   else if(data.connected===false)baseline=null
  }catch{}finally{polling=false}
 }
 function panel(){
  const select=(key,label,xs)=>`<select name="${key}" aria-label="${label}">${xs.map((x,i)=>{
   const val=key==='region'?String(i):x
   return `<option value="${safe(val)}" ${val===c[key]?'selected':''}>${safe(x||label)}${key==='advance'?x==='0'?' 分钟（准时）':' 分钟前':''}</option>`
  }).join('')}</select>`
  const input=(k,h)=>`<input name="${k}" placeholder="${h}" value="${safe(c[k])}" maxlength="100">`
  const row=(k,fields)=>`<section><label>${names[k]}<input type="checkbox" role="switch" name="${k}" ${c[k]?'checked':''}></label><div>${fields}</div></section>`
  dlg.innerHTML=`<div class="bar"><h2>事件通知与订阅</h2><button id="testNotice">发送测试通知</button><button id="endNotice">关闭</button></div>
  ${row('cycle',select('region','平原',regions)+select('phase','目标阶段',phasesByRegion[c.region])+select('advance','提前提醒',['0','5','10']))}
  ${row('bounty',input('keyword','赏金关键词，多个用逗号分隔'))}
  ${row('market','登录 WM 后跟踪挂单增减、价格、数量和可见性')}
  ${row('fissure',select('group','全部分类',['',...fissures.groups])+select('era','全部纪元',['',...fissures.eras])+select('type','全部任务',['',...new Set([...Object.values(fissures.types),...Object.values(fissureNodes).map(x=>x[2]).filter(Boolean)])])+input('location','星球或节点关键词'))}
  <h3>最近通知</h3><div id="noticeLog"></div>`
  $('endNotice').onclick=()=>dlg.close()
  $('testNotice').onclick=()=>publish([event('test:'+Date.now(),'Aa的WF助手','这是一条测试通知')])
  dlg.onchange=e=>{
   const t=e.target,k=t.name;c[k]=t.type==='checkbox'?t.checked:t.value.trim()
   if(k==='region'){c.phase=phasesByRegion[c.region][0];panel();log()}
   if(k==='market'){baseline=null;lastPoll=0}
   save('config',c);badge();tick()
  }
 }
 bell.onclick=()=>{panel();dlg.showModal();log()}
 badge()
 window.__TAURI__?.event?.listen('background-tick',tick)
 setInterval(tick,5000)
 return {publish}
})()
if(typeof module!=='undefined')module.exports=notifications

