# Builds KATACHI, KAGARI's bundled 3D CAD CLI: SolidCraft (vendor/solidcraft, a git submodule
# pinned to a release, MIT OR Apache-2.0) renamed by vendor/katachi/rebrand.ps1, with KATACHI's
# version info and, once assets/katachi/katachi.ico exists, its icon. Places katachi-cli.exe
# beside KAGARI.exe (KAGARI finds it there first: src/cad.rs) and the licence texts in
# licenses\katachi. The first build is long (the solidcore kernel); later runs skip it while the
# submodule revision, the rebrand script, the icon and this script are unchanged. -Force rebuilds.
#
# Memory: one rustc on the largest crates (solidcore-kernel, cadmpeg-ir) commits 6 to 7 GB. With
# all 16 threads a 16 GB PC ran out of commit memory (os error 1455), and with 4 it ran out of
# physical memory and came within 4 GB of the commit limit. So:
# - -Jobs (parallel rustc) is chosen from the free memory when the build starts (6 GB of commit
#   and 2.5 GB of physical memory each: 2 on that PC); give -Jobs N to override.
# - The build runs at below-normal priority, so the PC stays usable while it runs.
# - KAGARI's build drops SolidCraft's release debug info (a 1.2 GB .pdb, and the linker's memory
#   for it) and its thin LTO (the last link step's memory and time). A crash then reports no file
#   and line numbers, and the program may run slightly slower.
# - -TargetDirectory moves cargo's build tree (about 5 GB). Put it on an SSD when the source is on
#   a hard disk: once memory runs short Windows drops its file cache, and re-reading the tree from
#   a hard disk stalled the last link step for half an hour.
param([string]$OutputDirectory = $PSScriptRoot, [switch]$Force, [int]$Jobs = 0,
    [string]$TargetDirectory = (Join-Path $PSScriptRoot 'target\katachi'))
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'vendor\solidcraft'
$rebrand = Join-Path $PSScriptRoot 'vendor\katachi\rebrand.ps1'
$icon = Join-Path $PSScriptRoot 'assets\katachi\katachi.ico'
if (!(Test-Path (Join-Path $src 'Cargo.toml'))) {
    $ErrorActionPreference = 'Continue'
    git -C $PSScriptRoot submodule update --init --depth 1 vendor/solidcraft
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($code) { throw 'git submodule update failed' }
}
$rev = (git -C $src rev-parse HEAD).Trim()
if ($LASTEXITCODE -or $rev -notmatch '^[0-9a-f]{40}$') { throw 'cannot read the SolidCraft revision' }
$replaceArt = Join-Path $PSScriptRoot 'vendor\katachi\replace-art.ps1'
$inputs = @($rebrand, $replaceArt, $PSCommandPath) + @(if (Test-Path $icon) { $icon })
$stampText = (@($rev) + @($inputs | ForEach-Object { (Get-FileHash $_ -Algorithm SHA256).Hash })) -join ' '
New-Item -ItemType Directory -Force $OutputDirectory | Out-Null
$exe = Join-Path $OutputDirectory 'katachi-cli.exe'
$stamp = $exe + '.rev'
if (!$Force -and (Test-Path $exe) -and (Test-Path $stamp) -and ((Get-Content $stamp -Raw).Trim() -eq $stampText)) {
    "katachi-cli is up to date ($rev)"
    return
}

& $rebrand -Source $src
# SolidCraft's brand artwork (the mark the "icon" command draws; the desktop app's icons) is replaced too.
& $replaceArt -Source $src -Assets (Join-Path $PSScriptRoot 'assets\katachi')

# Windows resource: product name, version and (when present) the icon.
$target = $TargetDirectory
New-Item -ItemType Directory -Force $target | Out-Null
$cargoToml = [IO.File]::ReadAllText((Join-Path $src 'Cargo.toml'))
$m = [regex]::Match($cargoToml, '(?m)^\[workspace\.package\][^\[]*?^version\s*=\s*"(\d+)\.(\d+)\.(\d+)"')
if (!$m.Success) { throw 'cannot read the SolidCraft version' }
$ver = "$($m.Groups[1].Value).$($m.Groups[2].Value).$($m.Groups[3].Value)"
$verComma = "$($m.Groups[1].Value),$($m.Groups[2].Value),$($m.Groups[3].Value),0"
$rc = @(
    '#include <winver.h>'
    if (Test-Path $icon) { '1 ICON "' + $icon.Replace('\', '\\') + '"' }
    "VS_VERSION_INFO VERSIONINFO FILEVERSION $verComma PRODUCTVERSION $verComma"
    'BEGIN'
    ' BLOCK "StringFileInfo"'
    ' BEGIN'
    '  BLOCK "040904b0"'
    '  BEGIN'
    '   VALUE "ProductName", "KATACHI"'
    '   VALUE "FileDescription", "KATACHI 3D CAD CLI (bundled with KAGARI)"'
    "   VALUE `"FileVersion`", `"$ver`""
    "   VALUE `"ProductVersion`", `"$ver`""
    '   VALUE "OriginalFilename", "katachi-cli.exe"'
    '   VALUE "InternalName", "katachi-cli"'
    '   VALUE "LegalCopyright", "MIT OR Apache-2.0. Based on SolidCraft by the SolidCraft maintainers; see licenses\\katachi."'
    '  END'
    ' END'
    ' BLOCK "VarFileInfo"'
    ' BEGIN'
    '  VALUE "Translation", 0x409, 1200'
    ' END'
    'END'
) -join "`r`n"
$rcFile = Join-Path $target 'katachi.rc'
$resFile = Join-Path $target 'katachi.res'
[IO.File]::WriteAllText($rcFile, $rc + "`r`n", [Text.Encoding]::ASCII)
$rcExe = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\rc.exe' -ErrorAction SilentlyContinue |
    Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
if (!$rcExe) { throw 'rc.exe (Windows 10 SDK) not found' }
$sdkInclude = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\Include\*\um' -Directory |
    Sort-Object { [version]$_.Parent.Name } | Select-Object -Last 1
$shared = Join-Path $sdkInclude.Parent.FullName 'shared'
& $rcExe.FullName /nologo /i $sdkInclude.FullName /i $shared /fo $resFile $rcFile
if ($LASTEXITCODE) { throw "rc.exe failed ($LASTEXITCODE)" }
$env:KATACHI_RES = $resFile

if ($Jobs -le 0) {
    $os = Get-CimInstance Win32_OperatingSystem
    $byCommit = [Math]::Floor($os.FreeVirtualMemory / 1MB / 6)
    $byPhysical = [Math]::Floor($os.FreePhysicalMemory / 1MB / 2.5)
    $Jobs = [int][Math]::Max(1, [Math]::Min([Environment]::ProcessorCount, [Math]::Min($byCommit, $byPhysical)))
}
"katachi-cli: building with $Jobs parallel jobs at below-normal priority"
$overrides = @{ CARGO_PROFILE_RELEASE_DEBUG = 'false'; CARGO_PROFILE_RELEASE_LTO = 'false' }
$saved = @{}
foreach ($k in $overrides.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $overrides[$k]) }
$self = Get-Process -Id $PID
$priority = $self.PriorityClass
Push-Location $src
# Windows PowerShell 5.1 turns cargo's progress on stderr into errors under 'Stop' when the output
# is redirected; judge the build by its exit code instead.
$ErrorActionPreference = 'Continue'
try {
    # Child processes (cargo, rustc, the linker) inherit a below-normal priority class.
    $self.PriorityClass = 'BelowNormal'
    # rust-toolchain.toml in the submodule selects SolidCraft's own Rust release through rustup.
    cargo build --locked --release -p solidcraft-cli --bin solidcraft-cli --target-dir $target -j $Jobs
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    $ErrorActionPreference = 'Stop'
    $self.PriorityClass = $priority
    foreach ($k in $overrides.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
}
if ($code) { throw "cargo build failed ($code)" }
$tmp = $exe + '.tmp'
Copy-Item (Join-Path $target 'release\solidcraft-cli.exe') $tmp -Force
Move-Item $tmp $exe -Force
$licenses = Join-Path $OutputDirectory 'licenses\katachi'
New-Item -ItemType Directory -Force $licenses | Out-Null
foreach ($name in 'LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE-BRAND', 'NOTICE', 'THIRD-PARTY-LICENSES.txt') {
    Copy-Item (Join-Path $src $name) (Join-Path $licenses $name) -Force
}
$readme = @(
    'KATACHI is KAGARI''s bundled 3D CAD CLI. It is SolidCraft',
    '(https://github.com/tangency-labs/solidcraft, revision ' + $rev + '),',
    'renamed and built by KAGARI''s build-katachi.ps1. SolidCraft''s code is under the MIT License',
    'or the Apache License 2.0 (LICENSE-MIT, LICENSE-APACHE, NOTICE). KATACHI does not use',
    'SolidCraft''s name, logo or icons as its own (LICENSE-BRAND).'
) -join "`r`n"
[IO.File]::WriteAllText((Join-Path $licenses 'README.txt'), $readme + "`r`n", [Text.Encoding]::ASCII)
Set-Content $stamp $stampText -Encoding ascii
"katachi-cli built: $exe ($rev)"
