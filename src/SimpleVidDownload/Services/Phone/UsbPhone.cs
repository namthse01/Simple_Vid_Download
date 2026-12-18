using System.IO;
using MediaDevices;

namespace SimpleVidDownload.Services.Phone;

/// <summary>Một thiết bị MTP đang cắm. Locked = có thiết bị mà không thấy bộ nhớ (màn hình đang khoá).</summary>
public sealed record UsbDevice(string Id, string FriendlyName, bool IsApple, bool Locked);

/// <summary>Lỗi chép USB kèm khoá chữ (usb*) và tham số.</summary>
public sealed class UsbException(string key, string arg = "") : Exception(key)
{
    public string Key { get; } = key;
    public string Arg { get; } = arg;
}

/// <summary>
/// Chép qua cáp USB vào Android (research R11) bằng MTP (NuGet MediaDevices). Ghi qua MTP thì
/// MediaProvider của Android tự lập chỉ mục → video hiện ngay trong Thư viện / Google Photos.
/// iPhone không nhận ghi file qua cáp → chỉ nhận ra để chỉ sang đường mã QR.
/// </summary>
public static class UsbPhone
{
    public static List<UsbDevice> List()
    {
        var list = new List<UsbDevice>();
        IEnumerable<MediaDevice> devices;
        try { devices = MediaDeviceManager.Instance.GetDevices()?.ToList() ?? []; }
        catch { return list; }

        foreach (var d in devices)
        {
            try
            {
                d.Connect();
                var manu = d.Manufacturer ?? "";
                bool apple = manu.Contains("Apple", StringComparison.OrdinalIgnoreCase);
                bool locked;
                try { locked = d.GetDrives()?.Any() != true; }
                catch { locked = true; }
                var name = string.IsNullOrWhiteSpace(d.FriendlyName) ? (d.Description ?? d.Model ?? "?") : d.FriendlyName;
                list.Add(new UsbDevice(d.DeviceId, name, apple, locked));
            }
            catch { }
            finally
            {
                try { if (d.IsConnected) d.Disconnect(); } catch { }
                try { d.Dispose(); } catch { }
            }
        }
        return list;
    }

    /// <summary>
    /// Chép file vào &lt;bộ nhớ đầu tiên&gt;\Movies\DCDownload\ (FR-020): kiểm chỗ trống, trùng tên thì
    /// thêm " (1)", " (2)"...; huỷ hoặc lỗi thì xoá phần chép dở nếu điện thoại còn nối (FR-021).
    /// Trả tên file đã chép trên điện thoại.
    /// </summary>
    public static Task<string> CopyAsync(string deviceId, string path, IProgress<double>? progress, CancellationToken ct) =>
        Task.Run(() => Copy(deviceId, path, progress, ct), ct);

    private static string Copy(string deviceId, string path, IProgress<double>? progress, CancellationToken ct)
    {
        var dev = MediaDeviceManager.Instance.GetDevices()?.FirstOrDefault(d => d.DeviceId == deviceId)
                  ?? throw new UsbException("usbUnplugged");
        string? target = null;
        try
        {
            dev.Connect();
            var drive = dev.GetDrives()?.FirstOrDefault() ?? throw new UsbException("usbLocked", dev.FriendlyName ?? "");
            var size = new FileInfo(path).Length;
            long free = drive.AvailableFreeSpace;
            if (free > 0 && free < size + 50L * 1024 * 1024)
                throw new UsbException("usbNoSpace", FormatBytes(size + 50L * 1024 * 1024 - free));

            var root = (drive.RootDirectory?.FullName ?? drive.Name ?? "").TrimEnd('\\');
            var movies = root + @"\Movies";
            var dir = movies + @"\DCDownload";
            if (!dev.DirectoryExists(movies)) dev.CreateDirectory(movies);
            if (!dev.DirectoryExists(dir)) dev.CreateDirectory(dir);

            var stem = Path.GetFileNameWithoutExtension(path);
            var ext = Path.GetExtension(path);
            target = dir + @"\" + stem + ext;
            for (int i = 1; dev.FileExists(target); i++) target = $@"{dir}\{stem} ({i}){ext}";

            using (var src = new ProgressStream(File.OpenRead(path), size, progress, ct))
                dev.UploadFile(src, target);
            ct.ThrowIfCancellationRequested();
            progress?.Report(1);
            return Path.GetFileName(target);
        }
        catch (Exception ex)
        {
            // không để lại file dở trên điện thoại
            if (target is not null)
            {
                try { if (dev.IsConnected && dev.FileExists(target)) dev.DeleteFile(target); } catch { }
            }
            if (ex is UsbException) throw;
            if (ct.IsCancellationRequested) throw new OperationCanceledException(ct);
            PhoneHub.Log("USB: lỗi " + ex.GetType().Name + " 0x" + ex.HResult.ToString("X8"));
            throw new UsbException(dev.IsConnected ? "usbFailed" : "usbUnplugged", ex.GetType().Name);
        }
        finally
        {
            try { if (dev.IsConnected) dev.Disconnect(); } catch { }
            try { dev.Dispose(); } catch { }
        }
    }

    private static string FormatBytes(long n) =>
        n >= 1L << 30 ? $"{n / (double)(1L << 30):0.0} GB" : $"{n / (double)(1L << 20):0} MB";

    /// <summary>Bọc luồng đọc file để đếm byte (tiến độ) và huỷ được giữa chừng.</summary>
    private sealed class ProgressStream(Stream inner, long total, IProgress<double>? progress, CancellationToken ct) : Stream
    {
        private long _read;
        private long _lastReport;

        public override int Read(byte[] buffer, int offset, int count)
        {
            ct.ThrowIfCancellationRequested();
            int n = inner.Read(buffer, offset, count);
            _read += n;
            if (total > 0 && (_read - _lastReport > 1 << 20 || n == 0))
            {
                _lastReport = _read;
                progress?.Report(Math.Min(1.0, _read / (double)total));
            }
            return n;
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => total;
        public override long Position { get => _read; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        protected override void Dispose(bool disposing)
        {
            if (disposing) inner.Dispose();
            base.Dispose(disposing);
        }
    }
}
