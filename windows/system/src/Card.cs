using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

namespace DeskSystem
{
    // 桌面上的那張卡片。視窗一直是放大後的大小，卡片以外的地方是透明的，點擊會穿過去；
    // 這樣放大縮回時視窗不用改大小，畫面不會閃
    sealed partial class Card : Window
    {
        readonly Settings settings;
        readonly Sampler sampler = new Sampler();
        readonly List<Snapshot> history = new List<Snapshot>();
        readonly ChargeLog charge;
        Snapshot now;
        Ranking ranking;
        bool builtWithBattery, builtWithGpu;

        readonly Canvas root = new Canvas();
        readonly Grid stage = new Grid { HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top };
        readonly Border backdrop = Corner(new Border { Background = new SolidColorBrush(Theme.Back), Visibility = Visibility.Collapsed });
        readonly StackPanel frame = Corner(new StackPanel()), detail = Corner(new StackPanel { Visibility = Visibility.Collapsed });
        readonly Border frameCard = Corner(new Border());

        Point home;                 // 小卡片在螢幕上的位置
        Point origin;               // 視窗在螢幕上的位置
        bool expanded, moving, closing, dirty;
        IntPtr handle, hook;
        Native.WinEvent hookHandler;    // 要留著，不然會被回收
        CancellationTokenSource sampling, counting;

        static T Corner<T>(T element) where T : FrameworkElement
        {
            element.HorizontalAlignment = HorizontalAlignment.Left;
            element.VerticalAlignment = VerticalAlignment.Top;
            return element;
        }

        public Card(Settings settings)
        {
            this.settings = settings;
            charge = new ChargeLog(settings.BatteryLog);
            Title = "系統狀態";
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = null;
            ResizeMode = ResizeMode.NoResize;
            ShowInTaskbar = false;
            ShowActivated = false;
            WindowStartupLocation = WindowStartupLocation.Manual;
            FontFamily = Theme.Font;
            UseLayoutRounding = true;
            TextOptions.SetTextRenderingMode(this, TextRenderingMode.Grayscale);
            frameCard.Child = frame;
            foreach (UIElement layer in new UIElement[] { backdrop, frameCard, detail }) stage.Children.Add(layer);
            root.Children.Add(stage);
            Content = root;
        }

        public bool Expanded => expanded;
        public bool Moving => moving;
        public Rect CardBounds
        {
            get
            {
                FrameworkElement card = expanded ? backdrop : frameCard;
                Rect inside = card.TransformToAncestor(root).TransformBounds(new Rect(card.RenderSize));
                return new Rect(Left + inside.X, Top + inside.Y, inside.Width, inside.Height);
            }
        }

        // ---- 開始與結束 ----

        protected override void OnSourceInitialized(EventArgs e)
        {
            base.OnSourceInitialized(e);
            handle = new WindowInteropHelper(this).Handle;
            // 不出現在 Alt+Tab，點了也不搶走輸入焦點
            Native.SetWindowLong(handle, -20, Native.GetWindowLong(handle, -20) | 0x80 | 0x08000000);
            HwndSource.FromHwnd(handle).AddHook(OnMessage);
            hookHandler = (a, b, window, d, f, g, h) => OnForegroundChanged();
            hook = Native.SetWinEventHook(3, 3, IntPtr.Zero, hookHandler, 0, 0, 0);
            Microsoft.Win32.SystemEvents.DisplaySettingsChanged += OnDisplayChanged;
        }

        public void Start()
        {
            now = sampler.Read();       // 先讀一次，才知道有沒有電池
            BuildSmall();
            Rect area = SystemParameters.WorkArea;
            home = new Point(settings.Left ?? area.Right - small.Width - 25, settings.Top ?? area.Top + 25);
            Place();
            Show();
            Restart();
            if (settings.IsNew)
            {
                settings.Save();
                Raise();        // 剛裝好時可能被其他視窗蓋住，先讓人看到
            }
        }

        protected override void OnClosed(EventArgs e)
        {
            sampling?.Cancel();
            counting?.Cancel();
            if (hook != IntPtr.Zero) Native.UnhookWinEvent(hook);
            Microsoft.Win32.SystemEvents.DisplaySettingsChanged -= OnDisplayChanged;
            base.OnClosed(e);
            Application.Current?.Shutdown();
        }

        // ---- 資料 ----

        // 在背景讀，畫面才不會頓
        async void Restart()
        {
            sampling?.Cancel();
            var mine = sampling = new CancellationTokenSource();
            history.Clear();        // 間隔變了，舊的點就對不上時間
            try
            {
                await Task.Run(() => { lock (sampler) sampler.Restart(); });
                // 第一次快一點，之後照設定的間隔
                for (double wait = 0.5; !mine.IsCancellationRequested; wait = settings.Interval)
                {
                    Snapshot next = await Task.Run(() => { lock (sampler) return sampler.Read(); });
                    if (mine.IsCancellationRequested) return;
                    Show(next);
                    await Task.Delay(TimeSpan.FromSeconds(wait), mine.Token);
                }
            }
            catch (OperationCanceledException)
            {
                // 重新開始或結束了
            }
        }

        public void Show(Snapshot next)
        {
            now = next;
            if (next.Battery != null) charge.Add(next.Battery.Percent);
            if (next.Cpu != null)
            {
                history.Add(next);
                if (history.Count > Chart.Points) history.RemoveAt(0);
            }
            // 電池裝上或拔掉、才發現讀不到溫度時，版面要重排
            if (builtWithBattery != (next.Battery != null) || builtWithGpu != UseGpu) Rebuild();
            else Refresh();
        }

        void Refresh()
        {
            Fill(smallView, false);
            if (expanded) Fill(largeView, true);
        }

        // 放大時才統計程式
        async void StartCounting()
        {
            var mine = counting = new CancellationTokenSource();
            ranking = null;
            var processes = new Processes();
            try
            {
                await Task.Run(() => processes.Read());
                for (double wait = 0.2; ; wait = settings.Interval)
                {
                    await Task.Delay(TimeSpan.FromSeconds(wait), mine.Token);
                    Ranking next = await Task.Run(() => processes.Read());
                    if (mine.IsCancellationRequested) return;
                    ranking = next;
                    if (expanded) Fill(largeView, true);
                }
            }
            catch (OperationCanceledException)
            {
                // 縮回去了
            }
        }

        void StopCounting()
        {
            counting?.Cancel();
            counting = null;
            ranking = null;
        }

        // ---- 位置 ----

        // 螢幕的像素和這裡用的單位相差幾倍
        static double Dpi => Forms.Screen.PrimaryScreen.Bounds.Width / SystemParameters.PrimaryScreenWidth;

        // 小卡片所在的螢幕，扣掉工作列
        Rect WorkArea()
        {
            double dpi = Dpi;
            var area = Forms.Screen.FromRectangle(new System.Drawing.Rectangle((int)(home.X * dpi), (int)(home.Y * dpi),
                (int)(small.Width * dpi), (int)(small.Height * dpi))).WorkingArea;
            return new Rect(area.X / dpi, area.Y / dpi, area.Width / dpi, area.Height / dpi);
        }

        // 依小卡片的位置擺放視窗。靠近螢幕邊緣時，視窗往內移，放大才放得下
        void Place()
        {
            Rect area = WorkArea();
            home = new Point(Math.Max(area.X, Math.Min(home.X, area.Right - small.Width)), Math.Max(area.Y, Math.Min(home.Y, area.Bottom - small.Height)));
            expandedZoom = Math.Min(Zoom, Math.Min(area.Width / LargeWidth, area.Height / LargeHeight));
            Width = Math.Round(LargeWidth * expandedZoom);
            Height = Math.Round(LargeHeight * expandedZoom);
            origin = new Point(Math.Max(area.X, Math.Min(home.X, area.Right - Width)), Math.Max(area.Y, Math.Min(home.Y, area.Bottom - Height)));
            Left = origin.X;
            Top = origin.Y;
            SetStage(1, expanded ? new Vector() : home - origin);
        }

        void SetStage(double scale, Vector shift)
        {
            Motion.Place(stage, scale, scale, shift.X, shift.Y, 1);
        }

        void OnDisplayChanged(object sender, EventArgs e)
        {
            Dispatcher.BeginInvoke(new Action(Rebuild));
        }

        void Remember()
        {
            (settings.Left, settings.Top) = (home.X, home.Y);
            settings.Save();
        }

        // 設定改了：回到小卡片重畫
        public void Rebuild()
        {
            if (moving)
            {
                dirty = true;
                return;
            }
            dirty = false;
            if (expanded) FinishCollapse();
            BuildSmall();
            Place();
        }

        // ---- 停在桌面上 ----

        bool raised, showing;

        IntPtr OnMessage(IntPtr window, int message, IntPtr w, IntPtr l, ref bool handled)
        {
            const int positionChanging = 0x46, mouseActivate = 0x21;
            if (message == positionChanging && !raised)
            {
                // 不管誰要移動它，都留在其他視窗的下面
                var pos = System.Runtime.InteropServices.Marshal.PtrToStructure<Native.WindowPos>(l);
                pos.After = Native.Bottom;
                pos.Flags &= ~4u;
                System.Runtime.InteropServices.Marshal.StructureToPtr(pos, l, false);
            }
            if (message != mouseActivate) return IntPtr.Zero;
            handled = true;
            return new IntPtr(3);       // 點了也不要變成使用中的視窗
        }

        const uint KeepPlace = 1 | 2 | 0x10;     // 不改大小、位置，也不啟用

        // 暫時拉到最上面幾秒
        public async void Raise()
        {
            raised = true;
            showing = true;
            Native.SetWindowPos(handle, Native.TopMost, 0, 0, 0, 0, KeepPlace);
            await Task.Delay(8000);
            showing = false;
            if (IsLoaded) Settle();
        }

        void Lower()
        {
            if (!raised) return;
            Native.SetWindowPos(handle, Native.NotTopMost, 0, 0, 0, 0, KeepPlace);
            raised = false;
            Native.SetWindowPos(handle, Native.Bottom, 0, 0, 0, 0, KeepPlace);
        }

        async void OnForegroundChanged()
        {
            await Task.Delay(120);
            if (IsLoaded && !showing) Settle();
        }

        // 按 Win+D 顯示桌面時，桌面會蓋到所有視窗上面，這時要放到桌面的上面；結束後再回到最下面
        void Settle()
        {
            IntPtr desktop = CoveringDesktop();
            if (desktop != IntPtr.Zero)
            {
                raised = true;
                Native.SetWindowPos(handle, Native.GetWindow(desktop, 3), 0, 0, 0, 0, KeepPlace);
            }
            else if (!IsDesktopOnTop())
            {
                Lower();
            }
        }

        static bool IsDesktop(IntPtr window) =>
            Native.IsWindowVisible(window) && Native.FindWindowEx(window, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero;

        // 蓋在卡片上面的桌面
        IntPtr CoveringDesktop()
        {
            for (IntPtr window = Native.GetWindow(handle, 3); window != IntPtr.Zero; window = Native.GetWindow(window, 3))
                if (IsDesktop(window)) return window;
            return IntPtr.Zero;
        }

        // 已經拉上來了：看桌面是不是還在其他程式的視窗上面
        bool IsDesktopOnTop()
        {
            if (!raised) return false;
            for (IntPtr window = Native.GetWindow(handle, 2); window != IntPtr.Zero; window = Native.GetWindow(window, 2))
            {
                if (IsDesktop(window)) return true;
                if (IsProgram(window)) return false;
            }
            return false;
        }

        // 一般程式的視窗，不是工作列之類的
        static bool IsProgram(IntPtr window) => Native.IsWindowVisible(window) && (Native.GetWindowLong(window, -20) & (8 | 0x80)) == 0;

        // ---- 滑鼠 ----

        Point? pressed;
        Point pressedHome;
        bool dragging;

        static Point Mouse()
        {
            var point = Forms.Cursor.Position;
            return new Point(point.X / Dpi, point.Y / Dpi);
        }

        protected override void OnMouseLeftButtonDown(MouseButtonEventArgs e)
        {
            pressed = Mouse();
            pressedHome = origin;
            dragging = false;
            CaptureMouse();
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            if (pressed == null || moving) return;
            Vector delta = Mouse() - pressed.Value;
            if (!dragging && Math.Abs(delta.X) < 5 && Math.Abs(delta.Y) < 5) return;
            dragging = true;
            Left = pressedHome.X + delta.X;
            Top = pressedHome.Y + delta.Y;
        }

        protected override void OnMouseLeftButtonUp(MouseButtonEventArgs e)
        {
            if (pressed == null) return;
            pressed = null;
            ReleaseMouseCapture();
            if (dragging) EndDrag();
            else Toggle();
        }

        // 拖到新的位置。放大時拖曳，縮回後就留在新位置
        void EndDrag()
        {
            dragging = false;
            home = expanded ? new Point(Left, Top) : home + (new Point(Left, Top) - origin);
            Place();
            Remember();
        }

        // ---- 測試用 ----

        // 和用滑鼠拖曳走一樣的路
        public void DragTo(double x, double y)
        {
            Vector delta = new Point(x, y) - home;
            Left = origin.X + delta.X;
            Top = origin.Y + delta.Y;
            EndDrag();
        }

        public void StopSampling() => sampling?.Cancel();

        public ChargeLog Charge => charge;
        public View CurrentView => expanded ? largeView : smallView;
        public IntPtr Handle => handle;
        public bool Raised => raised;

        // 畫成圖片
        public void Save(string path)
        {
            var image = new System.Windows.Media.Imaging.RenderTargetBitmap((int)Width, (int)Height, 96, 96, PixelFormats.Pbgra32);
            var back = new DrawingVisual();
            using (var context = back.RenderOpen()) context.DrawRectangle(new SolidColorBrush(Color.FromRgb(90, 70, 70)), null, new Rect(0, 0, Width, Height));
            image.Render(back);
            image.Render(root);
            var encoder = new System.Windows.Media.Imaging.PngBitmapEncoder();
            encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(image));
            using (var file = System.IO.File.Create(path)) encoder.Save(file);
        }

        protected override void OnMouseRightButtonUp(MouseButtonEventArgs e)
        {
            MenuItem Item(string text, Action action, bool isChecked = false)
            {
                var item = new MenuItem { Header = text, IsChecked = isChecked };
                item.Click += (a, b) => action();
                return item;
            }
            var menu = new ContextMenu
            {
                FontFamily = Theme.Font, PlacementTarget = this,
                Items =
                {
                    Item("設定…", OpenSettings),
                    Item("開機時自動啟動", () => Settings.AutoStart = !Settings.AutoStart, Settings.AutoStart),
                    new Separator(),
                    Item("結束", Close),
                },
            };
            Native.SetForegroundWindow(handle);     // 這樣點別的地方時選單才會關掉
            menu.IsOpen = true;
        }

        SettingsWindow settingsWindow;

        public SettingsWindow OpenSettings(bool show)
        {
            if (settingsWindow == null)
            {
                settingsWindow = new SettingsWindow(settings, Restart, Rebuild);
                settingsWindow.Closed += (a, b) => settingsWindow = null;
            }
            if (show) settingsWindow.Show();
            settingsWindow.Activate();
            return settingsWindow;
        }

        void OpenSettings() => OpenSettings(true);

        // ---- 放大與縮回 ----

        public void Toggle()
        {
            if (moving) return;
            if (expanded) Collapse();
            else Expand();
        }

        void Expand()
        {
            Place();        // 螢幕可能改過
            expanded = true;
            detail.Visibility = Visibility.Visible;
            BuildDetail();
            StartCounting();
            Animate(frameCard, detail, 1 / expandedZoom, home - origin, 1, new Vector(), () => frameCard.Visibility = Visibility.Collapsed);
        }

        void Collapse()
        {
            frameCard.Visibility = Visibility.Visible;
            Animate(detail, frameCard, 1, new Vector(), 1 / expandedZoom, home - origin, FinishCollapse);
        }

        void FinishCollapse()
        {
            StopCounting();
            expanded = false;
            largeView = null;
            detail.Visibility = Visibility.Collapsed;
            detail.Children.Clear();
            backdrop.Visibility = Visibility.Collapsed;
            frameCard.Visibility = Visibility.Visible;
            Motion.Place(frameCard, 1, 1, 0, 0, 1);
            // 拿掉動畫留下的狀態
            BuildSmall();
            SetStage(1, home - origin);
        }

        void Animate(FrameworkElement oldPage, FrameworkElement newPage, double scale, Vector shift, double toScale, Vector toShift, Action done)
        {
            bool opening = newPage == detail;
            moving = true;
            closing = !opening;
            // 小卡片跟著放大，這樣一開始和縮回的最後都和原本的畫面完全重疊
            Motion.Place(frameCard, expandedZoom, expandedZoom, 0, 0, 1);
            // 小卡片可以半透明，放大後不行，所以墊一層會淡入淡出的底色
            backdrop.Visibility = Visibility.Visible;
            Motion.Set(backdrop, OpacityProperty, opening ? 0 : 1);
            Motion.Ease(backdrop, OpacityProperty, opening ? 1 : 0);
            // 放大頁可能比小卡片的比例高，底色的高度要從小卡片的開始長
            double part = small.Height / LargeHeight, narrow = small.Width / LargeWidth;
            Motion.Set(Motion.Scale(backdrop), ScaleTransform.ScaleYProperty, opening ? part : 1);
            Motion.Ease(Motion.Scale(backdrop), ScaleTransform.ScaleYProperty, opening ? 1 : part);
            Motion.Set(Motion.Scale(backdrop), ScaleTransform.ScaleXProperty, opening ? narrow : 1);
            Motion.Ease(Motion.Scale(backdrop), ScaleTransform.ScaleXProperty, opening ? 1 : narrow);
            UpdateLayout();     // 先排好版才有位置
            SetStage(1, new Vector());
            // 底色從小卡片的寬度往右拉開，右邊那一欄等它拉過去再出現
            Motion.Run(oldPage, newPage, stage, opening ? small.Width * expandedZoom - 1 : double.PositiveInfinity);
            SetStage(scale, shift);
            Motion.Ease(Motion.Scale(stage), ScaleTransform.ScaleXProperty, toScale);
            Motion.Ease(Motion.Scale(stage), ScaleTransform.ScaleYProperty, toScale);
            Motion.Ease(Motion.Shift(stage), TranslateTransform.XProperty, toShift.X);
            Motion.Ease(Motion.Shift(stage), TranslateTransform.YProperty, toShift.Y);

            var clock = new DispatcherTimer(DispatcherPriority.Render) { Interval = TimeSpan.FromMilliseconds(Motion.Move + Motion.Stagger + 40) };
            clock.Tick += (a, b) =>
            {
                clock.Stop();
                moving = closing = false;
                done();
                if (dirty) Rebuild();
                else Refresh();
            };
            clock.Start();
        }
    }
}
