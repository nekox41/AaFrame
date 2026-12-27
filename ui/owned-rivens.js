// Only display explicitly supplied per-card data. Never expand category counts into guessed cards.
const ownedRivenData=(()=>{
 const trimmed=v=>typeof v==='string'?v.trim().slice(0,128):''
 const weapon=s=>/^[a-z0-9_()-]{1,100}$/.test(s)
 const attr=s=>/^[a-z0-9_]{1,80}$/.test(s)||['base_damage_/_melee_damage','fire_rate_/_attack_speed'].includes(s)
 const kinds=new Set(['rifle','pistol','shotgun','archgun','melee','zaw','kitgun'])
 function card(raw){
  if(!raw||typeof raw!=='object'||!Array.isArray(raw.attributes)||raw.attributes.length>4)return null
  const w=trimmed(raw.weapon_url_name), type=trimmed(raw.riven_type)
  const attributes=raw.attributes.map(z=>{
   const slug=trimmed(z?.url_name)
   return {url_name:attr(slug)?slug:'',name:trimmed(z?.label||z?.name),positive:typeof z?.positive==='boolean'?z.positive:null,
    roll:Number.isFinite(z?.roll)&&z.roll>=0&&z.roll<=1?z.roll:null,
    value:Number.isFinite(z?.value)?z.value:null,unit:['%','m','s','°','x'].includes(z?.unit)?z.unit:''}
  })
  if(!w&&!trimmed(raw.weapon_name)&&!trimmed(raw.name))return null
  return {weapon_url_name:weapon(w)?w:'',weapon_name:trimmed(raw.weapon_name),name:trimmed(raw.name),variant:trimmed(raw.variant),
   disposition:Number.isFinite(raw.disposition)&&raw.disposition>0&&raw.disposition<=2?raw.disposition:null,
   re_rolls:Number.isInteger(raw.re_rolls)&&raw.re_rolls>=0&&raw.re_rolls<=99999?raw.re_rolls:null,
   mastery_level:Number.isInteger(raw.mastery_level)&&raw.mastery_level>=8&&raw.mastery_level<=16?raw.mastery_level:null,
   polarity:['madurai','vazarin','naramon','zenurik','unairu','penjaga'].includes(raw.polarity)?raw.polarity:'',
   riven_type:kinds.has(type)?type:'',mod_rank:Number.isInteger(raw.mod_rank)&&raw.mod_rank>=0&&raw.mod_rank<=8?raw.mod_rank:null,attributes}
 }
 function query(c){
  if(!c?.weapon_url_name||!c.attributes.every(z=>z.url_name&&z.positive!==null))return null
  const p=c.attributes.filter(z=>z.positive).map(z=>z.url_name),n=c.attributes.filter(z=>!z.positive).map(z=>z.url_name)
  if(p.length<2||p.length>3||n.length>1||new Set([...p,...n]).size!==p.length+n.length)return null
  return {weapon_url_name:c.weapon_url_name,positive_stats:p,negative_stats:n[0]||'',sort_by:'price_asc'}
 }
 function same(q,item){
  if(!item||q.weapon_url_name!==item.weapon_url_name||!Array.isArray(item.attributes))return false
  const want=q.positive_stats.map(s=>'+'+s)
  if(q.negative_stats)want.push('-'+q.negative_stats)
  const have=item.attributes.map(a=>a&&typeof a.positive==='boolean'?(a.positive?'+':'-')+a.url_name:'')
  return have.length===want.length&&want.every(s=>have.includes(s))
 }
 function grades(c,grader,type){
  if(!query(c)||!kinds.has(type)||c.mod_rank===null||c.disposition===null||!c.variant)return []
  const g=grader.grade({...c,attributes:c.attributes.map(z=>({...z,value:z.value??NaN}))},type,c.disposition)
  return g.details.map((x,i)=>Number.isFinite(x.diff)&&!x.estimate?{letter:grader.letter(x.diff),hint:grader.hint(g,i)}:null)
 }
 return {card,query,same,grades}
})()
if(typeof module!=='undefined')module.exports=ownedRivenData
