namespace SimpleVidDownload.Services;

public enum Lang { Vi, En }

/// <summary>
/// Toàn bộ chữ hiển thị của app, hai thứ tiếng. Mỗi cửa sổ có hàm ApplyTexts() đọc từ đây,
/// gọi lại khi người dùng đổi ngôn ngữ.
/// </summary>
public static class Loc
{
    public static Lang Current { get; set; } = Lang.Vi;

    public static string T(string key) =>
        S.TryGetValue(key, out var v) ? (Current == Lang.Vi ? v[0] : v[1]) : key;

    public static string T(string key, params object[] args) => string.Format(T(key), args);

    /// <summary>Mọi khoá bắt đầu bằng prefix, theo ngôn ngữ hiện tại (trang điện thoại lấy khoá ph*).</summary>
    public static Dictionary<string, string> WithPrefix(string prefix) =>
        S.Where(kv => kv.Key.StartsWith(prefix, StringComparison.Ordinal))
         .ToDictionary(kv => kv.Key, kv => Current == Lang.Vi ? kv.Value[0] : kv.Value[1]);

    private static readonly Dictionary<string, string[]> S = new()
    {
        // --- cửa sổ chính ---
        ["title"]        = ["DCDownload — dán link là xong", "DCDownload — paste a link, done"],
        ["appName"]      = ["DCDownload", "DCDownload"],
        ["tagline"]      = ["dán link là xong", "paste a link, done"],
        ["update"]       = ["Cập nhật engine", "Update engine"],
        ["updateTip"]    = ["Cập nhật yt-dlp lên bản mới nhất — bấm khi YouTube đột nhiên tải lỗi",
                            "Update yt-dlp to the latest build — press this when YouTube suddenly breaks"],
        ["extInstall"]   = ["Cài tiện ích trình duyệt", "Install browser extension"],
        ["extInstallTip"] = ["Kết nối DCDownload với Chrome / Edge / Cốc Cốc để tải video ngay trong trình duyệt",
                             "Connect DCDownload to Chrome / Edge / Coc Coc to download videos right from the browser"],
        ["extOpened"]    = ["Đã mở trang tiện ích của {0}.", "The extensions page of {0} is open."],
        ["extOpenSelf"]  = ["Gõ chrome://extensions vào thanh địa chỉ (Edge: edge://extensions).",
                            "Type chrome://extensions in the address bar (Edge: edge://extensions)."],
        ["extInstallSteps"] = ["Đã kết nối DCDownload với trình duyệt. Còn 2 cú bấm để nạp tiện ích:\n\n"
                               + "{1}\n"
                               + "1. Bật Developer mode (Chế độ dành cho nhà phát triển).\n"
                               + "2. Bấm Load unpacked (Tải tiện ích đã giải nén) → Ctrl+V → Select Folder.\n"
                               + "(Đường dẫn đã copy sẵn: {0})\n\n"
                               + "Nạp xong, khởi động lại trình duyệt một lần.",
                               "DCDownload is now connected to your browser. Two clicks left to load the extension:\n\n"
                               + "{1}\n"
                               + "1. Turn on Developer mode.\n"
                               + "2. Click Load unpacked → Ctrl+V → Select Folder.\n"
                               + "(The path is already copied: {0})\n\n"
                               + "Restart the browser once when done."],
        ["extRegFail"]   = ["Không ghi được đăng ký cầu nối với trình duyệt (registry HKCU) — thử chạy lại DCDownload rồi bấm lại.",
                            "Could not register the browser bridge (HKCU registry) — restart DCDownload and try again."],
        ["extNoFolder"]  = ["Không tìm thấy thư mục extension cạnh DCDownload.exe — hãy cài lại DCDownload.",
                            "The extension folder next to DCDownload.exe is missing — please reinstall DCDownload."],

        ["lblLink"]      = ["Link video", "Video link"],
        ["urlHint"]      = ["Dán link video vào đây rồi bấm Enter...", "Paste a video link here and press Enter..."],
        ["paste"]        = ["Dán link", "Paste"],

        ["lblQuality"]   = ["Chất lượng", "Quality"],
        ["q0"]           = ["Tốt nhất — 4K nếu có", "Best — 4K if available"],
        ["q1"]           = ["Tối đa 1440p (2K)", "Up to 1440p (2K)"],
        ["q2"]           = ["Tối đa 1080p", "Up to 1080p"],
        ["q3"]           = ["Tối đa 720p", "Up to 720p"],
        ["q4"]           = ["Tối đa 480p", "Up to 480p"],
        ["q5"]           = ["Chỉ lấy âm thanh (MP3)", "Audio only (MP3)"],
        ["qualityTip"]   = ["4K chỉ tải được nếu video gốc có; không có thì tự lùi xuống mức cao nhất sẵn có.\nFile 4K rất nặng — một phim 10 phút có thể hơn 1 GB.",
                            "4K only works if the source has it; otherwise it falls back to the highest available.\n4K files are large — a 10-minute video can exceed 1 GB."],

        ["playlist"]     = ["Tải cả playlist", "Whole playlist"],
        ["playlistTip"]  = ["Dán link playlist và tải toàn bộ", "Paste a playlist link to grab all of it"],
        ["cookie"]       = ["Dùng cookie", "Use cookies"],
        ["cookieTip"]    = ["Cho video riêng tư hoặc giới hạn tuổi — nên chọn edge hoặc firefox",
                            "For private or age-restricted videos — prefer edge or firefox"],

        // --- nâng cấp bằng AI ---
        ["lblUpscale"]   = ["Nâng cấp", "Upscale"],
        ["upscale"]      = ["Nâng độ phân giải bằng AI", "Upscale with AI"],
        ["upscaleTip"]   = ["Chỉ dùng khi video gốc không có bản nào nét hơn.\nAI thêm chi tiết thật, nhưng CHẬM: video 1 phút mất khoảng 2 phút xử lý.\nFile gốc vẫn được giữ nguyên.",
                            "Only worth it when the source has nothing sharper.\nThe AI adds real detail but is SLOW: about 2 minutes of work per minute of video.\nThe original file is kept."],
        ["upscaleNoGpu"] = ["GPU của máy không chạy được AI upscale (GPU not meet requirements)",
                            "This machine's GPU does not meet the requirements for AI upscaling"],
        ["upscaleNoTool"]= ["Chưa có công cụ AI — chạy setup.ps1 để tải về",
                            "The AI tool is missing — run setup.ps1 to fetch it"],
        ["upscaleCheck"] = ["Đang kiểm tra GPU...", "Checking the GPU..."],
        ["u0"]           = ["lên 1080p", "to 1080p"],
        ["u1"]           = ["lên 1440p (2K)", "to 1440p (2K)"],
        ["u2"]           = ["lên 4K (2160p)", "to 4K (2160p)"],

        ["probing"]      = ["Đang dò xem nguồn có sẵn chất lượng nào...",
                            "Checking what the source already offers..."],
        ["srcHasIt"]     = ["Nguồn đã có sẵn {0}p — tải thẳng bản gốc, khỏi cần AI.",
                            "The source already has {0}p — downloading it directly, no AI needed."],
        ["srcNeedsAi"]   = ["Nguồn cao nhất chỉ {0}p — sẽ nâng lên {1}p bằng AI sau khi tải.",
                            "The source tops out at {0}p — it will be AI-upscaled to {1}p after downloading."],

        ["upBusy"]       = ["Đang nâng cấp bằng AI... {0}%  (còn ~{1})", "AI upscaling... {0}%  (~{1} left)"],
        ["upSplit"]      = ["Đang chuẩn bị...", "Preparing..."],
        ["upJoin"]       = ["Đang ghép lại...", "Joining the pieces..."],
        ["upDone"]       = ["✅ Nâng cấp xong! Đã lưu: ", "✅ Upscaled! Saved: "],
        ["upFail"]       = ["❌ Nâng cấp thất bại — file tải về vẫn còn nguyên.",
                            "❌ Upscaling failed — your downloaded file is untouched."],
        ["upSkip"]       = ["Video đã đủ nét, không cần nâng cấp.", "The video is already sharp enough; no upscaling needed."],

        ["lblFolder"]    = ["Lưu vào", "Save to"],
        ["browse"]       = ["Chọn...", "Browse..."],
        ["openFolder"]   = ["Mở thư mục", "Open folder"],

        ["download"]     = ["⬇   TẢI XUỐNG", "⬇   DOWNLOAD"],
        ["cancel"]       = ["✖   HỦY", "✖   CANCEL"],
        ["capture"]      = ["🌐  Bắt video từ web", "🌐  Capture from web"],
        ["captureTip"]   = ["Mở trình duyệt nhúng để bắt link video — dùng khi dán link báo Unsupported URL",
                            "Opens an embedded browser to sniff the video link — use it when a link gives Unsupported URL"],

        ["openVideo"]    = ["▶  Mở video", "▶  Open video"],
        ["openVideoTip"] = ["Mở file vừa tải bằng trình phát mặc định",
                            "Open the file you just downloaded in your default player"],
        ["msgFileGone"]  = ["Không tìm thấy file nữa — có thể đã bị di chuyển hoặc xoá:\n{0}",
                            "The file is no longer there — it may have been moved or deleted:\n{0}"],

        // --- bang cuu canh khi tai loi ---
        ["rescueTitle"]  = ["Trang này không tải thẳng được",
                            "This page can't be downloaded directly"],
        ["rescueBody"]   = ["Đừng lo, app vẫn tải được. Bấm nút bên cạnh để mở trang trong trình duyệt, phát video lên rồi app sẽ tự bắt lấy link.",
                            "Not a dead end. Hit the button, play the video in the built-in browser, and the app grabs the link itself."],
        ["rescueTitle2"] = ["Tải không thành công", "The download didn't go through"],
        ["rescueBody2"]  = ["Thử cách khác xem: mở trang trong trình duyệt rồi phát video, app sẽ tự bắt link.",
                            "Try the other way: open the page in the built-in browser and play the video — the app grabs the link itself."],
        ["rescueBtn"]    = ["🌐  Thử cách này", "🌐  Try this instead"],

        ["logHeader"]    = ["NHẬT KÝ", "LOG"],
        ["logOpen"]      = ["Xem đầy đủ", "View full"],
        ["logOpenTip"]   = ["Mở toàn bộ nhật ký — dùng khi cần xem lỗi cho rõ",
                            "Open the full log — handy when you need to read an error properly"],
        ["logWinTitle"]  = ["Nhật ký đầy đủ", "Full log"],
        ["logCopy"]      = ["Copy", "Copy"],
        ["logSave"]      = ["Lưu ra file...", "Save to file..."],
        ["logClose"]     = ["Đóng", "Close"],
        ["logEmpty"]     = ["Chưa có gì trong nhật ký.", "Nothing in the log yet."],
        ["logCopied"]    = ["Đã copy toàn bộ nhật ký.", "Copied the whole log."],
        ["logSavedTo"]   = ["Đã lưu: ", "Saved: "],
        ["logHint"]      = ["Tiến trình tải sẽ hiện ở đây.", "Download progress shows up here."],

        // --- trạng thái ---
        ["ready"]        = ["Sẵn sàng — dán link rồi bấm TẢI XUỐNG (hoặc Enter).",
                            "Ready — paste a link and hit DOWNLOAD (or press Enter)."],
        ["fetching"]     = ["Đang lấy thông tin video...", "Fetching video info..."],
        ["updating"]     = ["Đang cập nhật yt-dlp lên bản mới nhất...", "Updating yt-dlp to the latest build..."],
        ["merging"]      = ["Đang ghép / chuyển đổi file...", "Merging / converting the file..."],
        ["cancelling"]   = ["Đang hủy...", "Cancelling..."],
        ["cancelled"]    = ["Đã hủy tải.", "Download cancelled."],
        ["doneNamed"]    = ["✅ Xong! Đã lưu: ", "✅ Done! Saved: "],
        ["done"]         = ["✅ Xong! File đã lưu vào thư mục.", "✅ Done! The file is in your folder."],
        ["failed"]       = ["❌ Có lỗi — xem chi tiết bên dưới.", "❌ Something went wrong — details below."],
        ["cantRun"]      = ["❌ Không chạy được yt-dlp: ", "❌ Could not run yt-dlp: "],
        ["gotLink"]      = ["✅ Đã lấy link từ trình duyệt. Bấm TẢI XUỐNG.",
                            "✅ Got the link from the browser. Hit DOWNLOAD."],
        ["embedBusy"]    = ["Link nhúng — đang mở player để lấy link video thật...",
                            "Embed page — opening the player to get the real video link..."],
        ["embedOk"]      = ["✅ Đã lấy được link thật, bắt đầu tải...", "✅ Got the real link, starting the download..."],
        ["embedFail"]    = ["❌ Không lấy được link video thật từ trang nhúng.",
                            "❌ Could not get the real video link from that embed page."],
        ["dlVideo"]      = ["Đang tải phần hình...", "Downloading the video track..."],
        ["dlAudio"]      = ["Đang tải phần tiếng...", "Downloading the audio track..."],
        ["mergeAv"]      = ["Đang ghép hình + tiếng thành một file...", "Merging video + audio into one file..."],
        ["mergeFail"]    = ["❌ Ghép hình và tiếng thất bại — xem nhật ký bên dưới.",
                            "❌ Could not merge video and audio — see the log below."],
        ["fragOnly"]     = ["❌ File tải về chỉ là một mảnh giữa video (thiếu phần đầu) nên không phát được — đã xoá.",
                            "❌ The download was only a mid-video fragment (no header) so it can't play — removed."],
        ["rescueTitle3"] = ["File tải về không phát được", "The downloaded file won't play"],
        ["rescueBody3"]  = ["Link vừa chọn chỉ là một khúc của video. Mở lại trang trong trình duyệt, để video phát vài giây rồi chọn dòng [MP4] — app sẽ tự ghép thêm [AUDIO] nếu có.",
                            "That link was only one chunk of the video. Open the page in the browser again, let it play a few seconds, then pick the [MP4] row — the app merges [AUDIO] automatically when present."],

        // --- hộp thoại ---
        ["msgNeedUrl"]   = ["Hãy dán link video vào ô (bắt đầu bằng http/https).",
                            "Paste a video link into the box (it must start with http/https)."],
        ["msgEmbedFail"] = ["Không lấy được link video thật từ trang nhúng này.\n\nCách khác: bấm 🌐 Bắt video từ trang web, mở trang gốc, bấm play rồi chọn link [MP4] hoặc [HLS].",
                            "Could not get the real video link from this embed page.\n\nAlternative: press 🌐 Capture from a web page, open the original page, hit play, then pick the [MP4] or [HLS] link."],
        ["engineOld"]    = ["Engine yt-dlp trong máy là bản {0}, đã cũ {1} ngày.\n\nBản cũ hay làm YouTube tải hỏng, hoặc tải xong mà chỉ ra bản mờ.\n\nCập nhật ngay bây giờ? (khoảng nửa phút)",
                            "The bundled yt-dlp is build {0}, {1} days old.\n\nOld builds often break YouTube, or quietly fall back to the blurriest format.\n\nUpdate right now? (about half a minute)"],
        ["engineOldSt"]  = ["⚠ Engine đã cũ {0} ngày — bấm \"Cập nhật engine\" khi tải hỏng",
                            "⚠ Engine is {0} days old — press \"Update engine\" if downloads break"],
        ["msgNoEngine"]  = ["Thiếu yt-dlp.exe trong:\n{0}\n\nChạy setup.ps1 để tải engine về.",
                            "yt-dlp.exe is missing from:\n{0}\n\nRun setup.ps1 to fetch the engines."],

        // --- cửa sổ bắt video ---
        ["capTitle"]     = ["Bắt video từ trang web", "Capture from a web page"],
        ["capInfo"]      = ["Mở trang video và chờ vài giây — link sẽ tự hiện bên dưới. Nếu chưa thấy thì bấm ▶ play một cái.",
                            "Open the video page and wait a few seconds — links show up below. If nothing appears, hit ▶ play once."],
        ["capCount"]     = ["{0} link bắt được", "{0} link(s) captured"],
        ["capBackTip"]   = ["Quay lại trang trước", "Go back"],
        ["capGo"]        = ["Đi", "Go"],
        ["capUse"]       = ["⬇  Dùng link này để TẢI", "⬇  Use this link"],
        ["capCopy"]      = ["Copy link", "Copy link"],
        ["capAdBlock"]   = ["Chặn quảng cáo", "Block ads"],
        ["capAdBlockTip"]= ["Chặn quảng cáo, banner và cửa sổ bật ngầm. Trang nào hiện thiếu thì bỏ tick.",
                            "Blocks ads, banners and pop-unders. Untick if a page renders wrong."],
        ["capAdsBlocked"]= ["đã chặn {0} quảng cáo", "{0} ads blocked"],
        ["msgNoLink"]    = ["Chưa bắt được link nào.\nHãy bấm ▶ play video trong trang rồi chờ vài giây.",
                            "No link captured yet.\nHit ▶ play on the page and wait a few seconds."],
        ["msgNoWebView"] = ["Không khởi động được trình duyệt nhúng (WebView2).\nMáy có thể chưa cài WebView2 Runtime.",
                            "Could not start the embedded browser (WebView2).\nThe WebView2 Runtime may not be installed."],

        // --- cửa sổ giải mã ---
        ["resTitle"]     = ["Đang lấy link video thật...", "Getting the real video link..."],
        ["resStatus"]    = ["Đang mở player để lấy link video thật. Chờ vài giây, cửa sổ này tự đóng...",
                            "Opening the player to get the real video link. A few seconds — this window closes itself..."],
        ["resRetry"]     = ["Vẫn đang thử... nếu thấy nút ▶ trong khung dưới, bạn bấm giúp một cái.",
                            "Still trying... if you see a ▶ play button below, please click it once."],

        // --- gửi sang điện thoại: nút ở cửa sổ chính ---
        ["sendToPhone"]  = ["📱 Gửi sang điện thoại", "📱 Send to phone"],
        ["sendToPhoneTip"] = ["Quét mã QR bằng camera Android hoặc iPhone để lấy video qua Wi-Fi — điện thoại không cần Internet",
                              "Scan a QR code with an Android or iPhone camera to get the video over Wi-Fi — the phone needs no Internet"],
        ["downloadToPhone"] = ["📱 Tải về điện thoại", "📱 Download to phone"],
        ["downloadToPhoneTip"] = ["Mã QR hiện ngay; máy tính tải xong là điện thoại lấy được. Bản trên máy tự xoá khi đóng cửa sổ gửi (trừ khi bấm Giữ lại).",
                                  "The QR code shows up right away; the phone can grab the video once the PC has it. The PC copy is deleted when you close the send window (unless you press Keep)."],

        // --- cửa sổ gửi ---
        ["sndTitle"]     = ["Gửi sang điện thoại", "Send to phone"],
        ["sndScan"]      = ["Mở camera điện thoại, quét mã này", "Open your phone's camera and scan this code"],
        ["sndScanSub"]   = ["Android hay iPhone đều được. Điện thoại không cần Internet — chỉ cần vào cùng mạng Wi-Fi với máy tính.",
                            "Android or iPhone both work. The phone needs no Internet — just the same Wi-Fi as this PC."],
        ["sndUrl"]       = ["Không quét được? Gõ địa chỉ này vào trình duyệt của điện thoại:",
                            "Can't scan? Type this address into the phone's browser:"],
        ["sndCopy"]      = ["Copy", "Copy"],
        ["sndNetwork"]   = ["Mạng", "Network"],
        ["sndNetworkTip"] = ["Điện thoại phải vào đúng mạng này. Đổi mạng thì mã QR đổi theo.",
                             "The phone must be on this network. Changing it changes the QR code."],
        ["sndNoNetwork"] = ["Máy tính chưa vào mạng Wi-Fi / mạng dây nào. Dùng Phát Wi-Fi từ máy tính bên dưới, hoặc bật Điểm phát sóng (hotspot) trên điện thoại rồi cho máy tính vào mạng đó.",
                            "This PC isn't on any Wi-Fi or wired network. Use Wi-Fi from this PC below, or turn on the phone's hotspot and connect the PC to it."],
        ["sndItems"]     = ["Video gửi đi", "Videos to send"],
        ["sndTotal"]     = ["{0} video · {1}", "{0} video(s) · {1}"],
        ["sndReceivers"] = ["Điện thoại đang nhận", "Phones receiving"],
        ["sndNoReceivers"] = ["Chưa có điện thoại nào mở trang.", "No phone has opened the page yet."],
        ["sndDevice"]    = ["Thiết bị", "Device"],
        ["sndRecvLine"]  = ["{0}: {1}%", "{0}: {1}%"],
        ["sndReceived"]  = ["✓ Đã nhận đủ", "✓ Fully received"],
        ["sndAllSent"]   = ["✅ Đã gửi xong — có thể đóng cửa sổ.", "✅ All sent — you can close this window."],
        ["sndSharing"]   = ["Đang chia sẻ — đóng cửa sổ là dừng.", "Sharing — closing this window stops it."],
        ["sndClose"]     = ["Đóng (dừng gửi)", "Close (stop sharing)"],
        ["sndAdd"]       = ["Thêm video…", "Add videos…"],
        ["sndDrop"]      = ["Kéo thả file video vào đây để gửi thêm", "Drag and drop more video files here"],
        ["sndKeep"]      = ["Giữ lại trên máy tính", "Keep on this PC"],
        ["sndKept"]      = ["Đã giữ lại: {0}", "Kept: {0}"],
        ["sndKeptShort"] = ["đã giữ lại trên máy", "kept on this PC"],
        ["sndKeepFail"]  = ["Không chuyển được file: {0}", "Couldn't move the file: {0}"],
        ["sndTempNote"]  = ["bản tạm — tự xoá khi đóng", "temporary — deleted on close"],
        ["sndPreparing"] = ["Máy tính đang tải… {0}%", "PC is downloading… {0}%"],
        ["sndConverting"] = ["Đang chuyển định dạng… {0}%", "Converting… {0}%"],
        ["sndItemFailed"] = ["Lỗi: {0}", "Failed: {0}"],
        ["sndConvert"]   = ["Chuyển sang định dạng phổ thông", "Convert to a common format"],
        ["sndConvertTip"] = ["Tạo bản H.264/AAC (.mp4) phát được trên mọi điện thoại, đặt cạnh file gốc. File gốc giữ nguyên.",
                             "Makes an H.264/AAC (.mp4) copy that plays on any phone, next to the original. The original is untouched."],
        ["sndIosWarn"]   = ["⚠ Có thể không phát được trên iPhone", "⚠ May not play on iPhone"],
        ["sndAndroidWarn"] = ["⚠ Có thể không phát được trên Android", "⚠ May not play on Android"],
        ["sndConvertFail"] = ["Chuyển định dạng thất bại — file gốc vẫn còn nguyên.",
                              "Conversion failed — the original file is untouched."],
        ["sndPublicNet"] = ["⚠ Windows đang coi mạng này là Công cộng: người khác cùng mạng có thể mở trang nếu biết địa chỉ (địa chỉ có mã bí mật). An toàn hơn: dùng Phát Wi-Fi từ máy tính.",
                            "⚠ Windows treats this network as Public: others on it could open the page if they knew the address (it contains a secret code). Safer: use Wi-Fi from this PC."],
        ["sndFirewall"]  = ["⚠ Tường lửa Windows có thể chặn điện thoại mở trang.", "⚠ Windows Firewall may block the phone from opening the page."],
        ["sndFirewallBtn"] = ["Cho phép trong tường lửa", "Allow through the firewall"],
        ["sndFirewallOk"] = ["Đã cho phép trong tường lửa.", "Allowed through the firewall."],
        ["sndFirewallDenied"] = ["Chưa cho phép (hộp thoại quyền quản trị đã bị huỷ).", "Not allowed (the administrator prompt was cancelled)."],
        ["sndHelpTitle"] = ["Điện thoại không mở được trang?", "Phone can't open the page?"],
        ["sndHelp"]      = ["• Điện thoại phải vào đúng mạng Wi-Fi ghi ở trên (tắt dữ liệu di động cho chắc).\n"
                            + "• Bấm \"Cho phép trong tường lửa\" nếu có.\n"
                            + "• Wi-Fi quán cà phê / Wi-Fi khách thường chặn các máy nói chuyện với nhau — dùng Phát Wi-Fi từ máy tính, hotspot của điện thoại, hoặc cáp USB (Android).",
                            "• The phone must be on the Wi-Fi shown above (turning off mobile data helps).\n"
                            + "• Press \"Allow through the firewall\" if it's shown.\n"
                            + "• Café / guest Wi-Fi often blocks devices from talking to each other — use Wi-Fi from this PC, the phone's hotspot, or a USB cable (Android)."],
        ["sndSkipped"]   = ["Bỏ qua (không phải file video / âm thanh, hoặc không còn): {0}",
                            "Skipped (not a video / audio file, or no longer there): {0}"],
        ["sndPortFail"]  = ["Không mở được cổng 47821–47830 (chương trình khác đang dùng?). Đóng bớt cửa sổ gửi rồi thử lại.",
                            "Couldn't open port 47821–47830 (another program using it?). Close other send windows and try again."],
        ["sndEnded"]     = ["Đã dừng gửi.", "Sharing stopped."],

        // --- trang trên điện thoại (khoá ph* được chèn vào trang) ---
        ["phTitle"]      = ["Video từ {0}", "Videos from {0}"],
        ["phTotal"]      = ["{0} video · {1}", "{0} video(s) · {1}"],
        ["phDownload"]   = ["⬇  Tải về", "⬇  Download"],
        ["phDownloadAll"] = ["⬇  Tải tất cả ({0})", "⬇  Download all ({0})"],
        ["phAllHint"]    = ["Trình duyệt có thể hỏi cho phép tải nhiều file — chọn Cho phép.",
                            "The browser may ask to allow multiple downloads — choose Allow."],
        ["phPreview"]    = ["Chạm để xem thử", "Tap to preview"],
        ["phPreparing"]  = ["Máy tính đang chuẩn bị video… {0}%", "The PC is preparing the video… {0}%"],
        ["phConverting"] = ["Máy tính đang chuyển định dạng… {0}%", "The PC is converting the video… {0}%"],
        ["phReceived"]   = ["✓ Đã tải", "✓ Downloaded"],
        ["phEnded"]      = ["Phiên gửi đã kết thúc. Quét mã mới trên máy tính.",
                            "This sharing session has ended. Scan a new code on the PC."],
        ["phOffline"]    = ["Mất kết nối với máy tính — đang thử lại…", "Lost the connection to the PC — retrying…"],
        ["phLost"]       = ["Không còn kết nối với máy tính. Có thể phiên gửi đã kết thúc — quét mã mới trên máy tính.",
                            "No connection to the PC. The session may have ended — scan a new code on the PC."],
        ["phIosHelp"]    = ["Lưu vào Ảnh: mở ứng dụng Tệp → Tải về → giữ ngón tay trên video → Lưu video.",
                            "To save to Photos: open the Files app → Downloads → press and hold the video → Save Video."],
        ["phIosWarn"]    = ["Video này có thể không phát được trên iPhone.", "This video may not play on iPhone."],
        ["phAndroidWarn"] = ["Video này có thể không phát được trên điện thoại này.", "This video may not play on this phone."],
        ["phErrFailed"]  = ["Máy tính không tải được video này.", "The PC couldn't download this video."],
        ["phErrGone"]    = ["File không còn trên máy tính.", "The file is no longer on the PC."],
        ["phEmpty"]      = ["Chưa có video nào.", "No videos yet."],

        // --- Wi-Fi tạm do máy tính phát ---
        ["hsTitle"]      = ["Không có Wi-Fi chung?", "No shared Wi-Fi?"],
        ["hsSub"]        = ["Máy tính tự phát một mạng Wi-Fi riêng cho điện thoại vào (không cần Internet, mạng cũ của máy vẫn giữ).",
                            "This PC broadcasts its own Wi-Fi for the phone to join (no Internet needed; the PC keeps its current connection)."],
        ["hsStart"]      = ["📶 Phát Wi-Fi từ máy tính", "📶 Wi-Fi from this PC"],
        ["hsStop"]       = ["Tắt Wi-Fi tạm", "Turn off the temporary Wi-Fi"],
        ["hsStarting"]   = ["Đang bật Wi-Fi tạm…", "Starting the temporary Wi-Fi…"],
        ["hsStep1"]      = ["Bước 1 — quét mã này để vào mạng Wi-Fi", "Step 1 — scan this to join the Wi-Fi"],
        ["hsStep2"]      = ["Bước 2 — vào mạng xong, quét mã tải video ở trên", "Step 2 — once joined, scan the download code above"],
        ["hsNetwork"]    = ["Tên mạng: {0}", "Network: {0}"],
        ["hsPassword"]   = ["Mật khẩu: {0}", "Password: {0}"],
        ["hsKeep"]       = ["Nếu điện thoại báo \"Mạng không có Internet\", chọn Giữ kết nối.",
                            "If the phone says \"No Internet\", choose to stay connected."],
        ["hsNoWifi"]     = ["Máy này không có Wi-Fi", "This PC has no Wi-Fi"],
        ["hsNotSupported"] = ["Card Wi-Fi của máy không hỗ trợ phát mạng", "This PC's Wi-Fi card can't broadcast a network"],
        ["hsRadioOff"]   = ["Wi-Fi đang tắt — bật Wi-Fi của máy tính rồi thử lại", "Wi-Fi is off — turn on the PC's Wi-Fi and try again"],
        ["hsFailed"]     = ["Không bật được Wi-Fi tạm", "Couldn't start the temporary Wi-Fi"],
        ["hsPhoneHotspot"] = ["Cách khác: bật Điểm phát sóng (hotspot) trên điện thoại, cho máy tính vào mạng đó, rồi quét mã ở trên.",
                              "Alternative: turn on the phone's hotspot, connect this PC to it, then scan the code above."],

        // --- cáp USB (Android) ---
        ["usbTitle"]     = ["Qua cáp USB (Android)", "Over USB cable (Android)"],
        ["usbHint"]      = ["Không thấy điện thoại? Kéo thanh thông báo trên điện thoại → chọn Truyền tệp (File transfer).",
                            "Phone not showing? Pull down the phone's notification bar → choose File transfer."],
        ["usbLocked"]    = ["{0}: mở khoá màn hình điện thoại để chép.", "{0}: unlock the phone's screen to copy."],
        ["usbIphone"]    = ["{0}: iPhone dùng mã QR ở trên (iPhone không nhận chép file qua cáp).",
                            "{0}: iPhone uses the QR code above (iPhone doesn't accept file copies over a cable)."],
        ["usbCopy"]      = ["Chép vào điện thoại", "Copy to phone"],
        ["usbPick"]      = ["Chọn một video trong danh sách trước.", "Pick a video in the list first."],
        ["usbCopying"]   = ["Đang chép {0}… {1}%", "Copying {0}… {1}%"],
        ["usbDone"]      = ["✓ Đã chép vào Movies/DCDownload trên {0}", "✓ Copied to Movies/DCDownload on {0}"],
        ["usbCancel"]    = ["Huỷ", "Cancel"],
        ["usbCancelled"] = ["Đã huỷ — phần chép dở đã được xoá.", "Cancelled — the partial copy was removed."],
        ["usbNoSpace"]   = ["Điện thoại thiếu {0} dung lượng trống.", "The phone needs {0} more free space."],
        ["usbUnplugged"] = ["Mất kết nối với điện thoại (rút cáp?) — chép chưa xong.", "Lost the phone (cable unplugged?) — the copy didn't finish."],
        ["usbFailed"]    = ["Chép thất bại: {0}", "Copy failed: {0}"],
    };
}
