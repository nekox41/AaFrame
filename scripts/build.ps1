[CmdletBinding()]
param(
 [string]$NativeSourceZip=$env:AA_NATIVE_OCR_ZIP,
 [string]$OrtWheel=$env:AA_ORT_WHEEL,
 [string]$OutputDirectory,
 [string]$Toolchain='stable-gnu',
 [switch]$LaunchOnSuccess
)
$repoRoot = Split-Path -Parent $PSScriptRoot
$ErrorActionPreference='Stop'
$env:Path="$env:USERPROFILE\.cargo\bin;C:\Strawberry\c\bin;$env:Path"
$buildId=[Guid]::NewGuid().ToString('N')
$stage=Join-Path $env:TEMP ('aa-warframe-local-build-'+$buildId)
if(!$NativeSourceZip){throw 'Set AA_NATIVE_OCR_ZIP or pass -NativeSourceZip (verified v0.2.21 Windows ZIP).'}
if(!$OrtWheel){throw 'Set AA_ORT_WHEEL or pass -OrtWheel (pinned official CPU wheel).'}
$OrtWheel=(Get-Item -LiteralPath $OrtWheel -ErrorAction Stop).FullName
$NativeSourceZip=(Get-Item -LiteralPath $NativeSourceZip -ErrorAction Stop).FullName
$target=Join-Path $repoRoot 'target'
New-Item -ItemType Directory -Force -Path $target | Out-Null
if(!$OutputDirectory){
 $model=Join-Path $target 'model'
 $OutputDirectory=if(Test-Path -LiteralPath $model){Join-Path $target ('native-candidate-'+$buildId)}else{$model}
}
$OutputDirectory=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
if(Test-Path -LiteralPath $OutputDirectory){throw 'Build output already exists; choose a new directory (existing installation is preserved).'}
$outParent=Split-Path -Parent $OutputDirectory
if(!(Test-Path -LiteralPath $outParent -PathType Container)){throw 'Build output parent directory must exist.'}
# Prepare on the same volume and promote only a complete verified candidate.
$packageStage=Join-Path $outParent ('native-stage-'+$buildId)
$cargoToolchain='+'+$Toolchain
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
  $stage=Join-Path $dev ('build-'+$buildId)
 }
 New-Item -ItemType Directory -Force -Path $stage | Out-Null
 foreach($name in 'Cargo.toml','Cargo.lock','build.rs','tauri.conf.json','icons','src','ui','capabilities'){
  Copy-Item -LiteralPath (Join-Path $repoRoot $name) -Destination $stage -Recurse -Force
 }
 # Only source/manifests; do not duplicate cached target directories.
 foreach($crate in 'ocr-det','ocr-rec','ocr-reward','ocr-riven-refinement','ocr-runtime'){
  $from=Join-Path $repoRoot ('crates/'+$crate)
  $to=Join-Path $stage ('crates/'+$crate)
  New-Item -ItemType Directory -Path $to -Force | Out-Null
  foreach($item in 'Cargo.toml','Cargo.lock','src','tests','examples','build.rs'){
   $source=Join-Path $from $item
   if(Test-Path -LiteralPath $source){Copy-Item -LiteralPath $source -Destination $to -Recurse -Force}
  }
 }
 Push-Location $stage
 try {
  foreach($crate in 'ocr-det','ocr-rec','ocr-reward','ocr-riven-refinement','ocr-runtime'){
   & cargo $cargoToolchain test --locked --release --manifest-path "crates/$crate/Cargo.toml"
   if($LASTEXITCODE){throw "Native OCR tests failed: $crate"}
  }
  & cargo $cargoToolchain test --locked --release -q
  if($LASTEXITCODE){throw 'Application tests failed'}
  & cargo $cargoToolchain build --locked --release --target-dir target -q
  if($LASTEXITCODE){throw 'Cargo Release build failed'}

  & "$PSScriptRoot/pack-native-ocr.ps1" -SourceZip $NativeSourceZip -OrtWheel $OrtWheel -StageDirectory $packageStage | Out-Null
  $exe=Join-Path $stage 'target/release/aa-warframe.exe'
  $loader=Join-Path $stage 'target/release/WebView2Loader.dll'
  foreach($artifact in $exe,$loader){if(!(Test-Path -LiteralPath $artifact -PathType Leaf)){throw "Missing release artifact: $artifact"}}
  $previous=Join-Path $repoRoot 'target/model/aa-warframe.exe'
  if(Test-Path -LiteralPath $previous -PathType Leaf){Write-Output ("Previous aa-warframe.exe: {0} bytes" -f (Get-Item -LiteralPath $previous).Length)}
  Copy-Item -LiteralPath $exe,$loader -Destination $packageStage
  Write-Output ("Release aa-warframe.exe: {0} bytes" -f (Get-Item -LiteralPath $exe).Length)
  # Market worker is its own temporary compatibility boundary; no OCR service or Python.
  Copy-Item -LiteralPath "$repoRoot/src/wm-worker.cjs" -Destination "$packageStage/runtime/wm-worker.cjs"
  & "$PSScriptRoot/pack-market-node.ps1" -SourceZip $NativeSourceZip -RuntimeDirectory "$packageStage/runtime"
  Copy-Item -LiteralPath "$repoRoot/LICENSE" -Destination "$packageStage/LICENSE"

  [IO.Directory]::Move($packageStage,$OutputDirectory)
  Write-Output "Native candidate: $OutputDirectory"
  if($LaunchOnSuccess){Start-Process -FilePath (Join-Path $OutputDirectory 'aa-warframe.exe')}
 }finally{Pop-Location}
}finally{if($drive){subst.exe $drive /D}}
