using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Media.Animation;

namespace DeskSystem
{
    // 標記兩頁之間相對應的元件：Key 相同的會從舊位置移到新位置
    sealed class Mark
    {
        public string Kind, Key;        // Kind：text 文字、box 方塊、track 裡面有填色的橫條
        public bool Hidden;             // 還沒有資料，先不要出現
        public bool Right;              // 靠右的文字，移動時對齊右邊
    }

    // 元件移動的動畫
    static class Motion
    {
        public const int Move = 450;        // 移動的時間（毫秒）
        public const int Stagger = 220;     // 依序出現的元件，最後一個比第一個晚多久

        public static readonly IEasingFunction InOut = new CubicEase { EasingMode = EasingMode.EaseInOut };
        public static readonly IEasingFunction Out = new CubicEase { EasingMode = EasingMode.EaseOut };

        // 每個會動的元件都有一組自己的縮放和位移
        public static ScaleTransform Scale(UIElement element) => (ScaleTransform)Group(element).Children[0];

        public static TranslateTransform Shift(UIElement element) => (TranslateTransform)Group(element).Children[1];

        static TransformGroup Group(UIElement element)
        {
            if (element.RenderTransform is TransformGroup group) return group;
            group = new TransformGroup { Children = { new ScaleTransform(1, 1), new TranslateTransform() } };
            element.RenderTransform = group;
            return group;
        }

        // 直接設定，並停掉正在播的動畫
        public static void Set(DependencyObject target, DependencyProperty property, double value)
        {
            ((IAnimatable)target).BeginAnimation(property, null);
            target.SetValue(property, value);
        }

        public static void Ease(DependencyObject target, DependencyProperty property, double to, double delay = 0, double duration = Move, IEasingFunction easing = null)
        {
            double from = (double)target.GetValue(property);
            Set(target, property, from);
            ((IAnimatable)target).BeginAnimation(property, new DoubleAnimation(from, to, TimeSpan.FromMilliseconds(duration))
            {
                BeginTime = TimeSpan.FromMilliseconds(delay),
                EasingFunction = easing ?? InOut,
            });
        }

        public static void Place(UIElement element, double scaleX, double scaleY, double x, double y, double opacity)
        {
            Set(Scale(element), ScaleTransform.ScaleXProperty, scaleX);
            Set(Scale(element), ScaleTransform.ScaleYProperty, scaleY);
            Set(Shift(element), TranslateTransform.XProperty, x);
            Set(Shift(element), TranslateTransform.YProperty, y);
            Set(element, UIElement.OpacityProperty, opacity);
        }

        public static void EaseHome(UIElement element, double opacity, double delay = 0, IEasingFunction easing = null)
        {
            Ease(Scale(element), ScaleTransform.ScaleXProperty, 1, delay, Move, easing);
            Ease(Scale(element), ScaleTransform.ScaleYProperty, 1, delay, Move, easing);
            Ease(Shift(element), TranslateTransform.XProperty, 0, delay, Move, easing);
            Ease(Shift(element), TranslateTransform.YProperty, 0, delay, Move, easing);
            Ease(element, UIElement.OpacityProperty, opacity, delay, Move, easing);
        }

        sealed class Part
        {
            public FrameworkElement Element;
            public Mark Mark;
            public Rect Bounds;         // 在整張卡片上的位置
            public double Font, Filled;
        }

        // 頁面上所有會動的元件，和它們現在的位置
        static List<Part> Parts(FrameworkElement page, Visual stage)
        {
            var parts = new List<Part>();
            void Walk(DependencyObject item)
            {
                if (item is FrameworkElement element && (element.Tag is Mark || element is TextBlock))
                {
                    if (element.ActualWidth <= 0 || element.ActualHeight <= 0 || !element.IsVisible) return;
                    var mark = element.Tag as Mark ?? new Mark { Kind = "text" };
                    var part = new Part { Element = element, Mark = mark, Bounds = element.TransformToAncestor(stage).TransformBounds(new Rect(element.RenderSize)) };
                    if (mark.Kind == "text") part.Font = ((TextBlock)element).FontSize * part.Bounds.Height / element.ActualHeight;
                    if (mark.Kind == "track")
                    {
                        var fill = (FrameworkElement)((Border)element).Child;
                        part.Filled = fill.Width * Scale(fill).ScaleX / element.ActualWidth;
                    }
                    parts.Add(part);
                    return;
                }
                for (int i = 0; i < VisualTreeHelper.GetChildrenCount(item); i++) Walk(VisualTreeHelper.GetChild(item, i));
            }
            Walk(page);
            return parts;
        }

        // 讓新頁的元件從舊頁相對應的位置出發
        // late：在這個位置右邊的元件晚一點出現，等放大中的底色拉過去
        public static void Run(FrameworkElement oldPage, FrameworkElement newPage, Visual stage, double late = double.PositiveInfinity)
        {
            List<Part> before = Parts(oldPage, stage), after = Parts(newPage, stage);
            var byKey = new Dictionary<string, Part>();
            var matched = new HashSet<Part>();
            foreach (var part in before) if (part.Mark.Key != null) byKey[part.Mark.Key] = part;
            double bottom = 1;
            foreach (var part in after) bottom = Math.Max(bottom, part.Bounds.Bottom);

            foreach (var part in after)
            {
                FrameworkElement element = part.Element;
                double unit = part.Bounds.Height / element.ActualHeight;       // 小卡片本身有放大，位移要換算
                double wave = part.Bounds.X >= late ? Stagger + 20 : Stagger * Math.Min(1, part.Bounds.Y / bottom), opacity = part.Mark.Hidden ? 0 : 1;
                Part from = null;
                if (part.Mark.Key != null) byKey.TryGetValue(part.Mark.Key, out from);
                if (from != null)
                {
                    matched.Add(from);
                    double x = (from.Bounds.X - part.Bounds.X) / unit;
                    if (part.Mark.Kind == "text")
                    {
                        // 文字以字級算比例，以左邊和垂直中心對齊
                        double scale = from.Font / part.Font;
                        if (part.Mark.Right) x = (from.Bounds.Right - part.Bounds.X - part.Bounds.Width * scale) / unit;
                        double middle = from.Bounds.Y + from.Bounds.Height / 2;
                        Place(element, scale, scale, x, (middle - part.Bounds.Y - part.Bounds.Height * scale / 2) / unit, opacity);
                    }
                    else
                    {
                        Place(element, from.Bounds.Width / part.Bounds.Width, from.Bounds.Height / part.Bounds.Height, x, (from.Bounds.Y - part.Bounds.Y) / unit, opacity);
                    }
                    EaseHome(element, opacity);
                }
                else
                {
                    Place(element, 1, 1, 0, 30 / unit, 0);
                    EaseHome(element, opacity, wave, Out);
                }
                if (part.Mark.Kind == "track")
                {
                    var fill = (FrameworkElement)((Border)element).Child;
                    Set(Scale(fill), ScaleTransform.ScaleXProperty, from != null ? from.Filled * element.ActualWidth / fill.Width : 0);
                    Ease(Scale(fill), ScaleTransform.ScaleXProperty, 1, from != null ? 0 : wave);
                }
            }
            foreach (var part in before)
            {
                if (matched.Contains(part)) Set(part.Element, UIElement.OpacityProperty, 0);
                else Ease(part.Element, UIElement.OpacityProperty, 0, 0, Move / 2);
            }
        }
    }
}
