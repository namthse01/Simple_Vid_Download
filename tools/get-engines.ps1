# =============================================================
#  Tai engine vao bin\: yt-dlp, ffmpeg + ffprobe, deno (khong gom AI upscale).
#  Dung cho GitHub Actions (de dong goi ban portable) hoac khi chi can engine ma khong build app.
#     powershell -ExecutionPolicy Bypass -File tools\get-engines.ps1
#  (setup.ps1 lam cung viec nay kem build app + AI + shortcut.)
# =============================================================

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # thanh tien trinh cua Invoke-WebRequest lam cham tai rat nhieu
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$bin  = Join-Path $root 'bin'
$tmp  = Join-Path $env:TEMP ('dcd_engines_' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $bin, $tmp -Force | Out-Null

try {
    Write-Host 'yt-dlp...' -ForegroundColor Cyan
    Invoke-WebRequest -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' `
        -OutFile (Join-Path $bin 'yt-dlp.exe') -UseBasicParsing

    Write-Host 'ffmpeg...' -ForegroundColor Cyan
    $ffZip = Join-Path $tmp 'ffmpeg.zip'
    Invoke-WebRequest -Uri 'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip' `
        -OutFile $ffZip -UseBasicParsing
    Expand-Archive -Path $ffZip -DestinationPath (Join-Path $tmp 'ff') -Force
    foreach ($exe in 'ffmpeg.exe', 'ffprobe.exe') {
        $src = Get-ChildItem (Join-Path $tmp 'ff') -Recurse -Filter $exe | Select-Object -First 1
        Copy-Item $src.FullName (Join-Path $bin $exe) -Force
    }

    Write-Host 'deno...' -ForegroundColor Cyan
    $dZip = Join-Path $tmp 'deno.zip'
    Invoke-WebRequest -Uri 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip' `
        -OutFile $dZip -UseBasicParsing
    Expand-Archive -Path $dZip -DestinationPath (Join-Path $tmp 'deno') -Force
    Copy-Item (Join-Path $tmp 'deno\deno.exe') (Join-Path $bin 'deno.exe') -Force

    Write-Host ('  OK  ' + (Get-ChildItem $bin -File | ForEach-Object Name) -join ', ') -ForegroundColor Green
}
finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
