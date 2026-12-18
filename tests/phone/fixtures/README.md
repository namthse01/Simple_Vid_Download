# File mẫu cho tính năng Gửi sang điện thoại

Dùng cho `tools/phone-check.ps1` (quickstart A) và kiểm tay cảnh báo / chuyển định dạng (quickstart F).

| File | Nội dung | Dùng để |
|------|----------|---------|
| `h264-aac.mp4` | 5 s, 320×240, H.264 + AAC, `+faststart` | phát được mọi nơi (`iosOk` + `androidOk`) |
| `vp9-opus.webm` | 5 s, 320×240, VP9 + Opus | cảnh báo iPhone, nút Chuyển sang định dạng phổ thông |
| `Tên có dấu – thử.mp4` | bản sao của `h264-aac.mp4` | tên tiếng Việt có dấu và gạch dài trong `Content-Disposition` |

Tạo lại (chạy trong thư mục này, dùng `bin\ffmpeg.exe` của repo):

```powershell
$ff = "..\..\..\bin\ffmpeg.exe"
& $ff -y -f lavfi -i testsrc=size=320x240:rate=25:duration=5 -f lavfi -i sine=frequency=440:duration=5 `
  -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart -shortest h264-aac.mp4
& $ff -y -f lavfi -i testsrc=size=320x240:rate=25:duration=5 -f lavfi -i sine=frequency=440:duration=5 `
  -c:v libvpx-vp9 -b:v 200k -deadline realtime -c:a libopus -b:a 64k -shortest vp9-opus.webm
Copy-Item h264-aac.mp4 "Tên có dấu – thử.mp4"
```
