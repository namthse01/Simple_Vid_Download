# =============================================================
#  Gui khung native messaging vao DCDownload.exe giong het trinh duyet
#     powershell -ExecutionPolicy Bypass -File tools/nm-ping.ps1 -Exe app\DCDownload.exe
#     ... -Message '{"type":"job.list"}'
#
#  Khoi chay exe o che do host (tham so chrome-extension://<id>/), gui "hello",
#  in phan hoi; co -Message thi gui them thong diep do va in phan hoi cua no.
# =============================================================
param(
    [Parameter(Mandatory = $true)][string]$Exe,
    [string]$Message = '',
    [int]$TimeoutSec = 20
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$idFile = Join-Path $root 'tools\extension-id.txt'
$extId = if (Test-Path $idFile) { (Get-Content $idFile -Raw).Trim() } else { 'pgjaikajpfomgjechjjdfgmoooimeplb' }
$exePath = (Resolve-Path $Exe).Path

function Send-Frame($stream, [string]$json) {
    $body = [System.Text.Encoding]::UTF8.GetBytes($json)
    $head = [BitConverter]::GetBytes([uint32]$body.Length)   # little-endian tren Windows
    $stream.Write($head, 0, 4)
    $stream.Write($body, 0, $body.Length)
    $stream.Flush()
}

function Read-Exact($stream, [int]$n, [datetime]$deadline) {
    $buf = New-Object byte[] $n
    $got = 0
    while ($got -lt $n) {
        $task = $stream.ReadAsync($buf, $got, $n - $got)
        $left = [int]([math]::Max(1, ($deadline - (Get-Date)).TotalMilliseconds))
        if (-not $task.Wait($left)) { throw 'Het gio cho phan hoi' }
        if ($task.Result -eq 0) { throw 'Host da dong ket noi' }
        $got += $task.Result
    }
    return , $buf
}

function Read-Frame($stream) {
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    $head = Read-Exact $stream 4 $deadline
    $len = [BitConverter]::ToUInt32($head, 0)
    $body = Read-Exact $stream ([int]$len) $deadline
    return [System.Text.Encoding]::UTF8.GetString($body)
}

function Show-Json([string]$json) {
    try { $json | ConvertFrom-Json | ConvertTo-Json -Depth 10 } catch { $json }
}

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $exePath
$psi.Arguments = "chrome-extension://$extId/ --parent-window=0"
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.CreateNoWindow = $true

# PowerShell 5.1 tao StandardInput bang Console.InputEncoding va ghi BOM UTF-8 (EF BB BF)
# ngay khi bat dau -> host doc nham BOM thanh do dai khung. Trinh duyet that khong gui BOM.
$oldEnc = [Console]::InputEncoding
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
try { $p = [System.Diagnostics.Process]::Start($psi) } finally { [Console]::InputEncoding = $oldEnc }
$in = $p.StandardInput.BaseStream
$out = $p.StandardOutput.BaseStream
try {
    Send-Frame $in '{"type":"hello","reqId":"1","protocol":1,"extVersion":"nm-ping","language":"vi"}'
    Write-Host '--- hello ---' -ForegroundColor Cyan
    Show-Json (Read-Frame $out)

    if ($Message) {
        $obj = $Message | ConvertFrom-Json
        if (-not $obj.reqId) { $obj | Add-Member -NotePropertyName reqId -NotePropertyValue '2' }
        Send-Frame $in ($obj | ConvertTo-Json -Depth 10 -Compress)
        Write-Host ('--- ' + $obj.type + ' ---') -ForegroundColor Cyan
        # bo qua su kien (khong co reqId) cho toi khi gap phan hoi
        while ($true) {
            $f = Read-Frame $out
            if ($f -match '"reqId"') { Show-Json $f; break }
            Write-Host ('(su kien) ' + $f) -ForegroundColor DarkGray
        }
    }
}
finally {
    try { $in.Close() } catch { }
    if (-not $p.WaitForExit(3000)) { try { $p.Kill() } catch { } }
}
