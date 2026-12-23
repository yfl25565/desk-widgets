# 安裝、更新、移除都試一次
$ErrorActionPreference = 'Stop'
$setup = "$PSScriptRoot\..\out\DeskSystemSetup.exe"
$app = "$env:LOCALAPPDATA\Programs\DeskSystem\DeskSystem.exe"
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
function Check($name, $ok) { if (-not $ok) { throw "FAIL $name" }; "ok    $name" }
function Startup { (Get-ItemProperty $run -ErrorAction SilentlyContinue).DeskSystem }
function Screenshot($name) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $size = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Size
    $image = New-Object System.Drawing.Bitmap $size.Width, $size.Height
    [System.Drawing.Graphics]::FromImage($image).CopyFromScreen(0, 0, 0, 0, $size)
    $image.Save("$PSScriptRoot\..\out\test\$name.png")
}
# 不用 -Wait，因為它連安裝程式啟動的程式也會一起等
function Install($tasks = 'startup') {
    $p = Start-Process $setup '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/TASKS=$tasks", '/LOG=out\test\setup.log' -PassThru
    if (-not $p.WaitForExit(60000)) { throw 'FAIL setup did not finish' }
    $p.ExitCode
}

Check 'install' ((Install) -eq 0)
Check 'program is there' (Test-Path $app)
Check 'starts with Windows' ((Startup) -eq "`"$app`"")
Check 'start menu' (Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\系統狀態.lnk")
Start-Sleep 5
$first = Get-Process DeskSystem -ErrorAction SilentlyContinue
if (-not $first) { Get-Content "$env:APPDATA\DeskSystem\error.log" -ErrorAction SilentlyContinue }
Check 'running' ($first.Count -eq 1)
Screenshot 'installed1'
Start-Sleep 1
$cpu = (Get-Process DeskSystem).TotalProcessorTime.TotalMilliseconds; Start-Sleep 20; $first = Get-Process DeskSystem
Start-Process $app -Wait        # 再執行一次，讓它出現在最上面
Start-Sleep 2
Screenshot 'installed2'
"info  cpu $([math]::Round(($first.TotalProcessorTime.TotalMilliseconds - $cpu) / 20000 * 100, 2))% of one core, memory $([math]::Round($first.PrivateMemorySize64 / 1MB)) MB"
Start-Process $app -Wait
Check 'only one at a time' ((Get-Process DeskSystem).Id -eq $first.Id)
Check 'settings saved' (Test-Path "$env:APPDATA\DeskSystem\settings.ini")

Check 'update while running' ((Install) -eq 0)
Check 'settings kept' (Test-Path "$env:APPDATA\DeskSystem\settings.ini")
Start-Sleep 3
Check 'running after update' (@(Get-Process DeskSystem -ErrorAction SilentlyContinue).Count -eq 1)

# 讀取更多溫度：下載並安裝 PawnIO、建排程
Check 'install with sensors' ((Install 'startup,sensors') -eq 0)
Start-Sleep 3
schtasks /query /tn DeskSystem | Out-Null
Check 'task created' ($LASTEXITCODE -eq 0)
"info  pawnio service: $((Get-Service PawnIO -ErrorAction SilentlyContinue).Status)"
Check 'running with sensors' (@(Get-Process DeskSystem -ErrorAction SilentlyContinue).Count -eq 1)
Check 'library installed' (Test-Path (Join-Path (Split-Path $app) 'LibreHardwareMonitorLib.dll'))
$quit = Start-Process $app '--quit' -PassThru
Check 'quit finished' ($quit.WaitForExit(15000))
Start-Sleep 1
Check 'quit stops it' (-not (Get-Process DeskSystem -ErrorAction SilentlyContinue))
Start-Process $app
Start-Sleep 4
Check 'starts again' (@(Get-Process DeskSystem -ErrorAction SilentlyContinue).Count -eq 1)
Check 'update with sensors' ((Install 'startup,sensors') -eq 0)
Start-Sleep 3
Check 'running after sensors update' (@(Get-Process DeskSystem -ErrorAction SilentlyContinue).Count -eq 1)

Start-Process "$env:LOCALAPPDATA\Programs\DeskSystem\unins000.exe" '/VERYSILENT', '/SUPPRESSMSGBOXES' -Wait
Start-Sleep 3
Check 'stopped' (-not (Get-Process DeskSystem -ErrorAction SilentlyContinue))
Check 'files removed' (-not (Test-Path (Split-Path $app)) -and -not (Test-Path "$env:APPDATA\DeskSystem"))
Check 'startup removed' ($null -eq (Startup))
schtasks /query /tn DeskSystem 2>$null | Out-Null
Check 'task removed' ($LASTEXITCODE -ne 0)

exit 0     # 上面最後一個 schtasks 本來就該失敗，別把它的結束碼當成測試結果
