const {spawn}=require('node:child_process'),path=require('node:path')
const runtime=path.resolve(__dirname,'..','target/model/runtime')
const root=process.env.AA_OCR_ROOT||(require('node:fs').existsSync(path.join(runtime,'aa-ocr-server.js'))?runtime:'D:/Codes/AlecaFrame_ZH')
const image=path.resolve(process.argv[2])
const child=spawn(process.execPath,['aa-ocr-server.js','alecaframe-zh-cn-items.js','Invoke-AlecaFrame-RelicChineseOcr.ps1',path.resolve(__dirname,'..','target/ocr-test'),'Capture-AlecaFrame-WarframeScreen.ps1','.tools/python313-portable/python.exe','ocr/aa_worker.py','49872',String(process.pid)],{cwd:root,stdio:'inherit'})
setTimeout(async()=>{
 try{
 if(child.exitCode!==null)throw Error('worker exited')
 const r=await fetch('http://127.0.0.1:49872/process-reward',{method:'POST',body:JSON.stringify({path:image}),signal:AbortSignal.timeout(30000)})
 const data=await r.json()
 console.log(data.success,data.replacements,data.reason)
 if(!data.rewardReady)process.exitCode=1
 }finally{child.kill()}
},2500)

