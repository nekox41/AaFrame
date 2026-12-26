const catalogs={
 rivenItems:['v2/riven/weapons','v1/riven/items','items'],
 rivenAttrs:['v2/riven/attributes','v1/riven/attributes','attributes']
}
function check(ok){if(!ok)throw Error('紫卡参数无效')}
const weapon=s=>typeof s==='string'&&/^[a-z0-9_()-]{1,100}$/.test(s)
const attr=s=>typeof s==='string'&&/^(?:[a-z0-9_]{1,80}|base_damage_\/_melee_damage|fire_rate_\/_attack_speed)$/.test(s)
const pol=s=>['madurai','vazarin','naramon','zenurik','unairu','penjaga'].includes(s)
const number=(n,min=1,max=900000)=>Number.isInteger(n)&&n>=min&&n<=max
const keys=(o,allowed)=>check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k)))
function query(c){
 keys(c,['weapon_url_name','positive_stats','negative_stats','polarity','sort_by','roll','min','max'])
 const {weapon_url_name:w,positive_stats:p=[],negative_stats:n='',polarity:a='',sort_by:s='price_asc'}=c
 check(weapon(w)&&Array.isArray(p)&&p.length<=3&&p.every(attr)&&new Set(p).size===p.length)
 check((n===''||attr(n)&&!p.includes(n))&&(a===''||pol(a))&&['price_asc','price_desc'].includes(s))
 const q=new URLSearchParams({type:'riven',weapon_url_name:w,sort_by:s})
 check(['','zero','rolled'].includes(c.roll??''))
 for(const k of ['min','max'])if(c[k]!==undefined){
  check(number(c[k],0))
  q.set('price_'+k,c[k])
 }
 check(!(c.min>c.max))
 if(c.roll==='zero')q.set('re_rolls_max',0)
 if(c.roll==='rolled')q.set('re_rolls_min',1)
 if(p.length)q.set('positive_stats',p.join(','))
 if(n)q.set('negative_stats',n)
 if(a)q.set('polarity',a)
 return q.toString()
}
function payload(c,create){
 keys(c,create?['item','starting_price','buyout_price']:['id','starting_price','buyout_price','visible'])
 check(number(c.starting_price)&&(c.buyout_price===null||number(c.buyout_price,c.starting_price)))
 const prices={starting_price:c.starting_price,buyout_price:c.buyout_price}
 if(!create){
  check(typeof c.visible==='boolean')
  return {...prices,visible:c.visible}
 }
 const i=c.item
 keys(i,['name','weapon_url_name','polarity','mod_rank','mastery_level','re_rolls','attributes'])
 check(weapon(i.weapon_url_name)&&typeof i.name==='string'&&/^[a-zA-Z][a-zA-Z-]{1,48}$/.test(i.name)&&pol(i.polarity))
 check(number(i.mod_rank,0,8)&&number(i.mastery_level,8,16)&&number(i.re_rolls,0,99999))
 const a=i.attributes
 check(Array.isArray(a)&&a.length>=2&&a.length<=4)
 for(const x of a){
  keys(x,['url_name','value','positive'])
  check(attr(x.url_name)&&typeof x.positive==='boolean'&&Number.isFinite(x.value)&&Math.abs(x.value)<=5000&&x.value!==0)
 }
 const pos=a.filter(x=>x.positive).length
 check(pos>=2&&pos<=3&&a.length-pos<=1&&new Set(a.map(x=>x.url_name)).size===a.length)
 return {...prices,item:{...i,type:'riven'},minimal_reputation:0,note:'',private:false}
}
function weaponType(x){
 const group=x.group
 if(['archgun','kitgun','zaw'].includes(group))return group
 const type=x.rivenType||x.riven_type
 return ['rifle','shotgun','pistol','melee','archgun','kitgun','zaw'].includes(type)?type:
  ({primary:'rifle',secondary:'pistol',melee:'melee'})[group]
}
const CATALOG_TTL_MS=7*24*3600000
const SEARCH_TTL_MS=20000
const MAX_SEARCH_CACHE=100

function cacheKey(c){
 const sorted={...c,positive_stats:[...(c.positive_stats||[])].sort()}
 return query(sorted)
}

function service(request,agent,nowFn=Date.now){
 const cache=new Map(),searchCache=new Map(),inflight=new Map(),owned=new Set()
 let account=''
 async function run({action,change:c,force},session){
  const {user,token,platform}=session
  const now=nowFn()
  let path,method='GET',body
  const catalog=Object.hasOwn(catalogs,action)&&catalogs[action]
  const auth=!catalog&&action!=='rivenSearch'
  if(auth&&(!token||!user))return {login:true,error:'请先登录 WM'}
  if(auth&&user!==account){account=user;owned.clear()}
  if(catalog){
   check(c==null)
   const hit=cache.get(action)
   if(hit&&!force&&now-hit.savedAt<CATALOG_TTL_MS)return {rows:hit.rows}
   path=catalog[0]
  }else if(action==='rivenSearch'){
   const q=query(c)
   const key=cacheKey(c)
   if(!force){
    const hit=searchCache.get(key)
    if(hit&&now<hit.expires)return {rows:hit.rows,cached:true}
    if(inflight.has(key))return inflight.get(key)
   }
   path='v1/auctions/search?'+q
   const promise=(async()=>{
    const headers={'User-Agent':agent,Platform:'pc',Language:'en',Accept:'application/json'}
    const res=await request('https://api.warframe.market/'+path,{headers,method:'GET',redirect:'error',signal:AbortSignal.timeout(12000)})
    if(!res.ok){
     const retryAfter=Number(res.headers?.get?.('retry-after'))||undefined
     return {status:res.status,retryAfter,error:'WM 紫卡请求失败（'+res.status+'）',login:res.status===401}
    }
    const doc=await res.json()
    const auctions=doc.payload?.auctions
    check(Array.isArray(auctions))
    const rows=auctions.filter(x=>x.item?.type==='riven'&&!x.closed&&x.visible!==false)
     .map(({id,owner,item,visible,starting_price,buyout_price})=>({id,item,visible,starting_price,buyout_price,owner:{ingame_name:owner?.ingame_name,status:owner?.status}}))
    if(searchCache.size>=MAX_SEARCH_CACHE){
     const oldest=searchCache.keys().next().value
     if(oldest!==undefined)searchCache.delete(oldest)
    }
    searchCache.set(key,{rows,expires:nowFn()+SEARCH_TTL_MS})
    return {rows}
   })().finally(()=>{if(inflight.get(key)===promise)inflight.delete(key)})
   inflight.set(key,promise)
   return promise
  }else if(action==='rivenMine'){
   check(c==null&&/^[\w.\-#]{1,64}$/.test(user)&&!['.','..'].includes(user))
   path='v1/profile/'+encodeURIComponent(user.toLowerCase())+'/auctions'
  }else if(action==='rivenCreate'){
   path='v1/auctions/create';method='POST';body=payload(c,true)
  }else{
   check(['rivenClose','rivenUpdate'].includes(action)&&typeof c?.id==='string'&&/^[a-f0-9]{24}$/.test(c.id)&&owned.has(c.id))
   path='v1/auctions/entry/'+c.id
   if(action==='rivenClose'){keys(c,['id']);path+='/close';method='PUT'}
   else{method='PUT';body=payload(c,false)}
  }
  const headers={'User-Agent':agent,Platform:auth?platform:'pc',Language:catalog?'zh-hans':'en',Accept:'application/json'}
  if(auth)Object.assign(headers,{Authorization:'JWT '+token,auth_type:'header'})
  if(body)headers['Content-Type']='application/json'
  const options={headers,method,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(12000)}
  const get=p=>request('https://api.warframe.market/'+p,options)
  let res=await get(path)
  if(catalog&&res.status===404){await new Promise(r=>setTimeout(r,400));res=await get(catalog[1])}
  if(!res.ok){
   const retryAfter=Number(res.headers?.get?.('retry-after'))||undefined
   return {status:res.status,retryAfter,error:'WM 紫卡请求失败（'+res.status+'）',login:res.status===401}
  }
  if(method!=='GET'){if(action==='rivenClose')owned.delete(c.id);return {ok:true}}
  const doc=await res.json()
  if(catalog){
   const data=doc.data||doc.payload?.[catalog[2]]
   check(Array.isArray(data))
   const rows=data.map(x=>({slug:x.slug||x.url_name,riven_type:action==='rivenItems'?weaponType(x):undefined,zh:x.i18n?.['zh-hans']?.name||x.item_name||x.effect,en:x.i18n?.en?.name||x.url_name})).filter(x=>(action==='rivenItems'?weapon:attr)(x.slug))
   cache.set(action,{rows,savedAt:nowFn()})
   return {rows}
  }
  const auctions=doc.payload?.auctions
  check(Array.isArray(auctions))
  const rows=auctions.filter(x=>x.item?.type==='riven'&&!x.closed&&(auth?(!x.owner?.ingame_name||x.owner.ingame_name.toLowerCase()===user.toLowerCase()):x.visible!==false))
   .map(({id,owner,item,visible,starting_price,buyout_price})=>({id,item,visible,starting_price,buyout_price,owner:{ingame_name:owner?.ingame_name,status:owner?.status}}))
  if(auth){owned.clear();for(const x of rows)owned.add(x.id)}
  return {rows}
 }
 return async(input,session)=>{try{return await run(input,session)}catch(e){return {error:e.message==='紫卡参数无效'?e.message:'紫卡数据暂不可用'}}}
}
module.exports={query,payload,service,weaponType,cacheKey}
