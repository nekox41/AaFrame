param([string]$Source=$env:AA_OCR_ROOT)
$ErrorActionPreference='Stop'
if(!$Source){$Source='D:/Codes/AlecaFrame_ZH'}
$out=Join-Path $PSScriptRoot 'target/model/runtime'
New-Item -ItemType Directory -Force -Path "$out/.tools" | Out-Null
foreach($name in 'alecaframe-relic-ocr-server.js','alecaframe-ocr-worker-manager.js','alecaframe-zh-cn-items.js','Invoke-AlecaFrame-RelicChineseOcr.ps1','Capture-AlecaFrame-WarframeScreen.ps1','item-translations.normalized.runtime.json'){
 Copy-Item -LiteralPath (Join-Path $Source $name) -Destination $out -Force
}
foreach($name in 'ocr','.tools/python313-portable'){
 robocopy (Join-Path $Source $name) (Join-Path $out $name) /E /XJ /XD __pycache__ /NFL /NDL /NJH /NJS /NP | Out-Null
 if($LASTEXITCODE -ge 8){throw "OCR copy failed $name"}
}
Copy-Item -LiteralPath (Get-Command node.exe).Source -Destination "$out/node.exe" -Force
& "$PSScriptRoot/setup-grid.ps1" $out
