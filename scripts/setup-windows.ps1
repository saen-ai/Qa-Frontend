# Sets up DHQA on Windows, or updates it. Safe to run again.
#   powershell -ExecutionPolicy Bypass -File setup-windows.ps1 [-Folder C:\DHQA] [-NoShortcut]
param([string]$Folder = "$env:USERPROFILE\DHQA", [switch]$NoShortcut)
$ErrorActionPreference = 'Stop'

function Update-Path {
  # Each folder once: a very long Path stops Windows from finding anything at all.
  $all = $env:Path, [Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), "$env:USERPROFILE\.local\bin"
  $env:Path = (($all -join ';').Split(';') | Where-Object { $_ } | Select-Object -Unique) -join ';'
}
function Install-Tool([string]$Command, [string]$Package) {
  if (Get-Command $Command -ErrorAction SilentlyContinue) { Write-Host "$Command is already installed."; return }
  Write-Host "Installing $Package..."
  winget install --id $Package --exact --silent --accept-package-agreements --accept-source-agreements
  Update-Path
  if (-not (Get-Command $Command -ErrorAction SilentlyContinue)) { throw "$Command was installed, but this window cannot see it yet. Close PowerShell, open it again and rerun this." }
}
# PowerShell does not stop when a normal program fails, so check each one.
function Invoke-Step([scriptblock]$Step, [string]$Problem) { & $Step; if ($LASTEXITCODE -ne 0) { throw $Problem } }
function Get-Repo([string]$Name) {
  $path = Join-Path $Folder $Name
  if (Test-Path (Join-Path $path '.git')) {
    Write-Host "Updating $Name..."
    git -C $path pull --ff-only
    if ($LASTEXITCODE -ne 0) { Write-Warning "$Name was not updated. Continuing with the copy that is already here." }
  } else {
    Write-Host "Downloading $Name..."
    Invoke-Step { git clone "https://github.com/saen-ai/$Name.git" $path } "Could not download $Name. Sign in to GitHub with an account that can open it, then try again."
  }
}

Update-Path
Install-Tool git Git.Git
Install-Tool node OpenJS.NodeJS.LTS
Install-Tool uv astral-sh.uv
$major = [int]((node --version).TrimStart('v').Split('.')[0])
if ($major -lt 22) { throw "DHQA needs Node 22 or later, and this computer has Node $major. Update it from nodejs.org, then rerun this." }

New-Item -ItemType Directory -Force $Folder | Out-Null
Get-Repo 'Qa-Frontend'
Get-Repo 'DH-Qa-Backend'

Write-Host 'Setting up the backend...'
Push-Location (Join-Path $Folder 'DH-Qa-Backend')
try { Invoke-Step { uv sync --frozen } 'The backend could not be set up.' } finally { Pop-Location }
Write-Host 'Setting up the browser...'
$app = Join-Path $Folder 'Qa-Frontend'
Push-Location $app
try {
  Invoke-Step { npm.cmd ci } 'The browser could not be set up.'
  Invoke-Step { npm.cmd run -s build } 'The browser could not be built.'
} finally { Pop-Location }

if (-not $NoShortcut) {
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'DHQA.lnk'))
  $link.TargetPath = Join-Path $app 'DHQA.cmd'
  $link.WorkingDirectory = $app
  $link.WindowStyle = 7
  $link.Save()
}
Write-Host ''
Write-Host 'DHQA is ready. Open it with the DHQA shortcut on your desktop.'
