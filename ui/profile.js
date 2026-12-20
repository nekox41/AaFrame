function profileStats(stats,gear,enemies){
 const equipment=new Map(gear.map(x=>[x.id,x]))
 const totals=new Map()
 const usage=(stats?.Weapons||[]).filter(x=>x.equipTime>0).map(x=>{
  const g=equipment.get(x.type),group=g?.group||'其他'
  totals.set(group,(totals.get(group)||0)+x.equipTime)
  return {...x,group,name:g?.name,label:g?.zh||x.type.split('/').pop()}
 })
 for(const x of usage)x.percent=100*x.equipTime/totals.get(x.group)
 usage.sort((a,b)=>b.equipTime-a.equipTime)
 const kills=(stats?.Enemies||[]).filter(x=>Number.isFinite(x.kills)).map(x=>({...x,label:enemies[x.type]||x.type.split('/').pop()})).sort((a,b)=>b.kills-a.kills)
 return {usage,kills}
}
if(typeof module!=='undefined')module.exports=profileStats
function renderProfile(doc){
 const p=doc.profile||{},fmt=n=>n==null?'—':n.toLocaleString('zh-CN')
 const {rank,rows,xp,estimated}=masteryHelper.calculate(doc,masteryData,window.rewardPrices||{})
 const level=p.PlayerLevel??rank
 const mastered=doc.mastery?.history?rows.filter(x=>x.left===0).length:null
 const currency=(...names)=>doc.items.find(x=>x.category==='misc'&&names.includes(x.name))?.count
 const wallet=[['白金',p.PremiumCredits,'Platinum.png'],['现金',p.RegularCredits],['阿耶精华',currency('SchismKey','Aya','阿耶精华')],['杜卡德金币',currency('PrimeBucks','Orokin Ducats','Ducats','杜卡德金币'),'OrokinDucats.png']]
 const {usage,kills}=profileStats(p.Stats,masteryData.gear,enemyNames)
 const groups=[...new Set(usage.map(x=>x.group))]
 $('page').innerHTML=`<div class="profile">
 <article class="pfHero"><div class="pfRank"><small>${level>30?'传奇':'段位'}</small><b>${fmt(level>30?level-30:level)}</b></div>
 <div><h2>${safe(p.displayName||'未同步游戏名称')}</h2><small>${estimated?'估算经验':'段位经验'}　${fmt(xp)} XP</small></div>
 <button class="pfProgress" data-go="3"><span>已掌握装备　<b>${fmt(mastered)} / ${rows.length}</b></span><progress max="${rows.length}" value="${mastered||0}"></progress></button>
 <button id="pfSync">管理同步</button></article>
 <div class="pfWallet">${wallet.map(([label,n,img],i)=>`<article><span>${img?'<img src="'+img+'" alt="">':icon(i===1?7:5)}${label}</span><b>${fmt(n)}</b></article>`).join('')}</div>
 <div class="pfBody"><article><div class="bar"><h2>装备使用率</h2><select id="pfGroup" aria-label="装备类别">${groups.map(g=>'<option>'+safe(g)+'</option>').join('')}</select></div><div id="pfGear"></div></article>
 <article><div class="bar"><h2>敌人击杀</h2><b>${kills.length?fmt(kills.reduce((a,x)=>a+x.kills,0)):'—'}</b></div>
 <input type="search" id="pfSearch" placeholder="搜索敌人"><div id="pfKills"></div></article></div>
 <small>${safe(stockLabel())}　·　v0.2.20</small></div>`
 $('pfSync').onclick=openStock
 $('pfGroup').hidden=!usage.length
 $('pfSearch').hidden=!kills.length
 $('pfGroup').onchange=()=>{
  $('pfGear').innerHTML=usage.filter(x=>x.group===$('pfGroup').value).map(x=>{
   const art=['frames','weapons','companions','misc'].map(c=>stockData[c+'|'+x.name]).find(Boolean)
   return `<div class="pfCard">${planner.image({img:art?.[3]})}<div><b>${safe(x.label)}</b><progress max="100" value="${x.percent}"></progress><small>击杀 ${fmt(x.kills)}　爆头 ${fmt(x.headshots)}</small></div><strong>${x.percent.toFixed(1)}%</strong></div>`
  }).join('')||'<p>本次快照未提供装备使用时间</p>'
 }
 $('pfSearch').oninput=()=>{
  const q=$('pfSearch').value.trim().toLowerCase()
  $('pfKills').innerHTML=kills.filter(x=>(x.label+x.type).toLowerCase().includes(q)).map(x=>`<div><span>${safe(x.label)}</span><b>${fmt(x.kills)}</b></div>`).join('')||'<p>'+(kills.length?'未找到敌人':'本次快照未提供敌人击杀统计')+'</p>'
 }
 $('pfGroup').onchange()
 $('pfSearch').oninput()
}
