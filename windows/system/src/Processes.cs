using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;

namespace DeskSystem
{
    sealed class Usage
    {
        public string Name;
        public double Value;
    }

    sealed class Ranking
    {
        public List<Usage> Cpu, Memory;
    }

    // 統計吃最多資源的程式。同一個程式的多個行程（例如瀏覽器的分頁）會加在一起
    sealed class Processes
    {
        public const int Top = 5;

        struct Item
        {
            public string Name;
            public long Used, Size;
        }

        Dictionary<KeyValuePair<long, long>, Item> before;
        long ticks;

        // 一次取得所有行程，不用一個一個打開，別的使用者的也看得到
        static Dictionary<KeyValuePair<long, long>, Item> ReadAll()
        {
            var found = new Dictionary<KeyValuePair<long, long>, Item>();
            int size = 1 << 19;
            IntPtr buffer = IntPtr.Zero;
            try
            {
                while (true)
                {
                    buffer = Marshal.AllocHGlobal(size);
                    int status = Native.NtQuerySystemInformation(5, buffer, size, out int needed);
                    if (status == 0) break;
                    Marshal.FreeHGlobal(buffer);
                    buffer = IntPtr.Zero;
                    if (status != unchecked((int)0xC0000004)) return found;     // 不是空間不夠
                    size = Math.Max(size * 2, needed + (1 << 16));
                }
                for (int offset = 0; ;)
                {
                    // SYSTEM_PROCESS_INFORMATION：名稱之前的欄位，32 和 64 位元的位置一樣
                    IntPtr entry = buffer + offset;
                    long pid = Marshal.ReadIntPtr(entry, 56 + 3 * IntPtr.Size).ToInt64();
                    if (pid != 0)       // 0 是「閒置」
                    {
                        int length = Marshal.ReadInt16(entry, 56) / 2;
                        IntPtr text = Marshal.ReadIntPtr(entry, 56 + IntPtr.Size);
                        string name = length > 0 && text != IntPtr.Zero ? Marshal.PtrToStringUni(text, length) : "System";
                        if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) name = name.Substring(0, name.Length - 4);
                        found[new KeyValuePair<long, long>(pid, Marshal.ReadInt64(entry, 32))] = new Item
                        {
                            Name = name,
                            Used = Marshal.ReadInt64(entry, 40) + Marshal.ReadInt64(entry, 48),
                            Size = Marshal.ReadInt64(entry, 8),     // 不含共用的部分，和工作管理員的「記憶體」一樣
                        };
                    }
                    int next = Marshal.ReadInt32(entry);
                    if (next == 0) break;
                    offset += next;
                }
            }
            finally
            {
                if (buffer != IntPtr.Zero) Marshal.FreeHGlobal(buffer);
            }
            return found;
        }

        // 測試用
        public static long MemoryOf(int pid) => ReadAll().Where(pair => pair.Key.Key == pid).Sum(pair => pair.Value.Size);

        // 第一次呼叫只記下起點，回傳 null
        public Ranking Read()
        {
            var now = ReadAll();
            Native.GetSystemTimes(out _, out long kernel, out long user);
            long all = kernel + user;
            Ranking result = null;
            if (before != null)
            {
                var cpu = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
                var memory = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
                var total = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
                double elapsed = Math.Max(1, all - ticks);
                void Add(Dictionary<string, double> group, string name, double value)
                {
                    group.TryGetValue(name, out double sum);
                    group[name] = sum + value;
                }
                foreach (var pair in now)
                {
                    long used = before.TryGetValue(pair.Key, out Item old) ? pair.Value.Used - old.Used : 0;
                    Add(cpu, pair.Value.Name, used / elapsed * 100);
                    Add(memory, pair.Value.Name, pair.Value.Size);
                    Add(total, pair.Value.Name, pair.Value.Used);
                }
                // 一樣多的時候，看累計用了多少 CPU
                List<Usage> Best(Dictionary<string, double> group) => group.OrderByDescending(item => item.Value)
                    .ThenByDescending(item => total[item.Key]).Take(Top).Select(item => new Usage { Name = item.Key, Value = item.Value }).ToList();
                result = new Ranking { Cpu = Best(cpu), Memory = Best(memory) };
            }
            before = now;
            ticks = all;
            return result;
        }
    }
}
