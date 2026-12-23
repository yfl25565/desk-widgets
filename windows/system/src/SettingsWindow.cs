using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace DeskSystem
{
    sealed class SettingsWindow : Window
    {
        public SettingsWindow(Settings settings, Action restart, Action rebuild)
        {
            Title = "系統狀態設定";
            SizeToContent = SizeToContent.Height;
            Width = 400;
            ResizeMode = ResizeMode.NoResize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            FontFamily = Theme.Font;
            FontSize = 14;
            Background = new SolidColorBrush(Theme.Back);
            Foreground = new SolidColorBrush(Theme.Ink);
            UseLayoutRounding = true;
            var page = new StackPanel { Margin = new Thickness(24, 18, 24, 24) };

            void Add(string name, double low, double high, double step, Func<double> get, Action<double> set, Func<double, string> format, Action changed)
            {
                var value = new TextBlock { Text = format(get()), HorizontalAlignment = HorizontalAlignment.Right, Foreground = new SolidColorBrush(Theme.Ink2) };
                var slider = new Slider { Minimum = low, Maximum = high, Value = get(), TickFrequency = step, IsSnapToTickEnabled = true, SmallChange = step, LargeChange = step, Margin = new Thickness(0, 6, 0, 16) };
                slider.ValueChanged += (a, b) =>
                {
                    double next = Math.Round(slider.Value / step) * step;
                    if (Math.Abs(next - get()) < step / 100) return;
                    set(Math.Round(next, 4));
                    value.Text = format(get());
                    settings.Save();
                    changed?.Invoke();
                };
                page.Children.Add(new Grid { Children = { new TextBlock { Text = name }, value } });
                page.Children.Add(slider);
            }

            Add("更新間隔", 1, 60, 1, () => settings.Interval, v => settings.Interval = v, v => v + " 秒", restart);
            Add("溫度超過多少時提醒", 50, 110, 1, () => settings.Hot, v => settings.Hot = v, v => v + " °C", null);
            Add("大小", 0.8, 2, 0.1, () => settings.Scale, v => settings.Scale = v, v => Math.Round(v * 100) + "%", rebuild);
            Add("背景不透明度", 0.3, 1, 0.05, () => settings.Opacity, v => settings.Opacity = v, v => Math.Round(v * 100) + "%", rebuild);

            var start = new CheckBox { Content = "開機時自動啟動", IsChecked = Settings.AutoStart, Foreground = Foreground, VerticalContentAlignment = VerticalAlignment.Center };
            start.Click += (a, b) => Settings.AutoStart = start.IsChecked == true;
            page.Children.Add(start);
            Content = page;
        }
    }
}
