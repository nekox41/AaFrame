const fs=require('node:fs'),path=require('node:path')
const root=process.argv[2]
if(!root)throw Error('请提供 AlecaFrame 安装版本目录')
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8').replace(/^\uFEFF/,''))
const entries=new Map()
function scan(dir){
 for(const file of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){
 const p=dir+'/'+file.name
 if(file.isDirectory()){scan(p);continue}
 if(!file.name.endsWith('.js')||/alecaframe-zh-cn|\.min\.js/i.test(file.name))continue
 const source=fs.readFileSync(path.join(root,p),'utf8')
 for(const m of source.matchAll(/\b(?:plugin\.get\(\)\.(\w+)(\.addListener)?|overwolf\.([\w.]+))\s*\(/g)){
 const key=(m[3]?'宿主':m[2]?'事件':'方法')+'|'+(m[3]||m[1])
 if(!entries.has(key))entries.set(key,new Set())
 entries.get(key).add(p+':'+source.slice(0,m.index).split('\n').length)
 }
 }
}
scan('web/assets/js')
const windows=Object.entries(manifest.data.windows)
const counts=['方法','事件','宿主'].map(t=>t+' '+[...entries.keys()].filter(k=>k.startsWith(t+'|')).length)
const rows=['# AlecaFrame '+manifest.meta.version+' 兼容清单','',counts.join(' · ')+' · 窗口 '+windows.length,'','静态扫描直接调用，排除汉化补丁和压缩脚本。可能含注释，不能覆盖别名、动态绑定和远端行为。调用点相对安装目录。部分接入仅表示已有原型。','','|窗口|入口|','|---|---|',...windows.map(([key,w])=>'|'+key+'|'+w.file+'|'),'','|类型|名称|状态|调用点|','|---|---|---|---|']
const partial=new Set(['方法|SetNewRelicScreenshot','方法|GetRelicWindowData','事件|onRelicScreenshotRequest','事件|onRelicOpenRequest'])
for(const [key,sites] of [...entries].sort(([a],[b])=>a.localeCompare(b,'en'))){
 rows.push('|'+key+'|'+(partial.has(key)?'部分接入':'待核验')+'|'+[...sites].sort().join('<br>')+'|')
}
fs.writeFileSync(path.resolve(__dirname, '../..', 'docs', 'COMPATIBILITY.md'),rows.join('\n')+'\n')
console.log(rows[2])
