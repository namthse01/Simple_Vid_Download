# =============================================================
#  Xuat icon cho tien ich trinh duyet tu appicon.ico cua app
#     powershell -ExecutionPolicy Bypass -File tools/make-icons.ps1
#
#  Ra extension\icons\icon-16.png, icon-32.png, icon-48.png, icon-128.png
# =============================================================

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$ico  = Join-Path $root 'src\SimpleVidDownload\appicon.ico'
$out  = Join-Path $root 'extension\icons'
New-Item -ItemType Directory -Path $out -Force | Out-Null

# Doc thang cau truc file .ico de lay khung TO NHAT. Khung 256 thuong nen PNG ben trong —
# Icon.ToBitmap() cua .NET Framework khong doc duoc kieu do nen phai tu boc ra.
function Get-LargestFrame([string]$path) {
    $bytes = [System.IO.File]::ReadAllBytes($path)
    $count = [BitConverter]::ToUInt16($bytes, 4)
    $best = $null; $bestSize = -1
    for ($i = 0; $i -lt $count; $i++) {
        $e = 6 + 16 * $i
        $w = $bytes[$e]; if ($w -eq 0) { $w = 256 }
        $len = [BitConverter]::ToInt32($bytes, $e + 8)
        $off = [BitConverter]::ToInt32($bytes, $e + 12)
        if ($w -gt $bestSize) { $bestSize = $w; $best = @{ Off = $off; Len = $len; Size = $w } }
    }
    $isPng = $bytes[$best.Off] -eq 0x89 -and $bytes[$best.Off + 1] -eq 0x50
    if ($isPng) {
        $ms = New-Object System.IO.MemoryStream(, $bytes[$best.Off..($best.Off + $best.Len - 1)])
        return [System.Drawing.Image]::FromStream($ms)
    }
    # khung BMP thuong: de System.Drawing tu doc
    $icon = New-Object System.Drawing.Icon($path, $best.Size, $best.Size)
    return $icon.ToBitmap()
}

$src = Get-LargestFrame $ico

foreach ($n in 16, 32, 48, 128) {
    $bmp  = New-Object System.Drawing.Bitmap($n, $n, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g    = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode   = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($src, 0, 0, $n, $n)
    $g.Dispose()

    $dest = Join-Path $out ("icon-$n.png")
    $bmp.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host ('  OK  ' + $dest) -ForegroundColor Green
}
$src.Dispose()
