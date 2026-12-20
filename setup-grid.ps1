param([string]$Runtime)
$ocr=Join-Path $Runtime 'ocr'
Copy-Item "$PSScriptRoot/reward_grid.py" $ocr -Force
$worker=Get-Content "$ocr/worker.py" -Raw -Encoding utf8
$anchor='if request.get("mode") == "refinement-landmark":'
if(!$worker.Contains($anchor)){throw 'OCR worker dispatch changed'}
$worker.Replace($anchor,'if request.get("mode") == "reward-grid":
                from reward_grid import reward_grid
                response = reward_grid(ocr, image_path)
            elif request.get("mode") == "refinement-landmark":') | Set-Content "$ocr/aa_worker.py" -Encoding utf8
# Do not let whole-screen OCR silently drop slots after a grid was detected.
$server=Get-Content "$Runtime/alecaframe-relic-ocr-server.js" -Raw -Encoding utf8
$start=$server.IndexOf('async function recognizeRewardGrid(')
$end=$server.IndexOf('async function processScreenshot(', $start)
if($start -lt 0 -or $end -lt 0){throw 'OCR grid integration changed'}
$block=$server.Substring($start,$end-$start)
$anchor='const cards = [];'
if(!$block.Contains($anchor)){throw 'No card decoder found'}
$split=$block.IndexOf($anchor)
$block=$block.Substring(0,$split)+$block.Substring($split).Replace('return null;', 'return {success:false,incompleteGrid:true};')
$server=$server.Substring(0,$start)+$block+$server.Substring($end)
$anchor='if (gridResult?.resourceLimited) return gridResult;'
if(!$server.Contains($anchor)){throw 'No grid result check found'}
$server.Replace($anchor,'if (gridResult?.resourceLimited || gridResult?.incompleteGrid) return gridResult;') | Set-Content "$Runtime/aa-ocr-server.js" -Encoding utf8
