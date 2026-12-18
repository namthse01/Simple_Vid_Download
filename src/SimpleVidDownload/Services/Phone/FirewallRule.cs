using System.ComponentModel;
using System.Diagnostics;

namespace SimpleVidDownload.Services.Phone;

public enum FirewallStatus { Ok, Missing, Blocked }

/// <summary>
/// Luật tường lửa cho máy chủ gửi sang điện thoại (research R4). Đọc COM HNetCfg.FwPolicy2 (không
/// cần admin); thêm luật qua netsh với UAC một lần — bộ cài chạy theo người dùng nên không làm được.
/// Luật hẹp: đúng exe, TCP, cổng 47821–47830, chỉ máy cùng mạng con, mọi profile.
/// </summary>
public static class FirewallRule
{
    public const string RuleName = "DCDownload - Gửi sang điện thoại";

    private const int DirIn = 1;
    private const int ActionBlock = 0;
    private const int ProtoTcp = 6;
    private const int ProtoAny = 256;
    private const int ProfilesAll = 0x7FFFFFFF;

    /// <summary>
    /// Blocked: có luật chặn exe (thường do bấm Huỷ ở hộp thoại tường lửa trước đó).
    /// Missing: không có luật cho phép nào khớp profile mạng hiện tại. Đọc không được thì coi như Ok.
    /// </summary>
    public static FirewallStatus Check(string exePath)
    {
        try
        {
            var t = Type.GetTypeFromProgID("HNetCfg.FwPolicy2");
            if (t is null) return FirewallStatus.Ok;
            dynamic pol = Activator.CreateInstance(t)!;
            int current = pol.CurrentProfileTypes;

            // tường lửa tắt ở mọi profile đang dùng → không có gì chặn
            bool anyOn = false;
            foreach (var bit in new[] { 1, 2, 4 })
            {
                if ((current & bit) == 0) continue;
                try { if ((bool)pol.FirewallEnabled[bit]) anyOn = true; }
                catch { anyOn = true; }
            }
            if (!anyOn) return FirewallStatus.Ok;

            bool allow = false, block = false;
            foreach (dynamic r in pol.Rules)
            {
                try
                {
                    if ((int)r.Direction != DirIn || !(bool)r.Enabled) continue;
                    string? app = r.ApplicationName;
                    if (string.IsNullOrEmpty(app) || !SamePath(app, exePath)) continue;
                    int prof = r.Profiles;
                    if (prof != ProfilesAll && (prof & current) == 0) continue;
                    int proto = r.Protocol;
                    if (proto != ProtoTcp && proto != ProtoAny) continue;
                    if ((int)r.Action == ActionBlock) block = true;
                    else if (PortsCover((string?)r.LocalPorts, PhoneServer.FirstPort)) allow = true;
                }
                catch { }
            }
            return block ? FirewallStatus.Blocked : allow ? FirewallStatus.Ok : FirewallStatus.Missing;
        }
        catch
        {
            return FirewallStatus.Ok;   // không đọc được thì đừng làm phiền người dùng
        }
    }

    private static bool SamePath(string a, string b)
    {
        try
        {
            a = Environment.ExpandEnvironmentVariables(a);
            return string.Equals(System.IO.Path.GetFullPath(a), System.IO.Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase);
        }
        catch { return false; }
    }

    /// <summary>"*", "47821-47830", "80,443,47821"...</summary>
    public static bool PortsCover(string? ports, int port)
    {
        if (string.IsNullOrWhiteSpace(ports) || ports.Trim() == "*") return true;
        foreach (var part in ports.Split(','))
        {
            var p = part.Trim();
            int dash = p.IndexOf('-');
            if (dash > 0
                && int.TryParse(p[..dash], out var lo) && int.TryParse(p[(dash + 1)..], out var hi)
                && port >= lo && port <= hi) return true;
            if (int.TryParse(p, out var one) && one == port) return true;
        }
        return false;
    }

    /// <summary>
    /// Xoá luật inbound cũ của exe (kể cả luật Chặn), thêm luật cho phép — một lần UAC.
    /// Người dùng huỷ UAC → false, không ném lỗi.
    /// </summary>
    public static async Task<bool> FixAsync(string exePath)
    {
        var args = "/c netsh advfirewall firewall delete rule name=all dir=in program=\"" + exePath + "\""
                   + " & netsh advfirewall firewall add rule name=\"" + RuleName + "\" dir=in action=allow"
                   + " program=\"" + exePath + "\" protocol=TCP localport="
                   + PhoneServer.FirstPort + "-" + PhoneServer.LastPort
                   + " remoteip=localsubnet profile=any";
        try
        {
            using var p = Process.Start(new ProcessStartInfo("cmd.exe", args)
            {
                UseShellExecute = true,
                Verb = "runas",
                WindowStyle = ProcessWindowStyle.Hidden,
            });
            if (p is null) return false;
            await p.WaitForExitAsync();
            PhoneHub.Log("tường lửa: đã thêm luật (exit " + p.ExitCode + ")");
            return Check(exePath) == FirewallStatus.Ok;
        }
        catch (Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            return false;   // bấm Không ở hộp UAC
        }
        catch (Exception ex)
        {
            PhoneHub.Log("tường lửa: lỗi " + ex.GetType().Name);
            return false;
        }
    }
}
