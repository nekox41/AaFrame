# Market compatibility only; remove when all market routes are native.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$SourceZip,
 [Parameter(Mandatory=$true)][string]$RuntimeDirectory)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression
$pins=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'market-node-assets.json') | ConvertFrom-Json
function AssertPinned($path,$pin){
 if((Get-Item -LiteralPath $path).Length -ne [long]$pin.bytes -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant() -cne $pin.sha256){
  throw 'Transitional market Node file did not match the official version checksum.'
 }
}
$lic=Join-Path $PSScriptRoot 'market-node-LICENSE.txt'
AssertPinned $lic $pins.'node-LICENSE.txt'
$out=Join-Path $RuntimeDirectory 'node.exe'
$license=Join-Path $RuntimeDirectory 'node-LICENSE.txt'
if((Test-Path -LiteralPath $out) -or (Test-Path -LiteralPath $license)){
 throw 'Market stage already contains a Node runtime.'
}
$stream=[IO.File]::Open($SourceZip,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
$zip=$null
try{
 $zip=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
 $entry=@($zip.Entries | Where-Object {$_.FullName -ceq 'runtime/node.exe'})
 if($entry.Count -ne 1 -or $entry[0].Length -ne [long]$pins.'node.exe'.bytes){throw 'Missing/incorrect pinned market Node binary.'}
 $reader=$entry[0].Open()
 try{
  $writer=[IO.File]::Open($out,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try{$reader.CopyTo($writer)}finally{$writer.Dispose()}
 }finally{$reader.Dispose()}
 AssertPinned $out $pins.'node.exe'
 Copy-Item -LiteralPath $lic -Destination $license
 AssertPinned $license $pins.'node-LICENSE.txt'
}finally{if($zip){$zip.Dispose()};$stream.Dispose()}
