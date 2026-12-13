# Builds the bundled SolidCraft CLI (vendor/solidcraft, a git submodule pinned to a release)
# and places solidcraft-cli.exe beside KAGARI.exe. KAGARI finds it there first (src/cad.rs).
# The build is long the first time (the solidcore kernel); later runs skip it while the
# submodule revision is unchanged (solidcraft-cli.exe.rev). Use -Force to rebuild.
# -Jobs limits parallel rustc: with all 16 threads, the solidcore and cranelift crates together ran
# a 16 GB PC out of commit memory (os error 1455). Raise it on a PC with more memory.
param([string]$OutputDirectory = $PSScriptRoot, [switch]$Force, [int]$Jobs = 4)
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'vendor\solidcraft'
if (!(Test-Path (Join-Path $src 'Cargo.toml'))) {
    $ErrorActionPreference = 'Continue'
    git -C $PSScriptRoot submodule update --init --depth 1 vendor/solidcraft
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($code) { throw 'git submodule update failed' }
}
$rev = (git -C $src rev-parse HEAD).Trim()
if ($LASTEXITCODE -or $rev -notmatch '^[0-9a-f]{40}$') { throw 'cannot read the SolidCraft revision' }
New-Item -ItemType Directory -Force $OutputDirectory | Out-Null
$exe = Join-Path $OutputDirectory 'solidcraft-cli.exe'
$stamp = $exe + '.rev'
if (!$Force -and (Test-Path $exe) -and (Test-Path $stamp) -and ((Get-Content $stamp -Raw).Trim() -eq $rev)) {
    "solidcraft-cli is up to date ($rev)"
    return
}
# Its own target folder keeps the SolidCraft build out of KAGARI's crates (/target/ is ignored).
$target = Join-Path $PSScriptRoot 'target\solidcraft'
Push-Location $src
# Windows PowerShell 5.1 turns cargo's progress on stderr into errors under 'Stop' when the output
# is redirected; judge the build by its exit code instead.
$ErrorActionPreference = 'Continue'
try {
    # rust-toolchain.toml in the submodule selects SolidCraft's own Rust release through rustup.
    cargo build --locked --release -p solidcraft-cli --bin solidcraft-cli --target-dir $target -j $Jobs
    $code = $LASTEXITCODE
} finally { Pop-Location; $ErrorActionPreference = 'Stop' }
if ($code) { throw "cargo build failed ($code)" }
$tmp = $exe + '.tmp'
Copy-Item (Join-Path $target 'release\solidcraft-cli.exe') $tmp -Force
Move-Item $tmp $exe -Force
$licenses = Join-Path $OutputDirectory 'licenses\solidcraft'
New-Item -ItemType Directory -Force $licenses | Out-Null
foreach ($name in 'LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE-BRAND', 'NOTICE', 'THIRD-PARTY-LICENSES.txt') {
    Copy-Item (Join-Path $src $name) (Join-Path $licenses $name) -Force
}
Set-Content $stamp $rev -Encoding ascii
"solidcraft-cli built: $exe ($rev)"
