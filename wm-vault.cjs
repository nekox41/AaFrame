// Only the encrypted session is persisted. Never put session material in argv.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process')
module.exports=function vault(dir=path.join(process.env.LOCALAPPDATA,'AaWarframe')){
 const file=path.join(dir,'wm-session.bin')
 function transform(method,bytes){
  const script="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::"+method+"($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))"
  const r=spawnSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{input:bytes.toString('base64'),windowsHide:true,timeout:8000})
  if(r.status!==0||!r.stdout?.length)throw Error('WM vault unavailable')
  return Buffer.from(r.stdout.toString().trim(),'base64')
 }
 return {
  load(){
   if(!fs.existsSync(file))return null
   return JSON.parse(transform('Unprotect',fs.readFileSync(file)).toString('utf8'))
  },
  save(value){
   fs.mkdirSync(dir,{recursive:true})
   const encrypted=transform('Protect',Buffer.from(JSON.stringify(value)))
   fs.writeFileSync(file+'.tmp',encrypted)
   fs.renameSync(file+'.tmp',file)
  },
  clear(){for(const p of [file,file+'.tmp'])fs.rmSync(p,{force:true})}
 }
}
