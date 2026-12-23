using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Media;

namespace DeskSystem
{
    sealed class Series
    {
        public Func<Snapshot, double?> Value;
        public Color Color;
        public bool Filled;
    }

    // 曲線圖，最新的在最右邊
    sealed class Chart : FrameworkElement
    {
        public const int Points = 60;

        public IReadOnlyList<Snapshot> History;
        public Series[] Lines;
        public Func<double[]> Range;
        public double Stroke;

        protected override void OnRender(DrawingContext context)
        {
            double w = RenderSize.Width, h = RenderSize.Height;
            if (w < 2 || h < 4) return;
            context.DrawRectangle(new SolidColorBrush(Theme.Line), null, new Rect(0, h - 1, w, 1));
            double step = w / (Points - 1);
            double[] range = Range();
            foreach (var line in Lines)
            {
                var points = new List<Point>();
                for (int i = 0; i < History.Count; i++)
                {
                    double? value = line.Value(History[i]);
                    if (value != null) points.Add(new Point(w - (History.Count - 1 - i) * step, (value.Value - range[0]) / (range[1] - range[0])));
                }
                Curve(context, h, Stroke, points, line.Color, line.Filled);
            }
        }

        // parts 的 X 是水平位置，Y 是 0 到 1 的高度
        public static void Curve(DrawingContext context, double h, double stroke, List<Point> parts, Color color, bool filled)
        {
            if (parts.Count < 2) return;
            double rise = h - 1 - 2 * stroke;
            var points = parts.Select(part => new Point(part.X, stroke + rise * (1 - Math.Max(0, Math.Min(1, part.Y))))).ToList();
            if (filled)
            {
                var area = new StreamGeometry();
                using (var pen = area.Open())
                {
                    pen.BeginFigure(new Point(points[0].X, h - 1), true, true);
                    pen.PolyLineTo(points, false, false);
                    pen.LineTo(new Point(points[points.Count - 1].X, h - 1), false, false);
                }
                context.DrawGeometry(new SolidColorBrush(color) { Opacity = 0.22 }, null, area);
            }
            var curve = new StreamGeometry();
            using (var pen = curve.Open())
            {
                pen.BeginFigure(points[0], false, false);
                pen.PolyLineTo(points.Skip(1).ToList(), true, true);
            }
            context.DrawGeometry(null, new Pen(new SolidColorBrush(color), stroke) { LineJoin = PenLineJoin.Round }, curve);
        }
    }
}
