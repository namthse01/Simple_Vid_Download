# =============================================================
#  Kiem may chu "Gui sang dien thoai" khong can dien thoai (quickstart A)
#     powershell -ExecutionPolicy Bypass -File tools/phone-check.ps1 -File "tests/phone/fixtures/h264-aac.mp4"
#
#  Chay ban Debug voi --send <File> --print-url, lay URL trang tu stdout, roi kiem bang curl.exe:
#  trang 200, HEAD co Accept-Ranges, Range 206/416, sai ma 404, Content-Disposition co
#  filename*=UTF-8'', tai tron file SHA-256 khop; dong cua so -> URL cu loi trong <= 2 s.
#  Moi dong in PASS / FAIL; co FAIL thi exit code 1.
#  Can may tinh dang vao mot mang (Wi-Fi / day) de co dia chi LAN.
# =============================================================
param(
    [Parameter(Mandatory = $true)][string]$File,
    [string]$Exe = '',
    [int]$TimeoutSec = 20
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
if (-not $Exe) {
    $Exe = Get-ChildItem (Join-Path $root 'src\SimpleVidDownload\bin\Debug') -Recurse -Filter DCDownload.exe |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
    if (-not $Exe) { throw 'Khong thay ban Debug - chay "dotnet build src/SimpleVidDownload" truoc.' }
}
$exePath = (Resolve-Path -LiteralPath $Exe).Path
$filePath = (Resolve-Path -LiteralPath $File).Path
$size = (Get-Item -LiteralPath $filePath).Length
$name = [System.IO.Path]::GetFileName($filePath)
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('phone-check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null

$script:fails = 0
function Check([string]$label, [bool]$ok, [string]$detail = '') {
    if ($ok) { Write-Host "PASS  $label" -ForegroundColor Green }
    else { Write-Host "FAIL  $label  $detail" -ForegroundColor Red; $script:fails++ }
}

# curl.exe: tra ve @{ Code = 206; Headers = @{ 'content-range' = '...' } }
function Invoke-Curl([string[]]$curlArgs) {
    $hdr = Join-Path $tmp 'h.txt'
    if (Test-Path $hdr) { Remove-Item $hdr }
    $out = & curl.exe -s -m 15 -D $hdr -w '%{http_code}' @curlArgs
    $code = [int](($out | Select-Object -Last 1) -replace '\D', '')
    $headers = @{}
    if (Test-Path $hdr) {
        foreach ($line in [System.IO.File]::ReadAllLines($hdr, [System.Text.Encoding]::UTF8)) {
            $i = $line.IndexOf(':')
            if ($i -gt 0) { $headers[$line.Substring(0, $i).Trim().ToLowerInvariant()] = $line.Substring($i + 1).Trim() }
        }
    }
    return @{ Code = $code; Headers = $headers }
}

# ---------- chay ban Debug ----------
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $exePath
$psi.Arguments = '--send "' + $filePath + '" --print-url'
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
$proc = [System.Diagnostics.Process]::Start($psi)

try {
    $read = $proc.StandardOutput.ReadLineAsync()
    if (-not $read.Wait($TimeoutSec * 1000) -or -not $read.Result) {
        Check 'cua so gui in URL' $false '(khong co URL - may chua vao mang nao, hoac ban Release khong co --print-url)'
        exit 1
    }
    $url = $read.Result.Trim()
    Check 'cua so gui in URL' ($url -match '^http://[\d.]+:\d+/t/[A-Za-z0-9_-]{22}/$') $url

    # trang
    $r = Invoke-Curl @('-o', 'NUL', $url)
    Check 'trang 200' ($r.Code -eq 200) "($($r.Code))"
    Check 'trang text/html' ("$($r.Headers['content-type'])" -like 'text/html*') $r.Headers['content-type']
    Check 'trang Cache-Control no-store' ("$($r.Headers['cache-control'])" -like '*no-store*')

    # api/state -> id muc dau tien
    $stateFile = Join-Path $tmp 'state.json'
    $r = Invoke-Curl @('-o', $stateFile, ($url + 'api/state'))
    Check 'api/state 200' ($r.Code -eq 200) "($($r.Code))"
    $state = [System.IO.File]::ReadAllText($stateFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $item = $state.items | Select-Object -First 1
    Check 'api/state co muc ready dung dung luong' ($item -and $item.state -eq 'ready' -and [long]$item.size -eq $size) "($($item.state) $($item.size))"
    $stateText = [System.IO.File]::ReadAllText($stateFile, [System.Text.Encoding]::UTF8)
    Check 'api/state khong lo duong dan' (-not $stateText.Contains([System.IO.Path]::GetDirectoryName($filePath).Replace('\', '\\')))

    $fileUrl = $url + 'f/' + $item.id + '/' + [Uri]::EscapeDataString($item.name)

    # HEAD
    $r = Invoke-Curl @('-I', '-o', 'NUL', $fileUrl)
    Check 'HEAD 200' ($r.Code -eq 200) "($($r.Code))"
    Check 'HEAD Accept-Ranges: bytes' ($r.Headers['accept-ranges'] -eq 'bytes') $r.Headers['accept-ranges']
    Check 'HEAD Content-Length dung' ([long]$r.Headers['content-length'] -eq $size) $r.Headers['content-length']
    $cd = "$($r.Headers['content-disposition'])"
    $m = [regex]::Match($cd, "filename\*=UTF-8''([^;\s]+)")
    Check "Content-Disposition co filename*=UTF-8''" ($m.Success -and $cd -like 'attachment*') $cd
    if ($m.Success) { Check 'filename* giai ma ra dung ten file' ([Uri]::UnescapeDataString($m.Groups[1].Value) -eq $name) }

    # Range
    $r = Invoke-Curl @('-o', 'NUL', '-H', 'Range: bytes=0-99', $fileUrl)
    Check 'Range bytes=0-99 -> 206' ($r.Code -eq 206) "($($r.Code))"
    Check 'Content-Range: bytes 0-99/<size>' ($r.Headers['content-range'] -eq "bytes 0-99/$size") $r.Headers['content-range']
    Check 'Content-Length 100' ($r.Headers['content-length'] -eq '100') $r.Headers['content-length']

    $r = Invoke-Curl @('-o', 'NUL', '-H', "Range: bytes=$($size + 10)-", $fileUrl)
    Check 'Range ngoai file -> 416' ($r.Code -eq 416) "($($r.Code))"
    Check '416 co Content-Range: bytes */<size>' ($r.Headers['content-range'] -eq "bytes */$size") $r.Headers['content-range']

    # xem thu (inline)
    $r = Invoke-Curl @('-o', 'NUL', '-H', 'Range: bytes=0-', ($url + 'v/' + $item.id))
    Check 'xem thu v/<id> -> 206 inline' ($r.Code -eq 206 -and "$($r.Headers['content-disposition'])" -like 'inline*') "($($r.Code))"

    # sai ma
    $bad = $url -replace '/t/[A-Za-z0-9_-]{22}/', '/t/AAAAAAAAAAAAAAAAAAAAAA/'
    $r = Invoke-Curl @('-o', 'NUL', $bad)
    Check 'sai ma -> 404' ($r.Code -eq 404) "($($r.Code))"
    $r = Invoke-Curl @('-o', 'NUL', ($bad + 'f/' + $item.id + '/x.mp4'))
    Check 'sai ma tai file -> 404' ($r.Code -eq 404) "($($r.Code))"
    $r = Invoke-Curl @('-o', 'NUL', '-X', 'POST', $url)
    Check 'POST -> 405' ($r.Code -eq 405) "($($r.Code))"

    # tai tron + SHA-256 (SC-004)
    $got = Join-Path $tmp 'got.bin'
    $r = Invoke-Curl @('-o', $got, $fileUrl)
    Check 'tai tron 200' ($r.Code -eq 200) "($($r.Code))"
    $h1 = (Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash
    $h2 = if (Test-Path $got) { (Get-FileHash -LiteralPath $got -Algorithm SHA256).Hash } else { '' }
    Check 'SHA-256 khop' ($h1 -eq $h2) "$h1 / $h2"

    # dong cua so -> URL cu loi trong <= 2 s (SC-007)
    $null = $proc.CloseMainWindow()
    $t0 = Get-Date
    $dead = $false
    while (((Get-Date) - $t0).TotalSeconds -lt 2.5) {
        $code = & curl.exe -s -m 1 -o NUL -w '%{http_code}' $url
        if ($code -ne '200') { $dead = $true; break }
        Start-Sleep -Milliseconds 200
    }
    $secs = [math]::Round(((Get-Date) - $t0).TotalSeconds, 2)
    Check "dong cua so -> URL cu loi trong <= 2 s ($secs s)" ($dead -and $secs -le 2)
    Check 'tien trinh --send thoat sau khi dong cua so' ($proc.WaitForExit(5000))
    Check 'file goc con nguyen sau khi dong (khong xoa file cua nguoi dung)' (Test-Path -LiteralPath $filePath)
}
finally {
    if (-not $proc.HasExited) { try { $proc.Kill() } catch { } }
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}

if ($script:fails -gt 0) { Write-Host "$($script:fails) FAIL" -ForegroundColor Red; exit 1 }
Write-Host 'Tat ca PASS' -ForegroundColor Green
exit 0
