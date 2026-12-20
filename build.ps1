$ErrorActionPreference='Stop'
$env:Path="$env:USERPROFILE\.cargo\bin;C:\Strawberry\c\bin;$env:Path"
$stage=Join-Path $env:TEMP 'aa-warframe-local-build'
New-Item -ItemType Directory -Force -Path $stage | Out-Null
foreach($name in 'Cargo.toml','Cargo.lock','build.rs','tauri.conf.json','icons','src','ui','capabilities'){
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $stage -Recurse -Force
}
Push-Location $stage
try {
 cargo +stable-gnu test --locked -q
 if($LASTEXITCODE){throw "Inventory tests failed"}
 cargo +stable-gnu build --locked -q
 if($LASTEXITCODE){throw "Cargo failed"}
 $out=Join-Path $PSScriptRoot 'target/model'
 New-Item -ItemType Directory -Force -Path $out | Out-Null
 New-Item -ItemType Directory -Force -Path "$out/runtime" | Out-Null
 Copy-Item -LiteralPath "$PSScriptRoot/src/wm-worker.cjs" -Destination "$out/runtime/wm-worker.cjs" -Force
 & "$PSScriptRoot/pack-ocr.ps1"
 Copy-Item target/debug/aa-warframe.exe,target/debug/WebView2Loader.dll $out -Force
}finally{Pop-Location}








