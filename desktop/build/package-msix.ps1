param(
    [Parameter(Mandatory)][ValidateSet('x64', 'arm64')][string]$Architecture,
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9.-]{3,50}$')][string]$IdentityName,
    [Parameter(Mandatory)][string]$Publisher,
    [Parameter(Mandatory)][string]$PublisherDisplayName,
    [Parameter(Mandatory)][ValidateRange(1, 65535)][int]$BuildNumber
)

$ErrorActionPreference = 'Stop'
$desktopDir = Split-Path -Parent $PSScriptRoot
$sdkBin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
$makeAppx = Get-ChildItem -LiteralPath $sdkBin -Directory -Filter '10.*' |
    Sort-Object { [version]$_.Name } -Descending |
    ForEach-Object { Join-Path $_.FullName 'x64\makeappx.exe' } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
if (-not $makeAppx) { throw 'Install the Windows SDK with MakeAppx.' }

$outputDir = Join-Path $desktopDir "dist\msix-$Architecture"
Push-Location $desktopDir
try {
    $builderArgs = @('electron-builder', '--win', '--dir', "--$Architecture", '--publish', 'never',
        "--config.directories.output=$outputDir", "--config.extraMetadata.version=1.2.$BuildNumber")
    & npm.cmd exec -- @builderArgs
    if ($LASTEXITCODE -ne 0) { throw "Electron packaging failed ($LASTEXITCODE)." }
} finally {
    Pop-Location
}

$unpacked = Get-ChildItem -LiteralPath $outputDir -Directory |
    Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'PhoneDesk.exe') -PathType Leaf }
if (@($unpacked).Count -ne 1) { throw "Expected one unpacked PhoneDesk application in $outputDir." }
$stage = $unpacked.FullName

[xml]$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'AppxManifest.xml') -Raw
$manifest.Package.Identity.Name = $IdentityName
$manifest.Package.Identity.Publisher = $Publisher
$manifest.Package.Identity.Version = "1.2.$BuildNumber.0"
$manifest.Package.Identity.ProcessorArchitecture = $Architecture
$manifest.Package.Properties.PublisherDisplayName = $PublisherDisplayName
$manifest.Save((Join-Path $stage 'AppxManifest.xml'))

Add-Type -AssemblyName System.Drawing
$assets = New-Item -Path (Join-Path $stage 'Assets') -ItemType Directory -Force
$icon = [System.Drawing.Image]::FromFile((Join-Path $PSScriptRoot 'icon.png'))
try {
    $sizes = @{ StoreLogo = 50; Square44x44Logo = 44; Square150x150Logo = 150 }
    foreach ($logo in $sizes.Keys) {
        $size = $sizes[$logo]
        $bitmap = [System.Drawing.Bitmap]::new($size, $size)
        try {
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.DrawImage($icon, 0, 0, $size, $size)
            } finally {
                $graphics.Dispose()
            }
            $bitmap.Save((Join-Path $assets.FullName "$logo.png"), [System.Drawing.Imaging.ImageFormat]::Png)
        } finally {
            $bitmap.Dispose()
        }
    }
} finally {
    $icon.Dispose()
}

& $makeAppx pack /o /d $stage /p (Join-Path $outputDir "PhoneDesk-$Architecture.msix")
if ($LASTEXITCODE -ne 0) { throw "MakeAppx failed ($LASTEXITCODE)." }
