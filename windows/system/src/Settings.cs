using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using Microsoft.Win32;

namespace DeskSystem
{
    sealed class Settings
    {
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run", RunName = "DeskSystem";

        public double Interval = 2, Hot = 85, Scale = 1, Opacity = 0.9;
        public double? Left, Top;
        public bool IsNew = true;
        readonly string path;

        public Settings(string path)
        {
            this.path = path;
        }

        public string BatteryLog => Path.Combine(Path.GetDirectoryName(path), "battery.log");

        public static string DefaultPath => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "DeskSystem", "settings.ini");

        public static Settings Load(string path)
        {
            var settings = new Settings(path);
            var values = new Dictionary<string, double>();
            try
            {
                foreach (string line in File.ReadAllLines(path))
                {
                    string[] parts = line.Split('=');
                    if (parts.Length == 2 && double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out double value)
                        && !double.IsNaN(value) && !double.IsInfinity(value)) values[parts[0].Trim()] = value;
                }
                settings.IsNew = false;
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                return settings;        // 第一次執行
            }
            double Get(string key, double low, double high, double normal) =>
                values.TryGetValue(key, out double value) ? Math.Max(low, Math.Min(high, value)) : normal;
            settings.Interval = Get("interval", 1, 60, 2);
            settings.Hot = Get("hot", 50, 110, 85);
            settings.Scale = Get("scale", 0.8, 2, 1);
            settings.Opacity = Get("opacity", 0.3, 1, 0.9);
            if (values.ContainsKey("left") && values.ContainsKey("top")) (settings.Left, settings.Top) = (values["left"], values["top"]);
            return settings;
        }

        public void Save()
        {
            string Text(double value) => value.ToString(CultureInfo.InvariantCulture);
            var lines = new List<string> { "interval=" + Text(Interval), "hot=" + Text(Hot), "scale=" + Text(Scale), "opacity=" + Text(Opacity) };
            if (Left != null && Top != null) lines.AddRange(new[] { "left=" + Text(Left.Value), "top=" + Text(Top.Value) });
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.WriteAllLines(path, lines);
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                // 存不了就只在這次有效
            }
        }

        // 開機自動啟動。安裝程式寫的也是同一個位置
        public static bool AutoStart
        {
            get
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKey)) return key?.GetValue(RunName) != null;
            }
            set
            {
                using (var key = Registry.CurrentUser.CreateSubKey(RunKey))
                {
                    if (value) key.SetValue(RunName, "\"" + System.Reflection.Assembly.GetExecutingAssembly().Location + "\"");
                    else key.DeleteValue(RunName, false);
                }
            }
        }
    }
}
