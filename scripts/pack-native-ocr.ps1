#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$SourceZip,
    [Parameter(Mandatory=$true)][string]$OrtWheel,
    [Parameter(Mandatory=$true)][string]$StageDirectory
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# This script is an offline resource preparer, not an installer or publisher.
# It never overwrites, cleans or deletes an existing directory.
Add-Type -AssemblyName System.IO.Compression
$pins = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'native-ocr-assets.json') -Raw | ConvertFrom-Json

function AbsolutePath([string]$Path) {
    $p = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    return [IO.Path]::GetFullPath($p)
}
function HexSha256([System.IO.Stream]$Stream) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($Stream))).Replace('-','').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function FileHash([string]$Path) {
    $s = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try { return HexSha256 $s } finally { $s.Dispose() }
}
function AssertFile([string]$Path, $Record) {
    $f = Get-Item -LiteralPath $Path -Force
    if ($f.PSIsContainer -or (($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) {
        throw "Not a regular staged file: $Path"
    }
    if ($f.Length -ne [long]$Record.bytes -or (FileHash $Path) -cne $Record.sha256) {
        throw "SHA-256/size mismatch: $($Record.path)"
    }
}
function CheckPe64([string]$Path) {
    # Check MZ + PE machine and PE32+ magic. Authenticode/actual runtime
    # dependency loading still require a Windows acceptance test.
    $f = [IO.File]::OpenRead($Path)
    $r = New-Object IO.BinaryReader($f)
    try {
        if ($r.ReadUInt16() -ne 0x5a4d) { throw "Invalid PE header: $Path" }
        $f.Position = 0x3c
        $pos = $r.ReadUInt32()
        if ($pos -gt $f.Length - 26) { throw "Invalid PE offset: $Path" }
        $f.Position = $pos
        if ($r.ReadUInt32() -ne 0x4550 -or $r.ReadUInt16() -ne 0x8664) {
            throw "Not an x64 PE image: $Path"
        }
        $f.Position = [long]$pos + 24
        if ($r.ReadUInt16() -ne 0x20b) { throw "Not PE32+: $Path" }
    } finally { $r.Dispose(); $f.Dispose() }
}

$source = AbsolutePath $SourceZip
$wheelSource = AbsolutePath $OrtWheel
$dest = (AbsolutePath $StageDirectory).TrimEnd([IO.Path]::DirectorySeparatorChar,[IO.Path]::AltDirectorySeparatorChar)
$model = (AbsolutePath (Join-Path (Split-Path -Parent $PSScriptRoot) 'target/model')).TrimEnd([IO.Path]::DirectorySeparatorChar,[IO.Path]::AltDirectorySeparatorChar)
$cmp = [StringComparison]::OrdinalIgnoreCase
if ($dest.Equals($model,$cmp) -or $dest.StartsWith(($model + [IO.Path]::DirectorySeparatorChar),$cmp)) {
    throw 'Refusing to write inside target/model. Choose an independent staging directory.'
}
$parent = [IO.Directory]::GetParent($dest)
if ($null -eq $parent -or !$parent.Exists) { throw 'StageDirectory must have an existing parent directory.' }
# Refuse existing destinations and reparse-point ancestors, including
# junction aliases that could hide target/model on Windows.
if ($null -ne (Get-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue)) {
    throw 'StageDirectory already exists; nothing will be overwritten.'
}
for ($p = $parent; $null -ne $p; $p = $p.Parent) {
    if (($p.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "StageDirectory ancestor is a symbolic link or junction: $($p.FullName)"
    }
}

$seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($item in $pins.files) {
    # The reviewed manifest is the complete allowlist; reject all path
    # traversal and ambiguous Windows aliases before writing any file.
    if ($item.path -cnotmatch '^(?:models/|licenses/)?[A-Za-z0-9][A-Za-z0-9_.-]*\.[A-Za-z0-9]+$' -or !$seen.Add($item.path)) {
        throw "Invalid or duplicate manifest path: $($item.path)"
    }
    if ($item.sha256 -cnotmatch '^[a-f0-9]{64}$' -or [long]$item.bytes -le 0) {
        throw "Invalid manifest digest or size: $($item.path)"
    }
    if ($item.PSObject.Properties['localPath']) {
        if ($item.localPath -cnotmatch '^[A-Za-z0-9][A-Za-z0-9_.-]*\.[A-Za-z0-9]+$' -or $item.path -cne ('licenses/' + $item.localPath)) {
            throw 'Invalid local license path.'
        }
        AssertFile (Join-Path (Join-Path $PSScriptRoot 'native-ocr-licenses') $item.localPath) $item
    }
}
$inputFile = [IO.File]::Open($source,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
$zip = $null
$wheelFile = $null
$wheel = $null
$tmp = $null
try {
    # Hash and extract from one open handle (no separate mutable-path reopen).
    if ($inputFile.Length -ne [long]$pins.archiveBytes -or (HexSha256 $inputFile) -cne $pins.archiveSha256) {
        throw "Source ZIP is not the pinned $($pins.release) Windows x64 release (SHA-256/size mismatch)."
    }
    $wheelFile = [IO.File]::Open($wheelSource,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    if ($wheelFile.Length -ne [long]$pins.ortWheel.bytes -or (HexSha256 $wheelFile) -cne $pins.ortWheel.sha256) {
        throw 'ORT wheel is not the pinned official Windows x64 CPU 1.32.0 wheel (SHA-256/size mismatch).'
    }
    $wheelFile.Position = 0
    $wheel = [IO.Compression.ZipArchive]::new($wheelFile,[IO.Compression.ZipArchiveMode]::Read,$true)
    $inputFile.Position = 0
    $zip = [IO.Compression.ZipArchive]::new($inputFile,[IO.Compression.ZipArchiveMode]::Read,$true)
    $entries = @{}
    foreach ($item in $pins.files) {
        if ($item.PSObject.Properties['archivePath']) {
            $archive = $zip
            $entryPath = $item.archivePath
        } elseif ($item.PSObject.Properties['wheelPath']) {
            $archive = $wheel
            $entryPath = $item.wheelPath
        } else { continue }
        $matches = @($archive.Entries | Where-Object { $_.FullName -ceq $entryPath })
        if ($matches.Count -ne 1 -or $matches[0].Length -ne [long]$item.bytes) {
            throw "Missing, duplicate, or incorrect ZIP entry: $entryPath"
        }
        $entries.Add($item.path, $matches[0])
    }
    # This unique temporary directory is within the same parent as the final
    # stage. The final Directory.Move publishes only a fully validated tree.
    $tmp = Join-Path $parent.FullName ('.aa-native-ocr-stage-' + [Guid]::NewGuid().ToString('N'))
    [void](New-Item -ItemType Directory -Path $tmp)
    $native = Join-Path $tmp 'runtime/ocr-native'
    [void][IO.Directory]::CreateDirectory((Join-Path $native 'models'))
    [void][IO.Directory]::CreateDirectory((Join-Path $native 'licenses'))
    foreach ($item in $pins.files) {
        $to = Join-Path $native $item.path
        if ($item.PSObject.Properties['localPath']) {
            $read = [IO.File]::OpenRead((Join-Path (Join-Path $PSScriptRoot 'native-ocr-licenses') $item.localPath))
        } else {
            $read = $entries[$item.path].Open()
        }
        try {
            $writer = [IO.File]::Open($to,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
            try { $read.CopyTo($writer) } finally { $writer.Dispose() }
        } finally { $read.Dispose() }
        AssertFile $to $item
        if ($item.path.EndsWith('.dll',[StringComparison]::OrdinalIgnoreCase)) { CheckPe64 $to }
    }

    # Also validate the model metadata and the exact dictionary contract,
    # rather than relying only on the archive's internally declared hashes.
    $m = Get-Content -LiteralPath (Join-Path $native 'models/manifest.json') -Raw | ConvertFrom-Json
    if ($m.architecture -cne 'PP-OCRv6 tiny' -or $m.format -cne 'ONNX' -or $m.smoke_only -ne $false -or
        $m.dictionary_characters -ne 3497 -or $m.ctc_classes -ne 3499) { throw 'Incompatible OCR model manifest.' }
    foreach ($kind in 'det','rec') {
        $file = "$kind.onnx"
        $pin = @($pins.files | Where-Object { $_.path -ceq "models/$file" })[0]
        $meta = $m.models.$kind
        if ($meta.file -cne $file -or $meta.bytes -ne $pin.bytes -or $meta.sha256 -cne $pin.sha256 -or
            $meta.opset -ne 17 -or $meta.precision -cne 'FP32') { throw "Model manifest/hash mismatch: $file" }
    }
    $utf8 = [Text.UTF8Encoding]::new($false,$true)
    $keys = [IO.File]::ReadAllLines((Join-Path $native 'models/keys.txt'),$utf8)
    $unique = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    if ($keys.Length -ne 3497) { throw 'Dictionary line count mismatch.' }
    foreach ($key in $keys) {
        if ([string]::IsNullOrEmpty($key) -or !$unique.Add($key)) { throw 'Empty or duplicate dictionary entry.' }
    }

    $actual = @(Get-ChildItem -LiteralPath $native -Recurse -Force -File)
    if ($actual.Count -ne $seen.Count) { throw 'Staged OCR file count does not match the allowlist.' }
    [long]$size = 0
    foreach ($f in $actual) {
        $relative = $f.FullName.Substring($native.Length + 1).Replace('\','/')
        if (!$seen.Contains($relative)) { throw "Unexpected staged file: $relative" }
        $size += $f.Length
    }

    [IO.Directory]::Move($tmp,$dest) # never overwrite a concurrent destination
    $tmp = $null
    [pscustomobject]@{
        StageDirectory = $dest
        OcrDirectory = Join-Path $dest 'runtime/ocr-native'
        SourceRelease = $pins.release
        Runtime = $pins.onnxruntime
        Files = $actual.Count
        Bytes = $size
    }
} catch {
    if ($null -ne $tmp) {
        Write-Warning "Staging did not finish. The unique scratch directory was not promoted: $tmp"
    }
    throw
} finally {
    if ($null -ne $zip) { $zip.Dispose() }
    if ($null -ne $wheel) { $wheel.Dispose() }
    if ($null -ne $wheelFile) { $wheelFile.Dispose() }
    $inputFile.Dispose()
}
