using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace NotatkiDesk
{
    static class Native
    {
        public const int WM_NCHITTEST = 0x0084;
        public const int WM_NCLBUTTONDOWN = 0x00A1;
        public const int WM_WINDOWPOSCHANGING = 0x0046;
        public const int WM_EXITSIZEMOVE = 0x0232;
        public const int WM_DPICHANGED = 0x02E0;
        public const int HTCAPTION = 2;
        public const int HTLEFT = 10, HTRIGHT = 11, HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14, HTBOTTOM = 15, HTBOTTOMLEFT = 16, HTBOTTOMRIGHT = 17;
        public const int WS_EX_TOOLWINDOW = 0x80;
        public const int WS_EX_NOACTIVATE = 0x08000000;
        public const int WS_POPUP = unchecked((int)0x80000000);
        public const uint SWP_NOSIZE = 0x0001, SWP_NOMOVE = 0x0002, SWP_NOZORDER = 0x0004, SWP_NOACTIVATE = 0x0010, SWP_NOSENDCHANGING = 0x0400;
        public static readonly IntPtr HWND_TOP = IntPtr.Zero;
        public static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
        public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        public const uint WINEVENT_OUTOFCONTEXT = 0x0000, WINEVENT_SKIPOWNPROCESS = 0x0002;
        public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        public const int DWMWCP_ROUND = 2;

        [StructLayout(LayoutKind.Sequential)]
        public struct WINDOWPOS
        {
            public IntPtr hwnd, hwndInsertAfter;
            public int x, y, cx, cy;
            public uint flags;
        }

        public delegate void WinEventDelegate(IntPtr hook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);

        [DllImport("user32.dll")] public static extern bool ReleaseCapture();
        [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string windowName);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, StringBuilder name, int maxCount);
        [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr mod, WinEventDelegate proc, uint pid, uint tid, uint flags);
        [DllImport("user32.dll")] public static extern bool UnhookWinEvent(IntPtr hook);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr GetModuleHandle(string module);
        [DllImport("kernel32.dll", CharSet = CharSet.Ansi)] public static extern IntPtr GetProcAddress(IntPtr module, string proc);
        [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
        [DllImport("user32.dll")] public static extern IntPtr CreatePopupMenu();
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool AppendMenu(IntPtr menu, uint flags, UIntPtr id, string text);
        [DllImport("user32.dll")] public static extern int TrackPopupMenuEx(IntPtr menu, uint flags, int x, int y, IntPtr owner, IntPtr options);
        [DllImport("user32.dll")] public static extern bool DestroyMenu(IntPtr menu);
        [DllImport("uxtheme.dll", EntryPoint = "#135")] public static extern int SetPreferredAppMode(int mode);
        [DllImport("uxtheme.dll", EntryPoint = "#133")] public static extern bool AllowDarkModeForWindow(IntPtr hwnd, bool allow);
        [DllImport("uxtheme.dll", EntryPoint = "#136")] public static extern void FlushMenuThemes();

        public static IntPtr CursorLParam()
        {
            Point p = Cursor.Position;
            return new IntPtr((p.Y << 16) | (p.X & 0xFFFF));
        }

        public static int WindowDpi(IntPtr hwnd)
        {
            try
            {
                int dpi = (int)GetDpiForWindow(hwnd);
                if (dpi > 0) return dpi;
            }
            catch (EntryPointNotFoundException) { }
            using (Graphics g = Graphics.FromHwnd(hwnd)) return (int)g.DpiX;
        }
    }

    sealed class StickyEntry
    {
        public string Id;
        public Rectangle Bounds;
    }

    sealed class DesktopLayer : IDisposable
    {
        readonly string sentinelTitle;
        readonly SentinelWindow sentinel;
        readonly Native.WinEventDelegate hookProc;
        readonly IntPtr hook;
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 500 };
        readonly bool win11Shell;
        bool showDesktop;

        public event Action<bool> ShowDesktopChanged;
        public event Action<IntPtr> OtherForeground;

        sealed class SentinelWindow : NativeWindow
        {
            public bool LockZOrder;

            protected override void WndProc(ref Message m)
            {
                if (LockZOrder && m.Msg == Native.WM_WINDOWPOSCHANGING)
                {
                    Native.WINDOWPOS wp = (Native.WINDOWPOS)Marshal.PtrToStructure(m.LParam, typeof(Native.WINDOWPOS));
                    wp.flags |= Native.SWP_NOZORDER;
                    Marshal.StructureToPtr(wp, m.LParam, false);
                }
                base.WndProc(ref m);
            }
        }

        public DesktopLayer()
        {
            sentinelTitle = "NotatkiDeskSentinel-" + Process.GetCurrentProcess().Id;
            sentinel = new SentinelWindow();
            sentinel.CreateHandle(new CreateParams
            {
                Caption = sentinelTitle,
                Style = Native.WS_POPUP,
                ExStyle = Native.WS_EX_TOOLWINDOW | Native.WS_EX_NOACTIVATE,
                X = 0,
                Y = 0,
                Width = 0,
                Height = 0
            });
            Native.SetWindowPos(sentinel.Handle, Native.HWND_BOTTOM, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
            sentinel.LockZOrder = true;

            IntPtr user32 = Native.GetModuleHandle("user32.dll");
            win11Shell = user32 != IntPtr.Zero && Native.GetProcAddress(user32, "GetCurrentMonitorTopologyId") != IntPtr.Zero;

            hookProc = OnWinEvent;
            hook = Native.SetWinEventHook(Native.EVENT_SYSTEM_FOREGROUND, Native.EVENT_SYSTEM_FOREGROUND, IntPtr.Zero,
                hookProc, 0, 0, Native.WINEVENT_OUTOFCONTEXT | Native.WINEVENT_SKIPOWNPROCESS);

            timer.Tick += delegate { CheckState(); };
            timer.Start();
            CheckState();
        }

        public bool IsShowDesktop { get { return showDesktop; } }

        public IntPtr DesktopHostWindow()
        {
            IntPtr shell = Native.GetShellWindow();
            if (shell == IntPtr.Zero) return IntPtr.Zero;
            if (win11Shell)
            {
                return Native.FindWindowEx(shell, IntPtr.Zero, "SHELLDLL_DefView", "") != IntPtr.Zero ? shell : IntPtr.Zero;
            }
            IntPtr def = Native.FindWindowEx(shell, IntPtr.Zero, "SHELLDLL_DefView", "");
            if (def != IntPtr.Zero) return shell;
            IntPtr worker = IntPtr.Zero;
            while ((worker = Native.FindWindowEx(IntPtr.Zero, worker, "WorkerW", "")) != IntPtr.Zero)
            {
                if (Native.FindWindowEx(worker, IntPtr.Zero, "SHELLDLL_DefView", "") != IntPtr.Zero) return worker;
            }
            return IntPtr.Zero;
        }

        void OnWinEvent(IntPtr hHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
        {
            IntPtr host = DesktopHostWindow();
            if (hwnd == host || ClassNameOf(hwnd) == "WorkerW")
            {
                CheckState();
                return;
            }
            if (showDesktop) CheckState();
            if (OtherForeground != null) OtherForeground(hwnd);
        }

        static string ClassNameOf(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return "";
            StringBuilder sb = new StringBuilder(64);
            Native.GetClassName(hwnd, sb, sb.Capacity);
            return sb.ToString();
        }

        public void CheckState()
        {
            IntPtr host = DesktopHostWindow();
            bool active = host != IntPtr.Zero && Native.IsWindowVisible(host) &&
                Native.FindWindowEx(IntPtr.Zero, host, null, sentinelTitle) != IntPtr.Zero;
            if (active == showDesktop) return;
            showDesktop = active;
            if (ShowDesktopChanged != null) ShowDesktopChanged(showDesktop);
        }

        public void Dispose()
        {
            timer.Stop();
            timer.Dispose();
            if (hook != IntPtr.Zero) Native.UnhookWinEvent(hook);
            if (sentinel.Handle != IntPtr.Zero) sentinel.DestroyHandle();
        }
    }

    sealed class StickyForm : Form
    {
        readonly AppHost host;
        readonly WebView2 web = new WebView2();
        readonly JavaScriptSerializer json = new JavaScriptSerializer();
        Color edgeColor = Color.White;
        int pad = 5;
        bool hasDwmCorners;
        bool closingSelf;

        public string NoteId { get; private set; }
        public Rectangle SavedBounds { get; private set; }

        public StickyForm(AppHost host, CoreWebView2Environment env, string noteId, Rectangle bounds, bool startAtBottom)
        {
            this.host = host;
            NoteId = noteId;
            Bounds = bounds;
            SavedBounds = bounds;

            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            BackColor = edgeColor;
            ResizeRedraw = true;
            UpdateMetrics();

            web.DefaultBackgroundColor = edgeColor;
            web.Bounds = new Rectangle(pad, pad, Math.Max(1, ClientSize.Width - pad * 2), Math.Max(1, ClientSize.Height - pad * 2));
            web.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            Controls.Add(web);

            Load += delegate
            {
                int corner = Native.DWMWCP_ROUND;
                hasDwmCorners = Native.DwmSetWindowAttribute(Handle, Native.DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, 4) == 0;
                if (startAtBottom && !host.IsShowDesktop) SendToBottom();
                InitWebView(env);
            };
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Native.WS_EX_TOOLWINDOW;
                return cp;
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (hasDwmCorners) return;
            Color border = edgeColor.GetBrightness() > 0.5f ? Color.FromArgb(215, 215, 220) : Color.FromArgb(56, 56, 58);
            using (Pen pen = new Pen(border))
            {
                e.Graphics.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
            }
        }

        void UpdateMetrics()
        {
            int dpi = IsHandleCreated ? Native.WindowDpi(Handle) : 96;
            pad = Math.Max(5, (int)Math.Round(5.0 * dpi / 96.0));
            MinimumSize = new Size((int)Math.Round(200.0 * dpi / 96.0), (int)Math.Round(160.0 * dpi / 96.0));
            if (web.Parent != null)
            {
                web.Bounds = new Rectangle(pad, pad, Math.Max(1, ClientSize.Width - pad * 2), Math.Max(1, ClientSize.Height - pad * 2));
            }
        }

        public void SendToBottom()
        {
            if (IsHandleCreated && !IsDisposed)
            {
                Native.SetWindowPos(Handle, Native.HWND_BOTTOM, 0, 0, 0, 0,
                    Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE | Native.SWP_NOSENDCHANGING);
            }
        }

        public void RaiseAboveDesktop()
        {
            if (IsHandleCreated && !IsDisposed)
            {
                Native.SetWindowPos(Handle, Native.HWND_TOP, 0, 0, 0, 0,
                    Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE | Native.SWP_NOSENDCHANGING);
            }
        }

        public void BringToFrontAndFocus()
        {
            if (IsDisposed) return;
            if (!Visible) Show();
            Native.SetWindowPos(Handle, Native.HWND_TOP, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE);
            Native.SetForegroundWindow(Handle);
            Activate();
            web.Focus();
        }

        public void CloseWithoutSave()
        {
            closingSelf = true;
            Close();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!closingSelf && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                host.CloseSticky(this);
                return;
            }
            base.OnFormClosing(e);
        }

        async void InitWebView(CoreWebView2Environment env)
        {
            try
            {
                await web.EnsureCoreWebView2Async(env);
                if (IsDisposed || web.CoreWebView2 == null) return;
                CoreWebView2 core = web.CoreWebView2;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.NavigationStarting += OnNavigationStarting;
                core.NewWindowRequested += OnNewWindowRequested;
                core.WebMessageReceived += OnWebMessageReceived;
                string target = host.BaseUrl + "/?sticky=" + Uri.EscapeDataString(NoteId ?? "new");
                core.Navigate(target);
            }
            catch
            {
            }
        }

        void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (e.Uri == "about:blank") return;
            Uri uri;
            if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out uri))
            {
                e.Cancel = true;
                return;
            }
            if (SameOrigin(uri) && uri.AbsolutePath == "/") return;
            e.Cancel = true;
            if (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps) OpenBrowser(e.Uri);
        }

        void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            Uri uri;
            if (Uri.TryCreate(e.Uri, UriKind.Absolute, out uri))
            {
                if (uri.Scheme == "blob" || (SameOrigin(uri) && uri.AbsolutePath.StartsWith("/api/files/", StringComparison.Ordinal))) return;
                e.Handled = true;
                if (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps) OpenBrowser(e.Uri);
                return;
            }
            e.Handled = true;
        }

        bool SameOrigin(Uri uri)
        {
            return string.Equals(uri.GetLeftPart(UriPartial.Authority), host.BaseOrigin, StringComparison.OrdinalIgnoreCase);
        }

        static void OpenBrowser(string url)
        {
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch { }
        }

        void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            Dictionary<string, object> msg;
            try { msg = json.DeserializeObject(e.WebMessageAsJson) as Dictionary<string, object>; }
            catch { return; }
            if (msg == null || !msg.ContainsKey("type")) return;
            string type = msg["type"] as string;
            if (type == "drag")
            {
                Native.ReleaseCapture();
                Native.SendMessage(Handle, Native.WM_NCLBUTTONDOWN, new IntPtr(Native.HTCAPTION), Native.CursorLParam());
            }
            else if (type == "close")
            {
                host.CloseSticky(this);
            }
            else if (type == "share")
            {
                object raw;
                host.SetSharing(msg.TryGetValue("active", out raw) && raw is bool && (bool)raw);
            }
            else if (type == "created")
            {
                object raw;
                Guid parsed;
                if (msg.TryGetValue("id", out raw) && raw is string && Guid.TryParse((string)raw, out parsed))
                {
                    NoteId = parsed.ToString("D").ToLowerInvariant();
                    host.SaveStickies();
                }
            }
            else if (type == "theme")
            {
                object raw;
                Color c;
                if (msg.TryGetValue("background", out raw) && raw is string && TryParseHex((string)raw, out c))
                {
                    edgeColor = c;
                    BackColor = c;
                    web.DefaultBackgroundColor = c;
                    Invalidate();
                }
            }
        }

        static bool TryParseHex(string hex, out Color color)
        {
            color = Color.White;
            if (string.IsNullOrEmpty(hex) || hex[0] != '#' || hex.Length != 7) return false;
            int rgb;
            if (!int.TryParse(hex.Substring(1), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out rgb)) return false;
            color = Color.FromArgb(255, (rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF);
            return true;
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_NCHITTEST)
            {
                int lp = m.LParam.ToInt32();
                Point p = PointToClient(new Point((short)(lp & 0xFFFF), (short)((lp >> 16) & 0xFFFF)));
                int corner = pad * 2;
                bool left = p.X < pad, right = p.X >= ClientSize.Width - pad;
                bool top = p.Y < pad, bottom = p.Y >= ClientSize.Height - pad;
                bool nearLeft = p.X < corner, nearRight = p.X >= ClientSize.Width - corner;
                bool nearTop = p.Y < corner, nearBottom = p.Y >= ClientSize.Height - corner;
                int hit = 0;
                if (top && nearLeft || left && nearTop) hit = Native.HTTOPLEFT;
                else if (top && nearRight || right && nearTop) hit = Native.HTTOPRIGHT;
                else if (bottom && nearLeft || left && nearBottom) hit = Native.HTBOTTOMLEFT;
                else if (bottom && nearRight || right && nearBottom) hit = Native.HTBOTTOMRIGHT;
                else if (left) hit = Native.HTLEFT;
                else if (right) hit = Native.HTRIGHT;
                else if (top) hit = Native.HTTOP;
                else if (bottom) hit = Native.HTBOTTOM;
                if (hit != 0)
                {
                    m.Result = new IntPtr(hit);
                    return;
                }
            }
            else if (m.Msg == Native.WM_EXITSIZEMOVE)
            {
                SavedBounds = Bounds;
                host.SaveStickies();
            }
            else if (m.Msg == Native.WM_DPICHANGED)
            {
                base.WndProc(ref m);
                UpdateMetrics();
                SavedBounds = Bounds;
                host.SaveStickies();
                return;
            }
            base.WndProc(ref m);
        }
    }

    sealed class AppHost : ApplicationContext
    {
        const string DefaultBaseUrl = "http://localhost:5173";
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        const string RunValue = "notatki-desk";

        readonly string dataDir;
        readonly string stickiesFile;
        readonly string pipeName;
        readonly List<StickyForm> stickies = new List<StickyForm>();
        readonly NotifyIcon tray = new NotifyIcon();
        readonly Control ui = new Control();
        readonly NativeWindow menuOwner = new NativeWindow();
        readonly DesktopLayer desktop = new DesktopLayer();
        readonly Thread pipeThread;
        CoreWebView2Environment webEnv;
        readonly List<Action> whenReady = new List<Action>();
        volatile bool exiting;
        int cascadeStep;
        DateTime sharingUntil = DateTime.MinValue;
        readonly System.Windows.Forms.Timer shareSettle = new System.Windows.Forms.Timer { Interval = 400 };

        public string BaseUrl { get; private set; }
        public string BaseOrigin { get; private set; }
        public bool IsShowDesktop { get { return desktop.IsShowDesktop; } }

        public AppHost(string dataDir, string pipeName, string[] startupArgs)
        {
            this.dataDir = dataDir;
            this.pipeName = pipeName;
            stickiesFile = Path.Combine(dataDir, "stickies.tsv");
            BaseUrl = ReadBaseUrl(Path.Combine(dataDir, "config.txt"));
            BaseOrigin = new Uri(BaseUrl).GetLeftPart(UriPartial.Authority);

            ui.CreateControl();
            IntPtr forceHandle = ui.Handle;
            menuOwner.CreateHandle(new CreateParams { Caption = "notatki-desk-menu", ExStyle = Native.WS_EX_TOOLWINDOW });
            try
            {
                Native.SetPreferredAppMode(1);
                Native.AllowDarkModeForWindow(menuOwner.Handle, true);
                Native.FlushMenuThemes();
            }
            catch (EntryPointNotFoundException) { }

            string icoPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app.ico");
            tray.Icon = File.Exists(icoPath) ? new Icon(icoPath) : SystemIcons.Application;
            tray.Text = "Notatki";
            tray.MouseClick += delegate(object s, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left) ShowAllOrCreate();
                else if (e.Button == MouseButtons.Right) ShowMenu();
            };
            tray.Visible = true;

            desktop.ShowDesktopChanged += delegate(bool active)
            {
                foreach (StickyForm f in stickies)
                {
                    if (active) f.RaiseAboveDesktop();
                    else f.SendToBottom();
                }
            };
            desktop.OtherForeground += delegate(IntPtr hwnd)
            {
                if (desktop.IsShowDesktop || DateTime.UtcNow < sharingUntil) return;
                if (IsSticky(hwnd)) return;
                foreach (StickyForm f in stickies) f.SendToBottom();
            };
            shareSettle.Tick += delegate
            {
                shareSettle.Stop();
                if (desktop.IsShowDesktop || DateTime.UtcNow < sharingUntil) return;
                if (IsSticky(Native.GetForegroundWindow())) return;
                foreach (StickyForm f in stickies) f.SendToBottom();
            };

            pipeThread = new Thread(ListenPipe) { IsBackground = true };
            pipeThread.Start();

            InitEnvironment(startupArgs);
        }

        bool IsSticky(IntPtr hwnd)
        {
            foreach (StickyForm f in stickies)
            {
                if (f.IsHandleCreated && f.Handle == hwnd) return true;
            }
            return false;
        }

        public void SetSharing(bool active)
        {
            shareSettle.Stop();
            sharingUntil = active ? DateTime.UtcNow.AddMinutes(2) : DateTime.MinValue;
            if (!active) shareSettle.Start();
        }

        async void InitEnvironment(string[] startupArgs)
        {
            string userData = Path.Combine(dataDir, "webview");
            Directory.CreateDirectory(userData);
            webEnv = await CoreWebView2Environment.CreateAsync(null, userData, null);
            foreach (StickyEntry entry in LoadStickies())
            {
                OpenStickyInternal(entry.Id, ClampBounds(entry.Bounds), true);
            }
            HandleArgs(startupArgs);
            foreach (Action a in whenReady) a();
            whenReady.Clear();
        }

        void WhenReady(Action action)
        {
            if (webEnv != null) action();
            else whenReady.Add(action);
        }

        static string ReadBaseUrl(string path)
        {
            try
            {
                foreach (string raw in File.ReadAllLines(path, Encoding.UTF8))
                {
                    string line = raw.Trim();
                    if (line.StartsWith("base=", StringComparison.OrdinalIgnoreCase))
                    {
                        string val = line.Substring(5).Trim().TrimEnd('/');
                        Uri u;
                        if (Uri.TryCreate(val, UriKind.Absolute, out u) &&
                            (u.Scheme == Uri.UriSchemeHttp || u.Scheme == Uri.UriSchemeHttps))
                        {
                            return val;
                        }
                    }
                }
            }
            catch (IOException) { }
            return DefaultBaseUrl;
        }

        List<StickyEntry> LoadStickies()
        {
            List<StickyEntry> list = new List<StickyEntry>();
            try
            {
                foreach (string raw in File.ReadAllLines(stickiesFile, Encoding.UTF8))
                {
                    string[] parts = raw.Split('\t');
                    Guid g;
                    int x, y, w, h;
                    if (parts.Length == 5 && Guid.TryParse(parts[0], out g) &&
                        int.TryParse(parts[1], out x) && int.TryParse(parts[2], out y) &&
                        int.TryParse(parts[3], out w) && int.TryParse(parts[4], out h))
                    {
                        list.Add(new StickyEntry
                        {
                            Id = g.ToString("D").ToLowerInvariant(),
                            Bounds = new Rectangle(x, y, Math.Max(200, w), Math.Max(160, h))
                        });
                    }
                }
            }
            catch (IOException) { }
            return list;
        }

        public void SaveStickies()
        {
            List<string> lines = new List<string>();
            foreach (StickyForm f in stickies)
            {
                if (string.IsNullOrEmpty(f.NoteId)) continue;
                Rectangle b = f.SavedBounds;
                lines.Add(string.Join("\t", new string[]
                {
                    f.NoteId,
                    b.X.ToString(CultureInfo.InvariantCulture),
                    b.Y.ToString(CultureInfo.InvariantCulture),
                    b.Width.ToString(CultureInfo.InvariantCulture),
                    b.Height.ToString(CultureInfo.InvariantCulture)
                }));
            }
            string tmp = stickiesFile + ".tmp";
            File.WriteAllLines(tmp, lines.ToArray(), Encoding.UTF8);
            if (File.Exists(stickiesFile)) File.Replace(tmp, stickiesFile, null);
            else File.Move(tmp, stickiesFile);
        }

        Rectangle ClampBounds(Rectangle r)
        {
            Rectangle area = Screen.FromRectangle(r).WorkingArea;
            int w = Math.Min(r.Width, area.Width);
            int h = Math.Min(r.Height, area.Height);
            int x = Math.Max(area.Left, Math.Min(r.X, area.Right - w));
            int y = Math.Max(area.Top, Math.Min(r.Y, area.Bottom - h));
            return new Rectangle(x, y, w, h);
        }

        Rectangle NextBounds()
        {
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            int dpi = Native.WindowDpi(menuOwner.Handle);
            int w = (int)Math.Round(280.0 * dpi / 96.0);
            int h = (int)Math.Round(300.0 * dpi / 96.0);
            int step = (cascadeStep++ % 6) * (int)Math.Round(28.0 * dpi / 96.0);
            int x = area.Left + (area.Width - w) / 2 + step - 40;
            int y = area.Top + (area.Height - h) / 2 + step - 40;
            return ClampBounds(new Rectangle(x, y, w, h));
        }

        StickyForm FindByNoteId(string id)
        {
            foreach (StickyForm f in stickies)
            {
                if (string.Equals(f.NoteId, id, StringComparison.OrdinalIgnoreCase)) return f;
            }
            return null;
        }

        void OpenStickyInternal(string noteId, Rectangle bounds, bool startAtBottom)
        {
            if (noteId != null)
            {
                StickyForm existing = FindByNoteId(noteId);
                if (existing != null)
                {
                    if (!startAtBottom) existing.BringToFrontAndFocus();
                    return;
                }
            }
            StickyForm form = new StickyForm(this, webEnv, noteId, bounds, startAtBottom);
            stickies.Add(form);
            form.Show();
            if (!startAtBottom) form.BringToFrontAndFocus();
            if (!startAtBottom && noteId != null) SaveStickies();
        }

        public void OpenSticky(string noteId)
        {
            WhenReady(delegate { OpenStickyInternal(noteId, NextBounds(), false); });
        }

        public void NewSticky()
        {
            WhenReady(delegate { OpenStickyInternal(null, NextBounds(), false); });
        }

        public void CloseSticky(StickyForm form)
        {
            stickies.Remove(form);
            SaveStickies();
            form.CloseWithoutSave();
            form.Dispose();
        }

        void ShowAllOrCreate()
        {
            if (stickies.Count == 0)
            {
                NewSticky();
                return;
            }
            foreach (StickyForm f in stickies) f.BringToFrontAndFocus();
        }

        void HandleArgs(string[] args)
        {
            if (args == null) return;
            for (int i = 0; i < args.Length; i++)
            {
                string a = (args[i] ?? "").Trim();
                if (a.Length == 0) continue;
                if (a == "--new") { NewSticky(); continue; }
                if (a == "--focus") { ShowAllOrCreate(); continue; }
                if (a == "--quit") { ExitAll(); return; }
                if (a == "--note" && i + 1 < args.Length)
                {
                    Guid g;
                    if (Guid.TryParse(args[++i], out g)) OpenSticky(g.ToString("D").ToLowerInvariant());
                    continue;
                }
                Uri u;
                if (Uri.TryCreate(a, UriKind.Absolute, out u) && string.Equals(u.Scheme, "notatki-desk", StringComparison.OrdinalIgnoreCase))
                {
                    string action = (u.Host + u.AbsolutePath).Trim('/').ToLowerInvariant();
                    if (action == "new") { NewSticky(); continue; }
                    if (action == "open")
                    {
                        string id = QueryParam(u.Query, "note");
                        Guid g;
                        if (id != null && Guid.TryParse(id, out g)) OpenSticky(g.ToString("D").ToLowerInvariant());
                    }
                }
            }
        }

        static string QueryParam(string query, string key)
        {
            if (string.IsNullOrEmpty(query)) return null;
            foreach (string pair in query.TrimStart('?').Split('&'))
            {
                int eq = pair.IndexOf('=');
                if (eq <= 0) continue;
                if (Uri.UnescapeDataString(pair.Substring(0, eq)) == key)
                {
                    return Uri.UnescapeDataString(pair.Substring(eq + 1));
                }
            }
            return null;
        }

        void ListenPipe()
        {
            while (!exiting)
            {
                try
                {
                    using (NamedPipeServerStream server = new NamedPipeServerStream(pipeName, PipeDirection.In, 1))
                    {
                        server.WaitForConnection();
                        if (exiting) return;
                        using (StreamReader reader = new StreamReader(server, Encoding.UTF8))
                        {
                            string payload = reader.ReadToEnd();
                            string[] lines = payload.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                            try { ui.BeginInvoke((Action)delegate { HandleArgs(lines); }); }
                            catch { }
                        }
                    }
                }
                catch
                {
                    if (exiting) return;
                    Thread.Sleep(200);
                }
            }
        }



        static bool IsAutostartEnabled()
        {
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKey, false))
            {
                return key != null && key.GetValue(RunValue) != null;
            }
        }

        static void ToggleAutostart()
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RunKey))
            {
                if (key == null) return;
                if (key.GetValue(RunValue) != null) key.DeleteValue(RunValue, false);
                else key.SetValue(RunValue, "\"" + Application.ExecutablePath + "\"");
            }
        }

        void ShowMenu()
        {
            const uint MF_STRING = 0, MF_CHECKED = 0x8, MF_SEPARATOR = 0x800;
            const uint TPM_RIGHTBUTTON = 0x2, TPM_BOTTOMALIGN = 0x20, TPM_RETURNCMD = 0x100;
            const int CmdNew = 1, CmdShowAll = 2, CmdAutostart = 3, CmdQuit = 4;

            IntPtr menu = Native.CreatePopupMenu();
            Native.AppendMenu(menu, MF_STRING, (UIntPtr)CmdNew, "Nowa karteczka");
            Native.AppendMenu(menu, MF_STRING, (UIntPtr)CmdShowAll, "Pokaż wszystkie");
            Native.AppendMenu(menu, MF_SEPARATOR, UIntPtr.Zero, null);
            Native.AppendMenu(menu, MF_STRING | (IsAutostartEnabled() ? MF_CHECKED : 0), (UIntPtr)CmdAutostart, "Uruchamiaj z Windows");
            Native.AppendMenu(menu, MF_SEPARATOR, UIntPtr.Zero, null);
            Native.AppendMenu(menu, MF_STRING, (UIntPtr)CmdQuit, "Zamknij");

            Point at = Cursor.Position;
            Native.SetForegroundWindow(menuOwner.Handle);
            int cmd = Native.TrackPopupMenuEx(menu, TPM_RIGHTBUTTON | TPM_BOTTOMALIGN | TPM_RETURNCMD, at.X, at.Y, menuOwner.Handle, IntPtr.Zero);
            Native.PostMessage(menuOwner.Handle, 0, IntPtr.Zero, IntPtr.Zero);
            Native.DestroyMenu(menu);

            if (cmd == CmdNew) NewSticky();
            else if (cmd == CmdShowAll) ShowAllOrCreate();
            else if (cmd == CmdAutostart) ToggleAutostart();
            else if (cmd == CmdQuit) ExitAll();
        }

        void ExitAll()
        {
            exiting = true;
            tray.Visible = false;
            tray.Dispose();
            desktop.Dispose();
            SaveStickies();
            foreach (StickyForm f in stickies.ToArray()) f.CloseWithoutSave();
            try
            {
                using (NamedPipeClientStream wake = new NamedPipeClientStream(".", pipeName, PipeDirection.Out))
                {
                    wake.Connect(100);
                }
            }
            catch { }
            ExitThread();
        }
    }

    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            string dataDir = Environment.GetEnvironmentVariable("NOTATKI_DESK_HOME");
            if (string.IsNullOrEmpty(dataDir))
            {
                dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "notatki-desk");
            }
            Directory.CreateDirectory(dataDir);
            string idHash = ShortHash(Path.GetFullPath(dataDir).TrimEnd('\\').ToLowerInvariant());
            string mutexName = @"Local\notatki-desk-" + idHash;
            string pipeName = "notatki-desk-" + idHash;

            bool created;
            using (Mutex mutex = new Mutex(true, mutexName, out created))
            {
                if (!created)
                {
                    ForwardArgs(pipeName, args);
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                if (SynchronizationContext.Current == null)
                {
                    SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
                }
                Application.Run(new AppHost(dataDir, pipeName, args));
                mutex.ReleaseMutex();
            }
        }

        static void ForwardArgs(string pipeName, string[] args)
        {
            string msg = args.Length > 0 ? string.Join("\n", args) : "--focus";
            try
            {
                using (NamedPipeClientStream client = new NamedPipeClientStream(".", pipeName, PipeDirection.Out))
                {
                    client.Connect(2000);
                    using (StreamWriter writer = new StreamWriter(client, Encoding.UTF8))
                    {
                        writer.Write(msg);
                    }
                }
            }
            catch { }
        }

        static string ShortHash(string s)
        {
            using (SHA256 sha = SHA256.Create())
            {
                byte[] b = sha.ComputeHash(Encoding.UTF8.GetBytes(s));
                StringBuilder sb = new StringBuilder(16);
                for (int i = 0; i < 8; i++) sb.Append(b[i].ToString("x2", CultureInfo.InvariantCulture));
                return sb.ToString();
            }
        }
    }
}
