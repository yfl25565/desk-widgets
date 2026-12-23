; 用 Inno Setup 編譯：ISCC /DVersion=1.0.0 setup.iss
#ifndef Version
  #define Version "1.0.0"
#endif

[Setup]
AppId={{7C1B6C0E-6B0B-4E55-9C0B-2E6D5F3A9A41}
AppName=系統狀態
AppVersion={#Version}
AppPublisher=yfl25565
AppPublisherURL=https://github.com/yfl25565/desk-system-windows
DefaultDirName={autopf}\DeskSystem
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=lowest
MinVersion=10.0.17763
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\out
OutputBaseFilename=DeskSystemSetup
SetupIconFile=..\src\app.ico
UninstallDisplayIcon={app}\DeskSystem.exe
LicenseFile=..\LICENSE
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=no

[Languages]
Name: "zh"; MessagesFile: "ChineseTraditional.isl"

[Tasks]
Name: "startup"; Description: "開機時自動啟動"
Name: "sensors"; Description: "讀取更多溫度（CPU 各核心、顯示卡、SSD、主機板）：會從 PawnIO 官方 GitHub 下載並安裝它的驅動程式，卡片改用系統管理員權限執行"; Flags: unchecked

[Files]
Source: "..\src\bin\Release\net48\*"; Excludes: "*.pdb,*.xml"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
Source: "..\THIRD-PARTY.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\系統狀態"; Filename: "{app}\DeskSystem.exe"

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "DeskSystem"; ValueData: """{app}\DeskSystem.exe"""; Tasks: startup

[Run]
Filename: "{app}\DeskSystem.exe"; Description: "立即啟動"; Flags: nowait postinstall

[UninstallRun]
; 管理員權限的卡片一般權限關不掉，先請它自己結束
Filename: "{app}\DeskSystem.exe"; Parameters: "--quit"; Flags: runhidden waituntilterminated; RunOnceId: "Quit"
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM DeskSystem.exe"; Flags: runhidden; RunOnceId: "Stop"
; 有「讀取更多溫度」的排程才會跳 UAC 刪掉它。PawnIO 是獨立的程式，留著
Filename: "{app}\DeskSystem.exe"; Parameters: "--remove-sensors"; Flags: runhidden waituntilterminated; RunOnceId: "Sensors"

[UninstallDelete]
Type: filesandordirs; Name: "{userappdata}\DeskSystem"

[Code]
const
  // PawnIO 官方發布的安裝檔，下載後核對檢查碼
  PawnIOUrl = 'https://github.com/namazso/PawnIO.Setup/releases/download/2.2.0/PawnIO_setup.exe';
  PawnIOHash = '1f519a22e47187f70a1379a48ca604981c4fcf694f4e65b734aaa74a9fba3032';

var
  PawnIOFile: String;

// 更新時先關掉正在執行的舊版，不然檔案換不掉
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  // 1.6.0 起的版本可能用管理員權限執行，taskkill 關不掉，要請它自己結束。舊版不認得 --quit
  if FileExists(ExpandConstant('{app}\LibreHardwareMonitorLib.dll')) then
    Exec(ExpandConstant('{app}\DeskSystem.exe'), '--quit', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM DeskSystem.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Sleep(500);
  PawnIOFile := '';
  if WizardIsTaskSelected('sensors') and not RegKeyExists(HKLM, 'SYSTEM\CurrentControlSet\Services\PawnIO') then
  begin
    try
      DownloadTemporaryFile(PawnIOUrl, 'PawnIO_setup.exe', PawnIOHash, nil);
      PawnIOFile := ExpandConstant('{tmp}\PawnIO_setup.exe');
    except
      Log('PawnIO download failed: ' + GetExceptionMessage);
    end;
  end;
  Result := '';
end;

// 裝 PawnIO 和建排程只跳一次 UAC；沒勾的話，把之前建的排程拿掉
procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
begin
  if CurStep <> ssPostInstall then Exit;
  if WizardIsTaskSelected('sensors') then
    Exec(ExpandConstant('{app}\DeskSystem.exe'), '--setup-sensors "' + PawnIOFile + '"', '', SW_HIDE, ewWaitUntilTerminated, Code)
  else
    Exec(ExpandConstant('{app}\DeskSystem.exe'), '--remove-sensors', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Log('sensors step exit code ' + IntToStr(Code));
end;

// 程式自己的選單也能打開自動啟動，所以移除時一律清掉
procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if Step = usPostUninstall then
    RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'DeskSystem');
end;
