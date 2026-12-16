# =============================================================
#  Dong goi DCDownload-Setup.exe
#     powershell -ExecutionPolicy Bypass -File build-installer.ps1
#
#  Quy trinh: build app (kem san .NET runtime) -> nhung vao trinh cai
#  -> build trinh cai thanh MOT file exe duy nhat.
# =============================================================

$ErrorActionPreference = 'Stop'
$root    = Split-Path -Parent $MyInvocation.MyCommand.Path
$appProj = Join-Path $root 'src\SimpleVidDownload\SimpleVidDownload.csproj'
$setProj = Join-Path $root 'src\Installer\DCDownloadSetup.csproj'
$payload = Join-Path $root 'src\Installer\payload'
$dist    = Join-Path $root 'dist'

function Say([string]$m) { Write-Host $m -ForegroundColor Cyan }
function Ok ([string]$m) { Write-Host ('  OK  ' + $m) -ForegroundColor Green }
function Warn([string]$m) { Write-Host ('  !!  ' + $m) -ForegroundColor Yellow }

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    throw 'Chua co .NET SDK. Cai bang: winget install Microsoft.DotNet.SDK.10'
}

# ---- 1. Build app: tu chua runtime, gom thanh 1 file ----
Say 'Build app (ban tu chua .NET runtime)...'
$appOut = Join-Path $env:TEMP ('dcd_app_' + [guid]::NewGuid().ToString('N').Substring(0,8))
& dotnet publish $appProj -c Release -r win-x64 --self-contained true `
    -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:EnableCompressionInSingleFile=true -p:DebugType=none `
    -o $appOut --nologo -v q
if ($LASTEXITCODE -ne 0) { throw 'Build app that bai' }

$appExe = Join-Path $appOut 'DCDownload.exe'
if (-not (Test-Path $appExe)) { throw 'Khong thay DCDownload.exe sau khi build' }
Ok ('DCDownload.exe  ' + [math]::Round((Get-Item $appExe).Length / 1MB, 1) + ' MB')

# ---- 2. Dat vao cho de trinh cai nhung vao ----
New-Item -ItemType Directory -Path $payload -Force | Out-Null
Copy-Item $appExe (Join-Path $payload 'DCDownload.exe') -Force
Remove-Item $appOut -Recurse -Force -ErrorAction SilentlyContinue

# ---- 2b. Nen tien ich trinh duyet vao payload ----
# Giu nguyen truong "key" trong manifest.json: mat no la doi extension ID,
# cau noi native messaging se tu choi ket noi.
$extDir = Join-Path $root 'extension'
$manifest = Get-Content (Join-Path $extDir 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $manifest.key) { throw 'manifest.json thieu truong "key" (chay: node tools/gen-extension-key.mjs)' }
$extZip = Join-Path $payload 'extension.zip'
Remove-Item $extZip -Force -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $extDir '*') -DestinationPath $extZip -CompressionLevel Optimal
Ok ('extension.zip  ' + [math]::Round((Get-Item $extZip).Length / 1KB) + ' KB')

# ---- 2c. Goi cho Chrome Web Store / Edge Add-ons: bo truong "key" (Store tu cap ID rieng) ----
# Nen bang ZipArchive voi duong dan dung "/" - Compress-Archive cua Windows PowerShell 5.1 ghi "\"
# va Store bao khong thay manifest.json.
function New-ZipFromDir([string]$dir, [string]$zipPath) {
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    $zip = [System.IO.Compression.ZipFile]::Open($zipPath, 'Create')
    try {
        $base = (Resolve-Path $dir).Path.TrimEnd('\') + '\'
        foreach ($f in Get-ChildItem $dir -Recurse -File) {
            $name = $f.FullName.Substring($base.Length).Replace('\', '/')
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $name, 'Optimal')
        }
    } finally { $zip.Dispose() }
}
New-Item -ItemType Directory -Path $dist -Force | Out-Null
$storeStage = Join-Path $env:TEMP ('dcd_store_' + [guid]::NewGuid().ToString('N').Substring(0,8))
Copy-Item $extDir $storeStage -Recurse -Force
$mfPath = Join-Path $storeStage 'manifest.json'
$mfText = [IO.File]::ReadAllText($mfPath)
$mfText = [regex]::Replace($mfText, '\s*"key"\s*:\s*"[^"]*"\s*,', '')
if ($mfText -match '"key"') { throw 'Khong bo duoc truong "key" khoi manifest.json' }
[IO.File]::WriteAllText($mfPath, $mfText, (New-Object System.Text.UTF8Encoding $false))
$storeZip = Join-Path $dist 'extension-store.zip'
New-ZipFromDir $storeStage $storeZip
Remove-Item $storeStage -Recurse -Force -ErrorAction SilentlyContinue
Ok ('dist\extension-store.zip  ' + [math]::Round((Get-Item $storeZip).Length / 1KB) + ' KB  (nop len Chrome Web Store / Edge Add-ons)')

# ---- 3. Chep bo style sang trinh cai ----
# Phai chep THAT vao thu muc project: lien ket file XAML tu project khac
# khong duoc MSBuild dua vao assembly (app se loi 'Cannot locate resource').
Copy-Item (Join-Path $root 'src\SimpleVidDownload\Theme.xaml') `
          (Join-Path $root 'src\Installer\Theme.xaml') -Force

# ---- 4. Build trinh cai ----
Say 'Build trinh cai...'
New-Item -ItemType Directory -Path $dist -Force | Out-Null
& dotnet publish $setProj -c Release -r win-x64 --self-contained true `
    -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:EnableCompressionInSingleFile=true -p:DebugType=none `
    -o $dist --nologo -v q
if ($LASTEXITCODE -ne 0) { throw 'Build trinh cai that bai' }

# don rac, chi giu lai file exe
Get-ChildItem $dist -File | Where-Object { $_.Extension -notin '.exe', '.zip' } |
    Remove-Item -Force -ErrorAction SilentlyContinue

$setup = Join-Path $dist 'DCDownload-Setup.exe'
if (-not (Test-Path $setup)) { throw 'Khong thay DCDownload-Setup.exe' }

# ---- 5. Ban chay ngay (portable): exe + engine, giai nen la chay ----
$binDir = Join-Path $root 'bin'
if (Test-Path (Join-Path $binDir 'yt-dlp.exe')) {
    Say 'Dong goi ban chay ngay (portable)...'
    $stage = Join-Path $env:TEMP ('dcd_port_' + [guid]::NewGuid().ToString('N').Substring(0,8))
    New-Item -ItemType Directory -Path $stage -Force | Out-Null
    Copy-Item (Join-Path $payload 'DCDownload.exe') $stage -Force
    Copy-Item $binDir (Join-Path $stage 'bin') -Recurse -Force
    Copy-Item $extDir (Join-Path $stage 'extension') -Recurse -Force
    @(
        'Giai nen roi chay DCDownload.exe la xong, khong can cai gi.',
        '',
        'TIEN ICH TRINH DUYET (Chrome / Edge / Coc Coc):',
        '  1. Mo DCDownload.exe, bam nut "Cai tien ich trinh duyet" (dang ky cau noi voi trinh duyet).',
        '  2. Trong trinh duyet go chrome://extensions (Edge: edge://extensions).',
        '  3. Bat "Developer mode", bam "Load unpacked".',
        '  4. Chon thu muc "extension" nam canh file DCDownload.exe nay.',
        '  Luu y: dung di chuyen thu muc sau khi da nap tien ich (neu di chuyen thi lam lai buoc 1 va 4).'
    ) | Set-Content (Join-Path $stage 'DOC-TRUOC-KHI-CHAY.txt') -Encoding UTF8
    $zip = Join-Path $dist 'DCDownload-portable.zip'
    Remove-Item $zip -Force -ErrorAction SilentlyContinue
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
    Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
    Ok ('dist\DCDownload-portable.zip  ' + [math]::Round((Get-Item $zip).Length / 1MB, 1) + ' MB')
} else {
    Warn 'Chua co bin\ nen bo qua ban portable (chay setup.ps1 truoc de tai engine).'
}

Write-Host ''
Ok ('dist\DCDownload-Setup.exe  ' + [math]::Round((Get-Item $setup).Length / 1MB, 1) + ' MB')
Write-Host ''
Write-Host 'XONG! Gui file dist\DCDownload-Setup.exe cho ai muon dung (nhay dup la tu cai, /custom de chon thu muc).' -ForegroundColor Green
Write-Host 'May nhan KHONG can cai .NET, Python hay gi khac.' -ForegroundColor Green
