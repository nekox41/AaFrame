const rivenCards=(()=>{
 const poles={
  madurai:'M2 5 9 2 8 14 20 3 23 5 4 22 5.4 7Z',
  vazarin:'M2 5 20 2 22 12 19 22 13 12 17.5 15 17 7 8 7.5 13 16Z',
  naramon:'M2 10 22 10 20 13.5 6 13.5 3 15Z'
 }
 const paths={
  rolls:'M4 10a8 8 0 0 1 14-3l2 3m0-6v6h-6M20 14a8 8 0 0 1-14 3l-2-3m0 6v-6h6',
  rank:'M3 12l9-9 9 9-9 9zM8 12l4-4 4 4-4 4z',
  level:'M5 17l7-4 7 4M5 12l7-4 7 4M5 7l7-4 7 4',
  zenurik:'M4 7h16M4 14h16M8 14v5',
  unairu:'M5 8l7-5 7 5M8 7v13M16 7v13',
  penjaga:'M4 4l8 8 8-8M12 12v9M9 4l3 3 3-3',
  unknown:'M5 12h14'
 }
 const svg=key=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[key]+'"/></svg>'
 function polarity(value){
  return Object.hasOwn(poles,value)
   ?'<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><path d="'+poles[value]+'"/></svg>'
   :svg(['zenurik','unairu','penjaga'].includes(value)?value:'unknown')
 }
 function picker(required=false){
  const options=required?Object.keys(poles):['',...Object.keys(poles)]
  return '<div class="rvPoles" role="radiogroup" aria-label="极性">'+options.map(key=>{
   const title=key?'极性 '+key:'全部极性'
   return '<label title="'+title+'"><input type="radio" name="pol" aria-label="'+title+'" value="'+key+'" '+(required?'required':key?'':'checked')+'><span>'+(key?polarity(key):'全部')+'</span></label>'
  }).join('')+'</div>'
 }
 function meta(x){
  const stat=(icon,label,value,prefix='')=>{
   const text=Number.isInteger(value)?String(value):'—'
   return '<span title="'+label+'" aria-label="'+label+' '+text+'">'+svg(icon)+prefix+text+'</span>'
  }
  const pole=Object.hasOwn(poles,x.polarity)||['zenurik','unairu','penjaga'].includes(x.polarity)?x.polarity:'unknown'
  const hint='极性 '+(pole==='unknown'?'未知':pole)
  return '<div class="rvMeta">'+stat('rolls','循环次数',x.re_rolls)+stat('rank','段位',x.mastery_level,'MR ')+stat('level','等级',x.mod_rank,'R')+
   '<span role="img" title="'+hint+'" aria-label="'+hint+'">'+polarity(pole)+'</span></div>'
 }
 function rating(g,i){
  const d=g.diffs[i]
  return Number.isFinite(d)?{letter:rvGrade.letter(d),hint:rvGrade.hint(g,i)}:null
 }
 function body(x,weapon,label,grade,units=[]){
  const rows=x.attributes.map((a,i)=>{
   const g=grade(i)
   const direction=a.positive===true?'rvPlus':a.positive===false?'rvMinus':'rvUnknown'
   const text=Number.isFinite(a.value)?(a.value>0?'+':'')+a.value+(a.unit??units[i]?.unit??''):'—'
   const badge=g?'<span class="rvGrade" data-tier="'+safe(g.letter[0])+'" title="'+safe(g.hint)+'">'+safe(g.letter)+'</span>':'<span class="rvMissing" title="评级数据不足">—</span>'
   return '<div class="'+direction+'"><span>'+safe(label(a))+'</span><b>'+safe(text)+'</b>'+badge+'</div>'
  }).join('')
  return '<h3 class="rvTitle">'+safe(weapon)+' <span>'+safe(x.name||'—')+'</span></h3>'+meta(x)+'<div class="rvStats">'+(rows||'暂无词条')+'</div>'
 }
 function offer(r){
  const equal=r.starting_price===r.buyout_price
  const price=(label,n)=>'<span>'+label+' <b>'+safe(n)+'</b><img alt="白金" src="Platinum.png"></span>'
  return '<div class="rvPrice">'+(equal||r.starting_price==null?'':price('起拍',r.starting_price))+(r.buyout_price==null?'':price('一口价',r.buyout_price))+'</div>'
 }
 return {body,rating,offer,picker}
})()
