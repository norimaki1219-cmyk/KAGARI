# Builds the KATACHI desktop app (the CAD window): SolidCraft's desktop app (vendor/solidcraft,
# MIT OR Apache-2.0) renamed by vendor/katachi/rebrand.ps1, with SolidCraft's brand artwork (the
# interface icon masters, the app icon and the mark, LICENSE-BRAND) replaced by
# vendor/katachi/replace-art.ps1: KATACHI's own artwork from assets/katachi where it exists, a
# placeholder (a frame and the icon name's initials) where it does not yet.
# Places katachi.exe beside KAGARI.exe; KAGARI opens .sc designs with it (src/cad.rs).
# Run build-katachi.ps1 first: this build shares its build tree and reuses what the CLI compiled.
# Later runs skip the build while the submodule revision, the scripts and the artwork are
# unchanged. -Force rebuilds. Memory, -Jobs and -TargetDirectory: as in build-katachi.ps1.
param([string]$OutputDirectory = $PSScriptRoot, [switch]$Force, [int]$Jobs = 0,
    [string]$TargetDirectory = (Join-Path $PSScriptRoot 'target\katachi'))
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'vendor\solidcraft'
$rebrand = Join-Path $PSScriptRoot 'vendor\katachi\rebrand.ps1'
$replaceArt = Join-Path $PSScriptRoot 'vendor\katachi\replace-art.ps1'
$assets = Join-Path $PSScriptRoot 'assets\katachi'
if (!(Test-Path (Join-Path $src 'Cargo.toml'))) { throw 'vendor\solidcraft is missing: run build-katachi.ps1 first' }
$rev = (git -C $src rev-parse HEAD).Trim()
if ($LASTEXITCODE -or $rev -notmatch '^[0-9a-f]{40}$') { throw 'cannot read the SolidCraft revision' }
$inputs = @($rebrand, $replaceArt, $PSCommandPath) + @(if (Test-Path $assets) { Get-ChildItem $assets -Recurse -File | Sort-Object FullName | ForEach-Object FullName })
$stampText = (@($rev) + @($inputs | ForEach-Object { (Get-FileHash $_ -Algorithm SHA256).Hash })) -join ' '
$sha = [Security.Cryptography.SHA256]::Create()
$stampText = $rev + ' ' + ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($stampText))) -replace '-', '')
New-Item -ItemType Directory -Force $OutputDirectory | Out-Null
$exe = Join-Path $OutputDirectory 'katachi.exe'
$stamp = $exe + '.rev'
if (!$Force -and (Test-Path $exe) -and (Test-Path $stamp) -and ((Get-Content $stamp -Raw).Trim() -eq $stampText)) {
    "katachi (desktop) is up to date ($rev)"
    return
}

& $rebrand -Source $src
& $replaceArt -Source $src -Assets $assets

$target = $TargetDirectory
New-Item -ItemType Directory -Force $target | Out-Null
if ($Jobs -le 0) {
    $os = Get-CimInstance Win32_OperatingSystem
    $byCommit = [Math]::Floor($os.FreeVirtualMemory / 1MB / 6)
    $byPhysical = [Math]::Floor($os.FreePhysicalMemory / 1MB / 2.5)
    $Jobs = [int][Math]::Max(1, [Math]::Min([Environment]::ProcessorCount, [Math]::Min($byCommit, $byPhysical)))
}
"katachi (desktop): building with $Jobs parallel jobs at below-normal priority"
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
    $self.PriorityClass = 'BelowNormal'
    # SolidCraft's default features without usage-stats: this build has no counting, no notice and no
    # network code for usage statistics (they would go to SolidCraft's server under another name).
    cargo build --locked --release -p solidcraft --bin solidcraft --no-default-features --features 'raytrace-cpu,bundled-render-library,profile,mesh-convert,cadir,solidcore' --target-dir $target -j $Jobs
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    $ErrorActionPreference = 'Stop'
    $self.PriorityClass = $priority
    foreach ($k in $overrides.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
}
if ($code) { throw "cargo build failed ($code)" }
$tmp = $exe + '.tmp'
Copy-Item (Join-Path $target 'release\solidcraft.exe') $tmp -Force
Move-Item $tmp $exe -Force
Set-Content $stamp $stampText -Encoding ascii
"katachi (desktop) built: $exe ($rev)"
