// npm install --prefix target/wm-build --ignore-scripts ws@8.23.4 esbuild@0.25
const fs=require('fs'),path=require('path')
const root = path.resolve(__dirname, '..')
const base=path.join(root, 'target/wm-build/node_modules')
const output=path.join(root,'src','wm-worker.cjs')
const bundle=require(base+'/esbuild').buildSync({write:false,entryPoints:[path.join(root, 'worker', 'wm-worker.cjs')],outfile:output,platform:'node',bundle:true,minify:true,alias:{ws:base+'/ws/index.js'},banner:{js:'/* ws\n'+fs.readFileSync(base+'/ws/LICENSE','utf8')+'*/'}})

const generated=bundle.outputFiles[0].text
if(process.argv.includes('--check')){
 if(fs.readFileSync(output,'utf8').replace(/\r\n/g,'\n')!==generated.replace(/\r\n/g,'\n'))
  throw Error('Stale market worker. Run node scripts/make-wm-worker.cjs and review the diff.')
}else fs.writeFileSync(output,generated)
