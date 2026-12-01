# Pull the latest repository changes, then reinstall the Windows broadcaster.
$ErrorActionPreference = "Stop"

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principalCheck = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principalCheck.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Run this updater as Administrator."
}

$repoDir = (Resolve-Path "$PSScriptRoot\..\..").Path
Write-Host "Pulling latest changes in $repoDir"
# An elevated shell is a different owner than the checkout; trust it for this call only.
& git -c "safe.directory=$($repoDir -replace '\\', '/')" -C $repoDir pull --ff-only
if ($LASTEXITCODE -ne 0) { throw "git pull failed; resolve the checkout and retry." }

Stop-ScheduledTask -TaskName "RemoteTempMonitor" -ErrorAction SilentlyContinue
& "$PSScriptRoot\install.ps1"
