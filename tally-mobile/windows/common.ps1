$ErrorActionPreference = 'Stop'
$App = Join-Path $env:LOCALAPPDATA 'Programs\TallyMobile'
$Startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Tally Mobile.lnk'
$StartMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Tally Mobile.lnk'

function Find-Node {
    $candidates = @()
    $found = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($found) { $candidates += $found.Source }
    $candidates += Join-Path $env:ProgramFiles 'nodejs\node.exe'
    foreach ($exe in $candidates) {
        if (-not (Test-Path -LiteralPath $exe)) { continue }
        $version = & $exe --version
        if ($version -match '^v(\d+)\.(\d+)' -and ([int]$Matches[1] -gt 20 -or ([int]$Matches[1] -eq 20 -and [int]$Matches[2] -ge 10))) { return $exe }
    }
    return $null
}

# Our own helper only: a node program started from the Tally Mobile folder.
function Get-Helper {
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains((Join-Path $App 'server\index.js')) }
}

function Stop-Helper {
    foreach ($p in @(Get-Helper)) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
}
