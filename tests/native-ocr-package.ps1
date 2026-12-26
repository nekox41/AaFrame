#Requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$SourceZip,[Parameter(Mandatory=$true)][string]$OrtWheel,[Parameter(Mandatory=$true)][string]$TestParent)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$script = Join-Path $root 'scripts/pack-native-ocr.ps1'
$pin = Get-Content -LiteralPath (Join-Path $root 'scripts/native-ocr-assets.json') -Raw | ConvertFrom-Json
$TestParent = (Get-Item -LiteralPath $TestParent -Force).FullName
$test = Join-Path $TestParent ('ocr-pack-tests-' + [Guid]::NewGuid().ToString('N'))
if (!(Test-Path -LiteralPath $TestParent -PathType Container)) { throw 'TestParent must exist.' }
[void](New-Item -ItemType Directory -Path $test)

function ExpectFailure([string]$Source,[string]$Destination,[string]$Expected,[string]$Wheel=$OrtWheel) {
    $failure = $null
    try { & $script -SourceZip $Source -OrtWheel $Wheel -StageDirectory $Destination | Out-Null }
    catch { $failure = $_.Exception.Message }
    if ($null -eq $failure -or !$failure.Contains($Expected)) {
        throw "Expected rejection containing '$Expected'; got '$failure'"
    }
}
# Positive test: real published asset (not a mock).
$stage = Join-Path $test 'fresh-stage'
$r = & $script -SourceZip $SourceZip -OrtWheel $OrtWheel -StageDirectory $stage
$native = Join-Path $stage 'runtime/ocr-native'
$files = @(Get-ChildItem -LiteralPath $stage -File -Force -Recurse)
if ($r.Files -ne $pin.files.Count -or $files.Count -ne $pin.files.Count) {
    throw 'Actual staging count differs from the allowlist.'
}
foreach ($item in $pin.files) {
    $file = Join-Path $native $item.path
    if ((Get-Item -LiteralPath $file).Length -ne $item.bytes -or
        (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -cne $item.sha256) {
        throw "Bad staged bytes for $($item.path)"
    }
}
# The detector compatibility code's upstream BSD notice must accompany
# the actual native stage, byte-for-byte.
$sourceNotice = Join-Path $root 'crates/ocr-det/LICENSE-OpenCV-CALIPERS.txt'
$stagedNotice = Join-Path $native 'licenses/OpenCV-CALIPERS-BSD.txt'
if ((Get-FileHash -LiteralPath $sourceNotice -Algorithm SHA256).Hash -cne
    (Get-FileHash -LiteralPath $stagedNotice -Algorithm SHA256).Hash) {
    throw 'Detector caliper BSD notice missing or changed in native staging.'
}
if (@(Get-ChildItem -LiteralPath (Join-Path $native 'models') -File -Force).Count -ne 4) {
    throw 'The models directory must contain exactly det, rec, keys and manifest.'
}
if (@(Get-ChildItem -LiteralPath $stage -File -Recurse | Where-Object {
    $_.Name -match '^(node|python).*\.exe$|^OCR(-Service)?\.exe$|\.py$|\.js$|\.ps1$'
}).Count -ne 0) { throw 'Unexpected legacy runtime in native-only stage.' }

# Negative test: existing stage preserved byte-for-byte, no overwrite.
$keep = Join-Path $stage 'do-not-overwrite.txt'
Set-Content -LiteralPath $keep -Value 'untouched'
ExpectFailure $SourceZip $stage 'already exists'
if ((Get-Content -LiteralPath $keep -Raw).Trim() -cne 'untouched') { throw 'Existing stage was changed.' }

# Negative test: invalid archive fails before any destination is created.
$bad = Join-Path $test 'corrupt.zip'
[IO.File]::WriteAllText($bad,'not the published archive')
$badDest = Join-Path $test 'must-not-exist'
ExpectFailure $bad $badDest 'SHA-256/size mismatch'
if (Test-Path -LiteralPath $badDest) { throw 'Invalid ZIP created an output.' }
ExpectFailure $SourceZip $badDest 'ORT wheel is not the pinned' $bad
if (Test-Path -LiteralPath $badDest) { throw 'Invalid wheel created an output.' }
if (@($files | Where-Object { $_.Extension -ieq '.dll' }).Count -ne 1 -or !(Test-Path -LiteralPath (Join-Path $native 'onnxruntime.dll') -PathType Leaf)) { throw 'Expected only the official ORT DLL, no CRT DLLs.' }

# Negative test: target/model is forbidden before creation, regardless of existence.
$forbidden = Join-Path $root ('target/model/never-create-' + [Guid]::NewGuid().ToString('N'))
ExpectFailure $SourceZip $forbidden 'inside target/model'
if (Test-Path -LiteralPath $forbidden) { throw 'Protected subtree was changed.' }

# Negative test: an indirect path through a junction/symlink cannot bypass staging checks.
$realParent = Join-Path $test 'real-parent'
[void](New-Item -ItemType Directory -Path $realParent)
$link = Join-Path $test 'alias'
if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) {
    [void](New-Item -ItemType Junction -Path $link -Target $realParent)
} else {
    [void](New-Item -ItemType SymbolicLink -Path $link -Target $realParent)
}
ExpectFailure $SourceZip (Join-Path $link 'rejected') 'symbolic link or junction'
if (Test-Path -LiteralPath (Join-Path $realParent 'rejected')) { throw 'Junction alias bypassed protection.' }

Write-Output "PASS 6 checks (real assets, existing stage, invalid ZIP, invalid wheel, protected path, reparse alias)."
Write-Output "Native OCR files: $($r.Files); bytes: $($r.Bytes)."
Write-Output "Test data retained in the isolated directory: $test"
