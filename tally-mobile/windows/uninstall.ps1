. (Join-Path $PSScriptRoot 'common.ps1')
Stop-Helper
foreach ($path in $Startup, $StartMenu) { if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path } }
if (Test-Path -LiteralPath $App) { Remove-Item -LiteralPath $App -Recurse -Force }
$data = Join-Path $env:LOCALAPPDATA 'TallyMobile'
Write-Host 'Tally Mobile was removed. Tally itself was not touched.'
if (Test-Path -LiteralPath $data) { Write-Host "Its data is still in $data. Delete that folder too if you do not need it." }
