const rvGrade=(()=>{
 // Base values in display units, rifle / shotgun / pistol / archgun / melee.
 // https://wiki.warframe.com/w/Riven_Mods and bissochan/warframe-riven-calculator (stats.ts)
 const base={},classes={rifle:0,shotgun:1,pistol:2,archgun:3,melee:4,zaw:4,kitgun:2}
 function add(keys,...values){for(const key of keys.split(' '))base[key]=values.length===1?Array(5).fill(values[0]):values}
 add('base_damage_/_melee_damage',165,164.7,219.6,99.9,164.7)
 add('critical_chance',149.99,90,149.99,99.9,180)
 add('critical_damage',119.997,90,90,80.1,90)
 add('fire_rate_/_attack_speed',60.03,90,74.7,60.03,54.9)
 add('status_chance',90,90,90,60.3,90)
 add('status_duration',99.99)
 add('heat_damage cold_damage electric_damage toxin_damage',90,90,90,119.7,90)
 add('impact_damage slash_damage',119.97,119.97,119.97,90,119.7)
 add('puncture_damage',119.997,119.997,119.997,90,119.997)
 add('damage_vs_corpus damage_vs_grineer damage_vs_infested damage_to_orokin damage_to_scaldra damage_to_techrot ammo_efficiency',45)
 add('multishot',90,119.7,119.7,60.3)
 add('magazine_capacity',49.995,49.995,49.995,60.3)
 add('reload_speed',49.995,49.995,49.995,99.9)
 add('ammo_maximum',49.95,90,90,99.9)
 add('punch_through',2.7)
 add('zoom',59.99,41.994,80.1,59.99)
 add('range',1.94)
 add('combo_duration',8.1)
 add('channeling_damage',24.5)
 add('channeling_efficiency',73.44)
 add('critical_chance_on_slide_attack',120)
 add('chance_to_gain_extra_combo_count',58.77)
 add('chance_to_gain_combo_count',104.85)
 add('parry_angle',81)
 add('weak_point_damage',225)
 add('weak_point_critical_chance',247.5)
 add('finisher_damage melee_damage_on_heavy_attack heavy_attack_wind_up_speed slam_attack_damage',119.7)
 add('projectile_speed recoil blast corrosive gas magnetic radiation viral status_damage magazine_reloaded_s_when_holstered',90)
 const multipliers={'20':[.99],'21':[1.2375,-.495],'30':[.75],'31':[.9375,-.75]}
 function letter(d){
  if(!Number.isFinite(d))return '?'
  const thresholds=[9.5,7.5,5.5,3.5,1.5,-1.5,-3.5,-5.5,-7.5,-9.5,-Infinity]
  return ['S','A+','A','A-','B+','B','B-','C+','C','C-','F'][thresholds.findIndex(t=>d+1e-9>=t)]
 }
 // Market panels use the historical reference factor; owned cards pass their actual variant.
 function grade(item,type=item.riven_type,disposition=1.2){
  const attrs=item.attributes,rank=item.mod_rank??8
  const pos=attrs.filter(a=>a.positive).length,combo=multipliers[String(pos)+(attrs.length-pos)]
  const factor=Number.isInteger(rank)&&rank>=0&&rank<=8?9/(rank+1):NaN
  const details=attrs.map(a=>{
   const expected=base[a.url_name]?.[classes[type]]*disposition*combo?.[a.positive?0:1]
   const deviation=value=>(Math.abs(value/expected)-1)*100
   const normalized=a.value*factor
   const estimate=rank<8&&Math.abs(deviation(normalized))>11.5+1e-9&&Math.abs(deviation(a.value))<=10.5+1e-9
   const max=estimate?a.value:normalized
   const d=deviation(max)*(a.positive?1:-1)*(a.url_name==='recoil'?-1:1)
   const unit=({range:' m',punch_through:' m',combo_duration:' s',channeling_damage:'',parry_angle:'°'})[a.url_name]??'%'
   return {max,estimate,unit,diff:Math.abs(d)<=11.5+1e-9?d:null}
  })
  const diffs=details.map(x=>x.diff),valid=diffs.filter(Number.isFinite)
  const average=valid.reduce((a,b)=>a+b,0)/valid.length
  return {rank,disposition,details,diffs,average,overall:letter(average)}
 }
 function hint(g,i){
  const d=i==null?g.average:g.diffs[i],x=g.details[i]
  const parts=[Number.isFinite(d)?(d>=0?'+':'')+d.toFixed(2)+'%':'数据不足或数值超界','倾向性 '+g.disposition]
  if(g.rank<8&&x)parts.push('R'+g.rank,x.estimate?'按满级面板估算':'满级约 '+x.max.toFixed(1)+x.unit)
  if(i==null&&g.details.some(a=>a.estimate))parts.push('按满级面板估算')
  return parts.join(' · ')
 }
 function badge(g,i){
  const rank=letter(i==null?g.average:g.diffs[i])
  return '<span class="rvGrade" data-tier="'+rank[0]+'" title="'+safe(hint(g,i))+'">'+rank+'</span>'
 }
 return {grade,letter,badge,hint}
})()
if(typeof module!=='undefined')module.exports=rvGrade
