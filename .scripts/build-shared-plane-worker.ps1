$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$destination = Join-Path $repoRoot 'tmp/shared-plane-native'
New-Item -ItemType Directory -Force -Path $destination | Out-Null
$vswhere = 'C:/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe'
$installation = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $installation) { throw 'Visual C++ build tools not found' }
$compiler = Get-ChildItem -LiteralPath (Join-Path $installation 'VC/Tools/MSVC') -Directory | Sort-Object Name -Descending | Select-Object -First 1
$compiler = Join-Path $compiler.FullName 'bin/Hostx64/x64/cl.exe'
$sdkRoot = 'C:/Program Files (x86)/Windows Kits/10'
$sdk = Get-ChildItem -LiteralPath (Join-Path $sdkRoot 'Include') -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'um/Windows.h') } | Sort-Object Name -Descending | Select-Object -First 1
$vcRoot = Split-Path (Split-Path (Split-Path (Split-Path $compiler -Parent) -Parent) -Parent) -Parent
$env:INCLUDE = (Join-Path $vcRoot 'include') + ';' + (Join-Path $sdk.FullName 'ucrt') + ';' + (Join-Path $sdk.FullName 'shared') + ';' + (Join-Path $sdk.FullName 'um')
$env:LIB = (Join-Path $vcRoot 'lib/x64') + ';' + (Join-Path $sdkRoot "Lib/$($sdk.Name)/ucrt/x64") + ';' + (Join-Path $sdkRoot "Lib/$($sdk.Name)/um/x64")
& $compiler /nologo /O2 /EHsc /std:c++17 /MT /W4 (Join-Path $repoRoot 'shared/volume/native/planeWorker.cpp') "/Fo$destination/planeWorker.obj" "/Fe$destination/planeWorker.exe" /link /SUBSYSTEM:CONSOLE,6.01 Psapi.lib
if ($LASTEXITCODE -ne 0) { throw 'Native worker compilation failed' }
