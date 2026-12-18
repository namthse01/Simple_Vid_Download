using System.Management;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace SimpleVidDownload.Services.Phone;

public enum LanKind { WifiDirect, Wifi, Ethernet, Other }

/// <summary>Một card mạng có thể đưa vào mã QR (data-model §4).</summary>
public sealed record LanChoice(string InterfaceId, IPAddress Address, string DisplayName, LanKind Kind, bool IsPublic)
{
    public override string ToString() => DisplayName;
}

/// <summary>
/// Chọn địa chỉ đưa vào QR (research R5): chỉ card đang Up có IPv4 riêng tư, bỏ card ảo (VPN,
/// Hyper-V, máy ảo...). Ưu tiên Wi-Fi Direct (Wi-Fi tạm của máy) → Wi-Fi có gateway →
/// Ethernet có gateway → còn lại. Tên mạng và loại Riêng tư/Công cộng đọc qua WMI.
/// </summary>
public static class LanPicker
{
    private static readonly string[] VirtualWords =
    [
        "Hyper-V", "vEthernet", "VMware", "VirtualBox", "TAP", "WireGuard", "Tailscale",
        "ZeroTier", "Npcap", "Bluetooth",
    ];

    public static List<LanChoice> Candidates()
    {
        var profiles = ReadProfiles();
        var list = new List<(LanChoice choice, int rank)>();

        NetworkInterface[] all;
        try { all = NetworkInterface.GetAllNetworkInterfaces(); }
        catch { return []; }

        foreach (var ni in all)
        {
            try
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel
                    or NetworkInterfaceType.Ppp) continue;
                var text = ni.Name + " " + ni.Description;
                if (VirtualWords.Any(w => text.Contains(w, StringComparison.OrdinalIgnoreCase))) continue;

                var props = ni.GetIPProperties();
                var addr = props.UnicastAddresses
                    .Select(u => u.Address)
                    .FirstOrDefault(a => a.AddressFamily == AddressFamily.InterNetwork && IsPrivate(a));
                if (addr is null) continue;

                bool gateway = props.GatewayAddresses.Any(g =>
                    g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any));

                var kind = ni.Description.Contains("Wi-Fi Direct", StringComparison.OrdinalIgnoreCase)
                    ? LanKind.WifiDirect
                    : ni.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ? LanKind.Wifi
                    : ni.NetworkInterfaceType is NetworkInterfaceType.Ethernet or NetworkInterfaceType.GigabitEthernet
                        or NetworkInterfaceType.FastEthernetT or NetworkInterfaceType.FastEthernetFx
                        ? LanKind.Ethernet
                    : LanKind.Other;

                int index = -1;
                try { index = props.GetIPv4Properties()?.Index ?? -1; } catch { }
                profiles.TryGetValue(index, out var prof);

                var name = !string.IsNullOrWhiteSpace(prof.Name) ? prof.Name : ni.Name;
                int rank = kind switch
                {
                    LanKind.WifiDirect => 0,
                    LanKind.Wifi when gateway => 1,
                    LanKind.Ethernet when gateway => 2,
                    _ => 3,
                };
                list.Add((new LanChoice(ni.Id, addr, name, kind, prof.IsPublic), rank));
            }
            catch { /* card lạ đọc không được thì bỏ qua */ }
        }

        return list.OrderBy(x => x.rank).Select(x => x.choice).ToList();
    }

    /// <summary>RFC 1918: 10/8, 172.16/12, 192.168/16. Bỏ 169.254 (không có DHCP).</summary>
    public static bool IsPrivate(IPAddress a)
    {
        var b = a.GetAddressBytes();
        if (b.Length != 4) return false;
        return b[0] == 10
               || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
               || (b[0] == 192 && b[1] == 168);
    }

    /// <summary>InterfaceIndex → (tên mạng, mạng Công cộng?) từ MSFT_NetConnectionProfile.</summary>
    private static Dictionary<int, (string Name, bool IsPublic)> ReadProfiles()
    {
        var map = new Dictionary<int, (string, bool)>();
        try
        {
            var scope = new ManagementScope(@"root\StandardCimv2");
            using var searcher = new ManagementObjectSearcher(scope,
                new ObjectQuery("SELECT Name, InterfaceIndex, NetworkCategory FROM MSFT_NetConnectionProfile"));
            foreach (ManagementBaseObject o in searcher.Get())
            {
                using (o)
                {
                    int idx = Convert.ToInt32(o["InterfaceIndex"] ?? -1);
                    var name = o["Name"]?.ToString() ?? "";
                    int cat = Convert.ToInt32(o["NetworkCategory"] ?? 1);
                    map[idx] = (name, cat == 0);
                }
            }
        }
        catch { /* không có WMI → dùng tên card */ }
        return map;
    }
}
