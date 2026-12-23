using System;
using System.Windows.Media;

namespace DeskSystem
{
    static class Theme
    {
        public static readonly Color Back = Hex(0x191919), Ink = Hex(0xefefef), Ink2 = Hex(0x9c9c9c), Line = Hex(0x383838);
        public static readonly Color Alert = Hex(0xfbb315);     // 只用於警示
        // 填色與同色系的暗色軌道
        public static readonly Color[] Cpu = { Hex(0x338ced), Hex(0x1d3350) };
        public static readonly Color[] Memory = { Hex(0x9887ef), Hex(0x2e2a45) };
        public static readonly Color[] Heat = { Hex(0xe0703a), Hex(0x4a2a1a) };
        public static readonly Color[] Network = { Hex(0x00a888), Hex(0x0d4036) };
        public static readonly Color[] Battery = { Hex(0xd55181), Hex(0x47202f) };
        public static readonly Color[] Disk = { Hex(0x9c9c9c), Hex(0x333333) };

        public static readonly FontFamily Font = new FontFamily("Segoe UI, Microsoft JhengHei UI, Segoe UI Symbol");

        static Color Hex(int rgb) => Color.FromRgb((byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb);

        // 1234567 -> "1.2 MB"
        public static string Bytes(double n, double unit = 1000)
        {
            string[] units = { "B", "KB", "MB", "GB", "TB" };
            int i = 0;
            while (n >= unit && i < units.Length - 1)
            {
                n /= unit;
                i++;
            }
            return (i >= 2 && n < 100 ? n.ToString("0.0") : n.ToString("0")) + " " + units[i];
        }

        public static string Duration(double seconds)
        {
            long minutes = (long)(seconds / 60), d = minutes / 1440, h = minutes % 1440 / 60, m = minutes % 60;
            if (d > 0) return $"{d} 天 {h} 小時";
            return h > 0 ? $"{h} 小時 {m} 分" : $"{m} 分";
        }
    }
}
