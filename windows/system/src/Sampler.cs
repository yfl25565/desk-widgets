using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

namespace DeskSystem
{
    sealed class Battery
    {
        public bool Charging, Discharging, OnPower;
        public double Percent, Watts;
        public double? Health, Seconds;
    }

    // 某一刻的所有數字
    sealed class Snapshot
    {
        public double? Cpu, Ghz, Heat, Gpu;
        public double Memory, MemoryUsed, MemoryTotal, MemoryFree, Down, Up, Uptime;
        public double DiskSize, DiskFree, DiskPercent;
        public Battery Battery;
        public List<KeyValuePair<string, double>> Zones = new List<KeyValuePair<string, double>>();     // 每個溫度區的 (名稱, °C)
        public List<Link> Links = new List<Link>();
        public string SensorNote;       // 右邊那一欄溫度下面的說明，沒有就是 null
    }

    // 一個網路連線
    sealed class Link
    {
        public string Name, Kind;
        public bool Connected;
        public double Down, Up, Received, Sent;
    }

    // 讀取系統資料。只有 Hardware 裡的溫度需要系統管理員權限
    sealed class Sampler
    {
        public readonly Hardware Hardware = new Hardware();
        const double BatteryInterval = 5, DiskInterval = 30, HealthInterval = 3600;

        readonly Counter thermal = new Counter(@"\Thermal Zone Information(*)\High Precision Temperature");
        // 目前頻率是標示頻率的百分之幾，和工作管理員的算法一樣。超頻時會大於 100
        readonly Counter speed = new Counter(@"\Processor Information(_Total)\% Processor Performance");
        static readonly double ratedGhz = Convert.ToDouble(Microsoft.Win32.Registry.GetValue(
            @"HKEY_LOCAL_MACHINE\HARDWARE\DESCRIPTION\System\CentralProcessor\0", "~MHz", 0) ?? 0) / 1000;
        Counter gpu;
        long lastIdle, lastAll;
        double lastTime, batteryAt = -1e9, diskAt = -1e9, healthAt = -1e9;
        ulong lastDown, lastUp;
        Dictionary<string, double[]> lastLinks = new Dictionary<string, double[]>();
        bool started;
        double? health;
        readonly Queue<double> watts = new Queue<double>();     // 最近幾次的功率，平均後才拿來估時間
        bool wasCharging;
        Battery battery;
        double diskSize, diskFree;

        public static double Now => Native.GetTickCount64() / 1000.0;

        public void Restart()
        {
            started = false;
        }

        public Snapshot Read()
        {
            var now = new Snapshot { Uptime = Now };
            double time = System.Diagnostics.Stopwatch.GetTimestamp() / (double)System.Diagnostics.Stopwatch.Frequency;
            Native.GetSystemTimes(out long idle, out long kernel, out long user);
            long all = kernel + user;       // kernel 已經包含 idle
            Traffic(out ulong down, out ulong up);
            var links = Links();
            foreach (var link in links)
            {
                if (!started || time <= lastTime || !lastLinks.TryGetValue(link.Name, out double[] old)) continue;
                link.Down = Math.Max(0, link.Received - old[0]) / (time - lastTime);
                link.Up = Math.Max(0, link.Sent - old[1]) / (time - lastTime);
            }
            lastLinks = links.ToDictionary(link => link.Name, link => new[] { link.Received, link.Sent });
            now.Links = links;
            if (started && all > lastAll && time > lastTime)
            {
                now.Cpu = Math.Max(0, Math.Min(100, 100 - (idle - lastIdle) * 100.0 / (all - lastAll)));
                // 網路卡拔掉時累計值會變小
                now.Down = down > lastDown ? (down - lastDown) / (time - lastTime) : 0;
                now.Up = up > lastUp ? (up - lastUp) / (time - lastTime) : 0;
            }
            (lastIdle, lastAll, lastTime, lastDown, lastUp, started) = (idle, all, time, down, up, true);

            var memory = new Native.MemoryStatus { Length = (uint)Marshal.SizeOf(typeof(Native.MemoryStatus)) };
            Native.GlobalMemoryStatusEx(ref memory);
            now.MemoryTotal = Math.Max(1, memory.Total);
            now.MemoryFree = memory.Available;
            now.MemoryUsed = now.MemoryTotal - now.MemoryFree;
            now.Memory = now.MemoryUsed / now.MemoryTotal * 100;

            double percent = speed.Read().Select(item => item.Value).FirstOrDefault();
            if (percent > 0 && ratedGhz > 0) now.Ghz = ratedGhz * percent / 100;

            now.Heat = ReadHeat(now, time);
            if (now.Heat == null) now.Gpu = ReadGpu();

            if (time - batteryAt >= BatteryInterval)
            {
                batteryAt = time;
                battery = ReadBattery(time);
            }
            now.Battery = battery;
            if (time - diskAt >= DiskInterval)
            {
                diskAt = time;
                try
                {
                    var drive = new DriveInfo(Path.GetPathRoot(Environment.SystemDirectory));
                    (diskSize, diskFree) = (drive.TotalSize, drive.AvailableFreeSpace);
                }
                catch (IOException)
                {
                    // 沿用上次的
                }
            }
            (now.DiskSize, now.DiskFree) = (diskSize, diskFree);
            now.DiskPercent = diskSize > 0 ? (diskSize - diskFree) / diskSize * 100 : 0;
            return now;
        }

        // 測試用：每張實體網路卡的名稱、位址最後兩碼、收到的位元組和封包數
        public static List<string> Cards()
        {
            var found = new List<string>();
            if (Native.GetIfTable2(out IntPtr table) != 0) return found;
            for (int i = 0; i < Marshal.ReadInt32(table); i++)
            {
                IntPtr row = table + 8 + i * 1352;
                if ((Marshal.ReadByte(row, 1152) & 3) != 1) continue;
                int length = Marshal.ReadInt32(row, 1056);
                found.Add($"{Marshal.PtrToStringUni(row + 542)} [{(length > 0 ? Marshal.ReadByte(row, 1059 + length).ToString("x2") : "-")}] {Marshal.ReadInt64(row, 1208)} B {Marshal.ReadInt64(row, 1216)} packets");
            }
            Native.FreeMibTable(table);
            return found;
        }

        // 只算真的網路卡，VPN 和虛擬網路的流量最後也會經過它們
        public static void Traffic(out ulong down, out ulong up)
        {
            down = up = 0;
            if (Native.GetIfTable2(out IntPtr table) != 0) return;
            try
            {
                int count = Marshal.ReadInt32(table);
                var cards = new Dictionary<string, ulong[]>();
                for (int i = 0; i < count; i++)
                {
                    IntPtr row = table + 8 + i * 1352;      // MIB_IF_ROW2
                    int flags = Marshal.ReadByte(row, 1152);
                    if ((flags & 1) == 0 || (flags & 2) != 0) continue;     // 不是硬體，或只是掛在上面的篩選器
                    // 實體位址相同的是同一份流量，只算一次
                    var address = new byte[Math.Min(32, Marshal.ReadInt32(row, 1056))];
                    Marshal.Copy(row + 1060, address, 0, address.Length);
                    string key = address.Length > 0 ? BitConverter.ToString(address) : "row" + i;
                    if (!cards.TryGetValue(key, out ulong[] sum)) sum = cards[key] = new ulong[2];
                    sum[0] = Math.Max(sum[0], (ulong)Marshal.ReadInt64(row, 1208));
                    sum[1] = Math.Max(sum[1], (ulong)Marshal.ReadInt64(row, 1280));
                }
                foreach (ulong[] sum in cards.Values)
                {
                    down += sum[0];
                    up += sum[1];
                }
            }
            finally
            {
                Native.FreeMibTable(table);
            }
        }

        // 主機板回報的溫度。很多電腦沒有提供，或有好幾個位置，取最高的
        // 有管理員權限時，CPU 的溫度用 CPU 整體的；不然用主機板的溫度區
        double? ReadHeat(Snapshot now, double time)
        {
            var zones = thermal.Read().Select(zone => new KeyValuePair<string, double>(ZoneName(zone.Key), zone.Value / 10 - 273.15))
                .Where(zone => zone.Value > 1 && zone.Value < 130).OrderBy(zone => zone.Key, StringComparer.OrdinalIgnoreCase).ToList();
            var sensors = Hardware.Read(time);
            now.Zones = sensors.Select(item => new KeyValuePair<string, double>(item.Name, item.Celsius)).Concat(zones).ToList();
            if (!Hardware.Elevated) now.SensorNote = "要看 CPU 核心等溫度，重新執行安裝程式並勾選「讀取更多溫度」";
            else if (!Hardware.Ready) now.SensorNote = Hardware.Error == null ? "正在讀取更多溫度…" : "讀不到更多溫度：" + Hardware.Error;
            else if (!sensors.Any(item => item.Name.StartsWith("CPU"))) now.SensorNote = "讀不到 CPU 溫度：PawnIO 驅動程式可能沒有裝好";
            var package = sensors.Where(item => item.Kind == "package").Select(item => (double?)item.Celsius).FirstOrDefault();
            if (package != null) return package;
            var cpu = sensors.Where(item => item.Name.StartsWith("CPU")).Select(item => item.Celsius).ToList();
            if (cpu.Count > 0) return cpu.Max();
            return zones.Count > 0 ? zones.Max(zone => zone.Value) : (double?)null;
        }

        // \_TZ.THM0 → ACPI · THM0
        static string ZoneName(string name)
        {
            int dot = name.LastIndexOf('.');
            return "ACPI · " + (dot >= 0 ? name.Substring(dot + 1) : name).Trim('\\', '_');
        }

        // 每個網路連線的累計流量。實體網卡都列出來；VPN 之類的虛擬連線只列有在用的
        public static List<Link> Links()
        {
            var found = new Dictionary<string, Link>(StringComparer.OrdinalIgnoreCase);
            if (Native.GetIfTable2(out IntPtr table) != 0) return new List<Link>();
            try
            {
                for (int i = 0; i < Marshal.ReadInt32(table); i++)
                {
                    IntPtr row = table + 8 + i * 1352;      // MIB_IF_ROW2
                    int flags = Marshal.ReadByte(row, 1152), type = Marshal.ReadInt32(row, 1128);
                    bool hardware = (flags & 1) != 0, connected = Marshal.ReadInt32(row, 1156) == 1;
                    double received = (ulong)Marshal.ReadInt64(row, 1208), sent = (ulong)Marshal.ReadInt64(row, 1280);
                    if ((flags & 2) != 0 || type == 24 || type == 131) continue;        // 篩選器、本機迴路、IPv6 通道
                    if (!hardware && (!connected || received + sent == 0)) continue;
                    string name = Marshal.PtrToStringUni(row + 28);
                    if (string.IsNullOrWhiteSpace(name) || found.TryGetValue(name, out Link old) && old.Received + old.Sent >= received + sent) continue;
                    string kind = type == 71 ? "Wi-Fi" : type == 243 || type == 244 ? "行動網路" : hardware ? "有線網路" : "VPN 或虛擬網路";
                    found[name] = new Link { Name = name, Kind = kind, Connected = connected, Received = received, Sent = sent };
                }
            }
            finally
            {
                Native.FreeMibTable(table);
            }
            int Order(Link link) => (link.Connected ? 0 : 3) + (link.Kind == "Wi-Fi" ? 0 : link.Kind == "VPN 或虛擬網路" ? 2 : 1);
            return found.Values.OrderBy(Order).ThenBy(link => link.Name, StringComparer.OrdinalIgnoreCase).ToList();
        }

        // 和工作管理員一樣，取最忙的那個引擎
        double? ReadGpu()
        {
            if (gpu == null) gpu = new Counter(@"\GPU Engine(*)\Utilization Percentage");
            var engines = new Dictionary<string, double>();
            foreach (var item in gpu.Read())
            {
                // pid_1234_luid_0x0_0x1_phys_0_eng_0_engtype_3D
                int start = item.Key.IndexOf("luid_", StringComparison.Ordinal);
                if (start < 0) continue;
                string engine = item.Key.Substring(start);
                engines.TryGetValue(engine, out double sum);
                engines[engine] = sum + item.Value;
            }
            return engines.Count > 0 ? Math.Min(100, engines.Values.Max()) : (double?)null;
        }

        Battery ReadBattery(double time)
        {
            if (!Native.GetSystemPowerStatus(out var power) || (power.BatteryFlag & 128) != 0 || power.Percent > 100) return null;
            if (time - healthAt >= HealthInterval)
            {
                healthAt = time;
                var all = Native.BatteryCapacities();
                double design = all.Sum(one => (double)one[0]);
                health = design > 0 ? Math.Min(100, all.Sum(one => (double)one[1]) / design * 100) : (double?)null;
            }
            bool known = Native.CallNtPowerInformation(5, IntPtr.Zero, 0, out var state, Marshal.SizeOf(typeof(Native.BatteryState))) == 0
                && state.Present != 0;
            bool charging = known ? state.Charging != 0 : (power.BatteryFlag & 8) != 0;
            if (charging != wasCharging) watts.Clear();
            wasCharging = charging;
            // 最高位是 1 而且其他都是 0，代表不知道
            double rate = known && state.Rate != int.MinValue ? Math.Abs((double)state.Rate) / 1000 : 0;
            watts.Enqueue(rate);
            if (watts.Count > 12) watts.Dequeue();
            return Describe(charging, power.AcLine == 1, power.Percent, watts.Average(), known ? state.Remaining / 1000.0 : 0,
                known ? state.Max / 1000.0 : 0, health);
        }

        public static Battery Describe(bool charging, bool onPower, double percent, double watts, double remaining, double full, double? health)
        {
            bool discharging = !charging && !onPower;
            double left = charging ? full - remaining : remaining;
            return new Battery
            {
                Charging = charging, Discharging = discharging, OnPower = onPower, Percent = percent, Watts = watts, Health = health,
                Seconds = (charging || discharging) && watts > 0.1 && left > 0 ? left / watts * 3600 : (double?)null,
            };
        }
    }
}
