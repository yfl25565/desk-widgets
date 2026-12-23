using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace DeskSystem
{
    // 用到的 Windows API
    static class Native
    {
        // ---- 系統資料 ----

        [DllImport("kernel32.dll")]
        public static extern bool GetSystemTimes(out long idle, out long kernel, out long user);

        [DllImport("kernel32.dll")]
        public static extern ulong GetTickCount64();

        [StructLayout(LayoutKind.Sequential)]
        public struct MemoryStatus
        {
            public uint Length, Load;
            public ulong Total, Available, TotalPageFile, AvailablePageFile, TotalVirtual, AvailableVirtual, AvailableExtended;
        }

        [DllImport("kernel32.dll")]
        public static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);

        [DllImport("iphlpapi.dll")]
        public static extern int GetIfTable2(out IntPtr table);

        [DllImport("iphlpapi.dll")]
        public static extern void FreeMibTable(IntPtr table);

        [DllImport("ntdll.dll")]
        public static extern int NtQuerySystemInformation(int kind, IntPtr buffer, int length, out int needed);

        // ---- 電池 ----

        [StructLayout(LayoutKind.Sequential)]
        public struct PowerStatus
        {
            public byte AcLine, BatteryFlag, Percent, SaverOn;
            public int Seconds, FullSeconds;
        }

        [DllImport("kernel32.dll")]
        public static extern bool GetSystemPowerStatus(out PowerStatus status);

        [StructLayout(LayoutKind.Sequential)]
        public struct BatteryState
        {
            public byte AcOnLine, Present, Charging, Discharging, Spare1, Spare2, Spare3, Tag;
            public uint Max, Remaining;
            public int Rate;        // mW，放電時是負的
            public uint EstimatedTime, Alert1, Alert2;
        }

        [DllImport("powrprof.dll")]
        public static extern int CallNtPowerInformation(int level, IntPtr input, int inputLength, out BatteryState state, int length);

        [StructLayout(LayoutKind.Sequential)]
        struct DeviceInterface
        {
            public int Size;
            public Guid Class;
            public int Flags;
            public IntPtr Reserved;
        }

        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)]
        static extern IntPtr SetupDiGetClassDevs(ref Guid guid, string enumerator, IntPtr parent, int flags);

        [DllImport("setupapi.dll")]
        static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr info, ref Guid guid, int index, ref DeviceInterface data);

        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)]
        static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref DeviceInterface data, IntPtr detail, int size, out int needed, IntPtr info);

        [DllImport("setupapi.dll")]
        static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        static extern IntPtr CreateFile(string name, uint access, int share, IntPtr security, int creation, int flags, IntPtr template);

        [DllImport("kernel32.dll")]
        static extern bool CloseHandle(IntPtr handle);

        [DllImport("kernel32.dll")]
        static extern bool DeviceIoControl(IntPtr device, uint code, uint[] input, int inputSize, [Out] byte[] output, int outputSize, out int returned, IntPtr overlapped);

        // 每顆電池的 [出廠容量, 現在充飽的容量]（mWh）
        public static List<uint[]> BatteryCapacities()
        {
            var found = new List<uint[]>();
            var guid = new Guid("72631e54-78a4-11d0-bcf7-00aa00b7b32a");
            IntPtr set = SetupDiGetClassDevs(ref guid, null, IntPtr.Zero, 0x12);      // 現在接著的裝置
            if (set == new IntPtr(-1)) return found;
            try
            {
                var data = new DeviceInterface { Size = Marshal.SizeOf(typeof(DeviceInterface)) };
                for (int i = 0; SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref guid, i, ref data); i++)
                {
                    SetupDiGetDeviceInterfaceDetail(set, ref data, IntPtr.Zero, 0, out int needed, IntPtr.Zero);
                    if (needed <= 0) continue;
                    IntPtr detail = Marshal.AllocHGlobal(needed);
                    try
                    {
                        Marshal.WriteInt32(detail, IntPtr.Size == 8 ? 8 : 6);
                        if (!SetupDiGetDeviceInterfaceDetail(set, ref data, detail, needed, out _, IntPtr.Zero)) continue;
                        uint[] one = BatteryCapacity(Marshal.PtrToStringUni(detail + 4));
                        if (one != null) found.Add(one);
                    }
                    finally
                    {
                        Marshal.FreeHGlobal(detail);
                    }
                }
            }
            finally
            {
                SetupDiDestroyDeviceInfoList(set);
            }
            return found;
        }

        static uint[] BatteryCapacity(string path)
        {
            IntPtr device = CreateFile(path, 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
            if (device == new IntPtr(-1)) return null;
            try
            {
                var tag = new byte[4];
                if (!DeviceIoControl(device, 0x294040, new uint[] { 0 }, 4, tag, 4, out _, IntPtr.Zero)) return null;
                var info = new byte[36];
                if (!DeviceIoControl(device, 0x294044, new uint[] { BitConverter.ToUInt32(tag, 0), 0, 0 }, 12, info, info.Length, out _, IntPtr.Zero)) return null;
                // 有的電池只回報百分比，不是真正的容量
                if ((BitConverter.ToUInt32(info, 0) & 0x40000000) != 0) return null;
                uint design = BitConverter.ToUInt32(info, 12), full = BitConverter.ToUInt32(info, 16);
                return design == 0 || full == 0 || design == uint.MaxValue || full == uint.MaxValue ? null : new[] { design, full };
            }
            finally
            {
                CloseHandle(device);
            }
        }

        // ---- 視窗 ----

        public static readonly IntPtr Bottom = new IntPtr(1), TopMost = new IntPtr(-1), NotTopMost = new IntPtr(-2);

        [StructLayout(LayoutKind.Sequential)]
        public struct WindowPos
        {
            public IntPtr Window, After;
            public int X, Y, Width, Height;
            public uint Flags;
        }

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);

        [DllImport("user32.dll")]
        public static extern int GetWindowLong(IntPtr window, int index);

        [DllImport("user32.dll")]
        public static extern int SetWindowLong(IntPtr window, int index, int value);

        [DllImport("user32.dll")]
        public static extern IntPtr GetWindow(IntPtr window, uint which);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr window);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr window);

        public delegate void WinEvent(IntPtr hook, uint kind, IntPtr window, int id, int child, uint thread, uint time);

        [DllImport("user32.dll")]
        public static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr module, WinEvent handler, uint process, uint thread, uint flags);

        [DllImport("user32.dll")]
        public static extern bool UnhookWinEvent(IntPtr hook);
    }

    // 效能計數器。用英文名稱查，所以任何語言的 Windows 都能用
    sealed class Counter : IDisposable
    {
        [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
        static extern int PdhOpenQuery(string source, IntPtr user, out IntPtr query);

        [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
        static extern int PdhAddEnglishCounter(IntPtr query, string path, IntPtr user, out IntPtr counter);

        [DllImport("pdh.dll")]
        static extern int PdhCollectQueryData(IntPtr query);

        [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
        static extern int PdhGetFormattedCounterArray(IntPtr counter, uint format, ref int size, ref int count, IntPtr items);

        [DllImport("pdh.dll")]
        static extern int PdhCloseQuery(IntPtr query);

        IntPtr query, counter;

        public Counter(string path)
        {
            if (PdhOpenQuery(null, IntPtr.Zero, out query) != 0) query = IntPtr.Zero;
            else if (PdhAddEnglishCounter(query, path, IntPtr.Zero, out counter) != 0) Dispose();
        }

        // 每個項目的 (名稱, 數值)，讀不到就是空的
        public List<KeyValuePair<string, double>> Read()
        {
            var found = new List<KeyValuePair<string, double>>();
            if (query == IntPtr.Zero || PdhCollectQueryData(query) != 0) return found;
            int size = 0, count = 0;
            const uint asDouble = 0x200;
            PdhGetFormattedCounterArray(counter, asDouble, ref size, ref count, IntPtr.Zero);
            if (size <= 0) return found;
            IntPtr buffer = Marshal.AllocHGlobal(size);
            try
            {
                if (PdhGetFormattedCounterArray(counter, asDouble, ref size, ref count, buffer) != 0) return found;
                for (int i = 0; i < count; i++)
                {
                    IntPtr item = buffer + i * 24;
                    if (Marshal.ReadInt32(item, 8) > 1) continue;       // 這一項沒有有效的數值
                    double value = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(item, 16));
                    found.Add(new KeyValuePair<string, double>(Marshal.PtrToStringUni(Marshal.ReadIntPtr(item)), value));
                }
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
            return found;
        }

        public void Dispose()
        {
            if (query != IntPtr.Zero) PdhCloseQuery(query);
            query = IntPtr.Zero;
        }
    }
}
