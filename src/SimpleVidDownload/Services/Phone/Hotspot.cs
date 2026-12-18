using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using Windows.Devices.WiFiDirect;
using Windows.Security.Credentials;

namespace SimpleVidDownload.Services.Phone;

public enum HotspotState { Unavailable, Starting, On, Failed, Off }

/// <summary>
/// Wi-Fi tạm do máy tính phát (research R6): Wi-Fi Direct ở chế độ legacy (soft AP) qua WinRT.
/// Không cần Internet nguồn như Mobile Hotspot, và card Wi-Fi hiện đại giữ được kết nối cũ.
/// Tên mạng và mật khẩu mới mỗi lần, chỉ nằm trong RAM — không bao giờ ghi log (FR-025).
/// </summary>
public sealed class Hotspot
{
    // bỏ ký tự dễ nhầm khi đọc / gõ tay: 0 O o 1 l I
    private const string PassChars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private const string SsidChars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    private WiFiDirectAdvertisementPublisher? _pub;
    private WiFiDirectConnectionListener? _listener;
    private readonly List<WiFiDirectDevice> _devices = [];

    public HotspotState State { get; private set; } = HotspotState.Off;
    /// <summary>Mã lý do để dịch: hsNoWifi | hsNotSupported | hsRadioOff | hsFailed.</summary>
    public string? Reason { get; private set; }
    public string Ssid { get; private set; } = "";
    public string Passphrase { get; private set; } = "";
    /// <summary>IPv4 của card Wi-Fi Direct (thường 192.168.137.1) — đưa vào mã QR tải.</summary>
    public IPAddress? Address { get; private set; }
    public int ClientCount { get { lock (_devices) return _devices.Count; } }

    public event Action? Changed;

    /// <summary>Chuỗi mã QR Wi-Fi: camera Android 10+ / iOS 11+ quét là vào mạng.</summary>
    public string WifiQr => $"WIFI:T:WPA;S:{Escape(Ssid)};P:{Escape(Passphrase)};;";

    public static string Escape(string s)
    {
        var sb = new StringBuilder();
        foreach (var c in s)
        {
            if (c is '\\' or ';' or ',' or ':' or '"') sb.Append('\\');
            sb.Append(c);
        }
        return sb.ToString();
    }

    /// <summary>Máy có card Wi-Fi không (null = có). Dò ngay khi mở cửa sổ để làm mờ nút kèm lý do.</summary>
    public static string? CheckAvailable()
    {
        try
        {
            bool wifi = NetworkInterface.GetAllNetworkInterfaces().Any(n =>
                n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211
                && !n.Description.Contains("Wi-Fi Direct", StringComparison.OrdinalIgnoreCase)
                && !n.Description.Contains("Virtual", StringComparison.OrdinalIgnoreCase));
            return wifi ? null : "hsNoWifi";
        }
        catch { return "hsNoWifi"; }
    }

    private void Set(HotspotState st, string? reason = null)
    {
        State = st;
        Reason = reason;
        try { Changed?.Invoke(); } catch { }
    }

    private static string Random(string alphabet, int n)
    {
        var sb = new StringBuilder(n);
        for (int i = 0; i < n; i++) sb.Append(alphabet[RandomNumberGenerator.GetInt32(alphabet.Length)]);
        return sb.ToString();
    }

    /// <summary>Bật phát. Chờ trạng thái Started rồi chờ tối đa 10 s cho card Wi-Fi Direct có IPv4.</summary>
    public async Task<bool> StartAsync()
    {
        var no = CheckAvailable();
        if (no is not null) { Set(HotspotState.Unavailable, no); return false; }
        if (State is HotspotState.On or HotspotState.Starting) return State == HotspotState.On;

        Set(HotspotState.Starting);
        Ssid = "DCDownload-" + Random(SsidChars, 4);
        Passphrase = Random(PassChars, 12);

        try
        {
            var pub = new WiFiDirectAdvertisementPublisher();
            pub.Advertisement.IsAutonomousGroupOwnerEnabled = true;
            pub.Advertisement.LegacySettings.IsEnabled = true;
            pub.Advertisement.LegacySettings.Ssid = Ssid;
            pub.Advertisement.LegacySettings.Passphrase = new PasswordCredential { Password = Passphrase };

            var started = new TaskCompletionSource<(bool ok, WiFiDirectError err)>(TaskCreationOptions.RunContinuationsAsynchronously);
            pub.StatusChanged += (_, e) =>
            {
                switch (e.Status)
                {
                    case WiFiDirectAdvertisementPublisherStatus.Started:
                        started.TrySetResult((true, e.Error));
                        break;
                    case WiFiDirectAdvertisementPublisherStatus.Aborted:
                        started.TrySetResult((false, e.Error));
                        if (State == HotspotState.On) Set(HotspotState.Failed, "hsFailed");
                        break;
                    case WiFiDirectAdvertisementPublisherStatus.Stopped:
                        started.TrySetResult((false, e.Error));
                        if (State == HotspotState.On) Set(HotspotState.Off);
                        break;
                }
            };

            // máy dùng Wi-Fi Direct thật (không phải legacy) xin kết nối → nhận luôn
            _listener = new WiFiDirectConnectionListener();
            _listener.ConnectionRequested += OnConnectionRequested;

            _pub = pub;
            pub.Start();

            var done = await Task.WhenAny(started.Task, Task.Delay(TimeSpan.FromSeconds(10)));
            if (done != started.Task || !started.Task.Result.ok)
            {
                var err = done == started.Task ? started.Task.Result.err : WiFiDirectError.Success;
                StopCore();
                Set(HotspotState.Failed, err == WiFiDirectError.RadioNotAvailable ? "hsRadioOff"
                    : done == started.Task ? "hsNotSupported" : "hsFailed");
                return false;
            }

            // một số driver ép tên mạng (tiền tố DIRECT-...) → hiện đúng tên driver dùng
            try
            {
                var real = pub.Advertisement.LegacySettings.Ssid;
                if (!string.IsNullOrWhiteSpace(real)) Ssid = real;
            }
            catch { }

            for (int i = 0; i < 20 && Address is null; i++)
            {
                Address = FindDirectAddress();
                if (Address is null) await Task.Delay(500);
            }
            if (Address is null)
            {
                StopCore();
                Set(HotspotState.Failed, "hsFailed");
                return false;
            }

            Set(HotspotState.On);
            PhoneHub.Log("Wi-Fi tạm: đã bật");
            return true;
        }
        catch (Exception ex)
        {
            PhoneHub.Log("Wi-Fi tạm: lỗi " + ex.GetType().Name + " 0x" + ex.HResult.ToString("X8"));
            StopCore();
            Set(HotspotState.Failed, "hsNotSupported");
            return false;
        }
    }

    private async void OnConnectionRequested(WiFiDirectConnectionListener sender, WiFiDirectConnectionRequestedEventArgs e)
    {
        try
        {
            using var req = e.GetConnectionRequest();
            var dev = await WiFiDirectDevice.FromIdAsync(req.DeviceInformation.Id);
            if (dev is null) return;
            lock (_devices) _devices.Add(dev);
            dev.ConnectionStatusChanged += (d, _) =>
            {
                if (d.ConnectionStatus != WiFiDirectConnectionStatus.Disconnected) return;
                lock (_devices) _devices.Remove(d);
                try { d.Dispose(); } catch { }
                try { Changed?.Invoke(); } catch { }
            };
            try { Changed?.Invoke(); } catch { }
        }
        catch { }
    }

    /// <summary>IPv4 của card "Wi-Fi Direct Virtual Adapter" đang Up.</summary>
    private static IPAddress? FindDirectAddress()
    {
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (!ni.Description.Contains("Wi-Fi Direct", StringComparison.OrdinalIgnoreCase)) continue;
                var a = ni.GetIPProperties().UnicastAddresses
                    .Select(u => u.Address)
                    .FirstOrDefault(x => x.AddressFamily == AddressFamily.InterNetwork && LanPicker.IsPrivate(x));
                if (a is not null) return a;
            }
        }
        catch { }
        return null;
    }

    /// <summary>Tắt mạng tạm (FR-017). Kết nối Wi-Fi cũ của máy không bị đụng tới.</summary>
    public void Stop()
    {
        bool was = State is HotspotState.On or HotspotState.Starting;
        StopCore();
        if (was) PhoneHub.Log("Wi-Fi tạm: đã tắt");
        Set(HotspotState.Off);
    }

    private void StopCore()
    {
        try { _pub?.Stop(); } catch { }
        _pub = null;
        if (_listener is not null)
        {
            try { _listener.ConnectionRequested -= OnConnectionRequested; } catch { }
            _listener = null;
        }
        lock (_devices)
        {
            foreach (var d in _devices) { try { d.Dispose(); } catch { } }
            _devices.Clear();
        }
        Address = null;
    }
}
