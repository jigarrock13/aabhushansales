# Starts the helper if it is not running. With -Quiet it does not open the control page.
param([switch]$Quiet)
. (Join-Path $PSScriptRoot 'common.ps1')

if (-not (Get-Helper)) {
    $node = Find-Node
    if (-not $node) { throw 'Node.js is missing. Run Install.bat again.' }
    $script = Join-Path $App 'server\index.js'
    Start-Process -FilePath $node -ArgumentList ('"{0}"' -f $script) -WorkingDirectory $App -WindowStyle Hidden
    Start-Sleep -Seconds 3
}
if (-not $Quiet) { Start-Process 'http://localhost:8124' }
