using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using Windows.Data.Xml.Dom;
using Windows.UI.Notifications;

namespace AgyNotifyToastHost {
  internal static class Program {
    private const int SW_SHOW = 5;
    private const int SW_RESTORE = 9;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    private static readonly object StdoutLock = new object();
    private static readonly ConcurrentDictionary<string, ToastNotification> ActiveToasts =
      new ConcurrentDictionary<string, ToastNotification>();

    private static void Emit(Dictionary<string, object> payload) {
      var serializer = new JavaScriptSerializer();
      string json = serializer.Serialize(payload);
      lock (StdoutLock) {
        Console.Out.WriteLine(json);
        Console.Out.Flush();
      }
    }

    private static IntPtr FindAntigravityWindowHandle() {
      Process[] procs = Process.GetProcesses();
      for (int i = 0; i < procs.Length; i++) {
        Process p = procs[i];
        try {
          if (p.MainWindowHandle != IntPtr.Zero &&
              p.ProcessName != null &&
              p.ProcessName.IndexOf("Antigravity", StringComparison.OrdinalIgnoreCase) >= 0) {
            return p.MainWindowHandle;
          }
        } catch {
          // Ignore exited process
        }
      }
      return IntPtr.Zero;
    }

    private static bool FocusAntigravityWindow() {
      IntPtr target = FindAntigravityWindowHandle();
      if (target == IntPtr.Zero) return false;

      IntPtr fg = GetForegroundWindow();
      uint fgPid;
      uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
      uint targetPid;
      uint targetThread = GetWindowThreadProcessId(target, out targetPid);
      uint curThread = GetCurrentThreadId();

      bool attachedFg = false;
      bool attachedTarget = false;
      try {
        if (fgThread != 0 && fgThread != curThread) {
          attachedFg = AttachThreadInput(curThread, fgThread, true);
        }
        if (targetThread != 0 && targetThread != curThread && targetThread != fgThread) {
          attachedTarget = AttachThreadInput(curThread, targetThread, true);
        }

        if (IsIconic(target)) {
          ShowWindow(target, SW_RESTORE);
        } else {
          ShowWindow(target, SW_SHOW);
        }
        BringWindowToTop(target);
        SetForegroundWindow(target);

        if (GetForegroundWindow() != target) {
          SetWindowPos(target, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
          SetWindowPos(target, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
          SetForegroundWindow(target);
        }
        return GetForegroundWindow() == target || target != IntPtr.Zero;
      } catch {
        return false;
      } finally {
        if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
        if (attachedFg) AttachThreadInput(curThread, fgThread, false);
      }
    }

    private static string GetString(Dictionary<string, object> map, string key, string fallback) {
      object val;
      if (map != null && map.TryGetValue(key, out val) && val != null) {
        return Convert.ToString(val) ?? fallback;
      }
      return fallback;
    }

    private static int GetInt(Dictionary<string, object> map, string key, int fallback) {
      object val;
      if (map != null && map.TryGetValue(key, out val) && val != null) {
        int num;
        if (int.TryParse(Convert.ToString(val), out num)) {
          return num;
        }
      }
      return fallback;
    }

    private static void HandleShow(Dictionary<string, object> msg) {
      string id = GetString(msg, "id", "");
      string tag = GetString(msg, "tag", "");
      string group = GetString(msg, "group", "agy-notify");
      string aumid = GetString(msg, "aumid", "electron.app.Antigravity");
      string fallbackAumid = GetString(msg, "fallbackAumid", "");
      string xml = GetString(msg, "xml", "");
      int expireSeconds = GetInt(msg, "expireSeconds", 0);

      if (string.IsNullOrEmpty(tag)) {
        tag = "an_" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
      }

      try {
        var doc = new XmlDocument();
        doc.LoadXml(xml);
        var toast = new ToastNotification(doc);
        toast.Tag = tag;
        toast.Group = group;
        if (expireSeconds > 0) {
          toast.ExpirationTime = DateTimeOffset.Now.AddSeconds(Math.Max(2, Math.Min(300, expireSeconds)));
        }

        string capturedTag = tag;
        toast.Activated += (sender, obj) => {
          ToastNotification removed;
          ActiveToasts.TryRemove(capturedTag, out removed);
          string arguments = "";
          var userInput = new Dictionary<string, string>();
          var args = obj as ToastActivatedEventArgs;
          if (args != null) {
            arguments = args.Arguments ?? "";
            if (args.UserInput != null) {
              foreach (KeyValuePair<string, object> kv in args.UserInput) {
                userInput[kv.Key] = kv.Value != null ? kv.Value.ToString() : "";
              }
            }
          }
          if (string.IsNullOrEmpty(arguments) || arguments.IndexOf("action=focus", StringComparison.OrdinalIgnoreCase) >= 0) {
            FocusAntigravityWindow();
          }
          var ev = new Dictionary<string, object>();
          ev["event"] = "activated";
          ev["tag"] = capturedTag;
          ev["arguments"] = arguments;
          ev["userInput"] = userInput;
          Emit(ev);
        };

        toast.Dismissed += (sender, args) => {
          ToastNotification removed;
          ActiveToasts.TryRemove(capturedTag, out removed);
          var ev = new Dictionary<string, object>();
          ev["event"] = "dismissed";
          ev["tag"] = capturedTag;
          ev["reason"] = args != null ? args.Reason.ToString() : "";
          Emit(ev);
        };

        toast.Failed += (sender, args) => {
          ToastNotification removed;
          ActiveToasts.TryRemove(capturedTag, out removed);
          var ev = new Dictionary<string, object>();
          ev["event"] = "failed";
          ev["tag"] = capturedTag;
          ev["error"] = args != null && args.ErrorCode != null ? args.ErrorCode.Message : "toast_failed";
          ev["errorCode"] = args != null && args.ErrorCode != null
            ? ("0x" + args.ErrorCode.HResult.ToString("X8"))
            : "ERR_TOAST_FAILED";
          Emit(ev);
        };

        ActiveToasts[capturedTag] = toast;

        string usedAumid = aumid;
        try {
          ToastNotificationManager.CreateToastNotifier(aumid).Show(toast);
        } catch (Exception primaryEx) {
          if (!string.IsNullOrEmpty(fallbackAumid) && fallbackAumid != aumid) {
            usedAumid = fallbackAumid;
            ToastNotificationManager.CreateToastNotifier(fallbackAumid).Show(toast);
          } else {
            throw primaryEx;
          }
        }

        var res = new Dictionary<string, object>();
        res["event"] = "shown";
        res["id"] = id;
        res["ok"] = true;
        res["tag"] = capturedTag;
        res["aumid"] = usedAumid;
        Emit(res);
      } catch (Exception ex) {
        ToastNotification removed;
        ActiveToasts.TryRemove(tag, out removed);
        var res = new Dictionary<string, object>();
        res["event"] = "shown";
        res["id"] = id;
        res["ok"] = false;
        res["tag"] = tag;
        res["error"] = ex.Message;
        res["errorCode"] = "0x" + ex.HResult.ToString("X8");
        Emit(res);
      }
    }

    private static void HandleDismiss(Dictionary<string, object> msg) {
      string id = GetString(msg, "id", "");
      string group = GetString(msg, "group", "agy-notify");
      string aumid = GetString(msg, "aumid", "electron.app.Antigravity");
      string fallbackAumid = GetString(msg, "fallbackAumid", "");
      var tags = new List<string>();
      object rawTags;
      if (msg != null && msg.TryGetValue("tags", out rawTags) && rawTags is object[]) {
        foreach (object item in (object[])rawTags) {
          string s = Convert.ToString(item);
          if (!string.IsNullOrEmpty(s)) tags.Add(s);
        }
      } else if (msg != null && msg.TryGetValue("tags", out rawTags) && rawTags is System.Collections.ArrayList) {
        foreach (object item in (System.Collections.ArrayList)rawTags) {
          string s = Convert.ToString(item);
          if (!string.IsNullOrEmpty(s)) tags.Add(s);
        }
      }

      string[] aumids = string.IsNullOrEmpty(fallbackAumid)
        ? new[] { aumid }
        : new[] { aumid, fallbackAumid };

      for (int i = 0; i < aumids.Length; i++) {
        string appId = aumids[i];
        if (tags.Count > 0) {
          for (int j = 0; j < tags.Count; j++) {
            try {
              ToastNotificationManager.History.Remove(tags[j], group, appId);
            } catch {}
            ToastNotification removed;
            ActiveToasts.TryRemove(tags[j], out removed);
          }
        } else {
          try {
            ToastNotificationManager.History.RemoveGroup(group, appId);
          } catch {}
          ActiveToasts.Clear();
        }
      }

      var res = new Dictionary<string, object>();
      res["event"] = "dismiss_done";
      res["id"] = id;
      res["ok"] = true;
      Emit(res);
    }

    public static int Main(string[] args) {
      Console.InputEncoding = new UTF8Encoding(false);
      Console.OutputEncoding = new UTF8Encoding(false);
      var serializer = new JavaScriptSerializer();

      string line;
      while ((line = Console.In.ReadLine()) != null) {
        string trimmed = line.Trim();
        if (trimmed.Length == 0) continue;
        Dictionary<string, object> msg = null;
        try {
          msg = serializer.Deserialize<Dictionary<string, object>>(trimmed);
        } catch {
          continue;
        }
        if (msg == null) continue;
        string cmd = GetString(msg, "cmd", "");
        if (cmd == "show") {
          HandleShow(msg);
        } else if (cmd == "dismiss") {
          HandleDismiss(msg);
        } else if (cmd == "focus") {
          bool ok = FocusAntigravityWindow();
          var res = new Dictionary<string, object>();
          res["event"] = "focus_done";
          res["id"] = GetString(msg, "id", "");
          res["ok"] = ok;
          Emit(res);
        } else if (cmd == "ping") {
          var res = new Dictionary<string, object>();
          res["event"] = "pong";
          res["id"] = GetString(msg, "id", "");
          res["ok"] = true;
          Emit(res);
        }
      }
      return 0;
    }
  }
}
