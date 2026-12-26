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
 let group=groups[0],era=''
 function mount(){
  const box=$('fissures')
  box.innerHTML='<div class="bar"><h2>虚空裂缝</h2><div class="tabs">'+groups.map(g=>'<button>'+g+'</button>').join('')+'</div><select aria-label="筛选纪元"><option value="">全部纪元</option>'+eras.map(x=>'<option>'+x+'</option>').join('')+'</select></div><div class="riftList"></div>'
  box.querySelectorAll('button').forEach(b=>b.onclick=()=>{group=b.textContent;render()})
  box.querySelector('select').value=era
  box.querySelector('select').onchange=e=>{era=e.target.value;render()}
 }
 function render(now=Date.now()){
  const box=$('fissures')
  if(!box)return
  const list=box.lastElementChild
  const rows=parse(world.data,now).filter(x=>x.group===group&&(!era||era===x.era))
  const key=JSON.stringify([group,era,rows,!!world.data])
  if(list.dataset.key!==key){
   list.dataset.key=key
   box.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.textContent===group))
   list.innerHTML=rows.map(x=>'<div><span class="tag">'+safe(x.era)+'</span><b>'+safe(x.type)+'</b><span>'+safe(x.place)+'</span><time></time></div>').join('')||'<p>'+(world.data?'暂无匹配的裂缝':'等待世界状态更新')+'</p>'
  }
  list.querySelectorAll('time').forEach((t,i)=>t.textContent=duration(rows[i].end-now))
 }
 return {parse,groups,eras,types,mount,render}
})()
if(typeof module!=='undefined')module.exports=fissures
