# WebPulse (SNH'26) prerequisite checker. Read-only: installs and changes nothing.
# Usage:  powershell -ExecutionPolicy Bypass -File .\scripts\check-prereqs.ps1

$ErrorActionPreference = 'SilentlyContinue'
$results = New-Object System.Collections.Generic.List[object]

function Add-Result([string]$Item, [string]$Status, [string]$Detail) {
    $results.Add([pscustomobject]@{ Item = $Item; Status = $Status; Detail = $Detail })
}

function Get-CommandVersion([string]$Name, [string]$Arg = '--version') {
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue
    if (-not $cmd) { return $null }
    try { return ((& $Name $Arg) 2>$null | Select-Object -First 1).ToString().Trim() } catch { return 'unknown' }
}

# Node.js >= 20
$node = Get-CommandVersion 'node' '-v'
if ($node) {
    $major = [int](($node -replace '^v', '').Split('.')[0])
    if ($major -ge 20) { Add-Result 'Node.js >= 20' 'PASS' $node } else { Add-Result 'Node.js >= 20' 'FAIL' "$node (install the LTS from nodejs.org)" }
} else { Add-Result 'Node.js >= 20' 'FAIL' 'not found (install the LTS from nodejs.org)' }

# npm
$npm = Get-CommandVersion 'npm' '-v'
if ($npm) { Add-Result 'npm' 'PASS' $npm } else { Add-Result 'npm' 'FAIL' 'not found' }

# git + identity
$git = Get-CommandVersion 'git' '--version'
if ($git) {
    Add-Result 'git' 'PASS' $git
    $gName = git config --global user.name
    $gMail = git config --global user.email
    if ($gName -and $gMail) { Add-Result 'git identity' 'PASS' "user.name = $gName, user.email set" }
    else { Add-Result 'git identity' 'FAIL' 'run: git config --global user.name "Your Name"; git config --global user.email you@example.com' }
} else { Add-Result 'git' 'FAIL' 'not found (install from git-scm.com)' }

# Browsers
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($edge) { Add-Result 'Microsoft Edge' 'PASS' 'installed' } else { Add-Result 'Microsoft Edge' 'WARN' 'not found' }
if ($chrome) { Add-Result 'Google Chrome' 'PASS' 'installed (DevTools network throttling for the demo)' } else { Add-Result 'Google Chrome' 'WARN' 'not found; Edge DevTools works too' }

# Playwright Chromium cache
$pwDir = Join-Path $env:LOCALAPPDATA 'ms-playwright'
$pwChromium = Get-ChildItem $pwDir -Directory -Filter 'chromium*' -ErrorAction SilentlyContinue
if ($pwChromium) { Add-Result 'Playwright Chromium' 'PASS' (($pwChromium | ForEach-Object Name) -join ', ') }
else { Add-Result 'Playwright Chromium' 'WARN' 'not downloaded; run: npx playwright install chromium' }

# Optional tools
if (Get-Command gh -ErrorAction SilentlyContinue) { Add-Result 'GitHub CLI (optional)' 'PASS' (Get-CommandVersion 'gh' '--version') }
else { Add-Result 'GitHub CLI (optional)' 'INFO' 'not installed; optional (winget install GitHub.cli)' }
if (Get-Command code -ErrorAction SilentlyContinue) { Add-Result 'VS Code (optional)' 'PASS' 'installed' } else { Add-Result 'VS Code (optional)' 'INFO' 'not on PATH' }
Add-Result 'PostgreSQL / Docker' 'INFO' 'not required; local dev uses PGlite (embedded Postgres)'

# Disk space on the drive holding this script
$drive = (Get-Item $PSScriptRoot).PSDrive
$freeGB = [math]::Round($drive.Free / 1GB, 1)
if ($freeGB -ge 3) { Add-Result 'Free disk space' 'PASS' "$freeGB GB on $($drive.Name):" } else { Add-Result 'Free disk space' 'WARN' "$freeGB GB on $($drive.Name): (3 GB+ recommended)" }

# Network: npm registry and the hackathon site
foreach ($target in @(@{ Name = 'npm registry reachable'; Url = 'https://registry.npmjs.org/-/ping' }, @{ Name = 'SNH site reachable'; Url = 'https://snh.hiringspectov.com/' })) {
    try {
        $r = Invoke-WebRequest -Uri $target.Url -UseBasicParsing -TimeoutSec 10 -Method Head
        Add-Result $target.Name 'PASS' "HTTP $($r.StatusCode)"
    } catch {
        try { $r = Invoke-WebRequest -Uri $target.Url -UseBasicParsing -TimeoutSec 10; Add-Result $target.Name 'PASS' "HTTP $($r.StatusCode)" }
        catch { Add-Result $target.Name 'FAIL' $_.Exception.Message }
    }
}

# Days remaining
$today = (Get-Date).Date
$kick = [datetime]'2026-12-01'; $deadline = [datetime]'2026-12-06'
Add-Result 'Days to kick-off (1 Dec)' 'INFO' ([string][math]::Max(0, ($kick - $today).Days))
Add-Result 'Days to submission (6 Dec)' 'INFO' ([string][math]::Max(0, ($deadline - $today).Days))

$results | Format-Table -AutoSize -Wrap
$fails = @($results | Where-Object Status -eq 'FAIL').Count
$warns = @($results | Where-Object Status -eq 'WARN').Count
if ($fails -gt 0) { Write-Host "$fails required item(s) FAILED. Fix them before 1 Dec." -ForegroundColor Red; exit 1 }
elseif ($warns -gt 0) { Write-Host "All required items pass; $warns warning(s)." -ForegroundColor Yellow; exit 0 }
else { Write-Host 'All checks passed. Ready for 1 Dec.' -ForegroundColor Green; exit 0 }
