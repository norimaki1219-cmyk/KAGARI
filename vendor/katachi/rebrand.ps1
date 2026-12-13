# Renames the bundled SolidCraft (vendor/solidcraft) to KATACHI before KAGARI builds it.
# SolidCraft's name, logo and icons are under its brand licence (LICENSE-BRAND), which a modified
# build distributed to others may not carry. This script changes the name the program shows;
# the logo and icons are not in the CLI, and KATACHI's own icon comes from assets/katachi.
#
# Only text a user or an AI client can see is changed, so an upstream update recompiles as little
# as possible (every touched file rebuilds its crate):
# - Rust sources of the workspace crates the CLI links (cargo tree), outside test files: code lines
#   and, in files with JSON schemas (MCP tool descriptions come from their /// comments), /// lines.
#   Other comments are left alone.
# - The MCP skill documents (skills/), which the MCP server serves to its clients.
# What changes (only files that still contain the old name are rewritten, so a second run changes
# nothing and cargo rebuilds nothing):
# - "SolidCraft" (capitalised: messages, labels, tool descriptions, exported file headers, the
#   MCP server title) becomes "KATACHI". Format identifiers are lower case
#   ("solidcraft-dxf-profile", ".solidcraft") and stay, so designs stay compatible with SolidCraft.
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

# The name as a word of its own. Joined to letters, digits or "_" it is an identifier, a file name
# (SolidCraftDrawingSymbols.ttf) or a key written into files (SolidCraftDesignHash): those stay.
# (After a string escape, "\nSolidCraft", it is still a word.)
$nameWord = '(?:(?<![A-Za-z0-9_])|(?<=(?<!\\)\\[nrt]))SolidCraft(?![A-Za-z0-9_])'
function Edit-Names([string]$text, [bool]$cli) {
    $text = [regex]::Replace($text, $nameWord, 'KATACHI')
    if ($cli) { $text = $text.Replace('solidcraft-cli', 'katachi-cli') }
    $text
}

# Replaces in the lines a program shows: not // or //! comments; /// only when $docs.
function Edit-ShownLines([string]$text, [bool]$docs, [bool]$cli) {
    $skip = if ($docs) { '(?![ \t]*//(?!/))' } else { '(?![ \t]*//)' }
    $pattern = '(?m)^' + $skip + '.*(?:SolidCraft|solidcraft-cli).*$'
    $evaluator = [Text.RegularExpressions.MatchEvaluator] { param($m) Edit-Names $m.Value $cli }
    [regex]::Replace($text, $pattern, $evaluator)
}

# 1. The workspace crates in the CLI's build (normal dependencies, default features).
Push-Location $Source
$ErrorActionPreference = 'Continue'
try {
    # The CLI and the desktop app (the crates only the desktop app links are never built for the CLI).
    $tree = @()
    $code = 0
    foreach ($package in 'solidcraft-cli', 'solidcraft') {
        $tree += cargo tree --locked -p $package -e normal --prefix none --format '{p}' 2>$null
        if ($LASTEXITCODE) { $code = $LASTEXITCODE }
    }
} finally { Pop-Location; $ErrorActionPreference = 'Stop' }
if ($code) { throw "cargo tree failed ($code)" }
$root = (Resolve-Path $Source).Path.TrimEnd('\') + '\'
$crates = $tree | Select-String -Pattern '\(([A-Za-z]:\\[^)]*)\)' | ForEach-Object { $_.Matches[0].Groups[1].Value } |
    Where-Object { $_.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) } | Sort-Object -Unique
if (@($crates).Count -lt 2) { throw 'cargo tree listed no workspace crates' }
$cliTexts = @('crates\mcp\', 'apps\solidcraft-cli\src\') | ForEach-Object { Join-Path $Source $_ }
foreach ($crate in $crates) {
    $srcDir = Join-Path $crate 'src'
    if (!(Test-Path $srcDir)) { continue }
    foreach ($file in Get-ChildItem $srcDir -Recurse -File -Filter *.rs) {
        if ($file.FullName -match '\\(tests|benches|examples)\\' -or $file.Name -match '^tests?\.rs$|_tests\.rs$|^test_helpers\.rs$') { continue }
        $cli = @($cliTexts | Where-Object { $file.FullName.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) }).Count -gt 0
        $pattern = if ($cli) { 'SolidCraft|solidcraft-cli' } else { 'SolidCraft' }
        if (-not (Select-String -LiteralPath $file.FullName -Pattern $pattern -CaseSensitive -Quiet)) { continue }
        $docs = [bool](Select-String -LiteralPath $file.FullName -Pattern 'JsonSchema' -CaseSensitive -Quiet)
        Update-Text $file.FullName { param($t) Edit-ShownLines $t $docs $cli }
    }
}

# The desktop app's build script writes the product name into the exe's version resource.
Update-Text (Join-Path $Source 'apps\solidcraft\build.rs') { param($t) Edit-ShownLines $t $false $false }

# The message catalogs: the English text is the message id (the build checks every tr! id against
# the English catalog), so ids and translations get the same rename as the sources.
foreach ($dir in 'assets\locales', 'crates\ui-text\locales') {
    $full = Join-Path $Source $dir
    if (!(Test-Path $full)) { continue }
    foreach ($file in Get-ChildItem $full -Recurse -File -Filter *.json) {
        Update-Text $file.FullName { param($t) Edit-Names $t $false }
    }
}

# 2. The MCP skill documents, served whole to MCP clients.
foreach ($file in Get-ChildItem (Join-Path $Source 'skills') -Recurse -File -Include *.md, *.json, *.txt) {
    if (-not (Select-String -LiteralPath $file.FullName -Pattern 'SolidCraft|solidcraft-cli' -CaseSensitive -Quiet)) { continue }
    Update-Text $file.FullName { param($t) Edit-Names $t $true }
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

# 5. The desktop app never updates itself: SolidCraft's updater would replace KATACHI with a
#    SolidCraft release. A copy with a manager leaves updates to it; KAGARI is this copy's manager.
Update-Text (Join-Path $Source 'crates\ui-egui\src\update.rs') {
    param($t) $t.Replace('    managed_by(std::env::consts::OS, &env, std::env::current_exe().ok().as_deref(), kind, &read)',
        '    managed_by(std::env::consts::OS, &env, std::env::current_exe().ok().as_deref(), kind, &read).or_else(|| Some("KAGARI".to_string()))')
}

# Every edit above must have landed (a new upstream release may move the code they look for).
$checks = @(
    @('crates\mcp\src\server.rs', 'Info { name: "katachi", title: "KATACHI"'),
    @('crates\engine\src\cmd\file.rs', 'concat!("Solid", "Craft")'),
    @('apps\solidcraft-cli\build.rs', 'KATACHI_RES'),
    @('crates\ui-egui\src\update.rs', 'or_else(|| Some("KAGARI".to_string()))'),
    @('apps\solidcraft-cli\src\lib.rs', 'println!("katachi-cli {}"')
)
foreach ($c in $checks) {
    $text = [IO.File]::ReadAllText((Join-Path $Source $c[0]), $utf8)
    if (-not $text.Contains($c[1])) { throw "rebrand did not apply to $($c[0]): update vendor/katachi/rebrand.ps1 for this SolidCraft release" }
}
"rebrand: $changed files changed"
