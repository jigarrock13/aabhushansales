. (Join-Path $PSScriptRoot 'common.ps1')
$source = Split-Path $PSScriptRoot -Parent

Write-Host 'Setting up Tally Mobile on this computer.' -ForegroundColor Cyan

# 1. Node.js, which runs the helper
$node = Find-Node
if (-not $node) {
    if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        Write-Host 'Please install Node.js (the LTS version) from https://nodejs.org and then run this again.' -ForegroundColor Yellow
        exit 1
    }
    Write-Host 'Installing Node.js. Windows may ask for permission.'
    winget upgrade --id OpenJS.NodeJS.LTS --exact --source winget --accept-package-agreements --accept-source-agreements
    winget install --id OpenJS.NodeJS.LTS --exact --source winget --accept-package-agreements --accept-source-agreements
    $node = Find-Node
    if (-not $node) { Write-Host 'Node.js was not installed. Install it from https://nodejs.org and run this again.' -ForegroundColor Yellow; exit 1 }
}
Write-Host "Node.js is ready: $node"

# 2. The program itself. Your data lives elsewhere (in AppData\Local\TallyMobile) and is not touched.
Stop-Helper
if ((Resolve-Path $source).Path -ne $App) {
    New-Item -ItemType Directory -Force -Path $App | Out-Null
    foreach ($part in 'server', 'shared', 'web', 'relay', 'windows') {
        $target = Join-Path $App $part
        if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
        Copy-Item -LiteralPath (Join-Path $source $part) -Destination $target -Recurse
    }
    Copy-Item -LiteralPath (Join-Path $source 'package.json') -Destination $App -Force
}
Get-ChildItem -LiteralPath $App -Recurse -File | Unblock-File
Write-Host "Program copied to $App"

# 3. Start with Windows, and a Start menu entry for the control page
$shell = New-Object -ComObject WScript.Shell
$start = Join-Path $App 'windows\start.ps1'
foreach ($item in @(@{ Path = $Startup; Extra = ' -Quiet' }, @{ Path = $StartMenu; Extra = '' })) {
    $link = $shell.CreateShortcut($item.Path)
    $link.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $link.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}"{1}' -f $start, $item.Extra
    $link.WorkingDirectory = $App
    $link.WindowStyle = 7
    $link.Save()
}

# 4. The private link to the iPhone, on your own free Cloudflare account
& $node (Join-Path $App 'relay\setup.js')
if ($LASTEXITCODE -ne 0) { Write-Host 'The private link is not ready yet. Run Install.bat again to finish it. Everything else is set up.' -ForegroundColor Yellow }

# 5. Is Tally listening?
try {
    $reply = Invoke-WebRequest -Uri 'http://localhost:9000' -UseBasicParsing -TimeoutSec 5
    Write-Host "Tally answered: $(($reply.Content -replace '<[^>]+>', '').Trim())" -ForegroundColor Green
} catch {
    Write-Host 'Tally did not answer on this computer. Open Tally and follow step 1 of the guide (README.md).' -ForegroundColor Yellow
}

& $start
Write-Host 'Done. The control page is opening in your browser.' -ForegroundColor Green
