const fissures=(()=>{
 const groups=['普通裂缝','钢铁裂缝','九重天'],eras=['古纪','前纪','中纪','后纪','安魂','全能']
 const types={CAPTURE:'捕获',EXTERMINATE:'歼灭',EXTERMINATION:'歼灭',SURVIVAL:'生存',DEFENSE:'防御',EXCAVATE:'挖掘',EXCAVATION:'挖掘',MOBILE_DEFENSE:'移动防御',SABOTAGE:'破坏',INTEL:'间谍',SPY:'间谍',RESCUE:'救援',TERRITORY:'拦截',INTERCEPTION:'拦截',DISRUPTION:'中断',ARTIFACT:'中断',ALCHEMY:'炼金',VOID_CASCADE:'虚空覆涌',VOID_FLOOD:'虚空洪流',VOID_ARMAGEDDON:'虚空决战',CORRUPTION:'虚空洪流',ASSAULT:'突袭',CONVOY_DEFENSE:'镜像防御',HIVE:'清巢',ASSASSINATION:'刺杀',DEFECTION:'叛逃',INTERRUPTION:'中断',RAILJACK:'九重天'}
 const time=x=>Number(x?.$date?.$numberLong??x?.$date??x)
 function parse(w,now=Date.now(),nodes=typeof fissureNodes==='undefined'?{}:fissureNodes){
  const out=[]
  for(const key of ['ActiveMissions','VoidStorms']){
   const storm=key==='VoidStorms'
   for(const m of Array.isArray(w?.[key])?w[key]:[]){
    const end=time(m?.Expiry)
    if(!m?.Node||!Number.isFinite(end)||end<=now||time(m.Activation)>now)continue
    const tier=m.ActiveMissionTier||m.Modifier||'',era=eras[Number(tier.replace(/^VoidT/,''))-1]||tier||'未知'
    const group=groups[storm?2:m.Hard===true?1:0]
    const loc=nodes[m.Node]||(typeof arbData!=='undefined'&&arbData.nodes[m.Node])
    const place=loc?loc[1]+' · '+loc[0]:m.Node
    const code=m.MissionType?.replace(/^MT_/,'')
    const type=(code==='RAILJACK'&&loc?.[2])||types[code]||loc?.[2]||code||'虚空风暴'
    out.push({group,era,type,place,node:m.Node,end,id:m._id?.$oid||[group,m.Node,tier,end].join(':')})
   }
  }
  return out.sort((a,b)=>a.end-b.end)
 }
 function filter(rows,{group,era='',missionType=''}={}){
  return rows.filter(x=>(!group||x.group===group)&&(!era||x.era===era)&&(!missionType||x.type===missionType))
 }
 function missionTypes(rows,group){
  return [...new Set(rows.filter(x=>!group||x.group===group).map(x=>x.type).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'))
 }
 let group=groups[0],era='',missionType=''
 function mount(){
  const bar=$('fissureFilters')
  if(!bar)return
  bar.innerHTML=`<div class="fissureModes" role="group" aria-label="裂缝模式">${groups.map(name=>`<button type="button" data-fissure-mode="${name}" aria-pressed="${name===group}">${name}</button>`).join('')}</div>
   <div class="fissureCriteria" role="group" aria-label="筛选裂缝"><select id="fissureEra" aria-label="筛选裂缝等级"><option value="">全部纪元</option>${eras.map(x=>'<option>'+x+'</option>').join('')}</select><select id="fissureType" aria-label="筛选任务类型"><option value="">全部任务</option></select></div>
   <span id="fissureCount" class="source"></span>`
  const modes=bar.querySelectorAll('[data-fissure-mode]')
  modes.forEach(b=>b.onclick=()=>{
   group=b.dataset.fissureMode
   modes.forEach(el=>el.setAttribute('aria-pressed',el===b))
   render()
  })
  $('fissureEra').value=era
  $('fissureEra').onchange=e=>{era=e.target.value;render()}
  $('fissureType').onchange=e=>{missionType=e.target.value;render()}
 }
 function render(now=Date.now()){
  const box=$('fissures')
  if(!box||box.hidden)return
  const list=box.querySelector('.riftList')
  if(!list)return
  const all=parse(world.data,now)
  const availableTypes=missionTypes(all,group)
  const typeSelect=$('fissureType')
  if(typeSelect){
   const typeKey=availableTypes.join('|')
   if(typeSelect.dataset.key!==typeKey){
    typeSelect.dataset.key=typeKey
    const keep=missionType&&availableTypes.includes(missionType)?missionType:''
    typeSelect.innerHTML='<option value="">全部任务</option>'+availableTypes.map(x=>'<option>'+safe(x)+'</option>').join('')
    if(missionType&&!keep)missionType=''
    typeSelect.value=keep
   }
  }
  const eraSelect=$('fissureEra')
  if(eraSelect&&eraSelect.value!==era)eraSelect.value=era
  const rows=filter(all,{group,era,missionType})
  const countEl=$('fissureCount')
  if(countEl)countEl.textContent=world.data?rows.length+' 个裂缝':''
  const key=JSON.stringify([group,era,missionType,rows.map(x=>[x.id,x.era,x.type,x.place]),!!world.data])
  if(list.dataset.key!==key){
   list.dataset.key=key
   list.innerHTML=rows.map(x=>'<div><span class="tag">'+safe(x.era)+'</span><b>'+safe(x.type)+'</b><span>'+safe(x.place)+'</span><time></time></div>').join('')||'<p>'+(world.data?'暂无匹配的裂缝':'等待世界状态更新')+'</p>'
  }
  list.querySelectorAll('time').forEach((t,i)=>{if(rows[i])t.textContent=duration(rows[i].end-now)})
 }
 return {parse,filter,missionTypes,groups,eras,types,mount,render}
})()
if(typeof module!=='undefined')module.exports=fissures
