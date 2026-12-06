param(
    [string]$Go = 'go',
    [string]$Python = 'python',
    [string]$OutputDir
)
$ErrorActionPreference = 'Stop'
$Version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'container/release.json') -Raw | ConvertFrom-Json).version
if (!$OutputDir) { $OutputDir = Join-Path $PSScriptRoot "../成果/PDF工具-Windows-x64-v$Version" }
$oldOS=$env:GOOS; $oldArch=$env:GOARCH; $oldCGO=$env:CGO_ENABLED
Push-Location $PSScriptRoot
try {
    $env:GOOS='windows'; $env:GOARCH='amd64'; $env:CGO_ENABLED='0'
    New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
    & $Go build -mod=vendor -trimpath -ldflags "-s -w -H=windowsgui -X main.desktopDefault=true" -o (Join-Path $OutputDir 'HTML转PDF.exe') .
    if ($LASTEXITCODE -ne 0) { throw 'Windows HTML build failed' }
    $exe = Join-Path $OutputDir 'HTML转PDF.exe'
    & $Python (Join-Path $PSScriptRoot 'tools/windows_version.py') $exe
    if ($LASTEXITCODE -ne 0) { throw 'Failed to set EXE version properties' }
    Write-Output $exe
} finally {
    $env:GOOS=$oldOS; $env:GOARCH=$oldArch; $env:CGO_ENABLED=$oldCGO
    Pop-Location
}
