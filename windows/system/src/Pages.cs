using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace DeskSystem
{
    // 一頁裡需要更新的元件
    sealed class View
    {
        public readonly Dictionary<string, TextBlock> Texts = new Dictionary<string, TextBlock>();
        public readonly Dictionary<string, Border> Fills = new Dictionary<string, Border>();
        public readonly List<Chart> Charts = new List<Chart>();
        public ChargeChart Charge;
        public Rows Cpu, Memory;
        public SideColumn Side;
    }

    // 放大頁右邊的一欄
    sealed class SideColumn
    {
        public double Width;
        public StackPanel Heat, Network;
        public TextBlock Note;
        public readonly List<(TextBlock Name, TextBlock Value, Border Fill)> HeatRows = new List<(TextBlock, TextBlock, Border)>();
        public readonly List<(TextBlock Name, TextBlock Value, TextBlock Note)> LinkRows = new List<(TextBlock, TextBlock, TextBlock)>();
    }

    sealed class Rows
    {
        public TextBlock Loading;
        public bool Loaded;
        public readonly List<Row> Items = new List<Row>();
    }

    sealed class Row
    {
        public TextBlock Name, Value;
        public Border Track, Fill;
        public bool Shown;
    }

    // 小卡片和放大頁的內容
    sealed partial class Card
    {
        const double CardWidth = 300, Padding1 = 14, Zoom = 2, Grid10 = 10;
        const double BatteryLow = 20;
        const double ChargeHeight = 100;    // 放大後，電量曲線那一段多高

        double zoom = 1;        // 正在畫的內容要放大幾倍
        Size small;             // 縮回時的大小
        double expandedZoom = Zoom;

        // 放大頁相當於小卡片的多大。有電池的話，比等比例放大再高一些
        const double Side = 300;            // 放大後，右邊溫度和網路那一欄多寬

        double LargeWidth => small.Width + Side * settings.Scale / Zoom;
        double LargeHeight => small.Height + (builtWithBattery ? ChargeHeight * settings.Scale / Zoom : 0);
        View smallView, largeView;

        double Px(double n) => Math.Round(n * settings.Scale * zoom);

        TextBlock Label(string text, double size, Color color, bool bold = false) => new TextBlock
        {
            Text = text, FontSize = Math.Max(1, Px(size)), Foreground = new SolidColorBrush(color),
            FontWeight = bold ? FontWeights.SemiBold : FontWeights.Normal, VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis, TextWrapping = TextWrapping.NoWrap,
        };

        static T Keyed<T>(T element, string kind, string key) where T : FrameworkElement
        {
            element.Tag = new Mark { Kind = kind, Key = key, Right = key == "uptime" || key.EndsWith(":value") };
            return element;
        }

        // 左右兩端對齊的一列。高度固定，有沒有中文字都一樣高
        static Grid Line(UIElement left, UIElement right, double height, double marginTop = 0)
        {
            var grid = new Grid { Height = height, Margin = new Thickness(0, marginTop, 0, 0) };
            grid.ColumnDefinitions.Add(new ColumnDefinition());
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            ((FrameworkElement)left).HorizontalAlignment = HorizontalAlignment.Left;
            Grid.SetColumn(right, 1);
            grid.Children.Add(left);
            grid.Children.Add(right);
            return grid;
        }

        // 前面帶色點的標題
        StackPanel DotLabel(View view, string text, Color color, double size, string key)
        {
            double dot = Px(8);
            var name = Keyed(Label(text, size, Theme.Ink), "text", key + ":name");
            view.Texts[key + "Name"] = name;
            return new StackPanel
            {
                Orientation = Orientation.Horizontal,
                Children =
                {
                    Keyed(new Border { Width = dot, Height = dot, CornerRadius = new CornerRadius(dot / 2), Background = new SolidColorBrush(color),
                        Margin = new Thickness(0, 0, Px(6), 0), VerticalAlignment = VerticalAlignment.Center }, "box", key + ":dot"),
                    name,
                },
            };
        }

        Border Bar(double width, double height, Color[] colors, double marginTop, string key, out Border fill)
        {
            var radius = new CornerRadius(Math.Floor(height / 2));
            fill = new Border { Width = height, Height = height, CornerRadius = radius, Background = new SolidColorBrush(colors[0]), HorizontalAlignment = HorizontalAlignment.Left };
            return Keyed(new Border { Width = width, Height = height, CornerRadius = radius, Background = new SolidColorBrush(colors[1]),
                Margin = new Thickness(0, marginTop, 0, 0), Child = fill, HorizontalAlignment = HorizontalAlignment.Left }, "track", key);
        }

        // 數字變了，橫條就滑到新的長度
        void SetBar(Border fill, double percent)
        {
            var track = (Border)fill.Parent;
            double width = Math.Max(track.Height, Math.Round(track.Width * Math.Min(100, percent) / 100));
            bool isFirst = !(fill.Tag is double);
            if (!isFirst && (double)fill.Tag == width) return;
            fill.Tag = width;
            if (isFirst || moving || !fill.IsVisible) Motion.Set(fill, WidthProperty, width);
            else Motion.Ease(fill, WidthProperty, width);
        }

        double[] TrafficRange() => new[] { 0, Math.Max(50000, history.Count > 0 ? history.Max(point => Math.Max(point.Down, point.Up)) : 0) * 1.05 };

        // 讀得到溫度就顯示溫度，不然顯示 GPU 用量
        bool UseGpu => now != null && now.Heat == null && now.Gpu != null;

        // 一格的標題、數字和說明
        StackPanel Tile(View view, string key, string name, Color[] colors, double width, double nameSize, double valueSize, double noteSize)
        {
            var value = view.Texts[key] = Keyed(Label("—", valueSize, Theme.Ink, true), "text", key + ":value");
            var tile = new StackPanel { Width = width, Children = { Line(DotLabel(view, name, colors[0], nameSize, key), value, Px(valueSize * 1.5)) } };
            if (noteSize > 0)
            {
                var note = view.Texts[key + "Note"] = Label(" ", noteSize, Theme.Ink2);
                note.Height = Px(noteSize * 1.5);
                tile.Children.Add(note);
            }
            return tile;
        }

        // 兩兩並排的四張圖
        void Charts(StackPanel page, View view, double inner, double gap, double height, double nameSize, double valueSize, double noteSize, double marginTop)
        {
            double width = Math.Floor((inner - gap) / 2);
            Func<double[]> percent = () => new double[] { 0, 100 };
            var items = new[]
            {
                (Key: "cpu", Name: "CPU", Colors: Theme.Cpu, Range: percent, Lines: new[] { new Series { Value = p => p.Cpu, Color = Theme.Cpu[0], Filled = true } }),
                (Key: "memory", Name: "記憶體", Colors: Theme.Memory, Range: percent, Lines: new[] { new Series { Value = p => p.Memory, Color = Theme.Memory[0], Filled = true } }),
                (Key: "heat", Name: UseGpu ? "GPU" : "溫度", Colors: Theme.Heat, Range: () => UseGpu ? new double[] { 0, 100 } : new double[] { 20, 100 },
                    Lines: new[] { new Series { Value = p => UseGpu ? p.Gpu : p.Heat, Color = Theme.Heat[0], Filled = true } }),
                (Key: "network", Name: "網路", Colors: Theme.Network, Range: TrafficRange, Lines: new[]
                {
                    new Series { Value = p => p.Down, Color = Theme.Network[0], Filled = true }, new Series { Value = p => p.Up, Color = Theme.Ink },
                }),
            };
            for (int i = 0; i < items.Length; i += 2)
            {
                var line = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, Px(marginTop), 0, 0) };
                for (int k = i; k < i + 2; k++)
                {
                    var item = items[k];
                    var tile = Tile(view, item.Key, item.Name, item.Colors, width, nameSize, valueSize, noteSize);
                    var chart = Keyed(new Chart { Width = width, Height = height, Margin = new Thickness(0, Px(4), 0, 0), History = history, Lines = item.Lines,
                        Range = item.Range, Stroke = Math.Max(1, Px(1.4)) }, "box", item.Key + ":chart");
                    view.Charts.Add(chart);
                    tile.Children.Add(chart);
                    if (k > i) tile.Margin = new Thickness(inner - 2 * width, 0, 0, 0);
                    line.Children.Add(tile);
                }
                page.Children.Add(line);
            }
        }

        // 電量和磁碟並排。沒有電池的電腦只有磁碟
        void Meters(StackPanel page, View view, double inner, double gap, double nameSize, double valueSize, double noteSize, double height, double marginTop)
        {
            var meters = new List<(string Key, string Name, Color[] Colors)>();
            if (now?.Battery != null) meters.Add(("battery", "電量", Theme.Battery));
            meters.Add(("disk", "磁碟", Theme.Disk));
            double width = meters.Count > 1 ? Math.Floor((inner - gap) / 2) : inner;
            var line = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, Px(marginTop), 0, 0) };
            foreach (var (key, name, colors) in meters)
            {
                var tile = Tile(view, key, name, colors, width, nameSize, valueSize, noteSize);
                tile.Children.Add(Bar(width, Px(height), colors, Px(4), key + ":bar", out Border fill));
                view.Fills[key] = fill;
                if (line.Children.Count > 0) tile.Margin = new Thickness(inner - 2 * width, 0, 0, 0);
                line.Children.Add(tile);
            }
            page.Children.Add(line);
        }

        void BuildSmall()
        {
            zoom = 1;
            builtWithBattery = now?.Battery != null;
            builtWithGpu = UseGpu;
            var view = smallView = new View();
            frame.Children.Clear();
            double padding = Px(Padding1), width = Math.Ceiling(Px(CardWidth) / Grid10) * Grid10, inner = width - 2 * padding;
            frame.Width = inner;
            frame.Margin = new Thickness(padding);
            var uptime = view.Texts["uptime"] = Keyed(Label(" ", 11, Theme.Ink2), "text", "uptime");
            frame.Children.Add(Line(Keyed(Label("系統狀態", 14, Theme.Ink, true), "text", "title"), uptime, Px(20)));
            Charts(frame, view, inner, Px(16), Px(47), 12, 12, 0, 11);
            Meters(frame, view, inner, Px(16), 12, 12, 0, 8, 11);
            Fill(view, false);
            frame.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
            // 高度進位到 10 的倍數，方便排版
            double content = frame.DesiredSize.Height, height = Math.Ceiling(content / Grid10) * Grid10;
            frame.Margin = new Thickness(padding, padding + Math.Floor((height - content) / 2), padding, 0);
            small = new Size(width, height);
            frameCard.Width = width;
            frameCard.Height = height;
            frameCard.CornerRadius = new CornerRadius(Px(12));
            frameCard.Background = new SolidColorBrush(Theme.Back) { Opacity = settings.Opacity };
        }

        void BuildDetail()
        {
            var view = largeView = new View();
            detail.Children.Clear();
            double width = Math.Round(LargeWidth * expandedZoom), height = Math.Round(LargeHeight * expandedZoom);
            zoom = expandedZoom / Zoom;     // 螢幕放不下兩倍時，內容也一起縮
            double padding = Px(Padding1 * Zoom), side = Px(Side), inner = width - side - 2 * padding, gap = Px(28), half = Math.Floor((inner - gap) / 2);
            // 左邊是原本的內容，右邊一欄放溫度和網路
            detail.Orientation = Orientation.Horizontal;
            detail.Width = width - 2 * padding;
            detail.Margin = new Thickness(padding);
            var main = new StackPanel { Width = inner };
            detail.Children.Add(main);
            BuildSide(view, side - padding, padding);
            backdrop.Width = width;
            backdrop.Height = height;
            backdrop.CornerRadius = new CornerRadius(Px(12 * Zoom));

            var uptime = view.Texts["uptime"] = Keyed(Label(" ", 12, Theme.Ink2), "text", "uptime");
            var close = Label("✕", 16, Theme.Ink2);
            close.Margin = new Thickness(Px(14), 0, 0, 0);
            main.Children.Add(Line(Keyed(Label("系統狀態", 20, Theme.Ink, true), "text", "title"),
                new StackPanel { Orientation = Orientation.Horizontal, Children = { uptime, close } }, Px(28)));
            Charts(main, view, inner, gap, 0, 14, 17, 11, 12);
            Meters(main, view, inner, gap, 14, 17, 11, 10, 12);

            if (builtWithBattery)
            {
                var title = view.Texts["chargeNote"] = Label(" ", 12, Theme.Ink2);
                var range = view.Texts["chargeRangeNote"] = Label(" ", 12, Theme.Ink2);
                main.Children.Add(Line(title, range, Px(18), Px(12)));
                view.Charge = Keyed(new ChargeChart { Width = inner, Height = Px(ChargeHeight - 12 - 18 - 4), Margin = new Thickness(0, Px(4), 0, 0), Log = charge,
                    Latest = () => now?.Battery?.Percent, Stroke = Math.Max(1, Px(1.4)), FontSize = Math.Max(1, Px(11)) }, "box", "battery:history");
                main.Children.Add(view.Charge);
            }

            view.Cpu = new Rows();
            view.Memory = new Rows();
            var left = Programs(view.Cpu, "最吃 CPU 的程式", half, Theme.Cpu, "cpu");
            var right = Programs(view.Memory, "最吃記憶體的程式", half, Theme.Memory, "memory");
            right.Margin = new Thickness(inner - 2 * half, 0, 0, 0);
            main.Children.Add(new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, Px(14), 0, 0), Children = { left, right } });

            // 圖表用掉剩下的高度
            Fill(view, true);
            main.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
            double rest = Math.Max(Px(20), Math.Floor((height - 2 * padding - main.DesiredSize.Height) / 2));
            foreach (var chart in view.Charts) chart.Height = rest;
            zoom = 1;
        }

        StackPanel Programs(Rows rows, string title, double width, Color[] colors, string key)
        {
            rows.Loading = Label("讀取中…", 12, Theme.Ink2);
            var box = new StackPanel { Width = width, Children = { Line(Label(title, 12, Theme.Ink2), rows.Loading, Px(18)) } };
            for (int i = 0; i < Processes.Top; i++)
            {
                var row = new Row { Name = Label(" ", 12, Theme.Ink), Value = Label(" ", 12, Theme.Ink2) };
                row.Name.MaxWidth = Math.Max(1, width - Px(80));
                row.Track = Bar(width, Px(4), colors, Px(2), key + ":row" + i, out row.Fill);
                // 有資料才出現
                row.Name.Tag = new Mark { Kind = "text", Hidden = true };
                row.Value.Tag = new Mark { Kind = "text", Hidden = true };
                ((Mark)row.Track.Tag).Hidden = true;
                foreach (var element in Elements(row)) element.Opacity = 0;
                box.Children.Add(Line(row.Name, row.Value, Px(17), Px(2)));
                box.Children.Add(row.Track);
                rows.Items.Add(row);
            }
            return box;
        }

        static FrameworkElement[] Elements(Row row) => new FrameworkElement[] { row.Name, row.Value, row.Track };

        // 把最新的數字填進一頁
        void Fill(View view, bool large)
        {
            if (view == null || now == null) return;
            void Put(string key, string text, bool alert = false)
            {
                if (!view.Texts.TryGetValue(key, out TextBlock label)) return;
                if (key.EndsWith("Note") || key == "uptime") label.Text = text;
                else
                {
                    label.Text = (alert ? "⚠ " : "") + text;
                    label.Foreground = new SolidColorBrush(alert ? Theme.Alert : Theme.Ink);
                }
            }
            string Percent(double n) => Math.Round(n) + "%";
            string Degrees(double n) => Math.Round(n) + "°C";
            string Speed(double n) => large ? Theme.Bytes(n) + "/s" : Theme.Bytes(n).Replace(" ", "").TrimEnd('B');

            Put("uptime", "開機 " + Theme.Duration(now.Uptime));
            string clock = now.Ghz == null ? "" : large ? now.Ghz.Value.ToString("0.00") + " GHz　" : now.Ghz.Value.ToString("0.0") + "GHz ";
            Put("cpu", now.Cpu == null ? "—" : clock + Percent(now.Cpu.Value));
            string used = Theme.Bytes(now.MemoryUsed, 1024);
            bool full = now.Memory >= 90;
            // 小卡片多了警示符號就放不下百分比
            Put("memory", large ? used + "　" + Percent(now.Memory) : used.Replace(" ", "") + (full ? "" : " " + Percent(now.Memory)), full);
            if (UseGpu) Put("heat", Percent(now.Gpu.Value));
            else Put("heat", now.Heat == null ? "—" : Degrees(now.Heat.Value), now.Heat >= settings.Hot);
            Put("network", now.Cpu == null ? "—" : $"↓ {Speed(now.Down)}{(large ? "　" : " ")}↑ {Speed(now.Up)}");
            if (now.DiskSize > 0)
            {
                const double gb = 1L << 30;     // 和檔案總管一樣
                Put("disk", $"{Math.Round((now.DiskSize - now.DiskFree) / gb)} / {Math.Round(now.DiskSize / gb)} GB", now.DiskPercent >= 90);
                Put("diskNote", $"剩 {Theme.Bytes(now.DiskFree, 1024)} · 用了 {Percent(now.DiskPercent)}");
                SetBar(view.Fills["disk"], now.DiskPercent);
            }
            if (now.Battery != null && view.Fills.ContainsKey("battery"))
            {
                var battery = now.Battery;
                Put("battery", (battery.Charging ? "⚡ " : "") + Percent(battery.Percent), battery.Discharging && battery.Percent <= BatteryLow);
                SetBar(view.Fills["battery"], battery.Percent);
                string time = battery.Seconds == null ? null : Theme.Duration(battery.Seconds.Value);
                var notes = new List<string>();
                if (battery.Charging) notes.Add(time == null ? "充電中" : "充飽還要 " + time);
                else if (battery.Discharging) notes.Add(time == null ? "使用電池" : "還能用 " + time);
                else notes.Add(battery.Percent >= 99 ? "已充飽" : "已接電源，沒有在充電");
                if ((battery.Charging || battery.Discharging) && battery.Watts > 0.1) notes.Add(battery.Watts.ToString("0.0") + " W");
                if (battery.Health != null) notes.Add("健康度 " + Percent(battery.Health.Value));
                Put("batteryNote", string.Join(" · ", notes));
            }
            foreach (var chart in view.Charts) chart.InvalidateVisual();
            if (!large) return;

            if (view.Charge != null && now.Battery != null && charge.Points.Count > 0)
            {
                charge.Axis(out double unit, out _);
                Put("chargeNote", $"電量變化（每格 {unit:0.0} 小時）");
                Put("chargeRangeNote", $"{Percent(charge.Points[0][1])} → {Percent(now.Battery.Percent)}");
                view.Charge.InvalidateVisual();
            }
            string Stats(Func<Snapshot, double?> value, Func<double, string> format)
            {
                var values = history.Select(value).Where(v => v != null).Select(v => v.Value).ToList();
                return values.Count == 0 ? " " : $"平均 {format(values.Average())} · 最高 {format(values.Max())}";
            }
            Put("cpuNote", Stats(p => p.Cpu, Percent));
            Put("memoryNote", $"共 {Theme.Bytes(now.MemoryTotal, 1024)} · 可用 {Theme.Bytes(now.MemoryFree, 1024)}");
            Put("heatNote", UseGpu ? Stats(p => p.Gpu, Percent) : now.Heat == null ? "這台電腦沒有提供溫度" : Stats(p => p.Heat, Degrees));
            if (history.Count > 0) Put("networkNote", $"最高 ↓ {Speed(history.Max(p => p.Down))} · ↑ {Speed(history.Max(p => p.Up))}");
            if (!closing) FillSide(view, false);
            if (ranking == null || closing) return;
            FillRows(view.Cpu, ranking.Cpu, value => value < 1 ? "<1%" : Percent(value), 100);
            FillRows(view.Memory, ranking.Memory, value => Theme.Bytes(value, 1024), now.MemoryTotal);
        }

        void FillRows(Rows rows, List<Usage> items, Func<double, string> format, double full)
        {
            if (!rows.Loaded)
            {
                rows.Loaded = true;
                Motion.Ease(rows.Loading, OpacityProperty, 0, 0, Motion.Move / 2);
            }
            for (int i = 0; i < rows.Items.Count; i++)
            {
                Row row = rows.Items[i];
                Usage item = i < items.Count ? items[i] : null;
                if (item != null)
                {
                    row.Name.Text = item.Name;
                    row.Value.Text = format(item.Value);
                    SetBar(row.Fill, item.Value / full * 100);
                }
                if (item != null == row.Shown) continue;
                row.Shown = item != null;
                // 第一次有資料：由上往下依序淡入，橫條從 0 長出來
                double wave = Motion.Stagger * i / (double)Processes.Top;
                foreach (var element in Elements(row))
                {
                    ((Mark)element.Tag).Hidden = !row.Shown;
                    if (row.Shown) Motion.Place(element, 1, 1, 0, Px(10), 0);
                    Motion.EaseHome(element, row.Shown ? 1 : 0, wave, Motion.Out);
                }
                if (!row.Shown) continue;
                Motion.Set(Motion.Scale(row.Fill), ScaleTransform.ScaleXProperty, 0);
                Motion.Ease(Motion.Scale(row.Fill), ScaleTransform.ScaleXProperty, 1, wave, Motion.Move, Motion.Out);
            }
        }
    }
}
