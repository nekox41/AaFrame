// npm install --prefix target/wm-build --ignore-scripts ws@8.23.4 esbuild@0.25
const fs=require('fs'),path=require('path')
const base=path.resolve('target/wm-build/node_modules')
require(base+'/esbuild').buildSync({entryPoints:['wm-worker.cjs'],outfile:'src/wm-worker.cjs',platform:'node',bundle:true,minify:true,alias:{ws:base+'/ws/index.js'},banner:{js:'/* ws\n'+fs.readFileSync(base+'/ws/LICENSE','utf8')+'*/'}})
