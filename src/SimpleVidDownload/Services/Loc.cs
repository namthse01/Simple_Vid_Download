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
    };
}
