$repoRoot = Split-Path -Parent $PSScriptRoot
$ErrorActionPreference='Stop'
$env:Path="$env:USERPROFILE\.cargo\bin;C:\Strawberry\c\bin;$env:Path"
$stage=Join-Path $env:TEMP 'aa-warframe-local-build'
$dev=Join-Path $repoRoot 'target/dev'
Push-Location $repoRoot
try {
 node scripts/make-wm-worker.cjs --check
 if($LASTEXITCODE){throw 'Market worker validation failed'}
 node --test tests/*.test.cjs
 if($LASTEXITCODE){throw 'Node tests failed'}
}finally{Pop-Location}
$drive=$null
try {
 if(Test-Path -LiteralPath "$dev/bin/cargo.exe"){
  # GNU tools need paths without apostrophes, including Cargo's dependency cache.
  if($dev.Contains("'")){
   $free=90..71 | ForEach-Object { [char]$_ + ':' } | Where-Object { $_ -notin ([IO.Directory]::GetLogicalDrives() | ForEach-Object { $_.TrimEnd('\') }) } | Select-Object -First 1
   if(!$free){throw 'No free drive for local build'}
   subst.exe $free $dev
   if($LASTEXITCODE){throw 'Failed to map local build directory'}
   $drive=$free
   $dev="$drive\."
  }
  $env:CARGO_HOME=Join-Path $dev 'cargo'
  $env:RUSTUP_HOME=Join-Path $dev 'rustup'
  $env:Path="$dev\bin;$dev\w64devkit\bin;$env:Path"
  if($drive -and (Test-Path -LiteralPath "$dev/bin/aa-link.exe")){
   $env:CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER='aa-link.exe'
  }
  $env:TEMP=Join-Path $dev 'tmp'
  $env:TMP=$env:TEMP
  New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null
  $stage=Join-Path $dev 'build'
 }
 New-Item -ItemType Directory -Force -Path $stage | Out-Null
 foreach($name in 'Cargo.toml','Cargo.lock','build.rs','tauri.conf.json','icons','src','ui','capabilities'){
  Copy-Item -LiteralPath (Join-Path $repoRoot $name) -Destination $stage -Recurse -Force
 }
 Push-Location $stage
 try {
  cargo +stable-gnu test --locked -q
  if($LASTEXITCODE){throw "Inventory tests failed"}
  cargo +stable-gnu build --locked -q
  if($LASTEXITCODE){throw "Cargo failed"}
  $out=Join-Path $repoRoot 'target/model'
  New-Item -ItemType Directory -Force -Path $out | Out-Null
  New-Item -ItemType Directory -Force -Path "$out/runtime" | Out-Null
  Copy-Item -LiteralPath "$repoRoot/src/wm-worker.cjs" -Destination "$out/runtime/wm-worker.cjs" -Force
  & "$PSScriptRoot/pack-ocr.ps1"
  Copy-Item target/debug/aa-warframe.exe,target/debug/WebView2Loader.dll $out -Force
 }finally{Pop-Location}
}finally{if($drive){subst.exe $drive /D}}
