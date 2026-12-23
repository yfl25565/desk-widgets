using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Media;

namespace DeskSystem
{
    // 電量紀錄。Windows 沒有讓一般程式查詢過去的電量，所以自己每分鐘記一次，存起來重新開機後才接得上
    sealed class ChargeLog
    {
        public const double Hours = 6;      // 最多留幾小時

        // 由舊到新的 [時間（秒）, %]
        public readonly List<double[]> Points = new List<double[]>();
        readonly string path;

        public static double Now => (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds;

        public ChargeLog(string path)
        {
            this.path = path;
            Attempt(() =>
            {
                if (!File.Exists(path)) return;
                double now = Now;
                foreach (string line in File.ReadAllLines(path))
                {
                    string[] parts = line.Split(' ');
                    if (parts.Length == 2 && double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out double time)
                        && double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out double percent)
                        && time <= now && percent >= 0 && percent <= 100) Points.Add(new[] { time, percent });
                }
                Points.Sort((a, b) => a[0].CompareTo(b[0]));
                Trim(now);
                File.WriteAllLines(path, Points.Select(Line));      // 順便清掉太舊的
            });
        }

        public void Add(double percent)
        {
            double now = Now;
            Points.RemoveAll(point => point[0] > now);      // 時鐘被往回調
            if (Points.Count > 0 && now - Points[Points.Count - 1][0] < 60) return;
            var next = new[] { now, percent };
            Points.Add(next);
            Trim(now);
            Attempt(() =>
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.AppendAllText(path, Line(next) + Environment.NewLine);
            });
        }

        // 多留一個範圍外的點，曲線才會畫到最左邊
        void Trim(double now)
        {
            int old = Points.FindLastIndex(point => point[0] < now - Hours * 3600);
            if (old > 0) Points.RemoveRange(0, old);
        }

        // 時間軸一格是幾小時、共幾格。紀錄越長，一格代表的時間越長
        public void Axis(out double unit, out int count)
        {
            double hours = Points.Count > 0 ? Math.Min(Hours, (Now - Points[0][0]) / 3600) : 0;
            unit = hours <= 1 ? 0.1 : hours <= 2 ? 0.2 : 0.5;
            count = Math.Max((int)Math.Round(1 / unit), (int)Math.Ceiling(hours / unit - 0.01));
        }

        static string Line(double[] point) => string.Format(CultureInfo.InvariantCulture, "{0:0} {1:0.#}", Math.Floor(point[0]), point[1]);

        static void Attempt(Action action)
        {
            try
            {
                action();
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                // 存不了就只在這次有效
            }
        }
    }

    // 電量曲線，下面標時間
    sealed class ChargeChart : FrameworkElement
    {
        public ChargeLog Log;
        public Func<double?> Latest;
        public double Stroke, FontSize;

        protected override void OnRender(DrawingContext context)
        {
            double w = RenderSize.Width, h = Math.Round(RenderSize.Height - FontSize * 1.6);
            if (w < 2 || h < 4) return;
            Log.Axis(out double unit, out int count);
            double step = w / count, edge = -1;     // edge：上一個標籤的右邊，會疊到的就不寫
            var line = new SolidColorBrush(Theme.Line);
            var face = new Typeface(Theme.Font, FontStyles.Normal, FontWeights.Normal, FontStretches.Normal);
            for (int i = 0; i <= count; i++)
            {
                if (i < count) context.DrawRectangle(line, null, new Rect(Math.Round(i * step), 0, 1, h));
                string text = i == count ? "現在" : Math.Round((count - i) * unit, 1).ToString("0.#", CultureInfo.InvariantCulture) + (i == 0 ? " 小時前" : "");
                var label = new FormattedText(text, CultureInfo.InvariantCulture, FlowDirection.LeftToRight, face, FontSize,
                    new SolidColorBrush(Theme.Ink2), VisualTreeHelper.GetDpi(this).PixelsPerDip);
                double x = Math.Max(0, Math.Min(w - label.Width, i * step - label.Width / 2));
                if (x < edge) continue;
                // 數字和中文的高度不同，以基線對齊
                context.DrawText(label, new Point(Math.Round(x), h + FontSize * 1.2 - label.Baseline));
                edge = x + label.Width + Stroke * 6;
            }
            context.DrawRectangle(line, null, new Rect(0, h - 1, w, 1));
            double? latest = Latest();
            if (latest == null) return;
            double now = ChargeLog.Now;
            var points = Log.Points.Concat(new[] { new[] { now, latest.Value } })
                .Select(point => new Point(w - (now - point[0]) / 3600 / unit * step, point[1] / 100)).ToList();
            context.PushClip(new RectangleGeometry(new Rect(0, 0, w, h)));
            Chart.Curve(context, h, Stroke, points, Theme.Battery[0], true);
            context.Pop();
        }
    }
}
