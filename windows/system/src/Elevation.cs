using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;

namespace DeskSystem
{
    // 選了「讀取更多溫度」時，卡片要用系統管理員權限執行。
    // 安裝時建一個「以最高權限執行」的工作排程，之後一般權限的啟動都轉給它，就不會每次跳 UAC
    static class Elevation
    {
        public const string TaskName = "DeskSystem";
        public const string InstanceName = "DeskSystem-Instance", ShowName = "DeskSystem-Show", QuitName = "DeskSystem-Quit";

        static string Exe => System.Reflection.Assembly.GetExecutingAssembly().Location;

        static int Run(string file, string arguments, int timeout = 120000)
        {
            using (var process = Process.Start(new ProcessStartInfo(file, arguments) { UseShellExecute = false, CreateNoWindow = true }))
            {
                if (!process.WaitForExit(timeout)) return -1;
                return process.ExitCode;
            }
        }

        static string Schtasks => Path.Combine(Environment.SystemDirectory, "schtasks.exe");

        public static bool TaskExists() => Run(Schtasks, $"/query /tn \"{TaskName}\"", 15000) == 0;

        // 一般權限啟動時：有排程就請排程用管理員權限開，自己結束
        public static bool RunTask() => Run(Schtasks, $"/run /tn \"{TaskName}\"", 15000) == 0;

        // 用 UAC 執行自己，等它做完。按了「否」回傳 1223
        static int RunElevated(string arguments)
        {
            try
            {
                using (var process = Process.Start(new ProcessStartInfo(Exe, arguments) { UseShellExecute = true, Verb = "runas" }))
                {
                    process.WaitForExit();
                    return process.ExitCode;
                }
            }
            catch (Win32Exception e)
            {
                return e.NativeErrorCode;
            }
        }

        // 安裝程式呼叫：裝 PawnIO（有給安裝檔的話）、建排程。整個只跳一次 UAC
        public static int Setup(string pawnio)
        {
            if (Hardware.Elevated) return SetupElevated(WindowsIdentity.GetCurrent().User.Value, pawnio);
            return RunElevated($"--setup-sensors-admin {WindowsIdentity.GetCurrent().User.Value} \"{pawnio}\"");
        }

        public static int SetupElevated(string sid, string pawnio)
        {
            if (!string.IsNullOrEmpty(pawnio) && File.Exists(pawnio))
            {
                int code = Run(pawnio, "-install -silent", 300000);
                if (code != 0 && code != 3010) Log($"PawnIO setup exit code {code}");
            }
            string xml = Path.Combine(Path.GetTempPath(), "DeskSystem-task.xml");
            File.WriteAllText(xml, TaskXml(sid, Exe), Encoding.Unicode);
            try
            {
                return Run(Schtasks, $"/create /tn \"{TaskName}\" /xml \"{xml}\" /f", 30000);
            }
            finally
            {
                File.Delete(xml);
            }
        }

        // 移除時呼叫：有排程才跳 UAC 刪掉。PawnIO 留著，它是獨立的程式，可以從「應用程式」移除
        public static int Remove()
        {
            if (!TaskExists()) return 0;
            if (Hardware.Elevated) return Run(Schtasks, $"/delete /tn \"{TaskName}\" /f", 30000);
            return RunElevated("--remove-sensors");
        }

        // 沒有觸發條件，只拿來從一般權限啟動管理員權限的卡片。開機自動啟動仍然照右鍵選單的設定
        static string TaskXml(string sid, string exe) => $@"<?xml version=""1.0"" encoding=""UTF-16""?>
<Task version=""1.2"" xmlns=""http://schemas.microsoft.com/windows/2004/02/mit/task"">
  <RegistrationInfo>
    <Description>以系統管理員權限啟動系統狀態，才讀得到 CPU 等溫度</Description>
    <SecurityDescriptor>D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;{sid})</SecurityDescriptor>
  </RegistrationInfo>
  <Triggers />
  <Principals>
    <Principal id=""Author"">
      <UserId>{sid}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>false</StartWhenAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context=""Author"">
    <Exec>
      <Command>{System.Security.SecurityElement.Escape(exe)}</Command>
    </Exec>
  </Actions>
</Task>";

        // 管理員權限的卡片建立的這些物件，一般權限的程式也要能用（再執行一次、結束）
        public static Mutex CreateInstance(out bool isFirst)
        {
            var security = new MutexSecurity();
            security.AddAccessRule(new MutexAccessRule(WindowsIdentity.GetCurrent().User, MutexRights.FullControl, AccessControlType.Allow));
            return new Mutex(true, InstanceName, out isFirst, security);
        }

        public static EventWaitHandle CreateEvent(string name)
        {
            var security = new EventWaitHandleSecurity();
            security.AddAccessRule(new EventWaitHandleAccessRule(WindowsIdentity.GetCurrent().User, EventWaitHandleRights.FullControl, AccessControlType.Allow));
            return new EventWaitHandle(false, EventResetMode.AutoReset, name, out _, security);
        }

        // 請正在執行的卡片自己結束，等它結束。更新和移除時用，管理員權限的卡片一般權限關不掉
        public static int Quit()
        {
            if (!EventWaitHandle.TryOpenExisting(QuitName, EventWaitHandleRights.Modify | EventWaitHandleRights.Synchronize, out var quit)) return 0;
            using (quit) quit.Set();
            if (!Mutex.TryOpenExisting(InstanceName, MutexRights.Synchronize | MutexRights.Modify, out var instance)) return 0;
            using (instance)
            {
                try
                {
                    if (!instance.WaitOne(10000)) return 1;
                }
                catch (AbandonedMutexException)
                {
                    // 它結束了沒有交還，一樣算結束
                }
                instance.ReleaseMutex();
            }
            return 0;
        }

        static void Log(string text)
        {
            try
            {
                File.AppendAllText(Path.Combine(Path.GetTempPath(), "DeskSystem-setup.log"), DateTime.Now + " " + text + Environment.NewLine);
            }
            catch (IOException)
            {
            }
        }
    }
}
