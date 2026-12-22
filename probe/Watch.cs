// Throwaway: watches an installer of Gui from outside. C# 5, for Windows PowerShell's compiler.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace Probe {
  public class Win {
    public IntPtr Handle; public uint Pid; public string Title; public string Class; public IntPtr Owner;
    public int X; public int Y; public int W; public int H;
    public override string ToString() {
      return "\"" + Title + "\" class " + Class + " " + W + "x" + H + " at " + X + "," + Y
        + (Owner == IntPtr.Zero ? "" : " (owned)");
    }
  }

  public class Proc { public uint Pid; public uint Parent; public string Name; }

  public static class Native {
    delegate bool EnumProc(IntPtr h, IntPtr p);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L; public int T; public int R; public int B; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PROCESSENTRY32 {
      public uint Size; public uint Usage; public uint Pid; public IntPtr Heap; public uint Module; public uint Threads;
      public uint Parent; public int Priority; public uint Flags;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Exe;
    }
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc cb, IntPtr p);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, StringBuilder l, uint flags, uint ms, out IntPtr r);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")]
    static extern IntPtr SendMessageNumber(IntPtr h, uint m, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr r);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32FirstW")] static extern bool Process32First(IntPtr s, ref PROCESSENTRY32 e);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32NextW")] static extern bool Process32Next(IntPtr s, ref PROCESSENTRY32 e);
    [DllImport("kernel32.dll")] internal static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] internal static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] internal static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")] internal static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll")] internal static extern bool GetProcessTimes(IntPtr h, out long created, out long exited, out long kernel, out long user);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder s, ref uint n);

    [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW", SetLastError = true)] static extern bool GetParameter(uint action, uint p, out uint value, uint flags);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW", SetLastError = true)] static extern bool SetParameter(uint action, uint p, IntPtr value, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool ShutdownBlockReasonQuery(IntPtr h, StringBuilder s, ref uint n);
    public static void Key(byte key) { keybd_event(key, 0, 0, UIntPtr.Zero); keybd_event(key, 0, 2, UIntPtr.Zero); }
    /** Holds one key while another is pressed. */
    public static void Chord(byte held, byte key) { keybd_event(held, 0, 0, UIntPtr.Zero); Thread.Sleep(60); Key(key); Thread.Sleep(60); keybd_event(held, 0, 2, UIntPtr.Zero); }
    /** For how long after somebody's last input Windows keeps background programs from coming to the front, in ms. */
    public static uint ForegroundLock() { uint v; GetParameter(0x2000, 0, out v, 0); return v; }
    public static bool SetForegroundLock(uint ms) { return SetParameter(0x2001, 0, new IntPtr((int)ms), 0); }
    /** What each window of a process answers when Windows asks whether it may shut down. */
    public static List<string> AskShutdown(uint pid) {
      List<string> all = new List<string>();
      EnumWindows(delegate(IntPtr h, IntPtr p) {
        uint owner; GetWindowThreadProcessId(h, out owner);
        if (owner != pid) return true;
        IntPtr r; IntPtr answered = SendMessageNumber(h, 0x0011, IntPtr.Zero, IntPtr.Zero, 2, 3000, out r);
        StringBuilder s = new StringBuilder(256); uint n = 256; bool why = ShutdownBlockReasonQuery(h, s, ref n);
        all.Add((IsWindowVisible(h) ? "shown " : "hidden ") + WindowOf(h) + ": " + (answered == IntPtr.Zero ? "no answer" : r == IntPtr.Zero ? "NO" : "yes") + (why ? ", because: " + s : ""));
        return true;
      }, IntPtr.Zero);
      return all;
    }

    static string TitleOf(IntPtr h) { StringBuilder s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
    static string ClassOf(IntPtr h) { StringBuilder s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
    static string TextOf(IntPtr h) {
      StringBuilder s = new StringBuilder(4096); IntPtr r;
      SendMessageTimeout(h, 0x000D, new IntPtr(4096), s, 2, 500, out r);
      return s.ToString();
    }
    static Win WindowOf(IntPtr h) {
      Win w = new Win(); RECT r;
      w.Handle = h; w.Title = TitleOf(h); w.Class = ClassOf(h); w.Owner = GetWindow(h, 4);
      GetWindowThreadProcessId(h, out w.Pid);
      GetWindowRect(h, out r); w.X = r.L; w.Y = r.T; w.W = r.R - r.L; w.H = r.B - r.T;
      return w;
    }
    /** Every top-level window that is shown (and not hidden by the desktop's own cloaking). */
    public static List<Win> Shown() {
      List<Win> all = new List<Win>();
      EnumWindows(delegate(IntPtr h, IntPtr p) {
        if (!IsWindowVisible(h)) return true;
        int cloaked = 0;
        DwmGetWindowAttribute(h, 14, out cloaked, 4);
        if (cloaked == 0) all.Add(WindowOf(h));
        return true;
      }, IntPtr.Zero);
      return all;
    }
    /** Every top-level window of one process, shown or not. */
    public static List<string> AllOf(uint pid) {
      List<string> all = new List<string>();
      EnumWindows(delegate(IntPtr h, IntPtr p) {
        uint owner; GetWindowThreadProcessId(h, out owner);
        if (owner == pid) all.Add((IsWindowVisible(h) ? "shown " : "hidden ") + WindowOf(h));
        return true;
      }, IntPtr.Zero);
      return all;
    }
    public static Win Front() { IntPtr h = GetForegroundWindow(); return h == IntPtr.Zero ? null : WindowOf(h); }
    static int DefaultId(IntPtr dialog) {
      IntPtr r; SendMessageNumber(dialog, 0x0400, IntPtr.Zero, IntPtr.Zero, 2, 500, out r);
      long v = r.ToInt64();
      return ((v >> 16) & 0xffff) == 0x534B ? (int)(v & 0xffff) : 0;
    }
    /** What a dialog says: its shown parts, and which button Enter presses. */
    public static List<string> Says(IntPtr dialog) {
      List<string> all = new List<string>();
      int def = DefaultId(dialog);
      EnumChildWindows(dialog, delegate(IntPtr h, IntPtr p) {
        if (!IsWindowVisible(h)) return true;
        int id = GetDlgCtrlID(h); string text = TextOf(h);
        if (text.Length > 0) all.Add(ClassOf(h) + " #" + id + (id == def ? " (the default)" : "") + ": " + text.Replace("\r", "").Replace("\n", " / "));
        return true;
      }, IntPtr.Zero);
      return all;
    }
    public static void ClickDefault(IntPtr dialog) {
      int def = DefaultId(dialog);
      EnumChildWindows(dialog, delegate(IntPtr h, IntPtr p) {
        if (GetDlgCtrlID(h) == def && ClassOf(h) == "Button") { PostMessage(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); return false; }
        return true;
      }, IntPtr.Zero);
    }
    public static void Close(IntPtr h) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
    public static List<Proc> Processes() {
      List<Proc> all = new List<Proc>();
      IntPtr snap = CreateToolhelp32Snapshot(2, 0);
      if (snap == new IntPtr(-1)) return all;
      PROCESSENTRY32 e = new PROCESSENTRY32(); e.Size = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
      if (Process32First(snap, ref e)) {
        do { Proc q = new Proc(); q.Pid = e.Pid; q.Parent = e.Parent; q.Name = e.Exe; all.Add(q); } while (Process32Next(snap, ref e));
      }
      CloseHandle(snap);
      return all;
    }
    public static string PathOf(uint pid) {
      IntPtr h = OpenProcess(0x1000, false, pid);
      if (h == IntPtr.Zero) return "?";
      StringBuilder s = new StringBuilder(1024); uint n = 1024;
      bool ok = QueryFullProcessImageNameW(h, 0, s, ref n);
      CloseHandle(h);
      return ok ? s.ToString() : "?";
    }
  }

  /** A process that something else started: waits for it and reads how it ended. */
  public class Handle {
    readonly IntPtr h; public readonly uint Pid; public readonly DateTime Started;
    public Handle(uint pid) {
      Pid = pid; h = Native.OpenProcess(0x00100000 | 0x1000, false, pid);
      if (h == IntPtr.Zero) throw new Exception("Couldn't open process " + pid);
      long c, x, k, u; Native.GetProcessTimes(h, out c, out x, out k, out u);
      Started = DateTime.FromFileTimeUtc(c);
    }
    public bool Wait(int ms) { return Native.WaitForSingleObject(h, (uint)ms) == 0; }
    public uint ExitCode() { uint code; Native.GetExitCodeProcess(h, out code); return code; }
  }

  public class Change { public double At; public string Key; public string Value; }

  public class Watcher {
    readonly string inst, exe, startLnk, deskLnk, temp;
    readonly Stopwatch clock = new Stopwatch(); DateTime epoch; double zero = 0;
    readonly List<string> keys = new List<string>();
    readonly Dictionary<string, string> now = new Dictionary<string, string>();
    readonly List<Change> changes = new List<Change>();
    public readonly List<string> Samples = new List<string>();
    readonly Dictionary<uint, string> paths = new Dictionary<uint, string>();
    readonly object gate = new object();
    Thread thread; volatile bool stop; double lastSample = -1; string error = null; int polls = 0;
    public volatile bool ExeThere, OldUninstaller, SetupRunning, GuiRunning, Copying;
    volatile Win[] setupWindows = new Win[0], guiWindows = new Win[0], boxes = new Win[0];
    public Win[] SetupWindows { get { return setupWindows; } }
    public Win[] GuiWindows { get { return guiWindows; } }
    /** Dialogs of anything but the installer and Gui: the shortcut box is one. */
    public Win[] Boxes { get { return boxes; } }

    public Watcher(string inst, string startLnk, string deskLnk, string temp) {
      this.inst = inst; this.exe = Path.Combine(inst, "Gui.exe"); this.startLnk = startLnk; this.deskLnk = deskLnk; this.temp = temp;
    }
    public void Start() {
      epoch = DateTime.UtcNow; clock.Start(); Poll();
      thread = new Thread(Loop); thread.IsBackground = true; thread.Priority = ThreadPriority.AboveNormal; thread.Start();
    }
    public void Stop() { stop = true; thread.Join(5000); }
    /** Counts time from when the installer's process was made. */
    public void Zero(DateTime started) { zero = (started - epoch).TotalSeconds; }
    public double Now() { return clock.Elapsed.TotalSeconds - zero; }
    void Loop() {
      while (!stop) {
        try { Poll(); } catch (Exception e) { if (error == null) error = e.ToString(); }
        Thread.Sleep(35);
      }
    }
    void Set(double t, string key, string value) {
      string old;
      if (!now.TryGetValue(key, out old)) keys.Add(key);
      if (old == value) return;
      now[key] = value;
      Change c = new Change(); c.At = t; c.Key = key; c.Value = value;
      lock (gate) changes.Add(c);
    }
    static string Join(List<string> list) { list.Sort(); return list.Count == 0 ? "none" : string.Join("; ", list.ToArray()); }
    void Poll() {
      double t = clock.Elapsed.TotalSeconds; polls++;
      ExeThere = File.Exists(exe);
      Set(t, "Gui.exe", ExeThere ? "there" : "gone");
      string folder = "gone";
      try { using (IEnumerator<string> e = Directory.EnumerateFileSystemEntries(inst).GetEnumerator()) folder = e.MoveNext() ? "has files" : "empty"; } catch { }
      Set(t, "install folder", folder);
      Set(t, "resources\\app.asar", File.Exists(Path.Combine(inst, "resources\\app.asar")) ? "there" : "gone");
      Set(t, "Uninstall Gui.exe", File.Exists(Path.Combine(inst, "Uninstall Gui.exe")) ? "there" : "gone");
      Set(t, "Start menu shortcut", File.Exists(startLnk) ? "there" : "gone");
      Set(t, "desktop shortcut", File.Exists(deskLnk) ? "there" : "gone");
      string old = "none", unpacked = "none";
      try {
        foreach (string d in Directory.GetDirectories(temp, "ns*.tmp")) {
          if (Directory.Exists(d + "\\old-install")) old = File.Exists(d + "\\old-install\\Gui.exe") ? "with Gui.exe" : "without Gui.exe";
          if (Directory.Exists(d + "\\7z-out")) unpacked = File.Exists(d + "\\7z-out\\Gui.exe") ? "with Gui.exe" : "without Gui.exe";
        }
      } catch { }
      Set(t, "old version in temp", old);
      Set(t, "new version in temp", unpacked);
      Copying = unpacked != "none" && ExeThere;

      List<Proc> procs = Native.Processes();
      Dictionary<uint, string> names = new Dictionary<uint, string>();
      foreach (Proc p in procs) names[p.Pid] = p.Name;
      int setups = 0; bool uninstaller = false; List<string> shells = new List<string>(); Dictionary<string, int> gui = new Dictionary<string, int>();
      foreach (Proc p in procs) {
        string n = p.Name.ToLowerInvariant();
        if (n.EndsWith("-setup.exe")) setups++;
        else if (n == "old-uninstaller.exe") uninstaller = true;
        else if (n == "powershell.exe" || n == "cmd.exe") {
          string parent; if (names.TryGetValue(p.Parent, out parent)) {
            string q = parent.ToLowerInvariant();
            if (q.EndsWith("-setup.exe")) shells.Add(n + " of the installer"); else if (q == "old-uninstaller.exe") shells.Add(n + " of the uninstaller");
          }
        } else if (n == "gui.exe") {
          string path; if (!paths.TryGetValue(p.Pid, out path)) { path = Native.PathOf(p.Pid); paths[p.Pid] = path; }
          string dir = path == "?" ? "?" : Path.GetDirectoryName(path); int c; gui.TryGetValue(dir, out c); gui[dir] = c + 1;
        }
      }
      SetupRunning = setups > 0; OldUninstaller = uninstaller; GuiRunning = gui.Count > 0;
      Set(t, "installers running", setups.ToString());
      Set(t, "old version's uninstaller", uninstaller ? "running" : "no");
      Set(t, "its helpers", Join(shells));
      List<string> running = new List<string>(); foreach (KeyValuePair<string, int> g in gui) running.Add(g.Value + " from " + g.Key);
      Set(t, "Gui processes", Join(running));

      List<Win> mine = new List<Win>(), guis = new List<Win>(), others = new List<Win>();
      foreach (Win w in Native.Shown()) {
        string n; if (!names.TryGetValue(w.Pid, out n)) n = "?";
        string low = n.ToLowerInvariant();
        if (low.EndsWith("-setup.exe") || low == "old-uninstaller.exe") mine.Add(w);
        else if (low == "gui.exe") guis.Add(w);
        else if (w.Class == "#32770") others.Add(w);
      }
      setupWindows = mine.ToArray(); guiWindows = guis.ToArray(); boxes = others.ToArray();
      List<string> a = new List<string>(), b = new List<string>(), o = new List<string>();
      foreach (Win w in mine) a.Add(w.ToString());
      foreach (Win w in guis) b.Add(w.ToString());
      foreach (Win w in others) { string n; names.TryGetValue(w.Pid, out n); o.Add(n + ": " + w); }
      Set(t, "installer's window", Join(a));
      Set(t, "Gui's window", Join(b));
      Set(t, "other dialogs", Join(o));
      Win front = Native.Front(); string f = "none";
      if (front != null) { string n; names.TryGetValue(front.Pid, out n); f = n + " \"" + front.Title + "\""; }
      Set(t, "in front", f);

      if (t - lastSample >= 0.095) {
        lastSample = t; List<string> row = new List<string>(); row.Add(t.ToString("0.000"));
        foreach (string k in keys) row.Add("\"" + now[k].Replace("\"", "'") + "\"");
        lock (gate) Samples.Add(string.Join(",", row.ToArray()));
      }
    }
    public string Header() { return "\"seconds since watching began (installer started at " + zero.ToString("0.000") + ")\",\"" + string.Join("\",\"", keys.ToArray()) + "\""; }
    double First(string key, string value, double after) {
      foreach (Change c in changes) if (c.Key == key && c.At >= after && c.Value == value) return c.At;
      return double.NaN;
    }
    static string Span(double from, double to) { return double.IsNaN(from) || double.IsNaN(to) ? "   ?  " : (to - from).ToString("0.0").PadLeft(5) + " s"; }
    public List<string> Report() {
      List<string> r = new List<string>();
      lock (gate) {
        r.Add("  (" + polls + " looks in " + clock.Elapsed.TotalSeconds.ToString("0.0") + " s" + (error == null ? "" : "; an error: " + error) + ")");
        Dictionary<string, bool> seen = new Dictionary<string, bool>();
        foreach (Change c in changes) {
          bool first = !seen.ContainsKey(c.Key); seen[c.Key] = true;
          if (first && c.At < zero && (c.Value == "none" || c.Value == "no" || c.Value == "0")) continue;
          r.Add("  " + (first && c.At < zero ? "  before" : (c.At - zero).ToString("+0.00;-0.00").PadLeft(8)) + "  " + c.Key + ": " + c.Value);
        }
        double unStart = First("old version's uninstaller", "running", zero);
        double gone = First("Gui.exe", "gone", zero);
        double unEnd = First("old version's uninstaller", "no", unStart);
        double copy = First("install folder", "has files", unEnd);
        double back = First("Gui.exe", "there", gone);
        double done = First("Uninstall Gui.exe", "there", gone);
        double end = First("installers running", "0", zero);
        r.Add("  STEPS  looks for a running Gui            " + Span(zero, unStart));
        r.Add("         the old uninstaller looks again    " + Span(unStart, gone));
        r.Add("         takes the old version away         " + Span(gone, unEnd));
        r.Add("         unpacks the new one to temp        " + Span(unEnd, copy));
        r.Add("         copies it into place               " + Span(copy, done));
        r.Add("         registers, shortcuts, tidies up    " + Span(done, end));
        r.Add("  GUI.EXE AWAY " + Span(gone, back) + "   (from " + Span(zero, gone).Trim() + " to " + Span(zero, back).Trim() + " after the start)");
        r.Add("  WHOLE INSTALL " + Span(zero, end));
        double shown = double.NaN; foreach (Change c in changes) if (c.Key == "installer's window" && c.At >= zero && c.Value != "none") { shown = c.At; break; }
        r.Add("  INSTALLER'S WINDOW " + (double.IsNaN(shown) ? "never shown" : "first shown after " + Span(zero, shown).Trim()));
      }
      return r;
    }
  }
}
