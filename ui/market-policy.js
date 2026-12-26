const MarketPolicy=(()=>{
 const HOUR=3600000
 const DAY=24*HOUR
 const MIN_HOURLY_VOLUME=5
 const VOLATILITY_MIN_DELTA=3
 const VOLATILITY_MIN_RATIO=0.15
 const MIN_ESTIMATE_TTL=6*HOUR
 const DUCATS_INTERVAL=6*HOUR
 const RELICS_RETRY_DELAY=6*HOUR
 const ORDER_BOOK_TTL=25000
 const HISTORY_TTL=DAY
 const RIVEN_SEARCH_TTL=20000
 const RIVEN_CATALOG_TTL=7*DAY
 const MAX_RETENTION_DAYS=30

 const TTL_MS={
  newPrime:6*HOUR,
  frequentPrime:12*HOUR,
  primePart:24*HOUR,
  dormantPrime:72*HOUR,
  primeSet:24*HOUR,
  requiemMod:24*HOUR,
  commonMod:72*HOUR,
  popularMod:24*HOUR,
  commonArcane:72*HOUR,
  popularArcane:24*HOUR,
  relic:72*HOUR,
  specialWeapon:48*HOUR,
  ayatan:7*DAY,
  coldItem:7*DAY,
  untradeable:Infinity
 }

 function isVolatile(prevPrice,nextPrice){
  const a=Number(prevPrice),b=Number(nextPrice)
  if(!Number.isFinite(a)||!Number.isFinite(b)||a<=0||b<=0)return false
  const delta=Math.abs(b-a)
  const ratio=delta/Math.max(a,b)
  return delta>=VOLATILITY_MIN_DELTA&&ratio>=VOLATILITY_MIN_RATIO
 }

 function heatTtl(heat){
  if(!heat)return null
  if(heat.seenRounds24h>=10)return 12*HOUR
  if(heat.seenRounds24h>=5)return 18*HOUR
  if(heat.seenRounds7d>=5)return 24*HOUR
  if(heat.seenRounds7d>=1)return 48*HOUR
  if(heat.seenRounds30d>0)return 72*HOUR
  return 7*DAY
 }

 function baseTtl(meta){
  if(!meta)return TTL_MS.primePart
  if(meta.untradeable)return TTL_MS.untradeable
  const category=String(meta.category||meta.name||'').toLowerCase()
  if(/forma|福马/.test(category))return TTL_MS.untradeable
  if(/ayatan|sculpture|amber star|cyan star|雕像|星星/.test(category))return TTL_MS.ayatan
  if(/\brelic\b|遗物/.test(category))return TTL_MS.relic
  if(/\brequiem\b|安魂/.test(category)||/^(lohk|xata|jahu|vome|ris|fass|netra|khra)$/i.test(category.trim()))return TTL_MS.requiemMod
  if(/prime\s+set\b|一套/.test(category))return TTL_MS.primeSet
  if(/\barcane\b|赋能/.test(category))return meta.popular?TTL_MS.popularArcane:TTL_MS.commonArcane
  if(/\bmod\b/.test(category))return meta.popular?TTL_MS.popularMod:TTL_MS.commonMod
  if(/wraith|vandal|prisma|tenet|kuva|亡魂|破坏者|棱晶/.test(category))return TTL_MS.specialWeapon
  if(/\bprime\b/.test(category))return TTL_MS.primePart
  return TTL_MS.coldItem
 }

 function itemTtl(meta,heat=null,volatile=false){
  if(meta?.untradeable)return TTL_MS.untradeable
  let ttl=baseTtl(meta)
  if(ttl===Infinity)return Infinity
  const h=heatTtl(heat)
  if(h!==null){
   if(heat.seenRounds24h>=5)ttl=Math.min(ttl,h)
   else if(heat.seenRounds30d===0&&ttl===TTL_MS.primePart)ttl=Math.max(ttl,TTL_MS.dormantPrime)
   else ttl=Math.min(ttl,h)
  }
  if(volatile)ttl=Math.max(MIN_ESTIMATE_TTL,Math.floor(ttl/2))
  return Math.max(MIN_ESTIMATE_TTL,ttl)
 }

 // Only counts real recorded rounds. Duplicate items in the same round increment seenRounds only once.
 function computePersonalHeat(rounds,now=Date.now()){
  const stats=new Map()
  if(!Array.isArray(rounds))return stats
  const day1=now-DAY,day7=now-7*DAY,day30=now-30*DAY
  for(const r of rounds){
   if(!r||!Number.isFinite(r.time)||r.time<=0)continue
   const keys=Array.isArray(r.keys)?r.keys:Array.isArray(r.names)?r.names:[]
   if(!keys.length)continue
   const uniqueInRound=new Set()
   keys.forEach((k,i)=>{
    if(typeof k!=='string'||!k.trim())return
    let s=stats.get(k)
    if(!s){
     s={seenTotal:0,seenRounds24h:0,seenRounds7d:0,seenRounds30d:0,pickedTotal:0,lastSeen:0,lastPicked:0,lastViewed:0}
     stats.set(k,s)
    }
    s.seenTotal++
    if(r.time>s.lastSeen)s.lastSeen=r.time
    if(r.pick===i){
     s.pickedTotal++
     if(r.time>s.lastPicked)s.lastPicked=r.time
    }
    if(!uniqueInRound.has(k)){
     uniqueInRound.add(k)
     if(r.time>=day30)s.seenRounds30d++
     if(r.time>=day7)s.seenRounds7d++
     if(r.time>=day1)s.seenRounds24h++
    }
   })
  }
  return stats
 }

 return {
  HOUR,DAY,
  MIN_HOURLY_VOLUME,
  VOLATILITY_MIN_DELTA,
  VOLATILITY_MIN_RATIO,
  MIN_ESTIMATE_TTL,
  DUCATS_INTERVAL,
  RELICS_RETRY_DELAY,
  ORDER_BOOK_TTL,
  HISTORY_TTL,
  RIVEN_SEARCH_TTL,
  RIVEN_CATALOG_TTL,
  MAX_RETENTION_DAYS,
  TTL_MS,
  isVolatile,
  heatTtl,
  baseTtl,
  itemTtl,
  computePersonalHeat
 }
})()
if(typeof module!=='undefined')module.exports=MarketPolicy
