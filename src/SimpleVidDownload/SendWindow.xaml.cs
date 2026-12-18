using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;
using SimpleVidDownload.Services;
using SimpleVidDownload.Services.Companion;
using SimpleVidDownload.Services.Phone;

namespace SimpleVidDownload;

/// <summary>
/// Cửa sổ gửi sang điện thoại: mã QR + địa chỉ, chọn mạng, danh sách video (Giữ lại / Chuyển định
/// dạng), điện thoại đang nhận, Phát Wi-Fi từ máy tính, chép qua cáp USB. Đóng cửa sổ = kết thúc phiên.
/// Chạy được cả trong agent (không có App): tự gộp Theme.xaml trước InitializeComponent.
/// </summary>
public partial class SendWindow : Window
{
    private readonly PhoneSession _s;
    private readonly DispatcherTimer _tick;
    private readonly DispatcherTimer _usbTimer;
    private readonly CancellationTokenSource _closing = new();
    private readonly long _openedAt = Environment.TickCount64;
    private readonly Dictionary<string, ItemRow> _rows = [];
    private bool _dirty = true;
    private bool _netLoading;
    private FirewallStatus _fw = FirewallStatus.Ok;
    private string? _fwResult;
    private string? _hsUnavailable;
    private CancellationTokenSource? _usbCts;
    private bool _usbBusy, _usbListing;
    private string _usbSig = "";
    private string? _qrFor;

    public SendWindow(PhoneSession session, bool topmost = false)
    {
        _s = session;
        // agent không có App → không có Application.Resources: gộp Theme.xaml vào cửa sổ
        if (Application.Current is null)
        {
            _ = System.IO.Packaging.PackUriHelper.UriSchemePack; // đăng ký "pack://" khi chưa có App
            Resources.MergedDictionaries.Add(new ResourceDictionary
            {
                Source = new Uri("pack://application:,,,/DCDownload;component/Theme.xaml", UriKind.Absolute),
            });
        }
        InitializeComponent();
        Topmost = topmost;
        ContentRendered += (_, _) => Topmost = false; // lên trên trình duyệt một lần, rồi thôi

        ApplyTexts();
        LoadNetworks();

        _s.Changed += OnSessionChanged;
        _tick = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(500) };
        _tick.Tick += (_, _) => Refresh();
        _tick.Start();
        _usbTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) }; // R11: thấy máy trong vòng 5 s
        _usbTimer.Tick += (_, _) => _ = RefreshUsbAsync();
        _usbTimer.Start();

        Drop += OnDrop;
        DragOver += OnDragOver;
        LstItems.SelectionChanged += (_, _) => _dirty = true;

        _hsUnavailable = Hotspot.CheckAvailable();
        _ = CheckFirewallAsync();
        _ = RefreshUsbAsync();
        Refresh();
    }

    // ================= chữ =================

    public void ApplyTexts()
    {
        Title = Loc.T("sndTitle");
        LblScan.Text = Loc.T("sndScan");
        LblScanSub.Text = Loc.T("sndScanSub");
        LblUrl.Text = Loc.T("sndUrl");
        BtnCopy.Content = Loc.T("sndCopy");
        LblNetwork.Text = Loc.T("sndNetwork");
        CboNet.ToolTip = Loc.T("sndNetworkTip");
        LblNoNet.Text = Loc.T("sndNoNetwork");
        LblPublic.Text = Loc.T("sndPublicNet");
        LblFirewall.Text = Loc.T("sndFirewall");
        BtnFirewall.Content = Loc.T("sndFirewallBtn");
        LblItems.Text = Loc.T("sndItems");
        BtnAdd.Content = Loc.T("sndAdd");
        LblDrop.Text = Loc.T("sndDrop");
        LblReceivers.Text = Loc.T("sndReceivers");
        LblHelpTitle.Text = Loc.T("sndHelpTitle");
        LblHelp.Text = Loc.T("sndHelp");
        LblHsTitle.Text = Loc.T("hsTitle");
        LblHsSub.Text = Loc.T("hsSub");
        LblHsStep1.Text = Loc.T("hsStep1");
        LblHsStep2.Text = Loc.T("hsStep2");
        LblHsKeep.Text = Loc.T("hsKeep");
        LblHsPhone.Text = Loc.T("hsPhoneHotspot");
        LblUsbTitle.Text = Loc.T("usbTitle");
        LblUsbHint.Text = Loc.T("usbHint");
        BtnUsbCancel.Content = Loc.T("usbCancel");
        BtnClose.Content = Loc.T("sndClose");
        _usbSig = ""; // vẽ lại hàng USB bằng ngôn ngữ mới
        _rows.Clear();
        LstItems.Items.Clear();
        _dirty = true;
    }

    /// <summary>Phiên đang mở được thêm mục từ nơi khác (agent / cửa sổ chính): đưa cửa sổ lên trên.</summary>
    public void BringToFront()
    {
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Show();
        Topmost = true;
        Activate();
        Topmost = false;
    }

    private void OnSessionChanged()
    {
        _dirty = true;
        if (_s.State == SessionState.Ended)
            Dispatcher.BeginInvoke(() => { if (IsLoaded) Close(); });
    }

    // ================= mạng + mã QR =================

    private void LoadNetworks(string? preferAddress = null)
    {
        _netLoading = true;
        try
        {
            var list = LanPicker.Candidates();
            CboNet.Items.Clear();
            foreach (var c in list) CboNet.Items.Add(c);
            LanChoice? pick = null;
            if (preferAddress is not null) pick = list.FirstOrDefault(c => c.Address.ToString() == preferAddress);
            pick ??= list.FirstOrDefault(c => _s.Network is not null && c.Address.Equals(_s.Network.Address));
            pick ??= list.FirstOrDefault();
            CboNet.SelectedItem = pick;
            _s.Network = pick;
        }
        finally { _netLoading = false; }
        UpdateQr();
    }

    private void CboNet_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_netLoading) return;
        if (CboNet.SelectedItem is LanChoice c)
        {
            _s.Network = c;
            _s.Touch();
            UpdateQr();
        }
    }

    private void UpdateQr()
    {
        var url = _s.Url;
        var net = _s.Network;
        BoxNoNet.Visibility = net is null ? Visibility.Visible : Visibility.Collapsed;
        BoxPublic.Visibility = net is { IsPublic: true } ? Visibility.Visible : Visibility.Collapsed;
        TxtUrl.Text = url;
        BtnCopy.IsEnabled = url.Length > 0;
        if (url.Length == 0)
        {
            ImgQr.Source = null;
            LblQrNone.Text = _s.State == SessionState.Failed ? Loc.T("sndPortFail") : Loc.T("sndNoNetwork");
            LblQrNone.Visibility = Visibility.Visible;
            _qrFor = null;
            return;
        }
        LblQrNone.Visibility = Visibility.Collapsed;
        if (_qrFor != url)
        {
            ImgQr.Source = QrImage.Create(url);
            _qrFor = url;
        }
    }

    private void BtnCopy_Click(object sender, RoutedEventArgs e)
    {
        try { Clipboard.SetText(_s.Url); } catch { }
    }

    // ================= tường lửa (FR-012) =================

    private async Task CheckFirewallAsync()
    {
        var exe = Environment.ProcessPath ?? "";
        _fw = await Task.Run(() => FirewallRule.Check(exe));
        _dirty = true;
    }

    private async void BtnFirewall_Click(object sender, RoutedEventArgs e)
    {
        BtnFirewall.IsEnabled = false;
        var ok = await FirewallRule.FixAsync(Environment.ProcessPath ?? "");
        _fwResult = ok ? Loc.T("sndFirewallOk") : Loc.T("sndFirewallDenied");
        if (ok) _fw = await Task.Run(() => FirewallRule.Check(Environment.ProcessPath ?? ""));
        if (ok && _fw != FirewallStatus.Ok) _fw = FirewallStatus.Ok; // luật vừa thêm: tin netsh
        BtnFirewall.IsEnabled = true;
        _dirty = true;
        Refresh();
    }

    // ================= vẽ lại =================

    private sealed class ItemRow
    {
        public required Grid Root;
        public required Image Thumb;
        public required TextBlock Name, Line, Warn;
        public required ProgressBar Bar;
        public required Button Keep, Convert;
        public string? ThumbPath;
    }

    private void Refresh()
    {
        if (!IsVisible && !_dirty) return;
        List<PhoneItem> items;
        lock (_s.Sync) items = _s.Items.ToList();

        // --- danh sách video ---
        var seen = new HashSet<string>();
        foreach (var it in items)
        {
            seen.Add(it.Id);
            if (!_rows.TryGetValue(it.Id, out var row))
            {
                row = MakeRow(it);
                _rows[it.Id] = row;
                LstItems.Items.Add(row.Root);
            }
            UpdateRow(row, it);
        }
        foreach (var id in _rows.Keys.Where(k => !seen.Contains(k)).ToList())
        {
            LstItems.Items.Remove(_rows[id].Root);
            _rows.Remove(id);
        }
        long total = items.Where(i => i.State == ItemState.Ready).Sum(i => i.Size);
        LblTotal.Text = items.Count == 0 ? "" : Loc.T("sndTotal", items.Count, Size(total));

        // --- điện thoại đang nhận ---
        RefreshReceivers(items);

        // --- tường lửa ---
        BoxFirewall.Visibility = _fw != FirewallStatus.Ok || _fwResult is not null ? Visibility.Visible : Visibility.Collapsed;
        LblFirewall.Text = _fwResult ?? Loc.T("sndFirewall");
        BtnFirewall.Visibility = _fw != FirewallStatus.Ok ? Visibility.Visible : Visibility.Collapsed;

        // --- Wi-Fi tạm ---
        RefreshHotspot();

        // --- mã QR (cổng / mạng có thể đổi) ---
        UpdateQr();

        // --- dòng trạng thái ---
        var notice = _s.Notice;
        if (!string.IsNullOrEmpty(notice))
        {
            LblMsg.Text = notice;
            LblMsg.Visibility = Visibility.Visible;
        }
        LblStatus.Text = _s.State switch
        {
            SessionState.Failed => Loc.T("sndPortFail"),
            SessionState.Ended => Loc.T("sndEnded"),
            _ => items.Count > 0 && items.All(i => i.State == ItemState.Ready && _s.ReceivedByAnyone(i))
                ? Loc.T("sndAllSent")
                : Loc.T("sndSharing"),
        };
        _dirty = false;
    }

    private ItemRow MakeRow(PhoneItem it)
    {
        var grid = new Grid { Margin = new Thickness(0, 3, 0, 3), Tag = it.Id };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var thumbBox = new Border
        {
            Width = 96, Height = 54, CornerRadius = new CornerRadius(5), ClipToBounds = true,
            VerticalAlignment = VerticalAlignment.Top,
        };
        thumbBox.SetResourceReference(Border.BackgroundProperty, "Sunken");
        var img = new Image { Stretch = Stretch.UniformToFill };
        thumbBox.Child = img;
        grid.Children.Add(thumbBox);

        var mid = new StackPanel { Margin = new Thickness(10, 0, 8, 0) };
        Grid.SetColumn(mid, 1);
        var name = new TextBlock { FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis };
        var line = new TextBlock { FontSize = 12, Margin = new Thickness(0, 2, 0, 0), TextWrapping = TextWrapping.Wrap };
        line.SetResourceReference(TextBlock.ForegroundProperty, "Muted");
        var warn = new TextBlock { FontSize = 12, Margin = new Thickness(0, 2, 0, 0), TextWrapping = TextWrapping.Wrap };
        warn.SetResourceReference(TextBlock.ForegroundProperty, "Warn");
        var bar = new ProgressBar { Height = 4, Minimum = 0, Maximum = 1, Margin = new Thickness(0, 4, 0, 0) };
        mid.Children.Add(name);
        mid.Children.Add(line);
        mid.Children.Add(bar);
        mid.Children.Add(warn);
        grid.Children.Add(mid);

        var btns = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        Grid.SetColumn(btns, 2);
        var keep = new Button { Content = Loc.T("sndKeep"), Padding = new Thickness(9, 4, 9, 4), FontSize = 12 };
        keep.SetResourceReference(StyleProperty, "BtnGhost");
        keep.Click += (_, _) => KeepItem(it.Id);
        var conv = new Button
        {
            Content = Loc.T("sndConvert"), ToolTip = Loc.T("sndConvertTip"), Padding = new Thickness(9, 4, 9, 4),
            FontSize = 12, Margin = new Thickness(0, 4, 0, 0),
        };
        conv.SetResourceReference(StyleProperty, "BtnGhost");
        conv.Click += (_, _) => _ = ConvertItemAsync(it.Id);
        btns.Children.Add(keep);
        btns.Children.Add(conv);
        grid.Children.Add(btns);

        return new ItemRow { Root = grid, Thumb = img, Name = name, Line = line, Warn = warn, Bar = bar, Keep = keep, Convert = conv };
    }

    private void UpdateRow(ItemRow row, PhoneItem it)
    {
        string name;
        double? progress;
        string? thumb, err;
        bool temp, kept, ready, convertible, iosBad, androidBad;
        ItemState st;
        long size;
        lock (_s.Sync)
        {
            name = it.Name; st = it.State; progress = it.Progress; thumb = it.Thumb; err = it.ErrorCode;
            temp = it.Temp; kept = it.Kept; size = it.Size;
            ready = st == ItemState.Ready;
            iosBad = it.IosOk == false;
            androidBad = it.AndroidOk == false;
            // đã có bản chuyển (hoặc đang chuyển) thì thôi hiện nút
            convertible = ready && (iosBad || androidBad) && it.ConvertedFrom is null
                && !_s.Items.Any(o => o.ConvertedFrom == it.Id && o.State != ItemState.Failed);
        }
        row.Name.Text = name;
        row.Name.ToolTip = name;

        var parts = new List<string>();
        switch (st)
        {
            case ItemState.Preparing:
                parts.Add(Loc.T("sndPreparing", (int)Math.Round((progress ?? 0) * 100)));
                break;
            case ItemState.Converting:
                parts.Add(Loc.T("sndConverting", (int)Math.Round((progress ?? 0) * 100)));
                break;
            case ItemState.Failed:
                parts.Add(Loc.T("sndItemFailed", err == ErrorCodes.FileGone ? Loc.T("phErrGone") : Loc.T("phErrFailed")));
                break;
            default:
                parts.Add(Size(size));
                if (_s.ReceivedByAnyone(it)) parts.Add(Loc.T("sndReceived"));
                if (kept) parts.Add(Loc.T("sndKeptShort"));
                else if (temp) parts.Add(Loc.T("sndTempNote"));
                break;
        }
        row.Line.Text = string.Join("  ·  ", parts);
        row.Line.SetResourceReference(TextBlock.ForegroundProperty, st == ItemState.Failed ? "Bad" : "Muted");

        row.Bar.Visibility = st is ItemState.Preparing or ItemState.Converting ? Visibility.Visible : Visibility.Collapsed;
        row.Bar.IsIndeterminate = progress is null;
        row.Bar.Value = progress ?? 0;

        var warns = new List<string>();
        if (ready && iosBad) warns.Add(Loc.T("sndIosWarn"));
        if (ready && androidBad) warns.Add(Loc.T("sndAndroidWarn"));
        row.Warn.Text = string.Join("   ", warns);
        row.Warn.Visibility = warns.Count > 0 ? Visibility.Visible : Visibility.Collapsed;

        row.Keep.Visibility = ready && temp && !kept ? Visibility.Visible : Visibility.Collapsed;
        row.Convert.Visibility = convertible ? Visibility.Visible : Visibility.Collapsed;

        if (thumb is not null && row.ThumbPath != thumb)
        {
            row.ThumbPath = thumb;
            row.Thumb.Source = LoadThumb(thumb);
        }
    }

    /// <summary>Đọc ảnh thu nhỏ vào RAM (OnLoad) để không giữ file — thư mục phiên còn phải xoá được.</summary>
    private static ImageSource? LoadThumb(string path)
    {
        try
        {
            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            bmp.CreateOptions = BitmapCreateOptions.IgnoreImageCache;
            bmp.DecodePixelWidth = 192;
            bmp.UriSource = new Uri(path);
            bmp.EndInit();
            bmp.Freeze();
            return bmp;
        }
        catch { return null; }
    }

    private void RefreshReceivers(List<PhoneItem> items)
    {
        var lines = new List<(string Head, List<string> Sub)>();
        lock (_s.Sync)
        {
            foreach (var r in _s.Receivers.Values.OrderBy(r => r.LastSeen))
            {
                var head = string.IsNullOrEmpty(r.Label) ? $"{Loc.T("sndDevice")} {r.Ip}" : $"{r.Label}  ({r.Ip})";
                var bps = r.SpeedBps;
                if (bps > 0) head += $"  ·  {Size(bps)}/s";
                var sub = new List<string>();
                foreach (var it in items)
                {
                    if (it.State != ItemState.Ready || it.Size <= 0) continue;
                    if (!r.Ranges.TryGetValue(it.Id, out var rs)) continue;
                    if (rs.Covers(it.Size)) sub.Add($"{it.Name}  {Loc.T("sndReceived")}");
                    else sub.Add(Loc.T("sndRecvLine", it.Name, (int)Math.Floor(rs.Fraction(it.Size) * 100)));
                }
                lines.Add((head, sub));
            }
        }

        PanelReceivers.Children.Clear();
        if (lines.Count == 0)
        {
            var none = new TextBlock { Text = Loc.T("sndNoReceivers") };
            none.SetResourceReference(TextBlock.ForegroundProperty, "Faint");
            PanelReceivers.Children.Add(none);
        }
        foreach (var (head, sub) in lines)
        {
            var sp = new StackPanel { Margin = new Thickness(0, 2, 0, 4) };
            sp.Children.Add(new TextBlock { Text = "📱 " + head, FontWeight = FontWeights.SemiBold });
            foreach (var s in sub)
            {
                var tb = new TextBlock
                {
                    Text = s, FontSize = 12, Margin = new Thickness(22, 1, 0, 0), TextTrimming = TextTrimming.CharacterEllipsis,
                };
                tb.SetResourceReference(TextBlock.ForegroundProperty, "Muted");
                sp.Children.Add(tb);
            }
            PanelReceivers.Children.Add(sp);
        }

        // FR-014: 20 s mà chưa điện thoại nào vào → hướng dẫn gỡ rối
        bool showHelp = lines.Count == 0 && _s.State == SessionState.Sharing
            && Environment.TickCount64 - _openedAt > 20_000;
        BoxHelp.Visibility = showHelp ? Visibility.Visible : Visibility.Collapsed;
    }

    // ================= Giữ lại / chuyển định dạng =================

    private void KeepItem(string id)
    {
        try
        {
            _s.Keep(id);
            var it = _s.Find(id);
            string? path;
            lock (_s.Sync) path = it?.Path;
            ShowMsg(Loc.T("sndKept", path ?? ""), warn: false);
        }
        catch (Exception ex)
        {
            ShowMsg(Loc.T("sndKeepFail", ex.Message));
        }
        Refresh();
    }

    private async Task ConvertItemAsync(string id)
    {
        var src = _s.Find(id);
        if (src is null) return;
        string? path, dir;
        bool temp;
        lock (_s.Sync)
        {
            if (src.State != ItemState.Ready || src.Path is null) return;
            path = src.Path;
            temp = src.Temp;
        }
        // bản tạm (Tải về điện thoại) → thư mục phiên, cũng là bản tạm; file thật → đặt cạnh file gốc
        dir = temp ? _s.EnsureTempDir() : Path.GetDirectoryName(path);
        if (dir is null) return;
        var name = Path.GetFileNameWithoutExtension(path) + " (điện thoại).mp4";
        var conv = _s.AddPending("conv-" + id, name, temp, ItemOwner.App, ItemState.Converting, convertedFrom: id);
        lock (_s.Sync) conv.KeepFolder = src.KeepFolder;
        Refresh();

        var progress = new Progress<double>(p => _s.SetProgress(conv.Id, p));
        string? outPath = null;
        try { outPath = await MediaCompat.ConvertAsync(path, dir, progress, _closing.Token); }
        catch { }
        if (_closing.IsCancellationRequested) return;
        if (outPath is null)
        {
            _s.Remove(conv.Id);
            ShowMsg(Loc.T("sndConvertFail"));
            PhoneHub.Log($"phiên {_s.Id}: chuyển định dạng {id} thất bại");
            return;
        }
        var bad = _s.SetReady(conv.Id, outPath);
        if (bad is not null) ShowMsg(Loc.T("sndConvertFail"));
    }

    // ================= thêm video =================

    private void BtnAdd_Click(object sender, RoutedEventArgs e)
    {
        var exts = string.Join(";", PhoneSession.MediaExtensions.Select(x => "*" + x));
        var dlg = new OpenFileDialog
        {
            Multiselect = true,
            Filter = $"{Loc.T("sndItems")} ({exts})|{exts}|*.*|*.*",
            InitialDirectory = PhoneSession.DownloadFolder(),
        };
        if (dlg.ShowDialog(this) == true) AddPaths(dlg.FileNames);
    }

    private void OnDragOver(object sender, DragEventArgs e)
    {
        e.Effects = e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None;
        e.Handled = true;
    }

    private void OnDrop(object sender, DragEventArgs e)
    {
        if (e.Data.GetData(DataFormats.FileDrop) is string[] files) AddPaths(files);
    }

    private void AddPaths(IEnumerable<string> paths)
    {
        var skipped = AddFiles(_s, paths);
        if (skipped.Count > 0) ShowMsg(Loc.T("sndSkipped", string.Join(", ", skipped)));
        else LblMsg.Visibility = Visibility.Collapsed;
        Refresh();
    }

    /// <summary>
    /// Thêm file có sẵn của người dùng (không phải bản tạm — không bao giờ xoá). Thư mục thì lấy các file
    /// media ngay trong đó. Trả tên các file bị bỏ qua (FR-024).
    /// </summary>
    public static List<string> AddFiles(PhoneSession s, IEnumerable<string> paths)
    {
        var skipped = new List<string>();
        foreach (var raw in paths)
        {
            var p = raw;
            try { p = Path.GetFullPath(raw); } catch { }
            if (Directory.Exists(p))
            {
                IEnumerable<string> inside = [];
                try { inside = Directory.EnumerateFiles(p).Where(f => PhoneSession.MediaExtensions.Contains(Path.GetExtension(f))).ToList(); }
                catch { }
                foreach (var f in inside) TryAdd(f);
                continue;
            }
            TryAdd(p);
        }
        return skipped;

        void TryAdd(string f)
        {
            // đã có trong phiên (bấm Gửi sang điện thoại hai lần) → không thêm trùng
            lock (s.Sync)
                if (s.Items.Any(i => string.Equals(i.Path, f, StringComparison.OrdinalIgnoreCase))) return;
            try { s.AddFile(f, null, temp: false, ItemOwner.App); }
            catch { skipped.Add(Path.GetFileName(f)); }
        }
    }

    private void ShowMsg(string text, bool warn = true)
    {
        _s.Notice = null;
        LblMsg.Text = text;
        LblMsg.SetResourceReference(TextBlock.ForegroundProperty, warn ? "Warn" : "Go");
        LblMsg.Visibility = Visibility.Visible;
    }

    // ================= Wi-Fi tạm (FR-016..019) =================

    private void RefreshHotspot()
    {
        var hs = _s.Hotspot;
        var st = hs?.State ?? HotspotState.Off;
        if (_hsUnavailable is not null)
        {
            BtnHotspot.Content = Loc.T("hsStart");
            BtnHotspot.IsEnabled = false;
            LblHsReason.Text = Loc.T(_hsUnavailable);
            PanelHsOn.Visibility = Visibility.Collapsed;
            LblHsPhone.Visibility = Visibility.Visible;
            return;
        }
        BtnHotspot.IsEnabled = st != HotspotState.Starting;
        BtnHotspot.Content = st switch
        {
            HotspotState.Starting => Loc.T("hsStarting"),
            HotspotState.On => Loc.T("hsStop"),
            _ => Loc.T("hsStart"),
        };
        LblHsReason.Text = st == HotspotState.Failed || st == HotspotState.Unavailable
            ? Loc.T(hs?.Reason ?? "hsFailed") : "";
        LblHsPhone.Visibility = st is HotspotState.Failed or HotspotState.Unavailable ? Visibility.Visible : Visibility.Collapsed;
        PanelHsOn.Visibility = st == HotspotState.On ? Visibility.Visible : Visibility.Collapsed;
    }

    private async void BtnHotspot_Click(object sender, RoutedEventArgs e)
    {
        var cur = _s.Hotspot;
        if (cur is { State: HotspotState.On or HotspotState.Starting })
        {
            cur.Stop();
            _s.Hotspot = null;
            PhoneHub.Log($"phiên {_s.Id}: tắt Wi-Fi tạm");
            LoadNetworks();
            Refresh();
            return;
        }

        var hs = new Hotspot();
        _s.Hotspot = hs;
        hs.Changed += () => _dirty = true;
        Refresh();
        bool ok = false;
        try { ok = await hs.StartAsync(); } catch { }
        if (_closing.IsCancellationRequested) { hs.Stop(); return; }
        _s.Touch();
        if (ok)
        {
            PhoneHub.Log($"phiên {_s.Id}: bật Wi-Fi tạm");
            ImgWifi.Source = QrImage.Create(hs.WifiQr);
            TxtHsSsid.Text = Loc.T("hsNetwork", hs.Ssid);
            TxtHsPass.Text = Loc.T("hsPassword", hs.Passphrase);
            // mã tải video phải trỏ vào địa chỉ của máy trên mạng Wi-Fi tạm
            LoadNetworks(hs.Address?.ToString());
            if (hs.Address is not null && (_s.Network is null || !_s.Network.Address.Equals(hs.Address)))
            {
                var c = new LanChoice("hotspot", hs.Address, "Wi-Fi tạm · " + hs.Ssid, LanKind.WifiDirect, false);
                _netLoading = true;
                CboNet.Items.Insert(0, c);
                CboNet.SelectedItem = c;
                _netLoading = false;
                _s.Network = c;
                UpdateQr();
            }
        }
        else
        {
            PhoneHub.Log($"phiên {_s.Id}: không bật được Wi-Fi tạm ({hs.Reason ?? "hsFailed"})");
        }
        Refresh();
    }

    // ================= cáp USB (FR-020) =================

    private async Task RefreshUsbAsync()
    {
        if (_usbBusy || _usbListing || _closing.IsCancellationRequested) return;
        _usbListing = true;
        List<UsbDevice> devs;
        try { devs = await Task.Run(UsbPhone.List); }
        catch { devs = []; }
        finally { _usbListing = false; }
        if (_closing.IsCancellationRequested || _usbBusy) return;

        var sig = string.Join("|", devs.Select(d => $"{d.Id}:{d.Locked}:{d.IsApple}"));
        if (sig == _usbSig) return;
        _usbSig = sig;
        PanelUsb.Children.Clear();
        foreach (var d in devs)
        {
            if (d.IsApple || d.Locked)
            {
                var tb = new TextBlock
                {
                    Text = d.IsApple ? Loc.T("usbIphone", d.FriendlyName) : Loc.T("usbLocked", d.FriendlyName),
                    TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 2, 0, 2),
                };
                tb.SetResourceReference(TextBlock.ForegroundProperty, d.IsApple ? "Muted" : "Warn");
                PanelUsb.Children.Add(tb);
                continue;
            }
            var row = new Grid { Margin = new Thickness(0, 2, 0, 2) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.Children.Add(new TextBlock { Text = "🔌 " + d.FriendlyName, VerticalAlignment = VerticalAlignment.Center });
            var btn = new Button { Content = Loc.T("usbCopy"), Padding = new Thickness(11, 5, 11, 5), Tag = d };
            btn.SetResourceReference(StyleProperty, "BtnBase");
            btn.Click += (_, _) => _ = UsbCopyAsync(d);
            Grid.SetColumn(btn, 1);
            row.Children.Add(btn);
            PanelUsb.Children.Add(row);
        }
    }

    private PhoneItem? PickedItem()
    {
        if (LstItems.SelectedItem is FrameworkElement { Tag: string id })
        {
            var it = _s.Find(id);
            lock (_s.Sync) if (it is { State: ItemState.Ready }) return it;
        }
        lock (_s.Sync)
        {
            var ready = _s.Items.Where(i => i.State == ItemState.Ready).ToList();
            return ready.Count == 1 ? ready[0] : null;
        }
    }

    private async Task UsbCopyAsync(UsbDevice d)
    {
        if (_usbBusy) return;
        var it = PickedItem();
        if (it is null) { LblUsbStatus.Text = Loc.T("usbPick"); return; }
        string path, name;
        lock (_s.Sync) { path = it.Path!; name = it.Name; }

        _usbBusy = true;
        _usbCts = CancellationTokenSource.CreateLinkedTokenSource(_closing.Token);
        foreach (var b in PanelUsb.Children.OfType<Grid>().SelectMany(g => g.Children.OfType<Button>())) b.IsEnabled = false;
        BtnUsbCancel.Visibility = Visibility.Visible;
        PbUsb.Visibility = Visibility.Visible;
        PbUsb.Value = 0;
        LblUsbStatus.Text = Loc.T("usbCopying", name, 0);
        LblUsbStatus.SetResourceReference(TextBlock.ForegroundProperty, "Text");
        var progress = new Progress<double>(p =>
        {
            PbUsb.Value = p;
            LblUsbStatus.Text = Loc.T("usbCopying", name, (int)Math.Floor(p * 100));
            _s.Touch();
        });
        string result;
        string brush = "Go";
        try
        {
            await UsbPhone.CopyAsync(d.Id, path, progress, _usbCts.Token);
            result = Loc.T("usbDone", d.FriendlyName);
            PhoneHub.Log($"phiên {_s.Id}: chép qua USB xong ({new FileInfo(path).Length / 1048576.0:0.0} MB)");
        }
        catch (OperationCanceledException)
        {
            result = Loc.T("usbCancelled");
            brush = "Muted";
        }
        catch (UsbException ux)
        {
            result = Loc.T(ux.Key, ux.Arg);
            brush = "Bad";
            PhoneHub.Log($"phiên {_s.Id}: chép qua USB lỗi {ux.Key}");
        }
        catch (Exception ex)
        {
            result = Loc.T("usbFailed", ex.Message);
            brush = "Bad";
            PhoneHub.Log($"phiên {_s.Id}: chép qua USB lỗi {ex.GetType().Name}");
        }
        if (_closing.IsCancellationRequested) return;
        _usbBusy = false;
        _usbCts.Dispose();
        _usbCts = null;
        BtnUsbCancel.Visibility = Visibility.Collapsed;
        PbUsb.Visibility = Visibility.Collapsed;
        LblUsbStatus.Text = result;
        LblUsbStatus.SetResourceReference(TextBlock.ForegroundProperty, brush);
        _usbSig = "";
        _ = RefreshUsbAsync();
    }

    private void BtnUsbCancel_Click(object sender, RoutedEventArgs e) => _usbCts?.Cancel();

    // ================= đóng =================

    private void BtnClose_Click(object sender, RoutedEventArgs e) => Close();

    protected override void OnClosed(EventArgs e)
    {
        _tick.Stop();
        _usbTimer.Stop();
        _s.Changed -= OnSessionChanged;
        try { _closing.Cancel(); } catch { }
        try { _usbCts?.Cancel(); } catch { }
        ImgQr.Source = null;
        foreach (var r in _rows.Values) r.Thumb.Source = null;
        _s.End();
        base.OnClosed(e);
    }

    private static string Size(long bytes)
    {
        string[] u = ["B", "KB", "MB", "GB", "TB"];
        double v = bytes;
        int i = 0;
        while (v >= 1024 && i < u.Length - 1) { v /= 1024; i++; }
        return i == 0 ? $"{bytes} B" : $"{v:0.#} {u[i]}";
    }
}
