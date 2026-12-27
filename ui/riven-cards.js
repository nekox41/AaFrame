const rivenCards=(()=>{
 // WM auctions, Polarities f9a617e9 glyph outlines in the card SVG viewBoxes.
 const poles={
  madurai:['0 0 16.267 16.491','M1.781 16.491Q2.403 14.811 3.233 13.443Q3.976 12.224 4.927 11.186Q5.722 10.313 6.759 9.44Q7.399 8.913 8.678 7.957Q10.355 6.722 11.176 6.005Q11.997 5.288 13.397 4.58Q14.97 3.806 16.267 3.575Q15.766 3.147 15.299 2.867Q14.97 2.669 14.383 2.389Q13.951 2.175 13.605 2.208Q13.207 2.224 12.732 2.545Q12.256 2.867 11.582 3.575Q11.012 4.201 9.491 5.387Q8.073 6.491 6.725 7.414Q5.29 8.386 4.909 8.468Q4.65 7.974 4.823 6.623Q4.909 5.799 5.307 3.822Q5.584 2.504 5.687 1.862Q5.878 0.774 5.929 0.016L5.376 0.445Q4.667 0.956 3.941 1.367Q2.939 1.944 2.023 2.257Q0.899 2.636 0 2.57L0.398 2.718Q0.882 2.916 1.297 3.147Q1.867 3.443 2.195 3.756Q2.628 4.135 2.679 4.481Z'],
  vazarin:['0 0 13.546 16.345','M0 1.241Q2.884 2.596 5.234 4.964Q7.454 7.234 8.993 10.205Q10.5 13.096 11.18 16.345Q12.007 14.924 12.477 13.569Q13.027 11.936 13.352 9.683Q13.546 7.691 13.238 5.258Q13.076 3.854 12.574 1.323L12.315 0.016Q12.153 0.539 10.192 0.849Q8.62 1.094 5.979 1.192Q4.099 1.274 1.863 1.257ZM7.081 4.882Q8.021 4.85 8.944 4.817Q11.002 4.768 11.974 4.817L12.055 5.339Q12.169 6.074 12.185 6.482Q12.234 7.152 12.153 7.821Q12.039 8.638 11.731 9.618L10.224 9.585Q9.771 8.687 8.944 7.462Q8.361 6.597 7.664 5.65Z'],
  naramon:['0 0 18 18','M2.105 12.275Q2.014 11.15 1.923 10.533Q1.742 9.572 1.379 8.755Q0.944 7.757 0.163 6.832L15.097 6.596Q15.478 6.36 15.696 5.834Q15.877 5.435 15.931 4.872Q15.986 4.473 15.968 4.038L15.95 3.675Q16.058 4.183 16.222 5.244Q16.385 6.306 16.512 6.814Q16.712 7.685 17.02 8.301Q17.401 9.064 18 9.608L3.302 9.644Q2.976 9.862 2.667 10.551Q2.431 11.023 2.25 11.694Z']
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
   ?'<svg viewBox="'+poles[value][0]+'" fill="currentColor" fill-rule="evenodd" stroke="none" aria-hidden="true"><path d="'+poles[value][1]+'"/></svg>'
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
