namespace SimpleVidDownload.Services.Phone;

/// <summary>
/// Tập các khoảng byte [start, end) đã gửi cho một điện thoại, tự gộp khoảng chồng / kề nhau.
/// Phần trăm nhận = CoveredLength / kích thước file; phủ trọn [0, size) là "Đã nhận đủ".
/// Đúng cả khi trình duyệt tải tiếp hoặc tải song song nhiều khúc (research R9).
/// Không tự khoá: nơi gọi giữ lock của phiên.
/// </summary>
public sealed class RangeSet
{
    // các khoảng rời nhau, sắp theo start
    private readonly List<(long Start, long End)> _ranges = [];

    public long CoveredLength { get; private set; }

    public int Count => _ranges.Count;

    public void Add(long start, long endExclusive)
    {
        if (endExclusive <= start || start < 0) return;

        // tìm chỗ chèn rồi gộp mọi khoảng chồng hoặc kề với [start, end)
        int i = 0;
        while (i < _ranges.Count && _ranges[i].End < start) i++;

        long s = start, e = endExclusive;
        int j = i;
        while (j < _ranges.Count && _ranges[j].Start <= e)
        {
            s = Math.Min(s, _ranges[j].Start);
            e = Math.Max(e, _ranges[j].End);
            j++;
        }
        _ranges.RemoveRange(i, j - i);
        _ranges.Insert(i, (s, e));

        long total = 0;
        foreach (var r in _ranges) total += r.End - r.Start;
        CoveredLength = total;
    }

    /// <summary>Phủ trọn [0, size) — điện thoại đã nhận đủ file.</summary>
    public bool Covers(long size) =>
        size > 0 && _ranges.Count > 0 && _ranges[0].Start <= 0 && _ranges[0].End >= size;

    public double Fraction(long size) =>
        size <= 0 ? 0 : Math.Min(1.0, CoveredLength / (double)size);
}
