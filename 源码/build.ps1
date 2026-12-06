param([string]$Go = 'go')
$ErrorActionPreference = 'Stop'
$version = (Get-Content (Join-Path $PSScriptRoot 'container/release.json') -Raw | ConvertFrom-Json).version
& (Join-Path $PSScriptRoot 'build-desktop.ps1') -Go $Go
$bin = Join-Path $PSScriptRoot "../临时文件/container-v$version/bin"
New-Item -ItemType Directory -Force $bin | Out-Null
$oldOS=$env:GOOS; $oldArch=$env:GOARCH; $oldCGO=$env:CGO_ENABLED
Push-Location $PSScriptRoot
try {
    $env:GOOS='linux'; $env:CGO_ENABLED='0'
    foreach ($arch in @('amd64','arm64')) {
        $env:GOARCH=$arch
        & $Go build -mod=vendor -trimpath -ldflags '-s -w' -o (Join-Path $bin "pdf-tool-linux-$arch") .
        if ($LASTEXITCODE) { throw "Linux $arch build failed" }
    }
} finally {
    $env:GOOS=$oldOS; $env:GOARCH=$oldArch; $env:CGO_ENABLED=$oldCGO
    Pop-Location
}
