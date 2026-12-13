# Renames the bundled SolidCraft (vendor/solidcraft) to KATACHI before KAGARI builds it.
# SolidCraft's name, logo and icons are under its brand licence (LICENSE-BRAND), which a modified
# build distributed to others may not carry. This script changes the name the program shows;
# the logo and icons are not in the CLI, and KATACHI's own icon comes from assets/katachi.
#
# What changes (only files that still contain the old name are rewritten, so a second run changes
# nothing and cargo rebuilds nothing):
# - "SolidCraft" (capitalised: messages, labels, tool descriptions, exported file headers, the
#   MCP server title) becomes "KATACHI" in the Rust sources and the MCP skill documents.
#   Format identifiers are lower case ("solidcraft-dxf-profile", ".solidcraft") and stay, so
#   designs stay compatible with SolidCraft.
# - "solidcraft-cli" in the CLI's and the MCP server's texts becomes "katachi-cli"; the MCP server
#   name becomes "katachi".
# - STEP import still recognises files written by SolidCraft itself as its own.
# - The CLI's build.rs links a Windows resource (version info, icon) named by KATACHI_RES.
# Licence texts (LICENSE-*, NOTICE, THIRD-PARTY-LICENSES.txt, ATTRIBUTION.md) are never touched.
param([Parameter(Mandatory = $true)][string]$Source)
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
$changed = 0

function Update-Text([string]$path, [scriptblock]$edit) {
    $text = [IO.File]::ReadAllText($path, $utf8)
    $new = & $edit $text
    if ($new -cne $text) {
        [IO.File]::WriteAllText($path, $new, $utf8)
        $script:changed++
    }
}

# 1. The display name everywhere in the code that can reach the CLI, and the MCP skill documents.
$roots = @('crates', 'solidcore', 'apps\solidcraft-cli', 'skills') | ForEach-Object { Join-Path $Source $_ }
$files = Get-ChildItem $roots -Recurse -File -Include *.rs, *.md, *.json, *.txt |
    Where-Object { $_.Name -notmatch '^(LICENSE|NOTICE|THIRD-PARTY|ATTRIBUTION)' }
foreach ($file in $files) {
    if (-not (Select-String -LiteralPath $file.FullName -Pattern 'SolidCraft' -CaseSensitive -Quiet)) { continue }
    Update-Text $file.FullName { param($t) $t.Replace('SolidCraft', 'KATACHI') }
}

# 2. The CLI's own name in what it prints and what the MCP server tells its clients.
$cliTexts = @('crates\mcp', 'apps\solidcraft-cli\src', 'skills') | ForEach-Object { Join-Path $Source $_ }
foreach ($file in Get-ChildItem $cliTexts -Recurse -File -Include *.rs, *.md) {
    if (-not (Select-String -LiteralPath $file.FullName -Pattern 'solidcraft-cli' -CaseSensitive -Quiet)) { continue }
    Update-Text $file.FullName { param($t) $t.Replace('solidcraft-cli', 'katachi-cli') }
}
Update-Text (Join-Path $Source 'crates\mcp\src\server.rs') {
    param($t) $t.Replace('Info { name: "solidcraft",', 'Info { name: "katachi",')
}

# 3. STEP files written by SolidCraft stay "our own" on import, like KATACHI's.
Update-Text (Join-Path $Source 'crates\engine\src\cmd\file.rs') {
    param($t) $t.Replace('if import.system.trim().starts_with("KATACHI") {',
        'if import.system.trim().starts_with("KATACHI") || import.system.trim().starts_with(concat!("Solid", "Craft")) {')
}

# 4. Version info and icon: build-katachi.ps1 compiles katachi.rc and names the .res in KATACHI_RES.
Update-Text (Join-Path $Source 'apps\solidcraft-cli\build.rs') {
    param($t)
    if ($t.Contains('KATACHI_RES')) { return $t }
    $nl = if ($t.Contains("`r`n")) { "`r`n" } else { "`n" }
    $add = @(
        '    println!("cargo:rerun-if-env-changed=KATACHI_RES");',
        '    if let Ok(res) = std::env::var("KATACHI_RES") {',
        '        println!("cargo:rerun-if-changed={res}");',
        '        println!("cargo:rustc-link-arg-bin=solidcraft-cli={res}");',
        '    }') -join $nl
    $t.Replace("    build_stamp::stamp();$nl", "    build_stamp::stamp();$nl$add$nl")
}

# Every edit above must have landed (a new upstream release may move the code they look for).
$checks = @(
    @('crates\mcp\src\server.rs', 'Info { name: "katachi", title: "KATACHI"'),
    @('crates\engine\src\cmd\file.rs', 'concat!("Solid", "Craft")'),
    @('apps\solidcraft-cli\build.rs', 'KATACHI_RES'),
    @('apps\solidcraft-cli\src\lib.rs', 'println!("katachi-cli {}"')
)
foreach ($c in $checks) {
    $text = [IO.File]::ReadAllText((Join-Path $Source $c[0]), $utf8)
    if (-not $text.Contains($c[1])) { throw "rebrand did not apply to $($c[0]): update vendor/katachi/rebrand.ps1 for this SolidCraft release" }
}
"rebrand: $changed files changed"
