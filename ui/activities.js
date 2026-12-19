// Rotation rules adapted from nonebot-plugin-aawarframe (AAW-LICENSE.txt).
const weeklyTasks=['沉沦之地','衰退室','深层科研','时光科研','1999日历','冰封羁绊','氏族奖励']
let daily=false
function period(now,isDaily){
 const day=Math.floor(now/86400000)
 return isDaily?day:day-(day+3)%7
}
function mountTasks(){
 $('todo').onclick=e=>{
  if(e.target.closest('#saveCheck'))return saveCheck()
  const btn=e.target.closest('[data-period]')
  if(btn){daily=btn.dataset.period==='day';updateTasks(Date.now(),true)}
 }
 updateTasks(Date.now(),true)
}
function updateTasks(now,force=false){
 const start=period(now,daily),key=(daily?'daily':'weekly')+start
 if(!force&&$('todo').dataset.key===key)return
 $('todo').dataset.key=key
 let saved
 try{saved=JSON.parse(localStorage.getItem('aa.checks'))}catch{}
 const done=new Set(saved?.start===start&&Array.isArray(saved.items)?saved.items.filter(n=>weeklyTasks.includes(n)):[])
 $('todo').innerHTML=`<div class="bar"><h2>游戏打卡</h2><em id="count">${daily?'':done.size+' / 7'}</em></div>
 <div class="tabs"><button data-period="week" aria-pressed="${!daily}">周常任务</button><button data-period="day" aria-pressed="${daily}">每日任务</button></div>
 ${daily?'':weeklyTasks.map((n,i)=>`<label><input type="checkbox" data-task="${i}" ${done.has(n)?'checked':''}><span>${n}</span></label>`).join('')+'<h3>每周兑换</h3>'}
 <p class="source">待添加</p><div class="source">${daily?'每日':'每周一'} UTC 00:00 重置 · 本机记录</div><button class="link" id="saveCheck">保存打卡图片 ↓</button>`
 $('todo').onchange=e=>{
  if(!e.target.hasAttribute('data-task'))return
  if(period(Date.now(),false)!==start)return updateTasks(Date.now(),true)
  const name=weeklyTasks[+e.target.dataset.task]
  if(e.target.checked)done.add(name);else done.delete(name)
  localStorage.setItem('aa.checks',JSON.stringify({start,items:[...done]}))
  $('count').textContent=done.size+' / 7'
 }
}
function randomizer(seed){
 let state=BigInt(seed)
 function pick(n){
  if(n<1)throw Error('目标配置缺失')
  if(n===1)return 0
  state=BigInt.asUintN(64,0x5851F42D4C957F2Dn*state+0x14057B7EF767814Fn)
  return Number((state>>32n)&0x3fffffffn)%n
 }
 return {choice:a=>a[pick(a.length)],shuffle(a){
  for(let i=a.length-1;i>0;i--){const j=pick(i+1);[a[i],a[j]]=[a[j],a[i]]}
  return a
 }}
}
function tents(seed){
 const rng=randomizer(seed)
 return atlas.earth.locations.locations.map(loc=>{
  const enabled=rng.shuffle(loc.Jobs.map((_,i)=>i<loc.NumJobsToShow))
  return loc.Jobs.filter((_,i)=>enabled[i]).map(id=>atlas.earth.tasks.jobs[id])
 })
}
function challenges(region,seed){
 const rng=randomizer(seed),manifest=atlas.manifests[region],nodes=rng.shuffle([...manifest.ChallengeMissionNodes])
 const hex=region==='hex',agents=hex?Object.values(atlas.allies):[]
 const excluded={SolNode856:'Arthur',SolNode852:'Lettie',SolNode851:'Amir',SolNode850:'Eleanor',SolNode853:'Aoi',SolNode854:'Quincy'}
 if(hex){
  if(agents.length<nodes.length)for(const n of rng.shuffle(['SolNode851','SolNode852','SolNode853','SolNode854'])){
   if(agents.length>=nodes.length)break
   if(nodes.includes(n))nodes.splice(nodes.indexOf(n),1)
  }
  rng.shuffle(agents)
  nodes.forEach((n,i)=>{
   if(agents[i]?.endsWith('/'+excluded[n]+'AllyAgent')){
    const j=(i+1)%agents.length
    ;[agents[i],agents[j]]=[agents[j],agents[i]]
   }
  })
 }
 const faction=seed&1?'FC_CORPUS':'FC_GRINEER',seen=new Set()
 const family=path=>path.split('/').pop().replace(/(Easy|VeryHard|Hard|Challenge).*$/,'')
 return manifest.ChallengeMissionDifficultyTiers.map((tier,i)=>{
  const node=nodes[i]||rng.choice(hex?['SolNode852','SolNode850','SolNode854']:nodes)
  const pool=tier.challenges.filter(x=>(!x.Node||x.Node===node)&&(!x.CheckFaction||x.Faction===faction)).flatMap(x=>x.challenges)
  const fresh=pool.filter(p=>!seen.has(family(p)))
  const challenge=rng.choice(fresh.length?fresh:pool)
  seen.add(family(challenge))
  return {node,challenge,...(agents[i]?{ally:agents[i]}:{})}
 })
}
const studyTypes=['CT_LAB','CT_HEX']
const tabNames=['夜灵平野','奥布山谷','魔胎之境','霍瓦尼亚','扎里曼','熔城','解剖圣所']
// Display order is independent of the feed and cycle indices.
const tabOrder=[0,1,6,2,3,4,5]
function studyHtml(c){
 const label=(kind,id)=>{
  const key='/Lotus/Language/Conquest/'+kind+id
  let desc=(atlas.text[key+'_Desc']||'说明暂缺').replace(/<DT_[A-Z_]+>|\|(?:OPEN|CLOSE)_COLOR\|/g,'')
  if(/\|[^|]+\|/.test(desc))desc='具体数值以游戏内为准'
  return `<div class="condition"><strong>${safe(atlas.text[key]||id)}</strong><span>${safe(desc)}</span></div>`
 }
 const prefix='MissionVariant_'+(c.Type==='CT_LAB'?'Lab':'Hex')+'Conquest_'
 const missions=(c.Missions||[]).map((m,i)=>{
  const rows=new Map()
  for(const d of m.difficulties||[]){
   for(const [kind,id] of [[prefix,d.deviation],...(d.risks||[]).map(r=>['Condition_',r])]){
    if(!id)continue
    const k=kind+id
    rows.set(k,{name:(rows.has(k)?'共有':d.type==='CD_HARD'?'精英':'普通')+(kind===prefix?'偏差':'风险'),body:label(kind,id)})
   }
  }
  const name=atlas.mission_types[m.missionType]||m.missionType
  const faction=atlas.factions[m.faction]||m.faction
  return `<section class="missionCard" tabindex="0" aria-label="任务 ${i+1} · ${safe(name)}">
    <div class="missionHeading"><span>0${i+1}</span><h3>${safe(name)}</h3><span class="bountyTag stage">${safe(faction)}</span></div>
    ${[...rows.values()].map(r=>'<div class="missionRule"><span class="bountyTag '+(r.name.startsWith('精英')?'steel':r.name.endsWith('偏差')?'stage':'pay')+'">'+r.name+'</span>'+r.body+'</div>').join('')}
   </section>`
 }).join('')
 const norm=s=>s.toLowerCase().replace(/\s/g,'')
 return '<div class="missionDeck">'+missions+'</div><details open class="personalMods"><summary>个人变量</summary><div class="modsGrid">'+(c.Variables||[]).map(v=>label('PersonalMod_',Object.entries(atlas.variables).find(([k])=>norm(k)===norm(v))?.[1]||v)).join('')+'</div></details>'
}
const byLevel=(a,b)=>b.maxEnemyLevel-a.maxEnemyLevel||b.minEnemyLevel-a.minEnemyLevel
const level=j=>j.minEnemyLevel===j.maxEnemyLevel?+j.minEnemyLevel:(+j.minEnemyLevel)+'–'+(+j.maxEnemyLevel)
const hubs=[
 ['终绽休息室','虚空覆涌、作乱、生存、刺杀'],
 ['万生巢 90-BF','间谍、黑产、作乱、生存'],
 ['长者锈园','间谍、黑产、刺杀、虚空覆涌']
]
const isNarmer=j=>/narmer/i.test(j.jobType||'')||/NarmerTable/i.test(j.rewards||'')
const challengeRegions={3:'hex',4:'zariman',6:'sanctum'}
function bountyRows(m,tab,day){
 if(tab===5&&!m.Jobs?.length)return hubs.map(([title,types])=>({title,types}))
 const region=challengeRegions[tab]
 if(region){
  const rows=challenges(region,m.Seed).map((b,i)=>{
   const tier=atlas.manifests[region].ChallengeMissionDifficultyTiers[i],n=atlas.nodes[b.node],ch=atlas.challenges[b.challenge]
   const ally=atlas.ally_names[b.ally?.split('/').pop().replace('AllyAgent','')]||''
   const objective=ch.description.replaceAll('|COUNT|',ch.count).replaceAll('|ALLY|',ally).replace(/\|(?:OPEN|CLOSE)_COLOR\|/g,'').replace(/^.*赏金任务\s*\n/,'')
   return {minEnemyLevel:n.minEnemyLevel+tier.enemyLevelModifier,maxEnemyLevel:n.maxEnemyLevel+tier.enemyLevelModifier,title:[n.name,n.missionName,ally].filter((v,i,a)=>v&&a.indexOf(v)===i).join(' · '),objective,xp:tier.xpAmount,rewards:tier.rewards,challenge:true}
  }).sort(byLevel)

  return rows
 }
 return (m.Jobs||[]).filter(j=>!isNarmer(j)||tab===(day?0:1)).sort(byLevel)
}
const currency=tab=>tab===2?'母亲石印':tab===4?'虚空刺翎':'声望'
const points=j=>j.xp??j.xpAmounts?.reduce((a,b)=>a+Number(b),0)
function listRow(index,title,subtitle,meta='',objective=''){
 const info=Array.isArray(subtitle)
  ?'<span class="bountyTags">'+subtitle.map(([kind,label])=>'<span class="bountyTag '+kind+'">'+safe(label)+'</span>').join('')+'</span>'
  :subtitle?'<span class="source">'+safe(subtitle)+'</span>':''
 const goal=objective?'<span class="bountyGoal"><span class="bountyTag goal">额外目标</span><span>'+safe(objective)+'</span></span>':''
 return `<button class="activityRow" data-open="${index}"><span><strong>${safe(title)}</strong>${info}${goal}</span><span class="rowMeta">${safe(meta)}</span><span aria-hidden="true">›</span></button>`
}
function bountyHtml(m,tab,day){
 const jobs=bountyRows(m,tab,day)
 return jobs.map((j,i)=>{
  if(j.types)return listRow(i,j.title,[['stage','枢纽任务范围']])
  const tags=[]
  if(isNarmer(j))tags.push(['narmer','合一众'])
  if(j.minEnemyLevel===100&&j.maxEnemyLevel===100&&!j.challenge)tags.push(['steel','钢铁之路'])
  if(j.xpAmounts?.length)tags.push(['stage',j.xpAmounts.length+' 阶段'])
  tags.push(['pay',currency(tab)+' '+(points(j)?.toLocaleString('zh-CN')??'—')])
  return listRow(i,j.title||jobName(j).replace(/ · 合一众$/,''),tags,'Lv. '+level(j),j.objective)
 }).join('')||'<p>暂无有效赏金</p>'
}
function stageDrops(j){
 const completion=j.isVault||j.challenge
 const key=j.isVault?j.rewards?.replace('/Lotus/Types/Game/MissionDecks/','/Supplementals/'):j.rewards
 const pools=rewardTables[key]
 const order=completion?[0]:({3:[0,1,3],4:[0,1,1,3],5:[0,1,1,2,3]})[j.xpAmounts?.length]
 if(!pools||!order||order.some(n=>!pools[n]?.length))return []
 return order.map(i=>{
  const merged=new Map()
  for(const [name,count,chance] of pools[i]){
   const label=name+(count>1?' × '+count:'')
   merged.set(label,(merged.get(label)||0)+chance)
  }
  return [...merged].sort((a,b)=>b[1]-a[1])
 })
}
function poolHtml(pool){
 return pool?.length?'<div class="choices">'+pool.map(n=>'<span class="tag">'+safe(n)+'</span>').join('')+'</div>':'<p class="source">该任务的阶段池尚未收录。</p>'
}
function allPools(stages){
 return stages.map((pool,i)=>'<h4>阶段 '+(i+1)+'</h4>'+poolHtml(pool)).join('')
}
function rewardDetail(j,tab,stage){
 if(j.types)return '<h3>可接任务</h3>'+poolHtml(j.types.split('、'))+'<p>具体等级与额外目标尚未核实。</p>'
 const drops=stageDrops(j)
 const count=j.challenge||j.isVault?1:j.xpAmounts?.length||1
 const taskId=j.jobType?.split('/').pop()
 const tasks=isNarmer(j)?null:[atlas.earth.tasks.jobs,...regionalPools][tab]?.[taskId]?.stages
 const reward=drops[stage]
 const pay=j.xpAmounts?.[stage]
 const rotation=j.rewards?.match(/Table([ABC])Rewards$/)?.[1]
 let html='<p class="source">'+[tabNames[tab],'Lv. '+level(j),currency(tab)+' '+(points(j)?.toLocaleString()??'—'),rotation?'轮换 '+rotation:''].filter(Boolean).join(' · ')+'</p>'
 if(isNarmer(j))html='<span class="bountyTag narmer">合一众</span>'+html
 if(j.objective)html+='<h3>额外目标</h3><p>'+safe(j.objective)+'</p>'
 if(count>1){
  html+='<div class="tabs stages">'+Array.from({length:count},(_,i)=>`<button data-stage="${i}" aria-pressed="${i===stage}">阶段 ${i+1}</button>`).join('')+'</div>'
  if(tasks?.length===count)html+='<h3>候选任务</h3>'+poolHtml(tasks[stage])
  else if(!tasks)html+=poolHtml(null)
 }
 html+='<div class="bar"><h3>'+(count===1?'完成奖励':'阶段掉落')+'</h3><em>'+(count>1&&pay!=null?currency(tab)+' +'+Number(pay).toLocaleString():'')+'</em></div>'
 html+=reward?`<table class="loot"><thead><tr><th>物品与数量</th><th>单次概率</th></tr></thead><tbody>${reward.map(([n,p])=>`<tr><td>${safe(n)}</td><td>${(p*100).toFixed(2)}%</td></tr>`).join('')}</tbody></table>`:'<p>当前奖励表尚未收录。</p>'
 if(tasks&&tasks.length!==count)html+='<details><summary>同名任务的 '+tasks.length+' 阶段参考池</summary><p>当前赏金为 '+count+' 阶段，无法将参考池逐一对应。</p>'+allPools(tasks)+'</details>'
 if(reward)html+='<p class="source">本地掉落表 · 不含额外奖励次数'+(j.endless?' · 仅供本轮参考':'')+'</p>'
 return html
}
function ayaHtml(seed){
 return tents(seed).map((jobs,i)=>listRow(i,'帐篷 '+'ABC'[i],jobs.map(j=>['stage',j.name]),jobs.length+' 项任务')).join('')
}
function activeStudies(now){
 return studyTypes.map(type=>world.data?.Conquests?.find(c=>c.Type===type&&active(c,now)))
}
const studyNames=['深层科研','时光科研']
function studyList(studies){
 return studies.map((c,i)=>c?listRow(i,studyNames[i],c.Missions.map((m,k)=>['stage',(k+1)+' · '+(atlas.mission_types[m.missionType]||m.missionType)]),(c.Variables?.length||0)+' 项变量'):'<p>'+studyNames[i]+' · 暂无数据</p>').join('')
}
function renderActivities(groups,cycles,now){
 const {section,tab}=world
 const studies=activeStudies(now)
 const menu=$('sections'),sub=$('subtabs'),jobs=$('jobs')
 const buttons=(names,current,prop)=>(prop==='tab'?tabOrder:names.map((_,i)=>i)).map(i=>`<button data-switch="${prop}" data-index="${i}" aria-pressed="${i===current}">${names[i]}</button>`).join('')
 if(!menu.dataset.ready){
  menu.dataset.ready='1'
  menu.innerHTML=buttons(['赏金任务','每周科研','阿耶赏金'],section,'section')
  sub.innerHTML='<div class="tabs">'+buttons(tabNames,tab,'tab')+'</div><div id="expiry" class="source"></div>'
  const modal=$('activityDialog')
  const dismiss=()=>{
   world.detail=null
   jobs.dataset.key=[jobs.dataset.rotation,'','',''].join('/')
   modal.close()
   $('activityBody').replaceChildren()
  }
  modal.onkeydown=e=>{
   if(!e.target.matches('.missionCard')||!['ArrowLeft','ArrowRight'].includes(e.key))return
   e.preventDefault()
   const cards=[...modal.querySelectorAll('.missionCard')]
   cards[(cards.indexOf(e.target)+(e.key==='ArrowLeft'?-1:1)+cards.length)%cards.length].focus()
  }
  modal.oncancel=e=>{e.preventDefault();dismiss()}
  modal.onclick=e=>{
   if(e.target===modal){
    const r=modal.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss()
    return
   }
   if(e.target.closest('[data-close]'))return dismiss()
   const stage=e.target.closest('[data-stage]')
   if(!stage||!world.detail)return
   world.detail.stage=Number(stage.dataset.stage)
   renderWorld()
   $('activityBody').querySelector('[aria-pressed=true]')?.focus({preventScroll:true})
  }
  $('bounties').onclick=e=>{
   const b=e.target.closest('button')
   if(!b)return
   const d=b.dataset
   if(d.switch){world[d.switch]=Number(d.index);world.detail=null}
   else if(d.open!=null)world.detail={id:+d.open,stage:0,rotation:jobs.dataset.rotation}
   else return
   renderWorld()
  }
 }
 const entry=section===1?studies.find(Boolean):groups[section===2?0:tab]
 const rotation=[section,tab,entry?.Seed,stamp(entry?.Expiry),section===0&&tab<2?cycles[0]?.[0]:'',section===1?studies.map(c=>stamp(c?.Expiry)).join():''].join('/')
 if(world.detail?.rotation!==rotation)world.detail=null
 const detail=world.detail
 const modal=$('activityDialog')
 if(!detail&&modal.open){modal.close();$('activityBody').replaceChildren()}
 const key=[rotation,detail?.id,detail?.stage,entry?'':world.busy].join('/')
 const expiry=section===1&&detail?studies[detail.id]:entry
 $('expiry').textContent=expiry?duration(stamp(expiry.Expiry)-now)+(section===1?' 后重置':' 后轮换'):''
 if(modal.open)$('activityCategory').textContent=[['赏金任务 · '+tabNames[tab],'每周科研','阿耶赏金'][section],$('expiry').textContent].join('　')
 if(jobs.dataset.key===key&&modal.open===!!detail)return
 jobs.dataset.key=key;jobs.dataset.rotation=rotation
 sub.querySelector('.tabs').hidden=section!==0
 $('bounties').querySelectorAll('[data-switch]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.index===world[b.dataset.switch]))
 if(!entry){jobs.innerHTML=world.busy?'<p>正在同步…</p>':'<p>暂无有效数据，请刷新世界状态。</p>';return}
 try{
  const day=cycles[0]?.[0]==='白昼'
  if(!detail){
   jobs.innerHTML=section===1?studyList(studies):section===2?ayaHtml(entry.Seed):bountyHtml(entry,tab,day)
   return
  }
  const {id,stage}=detail
  let title,content
  if(section===1){
   title=studyNames[id];content=studyHtml(studies[id])
  }else if(section===2){
   title='夜灵平野 · 帐篷 '+'ABC'[id]
   content=tents(entry.Seed)[id].map((j,i)=>`<details ${i===0?'open':''}><summary>${safe(j.name)}</summary>${allPools(j.stages)}</details>`).join('')+'<p class="source">按轮换种子推算 · 展示各阶段候选任务</p>'
  }else{
   const job=bountyRows(entry,tab,day)[id]
   title=job.title||jobName(job).replace(/ · 合一众$/,'');content=rewardDetail(job,tab,stage)
  }
  $('activityCategory').textContent=[['赏金任务 · '+tabNames[tab],'每周科研','阿耶赏金'][section],$('expiry').textContent].join('　')
  $('activityTitle').textContent=title
  modal.classList.toggle('studyDialog',section===1)
  $('activityBody').innerHTML=content
  $('activityBody').scrollTop=0
  if(!modal.open)modal.showModal()
 }catch(e){
  if(modal.open)modal.close()
  world.detail=null
  jobs.innerHTML='<p>本轮任务配置不完整，暂时无法解析。</p>'
  console.error(e)
 }
}
function saveCheck(){
 updateTasks(Date.now())
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
 canvas.width=960;canvas.height=daily?530:1290
 ctx.scale(2,2)
 const palette=getComputedStyle(document.body)
 const color=k=>palette.getPropertyValue('--'+k).trim()
 function text(line,x,y,size,tone='text'){
  ctx.fillStyle=color(tone)
  ctx.font='600 '+size+'px "Microsoft Yahei",sans-serif'
  ctx.fillText(line,x,y)
 }
 ctx.fillStyle=color('surface');ctx.fillRect(0,0,480,645)
 text('AA’S WARFRAME TOOLS',32,42,14,'rose')
 text(daily?'每日任务':'周常任务',32,92,30)
 const start=period(Date.now(),daily)
 const date=n=>new Date(n*86400000).toISOString().slice(0,10)
 text(date(start)+(daily?'':'  —  '+date(start+6))+'  UTC',32,124,15,'muted')
 if(!daily){
  text($('count').textContent,366,90,23,'rose')
  document.querySelectorAll('#todo input').forEach((box,i)=>{
   const y=178+i*49
   ctx.strokeStyle=color(box.checked?'rose':'muted');ctx.lineWidth=2
   ctx.strokeRect(34,y-16,18,18)
   if(box.checked){
    ctx.beginPath();ctx.moveTo(37,y-8);ctx.lineTo(42,y-3);ctx.lineTo(50,y-14);ctx.stroke()
   }
   text(weeklyTasks[i],70,y,19,box.checked?'rose':'text')
  })
  text('每周兑换',32,551,23)
 }
 text('待添加',32,daily?192:598,18,'muted')
 const link=document.createElement('a')
 link.download='Warframe-'+(daily?'日常':'周常')+'-'+date(start)+'.png'
 link.href=canvas.toDataURL('image/png')
 link.click()
}
