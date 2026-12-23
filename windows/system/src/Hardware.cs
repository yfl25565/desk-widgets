using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Principal;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using LibreHardwareMonitor.Hardware;

namespace DeskSystem
{
    // 需要系統管理員權限的溫度：CPU 各核心、顯示卡、SSD、主機板。
    // 用 LibreHardwareMonitor 讀，CPU 和主機板還要裝 PawnIO 驅動程式
    sealed class Hardware
    {
        const double StorageInterval = 30;      // SSD 的溫度變得慢，也不要一直去問它
        const int MaxRows = 12;

        public static bool Elevated
        {
            get
            {
                using (var identity = WindowsIdentity.GetCurrent()) return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
            }
        }

        Computer computer;
        Task opening;
        double storageAt = -1e9;
        public string Error;

        // 打開要好幾秒，在背景做
        public Hardware()
        {
            if (!Elevated) return;
            opening = Task.Run(() =>
            {
                try
                {
                    var found = new Computer { IsCpuEnabled = true, IsGpuEnabled = true, IsStorageEnabled = true, IsMotherboardEnabled = true };
                    found.Open();
                    computer = found;
                }
                catch (Exception e)
                {
                    Error = e.GetType().Name + ": " + e.Message;
                }
            });
        }

        public bool Ready => computer != null;

        // 測試用
        public bool Wait(int milliseconds) => opening == null || opening.Wait(milliseconds);

        // 回傳 (名稱, °C, 是不是 CPU 整體)，讀不到就是空的
        public List<(string Name, double Celsius, string Kind)> Read(double time)
        {
            var found = new List<(string, double, string)>();
            var computer = this.computer;
            if (computer == null) return found;
            bool storage = time - storageAt >= StorageInterval;
            if (storage) storageAt = time;
            try
            {
                foreach (var hardware in computer.Hardware)
                {
                    if (hardware.HardwareType != HardwareType.Storage || storage) hardware.Update();
                    foreach (var sub in hardware.SubHardware) sub.Update();
                    foreach (var sensor in hardware.Sensors.Concat(hardware.SubHardware.SelectMany(sub => sub.Sensors)))
                    {
                        if (sensor.SensorType != SensorType.Temperature || sensor.Value == null) continue;
                        double celsius = sensor.Value.Value;
                        if (celsius <= 1 || celsius >= 150 || sensor.Name.IndexOf("Distance", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                        found.Add((Group(hardware) + " · " + Label(hardware, sensor.Name), celsius, Kind(hardware, sensor.Name)));
                    }
                }
            }
            catch (Exception e)
            {
                Error = e.GetType().Name + ": " + e.Message;
            }
            // 核心很多時只留最高和平均，清單才放得下
            if (found.Count > MaxRows) found = found.Where(item => item.Item3 != "core").ToList();
            else found = found.Where(item => item.Item3 != "summary").ToList();
            return found;
        }

        static string Group(IHardware hardware)
        {
            switch (hardware.HardwareType)
            {
                case HardwareType.Cpu: return "CPU";
                case HardwareType.GpuNvidia:
                case HardwareType.GpuAmd:
                case HardwareType.GpuIntel: return "顯示卡";
                case HardwareType.Storage: return "SSD " + Short(hardware.Name);
                case HardwareType.Motherboard:
                case HardwareType.SuperIO: return "主機板";
                default: return Short(hardware.Name);
            }
        }

        // 型號太長的話只留前兩個字
        static string Short(string name)
        {
            var words = name.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            return string.Join(" ", words.Take(2));
        }

        // package：CPU 整體；core：單一核心；summary：核心最高或平均
        static string Kind(IHardware hardware, string name)
        {
            if (hardware.HardwareType != HardwareType.Cpu) return "other";
            if (Regex.IsMatch(name, @"Package|Tctl|Tdie", RegexOptions.IgnoreCase) && !name.StartsWith("CCD")) return "package";
            if (Regex.IsMatch(name, @"Core (Max|Average)", RegexOptions.IgnoreCase)) return "summary";
            if (Regex.IsMatch(name, @"^(CPU )?(P-|E-)?Core #\d+$", RegexOptions.IgnoreCase)) return "core";
            return "other";
        }

        static string Label(IHardware hardware, string name)
        {
            name = Regex.Replace(name, @"^CPU Package$", "整體");
            name = Regex.Replace(name, @"^Core \(Tctl/Tdie\)$", "整體");
            name = Regex.Replace(name, @"^(CPU )?Core #(\d+)$", "核心 $2");
            name = Regex.Replace(name, @"^P-Core #(\d+)$", "效能核心 $1");
            name = Regex.Replace(name, @"^E-Core #(\d+)$", "節能核心 $1");
            name = Regex.Replace(name, @"^Core Max$", "核心最高");
            name = Regex.Replace(name, @"^Core Average$", "核心平均");
            name = Regex.Replace(name, @"^GPU Core$", "核心");
            name = Regex.Replace(name, @"^GPU Hot Spot$", "熱點");
            name = Regex.Replace(name, @"^GPU Memory Junction$", "記憶體");
            name = Regex.Replace(name, @"^Temperature$", "整體");
            name = Regex.Replace(name, @"^Temperature (\d+)$", "感測器 $1");
            return name;
        }
    }
}
