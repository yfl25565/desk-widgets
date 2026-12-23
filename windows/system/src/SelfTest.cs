using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;

namespace DeskSystem
{
    // DeskSystem.exe --selftest <資料夾>：檢查數字、版面和動畫，結果和截圖寫到資料夾。編譯後自動執行
    static class SelfTest
    {
        static readonly List<string> lines = new List<string>();
        static int failures;

        static void Check(string name, bool ok, string detail = "")
        {
            if (!ok) failures++;
            lines.Add((ok ? "ok    " : "FAIL  ") + name + (detail == "" ? "" : "  " + detail));
        }

        static void Near(string name, double value, double expected, double tolerance) =>
            Check(name, Math.Abs(value - expected) <= tolerance, $"{value:0.##} / {expected:0.##}");

        public static int Run(string folder)
        {
            Directory.CreateDirectory(folder);
            var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            app.DispatcherUnhandledException += (a, b) =>
            {
                Check("exception", false, b.Exception.ToString());
                b.Handled = true;
                app.Shutdown();
            };
            app.Startup += async (a, b) =>
            {
                try
                {
                    await Readings();
                    Batteries();
                    SettingsFile(folder);
                    ChargeFile(folder);
                    await Interface(folder);
                }
                catch (Exception e)
                {
                    Check("exception", false, e.ToString());
                }
                app.Shutdown();
            };
            app.Run();
            lines.Add(failures == 0 ? "ALL OK" : failures + " FAILED");
            File.WriteAllLines(Path.Combine(folder, "result.txt"), lines);
            return failures == 0 ? 0 : 1;
        }

        static ManagementObject Query(string text) => new ManagementObjectSearcher(text).Get().Cast<ManagementObject>().First();

        static async Task Readings()
        {
            var sampler = new Sampler();
            var processes = new Processes();
            // 第一次讀取要初始化，比較久，先做掉
            sampler.Read();
            processes.Read();
            // 讓所有核心忙著，忙起來之後才開始量，量完才停
            bool busy = true;
            var load = Task.WhenAll(Enumerable.Range(0, Environment.ProcessorCount).Select(i => Task.Factory.StartNew(() =>
            {
                while (Volatile.Read(ref busy)) Thread.SpinWait(1000);
            }, TaskCreationOptions.LongRunning)));
            await Task.Delay(500);
            sampler.Read();
            processes.Read();
            await Task.Delay(1000);
            Snapshot now = sampler.Read();
            Ranking ranking = processes.Read();
            Volatile.Write(ref busy, false);
            Check("cpu under load", now.Cpu > 80 && now.Cpu <= 100, $"{now.Cpu:0}%");
            var chip = Query("SELECT MaxClockSpeed FROM Win32_Processor");
            double rated = Convert.ToDouble(chip["MaxClockSpeed"]) / 1000;
            var speed = Query("SELECT PercentProcessorPerformance FROM Win32_PerfFormattedData_Counters_ProcessorInformation WHERE Name='_Total'");
            Check("cpu speed", now.Ghz > rated * 0.3 && now.Ghz < rated * 2.5, $"{now.Ghz:0.00} GHz, rated {rated:0.00}, system says {speed["PercentProcessorPerformance"]}%");
            Check("top program is this one", ranking.Cpu[0].Name == "DeskSystem" && ranking.Cpu[0].Value > 60 && ranking.Cpu[0].Value <= 100.5,
                string.Join(", ", ranking.Cpu.Select(u => $"{u.Name} {u.Value:0.0}%")));
            Check("five programs", ranking.Cpu.Count == 5 && ranking.Memory.Count == 5, string.Join(", ", ranking.Memory.Select(u => $"{u.Name} {u.Value / 1e6:0}MB")));
            await load;
            sampler.Read();
            await Task.Delay(1500);
            Check("cpu after load", sampler.Read().Cpu < 80, "");

            var system = Query("SELECT TotalVisibleMemorySize, FreePhysicalMemory, LastBootUpTime FROM Win32_OperatingSystem");
            now = sampler.Read();
            Near("memory total (MB)", now.MemoryTotal / 1048576, Convert.ToDouble(system["TotalVisibleMemorySize"]) / 1024, 1);
            Near("memory free (MB)", now.MemoryFree / 1048576, Convert.ToDouble(system["FreePhysicalMemory"]) / 1024, 300);
            Near("uptime (min)", now.Uptime / 60, (DateTime.Now - ManagementDateTimeConverter.ToDateTime((string)system["LastBootUpTime"])).TotalMinutes, 2);
            var disk = Query($"SELECT Size, FreeSpace FROM Win32_LogicalDisk WHERE DeviceID='{Path.GetPathRoot(Environment.SystemDirectory).TrimEnd('\\')}'");
            Near("disk size (MB)", now.DiskSize / 1048576, Convert.ToDouble(disk["Size"]) / 1048576, 1);
            Near("disk free (MB)", now.DiskFree / 1048576, Convert.ToDouble(disk["FreeSpace"]) / 1048576, 200);

            Sampler.Traffic(out ulong down, out ulong up);
            var cards = System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces().Select(c => c.GetIPStatistics()).ToList();
            Check("network counters", down > 0 && up > 0 && cards.Any(c => Math.Abs(c.BytesReceived - (double)down) < 0.08 * down + 3e5),
                $"{down / 1e6:0.0} MB / {string.Join(", ", cards.Select(c => (c.BytesReceived / 1e6).ToString("0.0")))} MB");

            lines.Add("info  network rows: " + string.Join(", ", Sampler.Cards()));
            var links = Sampler.Links();
            Check("connections listed", links.Any(link => link.Connected && link.Received > 0) && links.Select(link => link.Name).Distinct().Count() == links.Count,
                string.Join(", ", links.Select(link => $"{link.Name} [{link.Kind}{(link.Connected ? "" : ", off")}] {link.Received / 1e6:0.0} MB")));
            lines.Add("info  thermal zones: " + string.Join(", ", now.Zones.Select(zone => $"{zone.Key} {zone.Value:0}°C")));
            // 測試機是系統管理員，會開 LibreHardwareMonitor；虛擬機讀不到溫度，只確定不會出錯
            Check("hardware sensors open", Hardware.Elevated && sampler.Hardware.Wait(30000) && sampler.Hardware.Ready, sampler.Hardware.Error ?? "");
            var hardware = sampler.Hardware.Read(Sampler.Now + 1000);
            lines.Add("info  hardware temperatures: " + string.Join(", ", hardware.Select(item => $"{item.Name} {item.Celsius:0}°C")) + $" note={sampler.Read().SensorNote}");

            var self = Query($"SELECT WorkingSetPrivate FROM Win32_PerfFormattedData_PerfProc_Process WHERE IDProcess={Process.GetCurrentProcess().Id}");
            double mine = Processes.MemoryOf(Process.GetCurrentProcess().Id);
            Near("own memory (MB)", mine / 1048576, Convert.ToDouble(self["WorkingSetPrivate"]) / 1048576, 8);

            var watch = Stopwatch.StartNew();
            for (int i = 0; i < 20; i++) sampler.Read();
            lines.Add($"info  one reading {watch.Elapsed.TotalMilliseconds / 20:0.0} ms, heat={now.Heat}, gpu={now.Gpu}, battery={now.Battery?.Percent}");
            watch.Restart();
            for (int i = 0; i < 20; i++) processes.Read();
            lines.Add($"info  one ranking {watch.Elapsed.TotalMilliseconds / 20:0.0} ms");
        }

        static void Batteries()
        {
            Battery use = Sampler.Describe(false, false, 60, 10, 30, 50, 98), charge = Sampler.Describe(true, true, 60, 40, 30, 50, null);
            Check("battery in use", use.Discharging && Math.Abs(use.Seconds.Value - 3 * 3600) < 1);
            Check("battery charging", charge.Charging && !charge.Discharging && Math.Abs(charge.Seconds.Value - 1800) < 1);
            Check("battery held", Sampler.Describe(false, true, 80, 0, 40, 50, null).Seconds == null);
            Check("battery unknown rate", Sampler.Describe(false, false, 80, 0, 40, 50, null).Seconds == null);
            Check("duration", Theme.Duration(3 * 86400 + 7200) == "3 天 2 小時" && Theme.Duration(5400) == "1 小時 30 分" && Theme.Duration(59) == "0 分");
            Check("bytes", Theme.Bytes(1234567) == "1.2 MB" && Theme.Bytes(999) == "999 B" && Theme.Bytes(16L << 30, 1024) == "16.0 GB");
        }

        static void SettingsFile(string folder)
        {
            string path = Path.Combine(folder, "test.ini");
            File.Delete(path);
            var first = Settings.Load(path);
            Check("settings new", first.IsNew && first.Interval == 2 && first.Hot == 85);
            (first.Interval, first.Scale, first.Left, first.Top) = (5, 1.3, -120.5, 40);
            first.Save();
            var again = Settings.Load(path);
            Check("settings kept", !again.IsNew && again.Interval == 5 && again.Scale == 1.3 && again.Left == -120.5 && again.Top == 40);
            File.WriteAllText(path, "interval=abc\nscale=99\nhot=\n???\nopacity=NaN");
            again = Settings.Load(path);
            Check("settings broken", again.Interval == 2 && again.Scale == 2 && again.Hot == 85 && again.Opacity == 0.9);
            File.Delete(path);
        }

        static void ChargeFile(string folder)
        {
            string path = Path.Combine(folder, "charge.log");
            File.Delete(path);
            var log = new ChargeLog(path);
            log.Axis(out double unit, out int count);
            Check("charge log new", log.Points.Count == 0 && unit == 0.1 && count == 10);
            log.Add(81);
            log.Add(80);        // 不到一分鐘，不記
            Check("charge log kept", new ChargeLog(path).Points.Single()[1] == 81);
            double now = ChargeLog.Now;
            File.WriteAllLines(path, new[] { $"{now - 30000:0} 99", $"{now - 22000:0} 95", "x y", "", $"{now - 60:0} 400", $"{now - 600:0} 70", $"{now + 9000:0} 50" });
            log = new ChargeLog(path);
            log.Axis(out unit, out count);
            Check("charge log trimmed", log.Points.Select(p => p[1]).SequenceEqual(new[] { 95.0, 70 }) && File.ReadAllLines(path).Length == 2 && unit == 0.5 && count == 12);
            foreach (var (hours, expected, steps) in new[] { (0.3, 0.1, 10), (1.5, 0.2, 8), (2.9, 0.5, 6), (5.99, 0.5, 12) })
            {
                log.Points.Clear();
                log.Points.Add(new[] { now - hours * 3600, 90 });
                log.Axis(out unit, out count);
                Check($"charge axis {hours}h", unit == expected && count == steps, $"{unit} x {count}");
            }
            File.Delete(path);
        }

        static Snapshot Fake(int i, double heat = 48, double memory = 42, Battery battery = null) => new Snapshot
        {
            Zones = heat <= 0 ? new List<KeyValuePair<string, double>>() : new List<KeyValuePair<string, double>>
            {
                new KeyValuePair<string, double>("溫度區 CPUZ", heat + 5), new KeyValuePair<string, double>("溫度區 BATZ", 31),
                new KeyValuePair<string, double>("溫度區 GFXZ", 88), new KeyValuePair<string, double>("溫度區 TZ00", 45.4),
            },
            Links = new List<Link>
            {
                new Link { Name = "Wi-Fi", Kind = "Wi-Fi", Connected = true, Down = 1.2e6, Up = 3.4e4, Received = 2.1e9, Sent = 3.2e8 },
                new Link { Name = "Tailscale", Kind = "VPN 或虛擬網路", Connected = true, Down = 0, Up = 120, Received = 1e7, Sent = 2e7 },
                new Link { Name = "乙太網路", Kind = "有線網路", Connected = false },
            },
            Ghz = heat > 0 ? 3.42 : (double?)null, Cpu = 25 + 18 * Math.Sin(i / 3.0) + i % 7 * 4, Memory = memory, MemoryTotal = 16.0 * (1L << 30), MemoryUsed = memory / 100 * 16 * (1L << 30),
            MemoryFree = (1 - memory / 100) * 16 * (1L << 30), Heat = heat > 0 ? heat + 8 * Math.Sin(i / 8.0) : (double?)null, Gpu = heat > 0 ? (double?)null : 20 + 10 * Math.Sin(i / 5.0),
            Down = i > 20 && i < 30 ? 3e6 : 2e5 + i * 9e3, Up = 4e5 + 3e5 * Math.Sin(i / 2.0), Uptime = 9300, DiskSize = 476.0 * (1L << 30), DiskFree = 301.0 * (1L << 30), DiskPercent = 36.8,
            Battery = battery,
        };

        static string Text(Card card, string key) => card.CurrentView.Texts[key].Text;

        // 有沒有文字被切掉或超出卡片
        static void Fits(Card card, string name)
        {
            card.UpdateLayout();
            var bad = new List<string>();
            foreach (var pair in card.CurrentView.Texts)
            {
                var label = pair.Value;
                var probe = new System.Windows.Controls.TextBlock { Text = label.Text, FontSize = label.FontSize, FontWeight = label.FontWeight, FontFamily = card.FontFamily };
                probe.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
                if (probe.DesiredSize.Width > label.ActualWidth + 1.5) bad.Add($"{pair.Key} {label.ActualWidth:0}<{probe.DesiredSize.Width:0}");
            }
            Check("text fits: " + name, bad.Count == 0, string.Join(", ", bad));
        }

        static bool Same(Rect rect, double x, double y, double width, double height) =>
            Math.Abs(rect.X - x) < 1 && Math.Abs(rect.Y - y) < 1 && Math.Abs(rect.Width - width) < 1 && Math.Abs(rect.Height - height) < 1;

        static async Task Interface(string folder)
        {
            string ini = Path.Combine(folder, "window.ini");
            File.WriteAllText(ini, "left=60\ntop=40");
            var settings = Settings.Load(ini);
            var card = new Card(settings);
            card.Start();
            await Task.Delay(1500);
            Check("real data shown", Text(card, "cpu").EndsWith("%") && Text(card, "disk").Contains("GB"), Text(card, "cpu") + " " + Text(card, "memory") + " " + Text(card, "network") + " " + Text(card, "disk"));
            card.StopSampling();
            await Task.Delay(200);
            string Shot(string name) => Path.Combine(folder, name + ".png");

            var battery = Sampler.Describe(false, false, 67, 6.4, 37.5, 55.7, 98);
            void Charge(double hours)
            {
                card.Charge.Points.Clear();
                for (int i = 0; i < 60; i++) card.Charge.Points.Add(new[] { ChargeLog.Now - hours * 3600 * (1 - i / 60.0), i < 20 ? 60 + i : 79 - (i - 20) * 0.3 });
            }
            for (int i = 0; i < 50; i++) card.Show(Fake(i, battery: battery));
            Charge(2.9);
            await Task.Delay(700);
            Rect small = card.CardBounds;
            Check("small size", small.Width == 300 && small.Height % 10 == 0 && small.X == 60 && small.Y == 40, small.ToString());
            Fits(card, "small");
            Check("small cpu", Text(card, "cpu").StartsWith("3.4GHz "), Text(card, "cpu"));
            Check("small memory", Text(card, "memory") == "6.7GB 42%", Text(card, "memory"));
            card.Save(Shot("small"));
            card.Show(Fake(49, 91, 93, battery));
            await Task.Delay(100);
            Fits(card, "small alerts");
            card.Save(Shot("small-alerts"));
            card.Show(Fake(49, battery: battery));

            card.Toggle();
            foreach (int ms in new[] { 120, 260, 420 })
            {
                await Task.Delay(ms == 120 ? 120 : 140);
                card.Save(Shot("opening" + ms));
                if (ms == 120)
                {
                    var bar = (FrameworkElement)card.CurrentView.Side.HeatRows[0].Fill.Parent;
                    Check("side column waits", bar.Opacity < 0.05, bar.Opacity.ToString("0.00"));
                }
            }
            card.Toggle();      // 動畫途中再點，不應該有反應
            await Task.Delay(1300);
            Check("expanded", card.Expanded && !card.Moving && Same(card.CardBounds, 60, 40, small.Width * 2 + 300, small.Height * 2 + 100), card.CardBounds.ToString());
            var rows = card.CurrentView.Cpu.Items.Concat(card.CurrentView.Memory.Items).ToList();
            Check("rankings shown", rows.All(r => r.Shown && r.Name.Opacity == 1 && r.Track.Opacity == 1 && r.Name.Text.Trim() != ""), string.Join(", ", rows.Select(r => r.Name.Text + " " + r.Value.Text)));
            Fits(card, "large");
            var side = card.CurrentView.Side;
            Check("side column", side.HeatRows.Count == 4 && side.HeatRows[2].Name.Text == "⚠ 溫度區 GFXZ" && side.LinkRows.Count == 3
                && side.LinkRows[0].Value.Text.StartsWith("↓ 1.2 MB/s") && side.LinkRows[2].Note.Text.Contains("未連線"),
                string.Join(" | ", side.HeatRows.Select(row => row.Name.Text + " " + row.Value.Text).Concat(side.LinkRows.Select(row => row.Name.Text + " " + row.Value.Text))));
            Check("large cpu", Text(card, "cpu").StartsWith("3.42 GHz"), Text(card, "cpu"));
            Check("note: battery", Text(card, "batteryNote") == "還能用 5 小時 51 分 · 6.4 W · 健康度 98%", Text(card, "batteryNote"));
            card.Save(Shot("large"));
            Capture(Shot("screen"));
            Check("note: charge", Text(card, "chargeNote") == "電量變化（每格 0.5 小時）" && Text(card, "chargeRangeNote") == "60% → 67%", Text(card, "chargeNote") + " " + Text(card, "chargeRangeNote"));
            foreach (double hours in new[] { 0.3, 1.5, 7 })
            {
                Charge(hours);
                card.Show(Fake(50, battery: battery));
                await Task.Delay(100);
                card.Save(Shot("charge" + hours.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            }

            card.Show(Fake(51, 91, 93, Sampler.Describe(false, false, 15, 8, 8, 50, 88)));
            await Task.Delay(700);
            Check("alerts", new[] { "heat", "memory", "battery" }.All(k => Text(card, k).StartsWith("⚠")), Text(card, "heat") + " " + Text(card, "memory") + " " + Text(card, "battery"));
            Fits(card, "alerts");
            card.Save(Shot("alerts"));
            card.Show(Fake(52, 48, 42, Sampler.Describe(true, true, 60, 40, 30, 50, 88)));
            Check("charging", Text(card, "battery") == "⚡ 60%" && Text(card, "batteryNote").StartsWith("充飽還要 30 分"), Text(card, "batteryNote"));

            card.Toggle();
            await Task.Delay(260);
            card.Save(Shot("closing"));
            await Task.Delay(1000);
            Check("collapsed", !card.Expanded && Same(card.CardBounds, 60, 40, small.Width, small.Height), card.CardBounds.ToString());

            // 右下角：放大要留在螢幕裡，縮回要回到原位
            Rect area = SystemParameters.WorkArea;
            card.DragTo(area.Right + 500, area.Bottom + 500);
            await Task.Delay(100);
            Rect corner = card.CardBounds;
            Check("kept on screen", Math.Abs(corner.Right - area.Right) < 1 && Math.Abs(corner.Bottom - area.Bottom) < 1, corner + " in " + area);
            card.Toggle();
            await Task.Delay(1000);
            Check("corner expanded", area.Contains(card.CardBounds) && card.CardBounds.Width > small.Width * 1.5, card.CardBounds.ToString());
            card.Toggle();
            await Task.Delay(1000);
            Check("corner back", Same(card.CardBounds, corner.X, corner.Y, corner.Width, corner.Height), card.CardBounds.ToString());
            Check("position saved", Math.Abs(Settings.Load(ini).Left.Value - corner.X) < 1);
            card.DragTo(60, 40);

            // 沒有電池、讀不到溫度的桌上型電腦
            card.Show(Fake(53, 0));
            await Task.Delay(200);
            Check("no battery, gpu", !card.CurrentView.Fills.ContainsKey("battery") && Text(card, "heatName") == "GPU" && Text(card, "heat").EndsWith("%"), Text(card, "heat"));
            Fits(card, "desktop pc");
            card.Save(Shot("pc-small"));
            card.Toggle();
            await Task.Delay(1300);
            Fits(card, "desktop pc large");
            card.Save(Shot("pc-large"));

            // 放大時改設定
            settings.Scale = 1.5;
            card.Rebuild();
            await Task.Delay(200);
            Check("scale 150%", !card.Expanded && card.CardBounds.Width == 450, card.CardBounds.ToString());
            Fits(card, "150%");
            card.Toggle();
            await Task.Delay(50);
            settings.Scale = 1;
            card.Rebuild();     // 動畫途中改，播完才套用
            await Task.Delay(1200);
            Check("changed while opening", !card.Expanded && card.CardBounds.Width == 300, card.CardBounds.ToString());

            SettingsWindow window = card.OpenSettings(true);
            await Task.Delay(400);
            var content = (FrameworkElement)window.Content;
            Check("settings window", content.ActualHeight > 200, content.ActualWidth + "x" + content.ActualHeight);
            Capture(Shot("settings"));
            window.Close();

            await Stacking(card, Shot("showdesktop"));
            card.Close();
            File.Delete(ini);
            File.Delete(settings.BatteryLog);
        }

        // 開著其他視窗時在它下面，顯示桌面時要看得到
        static async Task Stacking(Card card, string shot)
        {
            bool Above(IntPtr window)
            {
                for (IntPtr next = Native.GetWindow(card.Handle, 2); next != IntPtr.Zero; next = Native.GetWindow(next, 2)) if (next == window) return true;
                return false;
            }
            var other = new Window { Title = "other", Width = 500, Height = 400, Left = 40, Top = 30, WindowStartupLocation = WindowStartupLocation.Manual };
            other.Show();
            other.Activate();
            IntPtr handle = new System.Windows.Interop.WindowInteropHelper(other).Handle;
            await Task.Delay(800);
            Check("below other windows", !Above(handle) && !card.Raised);
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
            shell.ToggleDesktop();
            await Task.Delay(1500);
            Capture(shot);
            IntPtr desktop = IntPtr.Zero;
            for (IntPtr next = Native.GetWindow(card.Handle, 0); next != IntPtr.Zero; next = Native.GetWindow(next, 2))
                if (Native.IsWindowVisible(next) && Native.FindWindowEx(next, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) desktop = next;
            Check("visible on shown desktop", desktop == IntPtr.Zero || Above(desktop), $"desktop={desktop != IntPtr.Zero} raised={card.Raised}");
            shell.ToggleDesktop();
            other.WindowState = WindowState.Normal;
            other.Activate();
            await Task.Delay(1500);
            Check("below again", !Above(handle), $"raised={card.Raised}");
            card.Raise();
            await Task.Delay(300);
            Check("raised on request", Above(handle));
            await Task.Delay(8500);
            Check("lowered afterwards", !Above(handle), $"raised={card.Raised}");
            other.Close();
        }

        // 真的螢幕畫面
        static void Capture(string path)
        {
            try
            {
                var bounds = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
                using (var image = new System.Drawing.Bitmap(bounds.Width, bounds.Height))
                {
                    using (var graphics = System.Drawing.Graphics.FromImage(image)) graphics.CopyFromScreen(bounds.Location, System.Drawing.Point.Empty, bounds.Size);
                    image.Save(path);
                }
            }
            catch (Exception e)
            {
                lines.Add("info  no screen capture: " + e.Message);
            }
        }
    }
}
