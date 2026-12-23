using System;
using System.IO;
using System.Threading;
using System.Windows;

namespace DeskSystem
{
    static class Program
    {
        // 意外結束時留下原因，方便回報
        static void Log(object error)
        {
            try
            {
                File.WriteAllText(Path.Combine(Path.GetDirectoryName(Settings.DefaultPath), "error.log"), DateTime.Now + Environment.NewLine + error);
            }
            catch (IOException)
            {
                // 寫不了就算了
            }
        }

        [STAThread]
        static int Main(string[] args)
        {
            int test = Array.IndexOf(args, "--selftest");
            if (test >= 0 && test + 1 < args.Length) return SelfTest.Run(args[test + 1]);

            // 安裝程式和移除程式用的指令
            if (args.Length > 0)
            {
                switch (args[0])
                {
                    case "--setup-sensors": return Elevation.Setup(args.Length > 1 ? args[1] : null);
                    case "--setup-sensors-admin": return args.Length > 1 ? Elevation.SetupElevated(args[1], args.Length > 2 ? args[2] : null) : 2;
                    case "--remove-sensors": return Elevation.Remove();
                    case "--quit": return Elevation.Quit();
                }
            }
            // 選了「讀取更多溫度」：一般權限啟動時，轉給管理員權限的排程
            if (!Hardware.Elevated && Elevation.TaskExists() && Elevation.RunTask()) return 0;

            Mutex mutex;
            bool isFirst;
            try
            {
                mutex = Elevation.CreateInstance(out isFirst);
            }
            catch (UnauthorizedAccessException)
            {
                return 0;       // 管理員權限的卡片已經在執行了
            }
            using (mutex)
            using (var show = Elevation.CreateEvent(Elevation.ShowName))
            using (var quit = Elevation.CreateEvent(Elevation.QuitName))
            {
                if (!isFirst)
                {
                    show.Set();     // 已經在執行了，請它出現在最上面
                    return 0;
                }
                var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
                AppDomain.CurrentDomain.UnhandledException += (a, b) => Log(b.ExceptionObject);
                var card = new Card(Settings.Load(Settings.DefaultPath));
                app.Startup += (a, b) => card.Start();      // 要等 app.Run 之後，背景讀完的資料才回得到畫面
                var waiter = ThreadPool.RegisterWaitForSingleObject(show, (a, b) => card.Dispatcher.BeginInvoke(new Action(() =>
                {
                    card.Rebuild();     // 順便把跑到螢幕外的拉回來
                    card.Raise();
                })), null, -1, false);
                var quitter = ThreadPool.RegisterWaitForSingleObject(quit, (a, b) => card.Dispatcher.BeginInvoke(new Action(card.Close)), null, -1, true);
                app.Run();
                waiter.Unregister(null);
                quitter.Unregister(null);
                return 0;
            }
        }
    }
}
