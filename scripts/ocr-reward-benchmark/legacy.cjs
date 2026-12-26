// Offline benchmark adapter for the published v0.2.21 server, not a production patch.
// Run inside a verified network-isolated sandbox. No TCP listener is created.
'use strict'
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const Module = require('node:module')
const start = performance.now()
const [runtime, python, wrapper, cases, runsArg] = process.argv.slice(2)
const runs = Number(runsArg)
if (!Number.isInteger(runs) || runs<1 || runs>100) throw Error('invalid repetitions')
const data = JSON.parse(fs.readFileSync(cases))
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'aa-reward-test-'))
const file = path.resolve(runtime,'aa-ocr-server.js')
const source = fs.readFileSync(file,'utf8')
const anchor = 'const server = http.createServer((request, response) => {'
if (source.indexOf(anchor)<0 || source.indexOf(anchor)!==source.lastIndexOf(anchor)) throw Error('unexpected released entrypoint')
process.env.LOCALAPPDATA=dir
process.env.AA_OCR_BASELINE_WORKER=path.resolve(runtime,'ocr/aa_worker.py')
process.env.ALECAFRAME_OCR_JOB_LEASE=''
process.env.PYTHONDONTWRITEBYTECODE='1'
const fallback = path.join(dir,'Invoke-AlecaFrame-RelicChineseOcr.ps1')
fs.copyFileSync(path.join(runtime,path.basename(fallback)),fallback)
process.argv=[process.execPath,file,path.resolve(runtime,'alecaframe-zh-cn-items.js'),fallback,path.join(dir,'diagnostics'),path.resolve(runtime,'Capture-AlecaFrame-WarframeScreen.ps1'),python,wrapper,'0']
const m = new Module(file,module)
m.filename=file
m.paths=Module._nodeModulePaths(path.dirname(file))
const rss = pid=>{
 try { const s=fs.readFileSync('/proc/'+pid+'/status','utf8'); return {rssKb:Number(/^VmRSS:\s+(\d+)/m.exec(s)[1]),peakKb:Number(/^VmHWM:\s+(\d+)/m.exec(s)[1])} } catch { return null }
}
const emit = x=>console.log(JSON.stringify(x))
async function bench(manager, processScreenshot){
 try{
   if (!await manager.ensureWorker()) throw Error('legacy model unavailable')
   emit({stage:'ready',ms:performance.now()-start,pid:process.pid,workerPid:manager.status().pid})
   for(let i=-2;i<runs;i++){
     for(const c of data){
       if(i===-2 && c!==data[0])continue
       const t=performance.now()
       let safe={}
       try{
         const r=await processScreenshot(c.png,true,1,false)
         if(!r || typeof r.success!=='boolean') safe={error:'invalid-response'}
         else if(r.resourceLimited) safe={error:'resource-limited'}
         else safe={success:r.success,rewardReady:r.rewardReady??false,replacements:r.replacements??null,quantities:r.quantities??null,incompleteGrid:r.incompleteGrid??false,missingSlots:r.missingSlots??null,cardCount:r.rewardCardCount??null,reason:r.reason=== 'RapidOcr did not recognize a complete 2-4 reward-card result.'?'no-complete-reward':undefined}
       }catch(e){safe={error:'legacy-inference-exception'}}
       emit({stage:i===-2?'first':i===-1?'warmup':'warm',iteration:i,id:c.id,ms:performance.now()-t,result:safe,parent:rss(process.pid),worker:rss(manager.status().pid),workerPid:manager.status().pid})
     }
   }
 }finally{await manager.close();fs.rmSync(dir,{recursive:true,force:true})}
}
m.bench=bench
// Execute exact released definitions before HTTP registration; the native file
// route calls processScreenshot(path, true, 1, false), as the adapter does.
m._compile(source.slice(0,source.indexOf(anchor))+'\nmodule.bench(rapidOcrManager, processScreenshot).catch(e=>{console.error(e.message);process.exitCode=1});',file)
