const path = require('node:path')
const root = path.resolve(__dirname, '../..')
// warframe-public-export-plus 0.6.15, same input as planning data
const {avatars,agents}=require('../../target/package/ExportEnemies.json')
const zh=require('../../target/package/dict.zh.json'),names={}
for(const [id,x] of Object.entries(avatars))if(typeof zh[x.name]==='string')names[id]=zh[x.name]
for(const [id,x] of Object.entries(agents))if(names[x.avatarTypes?.STANDARD])names[id]=names[x.avatarTypes.STANDARD]
console.log(Object.keys(names).length,Object.values(names)[0])
require('fs').writeFileSync(path.join(root, 'ui', 'enemy-data.js'),'const enemyNames='+JSON.stringify(names)+'\n')
