# Replaces SolidCraft's brand artwork in the bundled source (vendor/solidcraft) before KAGARI builds
# the KATACHI desktop app. LICENSE-BRAND covers the logo, the app icon and the interface icon
# masters whose row in ATTRIBUTION.md names it; a program under another name may not use them
# without the maintainers' written permission. So every such file that the desktop app embeds is
# replaced here:
# - interface icon masters (crates/look/icons/design/svg/<family>/<name>.svg): KATACHI's own icon
#   from assets/katachi/icons/<family>/<name>.svg when it exists, else a placeholder drawn by this
#   script (a frame and the icon name's initials, in a stroke alphabet defined below);
# - the Windows executable icon: assets/katachi/katachi.ico, else a placeholder;
# - the mark shown on a SpaceMouse display: assets/katachi/katachi-mark.svg, else a placeholder.
# Masters under MIT OR Apache-2.0 (the other rows) are left as they are.
# -List writes the table of masters to replace (for the artwork request) and changes nothing.
param([Parameter(Mandatory = $true)][string]$Source, [string]$Assets = '', [string]$List = '')
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
$svgRoot = Join-Path $Source 'crates\look\icons\design\svg'

# The brand rows of ATTRIBUTION.md: "| path | author | what | licence |".
$brand = New-Object System.Collections.Generic.List[string]
foreach ($line in [IO.File]::ReadAllLines((Join-Path $Source 'ATTRIBUTION.md'), $utf8)) {
    $cells = $line.Split('|')
    if ($cells.Count -lt 5) { continue }
    $path = $cells[1].Trim().Trim('`')
    if ($cells[$cells.Count - 2] -match 'Brand' -and $path -match '^crates/look/icons/design/svg/([a-z0-9_-]+)/([A-Za-z0-9_-]+)\.svg$') { $brand.Add($path) }
}
if ($brand.Count -lt 100) { throw 'ATTRIBUTION.md lists too few brand icon masters: update vendor/katachi/replace-art.ps1 for this SolidCraft release' }
# A master on disk with no row at all is treated as brand artwork too (nothing unlisted ships).
$listed = @{}
foreach ($line in [IO.File]::ReadAllLines((Join-Path $Source 'ATTRIBUTION.md'), $utf8)) {
    if ($line -match '\|\s*`?(crates/look/icons/design/svg/[^|`\s]+\.svg)') { $listed[$Matches[1]] = $true }
}
foreach ($file in Get-ChildItem $svgRoot -Recurse -Filter *.svg) {
    $rel = 'crates/look/icons/design/svg/' + $file.Directory.Name + '/' + $file.Name
    if (-not $listed.ContainsKey($rel)) { $brand.Add($rel) }
}

if ($List) {
    $rows = foreach ($p in ($brand | Sort-Object -Unique)) {
        $parts = $p.Split('/')
        '{0},{1}' -f $parts[$parts.Count - 2], [IO.Path]::GetFileNameWithoutExtension($parts[$parts.Count - 1])
    }
    [IO.File]::WriteAllLines($List, @('family,name') + $rows, $utf8)
    "replace-art: $(@($rows).Count) masters listed"
    return
}

# A stroke alphabet on a 4 x 6 grid (x right, y down); strokes separated by ';'.
$glyphs = @{
    'A' = '0,6 0,2 2,0 4,2 4,6;0,4 4,4'; 'B' = '0,0 0,6 3,6 4,5 4,4 3,3 0,3;0,0 3,0 4,1 4,2 3,3'
    'C' = '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5'; 'D' = '0,0 0,6 2,6 4,4 4,2 2,0 0,0'
    'E' = '4,0 0,0 0,6 4,6;0,3 3,3'; 'F' = '4,0 0,0 0,6;0,3 3,3'
    'G' = '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,3 2,3'; 'H' = '0,0 0,6;4,0 4,6;0,3 4,3'
    'I' = '1,0 3,0;2,0 2,6;1,6 3,6'; 'J' = '4,0 4,5 3,6 1,6 0,5'
    'K' = '0,0 0,6;4,0 0,3 4,6'; 'L' = '0,0 0,6 4,6'
    'M' = '0,6 0,0 2,3 4,0 4,6'; 'N' = '0,6 0,0 4,6 4,0'
    'O' = '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0'; 'P' = '0,6 0,0 3,0 4,1 4,2 3,3 0,3'
    'Q' = '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0;2,4 4,6'; 'R' = '0,6 0,0 3,0 4,1 4,2 3,3 0,3;2,3 4,6'
    'S' = '4,1 3,0 1,0 0,1 0,2 1,3 3,3 4,4 4,5 3,6 1,6 0,5'; 'T' = '0,0 4,0;2,0 2,6'
    'U' = '0,0 0,5 1,6 3,6 4,5 4,0'; 'V' = '0,0 2,6 4,0'
    'W' = '0,0 1,6 2,3 3,6 4,0'; 'X' = '0,0 4,6;4,0 0,6'
    'Y' = '0,0 2,3 4,0;2,3 2,6'; 'Z' = '0,0 4,0 0,6 4,6'
    '0' = '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0;1,5 3,1'; '1' = '1,1 2,0 2,6;1,6 3,6'
    '2' = '0,1 1,0 3,0 4,1 4,2 0,6 4,6'; '3' = '0,0 4,0 2,2 4,4 4,5 3,6 1,6 0,5'
    '4' = '3,6 3,0 0,4 4,4'; '5' = '4,0 0,0 0,3 3,3 4,4 4,5 3,6 0,6'
    '6' = '4,0 1,0 0,1 0,5 1,6 3,6 4,5 4,4 3,3 0,3'; '7' = '0,0 4,0 2,6'
    '8' = '1,0 3,0 4,1 4,2 3,3 1,3 0,2 0,1 1,0;1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3'
    '9' = '0,6 3,6 4,5 4,1 3,0 1,0 0,1 0,2 1,3 4,3'
}
$frame = 'M12 6L52 6Q58 6 58 12L58 52Q58 58 52 58L12 58Q6 58 6 52L6 12Q6 6 12 6Z'
function Get-Initials([string]$name) {
    $words = @($name.ToUpperInvariant() -split '[^A-Z0-9]+' | Where-Object { $_ })
    $text = if ($words.Count -ge 3) { $words[0][0] + '' + $words[1][0] + $words[2][0] }
            elseif ($words.Count -eq 2) { $words[0][0] + '' + $words[1].Substring(0, [Math]::Min(2, $words[1].Length)) }
            elseif ($words.Count -eq 1) { $words[0].Substring(0, [Math]::Min(3, $words[0].Length)) }
            else { 'X' }
    $text
}
function Get-TextPath([string]$text) {
    $n = $text.Length
    $scale = if ($n -ge 3) { 3.0 } else { 4.0 }
    $gap = if ($n -ge 3) { 4.0 } else { 6.0 }
    $x0 = (64 - ($n * 4 * $scale + ($n - 1) * $gap)) / 2
    $y0 = (64 - 6 * $scale) / 2
    $d = New-Object Text.StringBuilder
    for ($i = 0; $i -lt $n; $i++) {
        $strokes = $glyphs[[string]$text[$i]]
        if (-not $strokes) { continue }
        $ox = $x0 + $i * (4 * $scale + $gap)
        foreach ($stroke in $strokes.Split(';')) {
            $first = $true
            foreach ($pt in $stroke.Split(' ')) {
                $xy = $pt.Split(',')
                $x = ($ox + [double]$xy[0] * $scale).ToString('0.##', [Globalization.CultureInfo]::InvariantCulture)
                $y = ($y0 + [double]$xy[1] * $scale).ToString('0.##', [Globalization.CultureInfo]::InvariantCulture)
                [void]$d.Append($(if ($first) { 'M' } else { 'L' }) + $x + ' ' + $y)
                $first = $false
            }
        }
    }
    $d.ToString()
}
function New-Placeholder([string]$family, [string]$name) {
    # Flat masters take the text colour; the others use the palette's outline colour.
    $ink = if ($family -eq 'flat') { 'currentColor' } else { '#34465b' }
    $title = ($name -replace '[_-]+', ' ')
    $text = Get-TextPath (Get-Initials $name)
    @(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        "  <title>$title</title>"
        "  <path d=`"$frame`" fill=`"none`" stroke=`"$ink`" stroke-width=`"3`" stroke-linejoin=`"round`" stroke-linecap=`"round`"/>"
        "  <path d=`"$text`" fill=`"none`" stroke=`"$ink`" stroke-width=`"3`" stroke-linejoin=`"round`" stroke-linecap=`"round`"/>"
        '</svg>'
    ) -join "`n"
}
function Set-Text([string]$path, [string]$text) {
    if ((Test-Path $path) -and ([IO.File]::ReadAllText($path, $utf8) -ceq $text)) { return $false }
    [IO.File]::WriteAllText($path, $text, $utf8)
    $true
}

$own = 0; $placeholders = 0; $written = 0
foreach ($p in ($brand | Sort-Object -Unique)) {
    $parts = $p.Split('/')
    $family = $parts[$parts.Count - 2]
    $name = [IO.Path]::GetFileNameWithoutExtension($parts[$parts.Count - 1])
    $target = Join-Path $svgRoot "$family\$name.svg"
    if (!(Test-Path $target)) { continue }
    $mine = if ($Assets) { Join-Path $Assets "icons\$family\$name.svg" } else { '' }
    if ($mine -and (Test-Path $mine)) {
        $svg = [IO.File]::ReadAllText($mine, $utf8); $own++
    } else {
        $svg = (New-Placeholder $family $name) + "`n"; $placeholders++
    }
    if (Set-Text $target $svg) { $written++ }
}

# The mark on a SpaceMouse display.
$mark = Join-Path $Source 'assets\branding\logo\solidcraft-mark.svg'
$myMark = if ($Assets) { Join-Path $Assets 'katachi-mark.svg' } else { '' }
$markSvg = if ($myMark -and (Test-Path $myMark)) { [IO.File]::ReadAllText($myMark, $utf8) } else {
    @(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        '  <title>KATACHI</title>'
        "  <path d=`"$frame`" fill=`"#236ead`"/>"
        '  <path d="M22 16L22 48M42 16L22 34L42 48" fill="none" stroke="#ffffff" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>'
        '</svg>'
    ) -join "`n"
}
if (Set-Text $mark ($markSvg.TrimEnd() + "`n")) { $written++ }

# The Windows executable icon.
$ico = Join-Path $Source 'assets\icons\app\windows\exports\solidcraft-executable.ico'
$myIco = if ($Assets) { Join-Path $Assets 'katachi.ico' } else { '' }
if ($myIco -and (Test-Path $myIco)) {
    if ((Get-FileHash $myIco).Hash -ne (Get-FileHash $ico).Hash) { Copy-Item $myIco $ico -Force; $written++ }
} else {
    # A placeholder: a blue rounded square with a white K, as a PNG inside the .ico.
    Add-Type -AssemblyName System.Drawing
    $bmp = New-Object Drawing.Bitmap 256, 256
    $g = [Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([Drawing.Color]::Transparent)
    $path = New-Object Drawing.Drawing2D.GraphicsPath
    $r = 48
    $path.AddArc(16, 16, $r, $r, 180, 90); $path.AddArc(240 - $r, 16, $r, $r, 270, 90)
    $path.AddArc(240 - $r, 240 - $r, $r, $r, 0, 90); $path.AddArc(16, 240 - $r, $r, $r, 90, 90); $path.CloseFigure()
    $g.FillPath((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(0x23, 0x6e, 0xad))), $path)
    $pen = New-Object Drawing.Pen ([Drawing.Color]::White), 24
    $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
    $g.DrawLine($pen, 88, 64, 88, 192)
    $g.DrawLines($pen, [Drawing.Point[]]@((New-Object Drawing.Point 168, 64), (New-Object Drawing.Point 88, 136), (New-Object Drawing.Point 168, 192)))
    $g.Dispose()
    $ms = New-Object IO.MemoryStream
    $bmp.Save($ms, [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
    $png = $ms.ToArray()
    $out = New-Object IO.MemoryStream
    $w = New-Object IO.BinaryWriter $out
    $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]1)
    $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$png.Length); $w.Write([uint32]22)
    $w.Write($png); $w.Flush()
    $bytes = $out.ToArray()
    $same = (Test-Path $ico) -and ([Convert]::ToBase64String([IO.File]::ReadAllBytes($ico)) -ceq [Convert]::ToBase64String($bytes))
    if (-not $same) { [IO.File]::WriteAllBytes($ico, $bytes); $written++ }
}

# The mark drawn in code (crates/viewport/src/app_icon.rs: the window icon and the CLI's "icon"
# command draw SolidCraft's mark from outlines written in the source). Replaced by a module that
# resamples the executable icon above, stored beside it as 256x256 straight-alpha RGBA.
Add-Type -AssemblyName System.Drawing
# The largest image of the .ico: a PNG is decoded as it is, a bitmap entry through Drawing.Icon.
$raw = [IO.File]::ReadAllBytes($ico)
$best = -1; $bestSide = 0
for ($n = 0; $n -lt [BitConverter]::ToUInt16($raw, 4); $n++) {
    $side = $raw[6 + 16 * $n]; if ($side -eq 0) { $side = 256 }
    if ($side -gt $bestSide) { $bestSide = $side; $best = 6 + 16 * $n }
}
if ($best -lt 0) { throw "replace-art: $ico has no images" }
$at = [BitConverter]::ToUInt32($raw, $best + 12); $len = [BitConverter]::ToUInt32($raw, $best + 8)
if ($raw[$at] -eq 0x89 -and $raw[$at + 1] -eq 0x50) {
    $src = New-Object Drawing.Bitmap (New-Object IO.MemoryStream (, [byte[]]$raw[$at..($at + $len - 1)]))
} else {
    $icon = New-Object Drawing.Icon $ico, $bestSide, $bestSide
    $src = $icon.ToBitmap(); $icon.Dispose()
}
$art = New-Object Drawing.Bitmap 256, 256, ([Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [Drawing.Graphics]::FromImage($art)
$g.InterpolationMode = 'HighQualityBicubic'; $g.Clear([Drawing.Color]::Transparent)
$g.DrawImage($src, 0, 0, 256, 256); $g.Dispose(); $src.Dispose()
$rect = New-Object Drawing.Rectangle 0, 0, 256, 256
$data = $art.LockBits($rect, [Drawing.Imaging.ImageLockMode]::ReadOnly, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
$bgra = New-Object byte[] (256 * 256 * 4)
for ($y = 0; $y -lt 256; $y++) {
    [Runtime.InteropServices.Marshal]::Copy([IntPtr]($data.Scan0.ToInt64() + $y * $data.Stride), $bgra, $y * 1024, 1024)
}
$art.UnlockBits($data); $art.Dispose()
for ($i = 0; $i -lt $bgra.Length; $i += 4) { $b = $bgra[$i]; $bgra[$i] = $bgra[$i + 2]; $bgra[$i + 2] = $b }
$rgbaFile = Join-Path $Source 'crates\viewport\src\app_icon_256.rgba'
$same = (Test-Path $rgbaFile) -and ([Convert]::ToBase64String([IO.File]::ReadAllBytes($rgbaFile)) -ceq [Convert]::ToBase64String($bgra))
if (-not $same) { [IO.File]::WriteAllBytes($rgbaFile, $bgra); $written++ }
$module = @'
//! Application mark of KATACHI, shared by desktop and CLI. Written by vendor/katachi/replace-art.ps1:
//! the artwork is app_icon_256.rgba (256x256, row-major, straight-alpha RGBA), resampled here.
const SIDE: usize = 256;
const ART: &[u8] = include_bytes!("app_icon_256.rgba");

/// Render the application mark as row-major, straight-alpha RGBA pixels.
///
/// Returns an error unless `size` is in `1..=2048`; the image is `size` pixels square.
pub fn rgba(size: usize) -> Result<Vec<u8>, String> {
    if !(1..=2048).contains(&size) {
        return Err("icon size must be 1..=2048".into());
    }
    if ART.len() != SIDE * SIDE * 4 {
        return Err("icon artwork has the wrong size".into());
    }
    // Each output pixel averages the block of artwork pixels it covers (alpha-weighted).
    let mut out = Vec::with_capacity(size * size * 4);
    for y in 0..size {
        let (y0, y1) = (y * SIDE / size, ((y + 1) * SIDE / size).max(y * SIDE / size + 1).min(SIDE));
        for x in 0..size {
            let (x0, x1) = (x * SIDE / size, ((x + 1) * SIDE / size).max(x * SIDE / size + 1).min(SIDE));
            let (mut sum, mut alpha, mut count) = ([0u64; 3], 0u64, 0u64);
            for j in y0..y1 {
                for i in x0..x1 {
                    let Some(p) = ART.get((j * SIDE + i) * 4..(j * SIDE + i) * 4 + 4) else { continue };
                    let a = u64::from(p[3]);
                    for k in 0..3 {
                        sum[k] += u64::from(p[k]) * a;
                    }
                    alpha += a;
                    count += 1;
                }
            }
            if alpha == 0 || count == 0 {
                out.extend_from_slice(&[0, 0, 0, 0]);
            } else {
                out.extend_from_slice(&[(sum[0] / alpha) as u8, (sum[1] / alpha) as u8, (sum[2] / alpha) as u8, (alpha / count) as u8]);
            }
        }
    }
    Ok(out)
}
'@
if (Set-Text (Join-Path $Source 'crates\viewport\src\app_icon.rs') ($module -replace "`r`n", "`n")) { $written++ }

# The mark the application bar draws in code (crates/look/src/glyphs.rs: SolidCraft's mark as
# polygons). Replaced by KATACHI's: a rounded square with a K (a K alone as the silhouette).
$glyphs = Join-Path $Source 'crates\look\src\glyphs.rs'
$text = [IO.File]::ReadAllText($glyphs, $utf8)
if (-not $text.Contains('KATACHI''s mark')) {
    $body = @'
fn brand_mark_styled(p: &egui::Painter, c: Pos2, height: f32, colours: [Color32; 3], edges: bool) {
    // KATACHI's mark (vendor/katachi/replace-art.ps1): a rounded square with a K.
    let h = height / 2.0;
    let [light, _, _] = colours;
    let ink = if edges {
        p.rect_filled(Rect::from_center_size(c, egui::vec2(height, height)), height * 0.2, light);
        solidcraft_theme::Tokens::get().app_bar
    } else {
        light
    };
    let s = Stroke::new(height * 0.12, ink);
    p.line_segment([pos2(c.x - h * 0.4, c.y - h * 0.55), pos2(c.x - h * 0.4, c.y + h * 0.55)], s);
    p.add(egui::Shape::line(vec![pos2(c.x + h * 0.45, c.y - h * 0.55), pos2(c.x - h * 0.4, c.y + h * 0.05), pos2(c.x + h * 0.45, c.y + h * 0.55)], s));
}

'@
    $nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
    $body = ($body -replace "`r`n", "`n") -replace "`n", $nl
    $pattern = '(?s)fn brand_mark_styled\(.*?(?=/// \[`Glyphs::cross`\])'
    if (-not [regex]::IsMatch($text, $pattern)) { throw 'replace-art: the code-drawn mark in crates/look/src/glyphs.rs has moved: update vendor/katachi/replace-art.ps1' }
    $new = [regex]::Replace($text, $pattern, { param($m) $body })
    if (Set-Text $glyphs $new) { $written++ }
}

"replace-art: $own icons from assets, $placeholders placeholders, $written files written"
