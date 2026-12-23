using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace DeskSystem
{
    // 放大頁右邊一欄：所有溫度，和每個網路連線
    sealed partial class Card
    {
        void BuildSide(View view, double width, double gap)
        {
            var column = new StackPanel();
            detail.Children.Add(new Border
            {
                Width = width, Margin = new Thickness(gap - 1, 0, 0, 0), Padding = new Thickness(gap, 0, 0, 0), Child = column,
                BorderThickness = new Thickness(1, 0, 0, 0), BorderBrush = new SolidColorBrush(Color.FromArgb(20, 255, 255, 255)),
            });
            var side = view.Side = new SideColumn { Width = width - gap - 1, Heat = new StackPanel(), Network = new StackPanel() };
            column.Children.Add(Line(DotLabel(new View(), "所有溫度感測器", Theme.Heat[0], 14, "side:heat"), new TextBlock(), Px(21)));
            column.Children.Add(side.Heat);
            side.Note = Label(" ", 10, Theme.Ink2);
            side.Note.TextWrapping = TextWrapping.Wrap;
            side.Note.Margin = new Thickness(0, Px(6), 0, 0);
            column.Children.Add(side.Note);
            var network = Line(DotLabel(new View(), "所有網路連線", Theme.Network[0], 14, "side:network"), new TextBlock(), Px(21), Px(18));
            column.Children.Add(network);
            column.Children.Add(side.Network);
            FillSide(view, true);
        }

        // 數量變了才重排，不然只換數字
        void FillSide(View view, bool building)
        {
            var side = view.Side;
            if (side == null || now == null) return;
            var zones = now.Zones.Take(12).ToList();
            var links = now.Links;
            double saved = zoom;
            zoom = expandedZoom / Zoom;
            if (building || side.HeatRows.Count != zones.Count || side.HeatRows.Count == 0)
            {
                side.Heat.Children.Clear();
                side.HeatRows.Clear();
                if (zones.Count == 0)
                {
                    var none = Label("沒有讀到溫度", 12, Theme.Ink2);
                    none.Margin = new Thickness(0, Px(8), 0, 0);
                    side.Heat.Children.Add(none);
                }
                for (int i = 0; i < zones.Count; i++)
                {
                    var name = Label(" ", 12, Theme.Ink);
                    name.MaxWidth = Math.Max(1, side.Width - Px(60));
                    var value = Label(" ", 12, Theme.Ink2, true);
                    side.Heat.Children.Add(Line(name, value, Px(18), Px(6)));
                    side.Heat.Children.Add(Bar(side.Width, Px(3), Theme.Heat, Px(3), "side:heat" + i, out Border fill));
                    side.HeatRows.Add((name, value, fill));
                }
            }
            if (building || side.LinkRows.Count != links.Count)
            {
                side.Network.Children.Clear();
                side.LinkRows.Clear();
                foreach (var link in links)
                {
                    var name = Label(" ", 12, Theme.Ink);
                    name.MaxWidth = Math.Max(1, side.Width - Px(108));
                    var value = Label(" ", 12, Theme.Ink2, true);
                    var note = Label(" ", 10, Theme.Ink2);
                    note.Margin = new Thickness(0, Px(1), 0, 0);
                    side.Network.Children.Add(Line(name, value, Px(18), Px(8)));
                    side.Network.Children.Add(note);
                    side.LinkRows.Add((name, value, note));
                }
            }
            zoom = saved;
            side.Note.Text = now.SensorNote ?? "";
            side.Note.Visibility = now.SensorNote == null ? Visibility.Collapsed : Visibility.Visible;
            for (int i = 0; i < zones.Count; i++)
            {
                var (name, value, fill) = side.HeatRows[i];
                bool alert = zones[i].Value >= settings.Hot;
                name.Text = (alert ? "⚠ " : "") + zones[i].Key;
                value.Text = Math.Round(zones[i].Value) + "°C";
                name.Foreground = new SolidColorBrush(alert ? Theme.Alert : Theme.Ink);
                value.Foreground = new SolidColorBrush(alert ? Theme.Alert : Theme.Ink2);
                SetBar(fill, zones[i].Value);
            }
            for (int i = 0; i < links.Count; i++)
            {
                var (name, value, note) = side.LinkRows[i];
                var link = links[i];
                name.Text = link.Name;
                value.Text = $"↓ {Theme.Bytes(link.Down)}/s  ↑ {Theme.Bytes(link.Up)}/s";
                note.Text = $"{link.Kind} · {(link.Connected ? "已連線" : "未連線")} · 累計收到 {Theme.Bytes(link.Received)}，送出 {Theme.Bytes(link.Sent)}";
            }
        }
    }
}
