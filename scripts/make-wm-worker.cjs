// npm install --prefix target/wm-build --ignore-scripts ws@8.23.4 esbuild@0.25
const fs=require('fs'),path=require('path')
const root = path.resolve(__dirname, '..')
const base=path.join(root, 'target/wm-build/node_modules')
require(base+'/esbuild').buildSync({entryPoints:[path.join(root, 'worker', 'wm-worker.cjs')],outfile:path.join(root, 'src', 'wm-worker.cjs'),platform:'node',bundle:true,minify:true,alias:{ws:base+'/ws/index.js'},banner:{js:'/* ws\n'+fs.readFileSync(base+'/ws/LICENSE','utf8')+'*/'}})
