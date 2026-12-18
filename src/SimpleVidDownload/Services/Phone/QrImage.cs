using System.Windows;
using System.Windows.Media;
using QRCoder;

namespace SimpleVidDownload.Services.Phone;

/// <summary>
/// Mã QR vẽ bằng hình học WPF (research R7): QRCoder chỉ lo ma trận ô, ta tự vẽ nên nét luôn sắc
/// ở mọi DPI, không cần System.Drawing. Mức sửa lỗi M, viền trắng 4 ô.
/// Đặt RenderOptions.EdgeMode = Aliased trên Image để không có đường kẻ mờ giữa các ô.
/// </summary>
public static class QrImage
{
    private const int Border = 4;

    public static DrawingImage Create(string text)
    {
        using var gen = new QRCodeGenerator();
        using var data = gen.CreateQrCode(text, QRCodeGenerator.ECCLevel.M);
        var m = data.ModuleMatrix;

        // ModuleMatrix của QRCoder đã kèm sẵn viền; tự tính phần lõi theo version cho chắc
        int core = 17 + 4 * data.Version;
        int off = Math.Max(0, (m.Count - core) / 2);
        int size = core + 2 * Border;

        var dark = new GeometryGroup { FillRule = FillRule.Nonzero };
        for (int y = 0; y < core; y++)
        {
            var row = m[y + off];
            int x = 0;
            while (x < core)
            {
                if (!row[x + off]) { x++; continue; }
                int start = x;
                while (x < core && row[x + off]) x++;
                // gộp các ô đen liền nhau trong một hàng thành một hình chữ nhật
                dark.Children.Add(new RectangleGeometry(new Rect(start + Border, y + Border, x - start, 1)));
            }
        }
        dark.Freeze();

        var group = new DrawingGroup();
        group.Children.Add(new GeometryDrawing(Brushes.White, null, new RectangleGeometry(new Rect(0, 0, size, size))));
        group.Children.Add(new GeometryDrawing(Brushes.Black, null, dark));
        group.Freeze();

        var img = new DrawingImage(group);
        img.Freeze();
        return img;
    }
}
