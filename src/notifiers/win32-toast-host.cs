using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Media;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;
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

    [DllImport("winmm.dll", CharSet = CharSet.Unicode)]
    private static extern int mciSendStringW(string command, StringBuilder buffer, int bufferSize, IntPtr hwndCallback);

    private const int CLSCTX_ALL = 23;
    private const int eRender = 0;
    private const int eMultimedia = 1;

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumeratorCom { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator {
      [PreserveSig] int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
      [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
      [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
      [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr pClient);
      [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr pClient);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice {
      [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
      [PreserveSig] int OpenPropertyStore(int stgmAccess, out IntPtr ppProperties);
      [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
      [PreserveSig] int GetState(out int pdwState);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume {
      [PreserveSig] int RegisterControlChangeNotify(IntPtr pNotify);
      [PreserveSig] int UnregisterControlChangeNotify(IntPtr pNotify);
      [PreserveSig] int GetChannelCount(out uint pnChannelCount);
      [PreserveSig] int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
      [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
      [PreserveSig] int GetMasterVolumeLevel(out float pfLevelDB);
      [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
      [PreserveSig] int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
      [PreserveSig] int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
      [PreserveSig] int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
      [PreserveSig] int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
      [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
      [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2 {
      [PreserveSig] int GetAudioSessionControl(IntPtr AudioSessionGuid, uint StreamFlags, out IntPtr SessionControl);
      [PreserveSig] int GetSimpleAudioVolume(IntPtr AudioSessionGuid, uint StreamFlags, out IntPtr AudioVolume);
      [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
      [PreserveSig] int RegisterSessionNotification(IntPtr SessionNotification);
      [PreserveSig] int UnregisterSessionNotification(IntPtr SessionNotification);
      [PreserveSig] int RegisterDuckNotification([MarshalAs(UnmanagedType.LPWStr)] string sessionID, IntPtr duckNotification);
      [PreserveSig] int UnregisterDuckNotification(IntPtr duckNotification);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator {
      [PreserveSig] int GetCount(out int SessionCount);
      [PreserveSig] int GetSession(int SessionCount, out IAudioSessionControl Session);
    }

    [ComImport, Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl {
      [PreserveSig] int GetState(out int pRetVal);
      [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
      [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
      [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
      [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
      [PreserveSig] int GetGroupingParam(out Guid pRetVal);
      [PreserveSig] int SetGroupingParam(ref Guid Override, ref Guid EventContext);
      [PreserveSig] int RegisterAudioSessionNotification(IntPtr NewNotifications);
      [PreserveSig] int UnregisterAudioSessionNotification(IntPtr NewNotifications);
    }

    [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2 {
      [PreserveSig] int GetState(out int pRetVal);
      [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
      [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
      [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
      [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
      [PreserveSig] int GetGroupingParam(out Guid pRetVal);
      [PreserveSig] int SetGroupingParam(ref Guid Override, ref Guid EventContext);
      [PreserveSig] int RegisterAudioSessionNotification(IntPtr NewNotifications);
      [PreserveSig] int UnregisterAudioSessionNotification(IntPtr NewNotifications);
      [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
      [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
      [PreserveSig] int GetProcessId(out uint pRetVal);
      [PreserveSig] int IsSystemSoundsSession();
      [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
    }

    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISimpleAudioVolume {
      [PreserveSig] int SetMasterVolume(float fLevel, ref Guid EventContext);
      [PreserveSig] int GetMasterVolume(out float pfLevel);
      [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid EventContext);
      [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    }

    private static readonly object SoundLock = new object();
    private static int SoundPlaySeq = 0;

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

    private static bool GetBool(Dictionary<string, object> map, string key, bool fallback) {
      object val;
      if (map != null && map.TryGetValue(key, out val) && val != null) {
        if (val is bool) return (bool)val;
        bool parsed;
        if (bool.TryParse(Convert.ToString(val), out parsed)) return parsed;
      }
      return fallback;
    }

    private static int ReadRegDword(RegistryKey root, string subKey, string name, int fallback) {
      try {
        using (var k = root.OpenSubKey(subKey, false)) {
          if (k == null) return fallback;
          object v = k.GetValue(name);
          if (v == null) return fallback;
          return Convert.ToInt32(v);
        }
      } catch {
        return fallback;
      }
    }

    private static void WriteRegDword(RegistryKey root, string subKey, string name, int value) {
      using (var k = root.CreateSubKey(subKey)) {
        if (k != null) {
          k.SetValue(name, value, RegistryValueKind.DWord);
        }
      }
    }

    private static Dictionary<string, object> BuildIssue(string code, string severity, string message) {
      var d = new Dictionary<string, object>();
      d["code"] = code;
      d["severity"] = severity;
      d["message"] = message;
      return d;
    }

    private static Dictionary<string, object> InspectAudioState(string aumid) {
      var master = new Dictionary<string, object> { { "found", false }, { "muted", false }, { "volume", 100 } };
      var systemSounds = new Dictionary<string, object> { { "found", false }, { "muted", false }, { "volume", 100 } };
      var antigravitySession = new Dictionary<string, object> { { "found", false }, { "muted", false }, { "volume", 100 }, { "pid", 0 } };
      var issues = new List<Dictionary<string, object>>();

      IMMDeviceEnumerator enumerator = null;
      IMMDevice device = null;
      IAudioEndpointVolume endpointVol = null;
      IAudioSessionManager2 sessionMgr = null;
      IAudioSessionEnumerator sessionEnum = null;

      try {
        enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
        if (enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia, out device) == 0 && device != null) {
          Guid iidVol = typeof(IAudioEndpointVolume).GUID;
          object volObj;
          if (device.Activate(ref iidVol, CLSCTX_ALL, IntPtr.Zero, out volObj) == 0 && volObj != null) {
            endpointVol = (IAudioEndpointVolume)volObj;
            bool mMuted = false;
            float mLevel = 1.0f;
            endpointVol.GetMute(out mMuted);
            endpointVol.GetMasterVolumeLevelScalar(out mLevel);
            int mPct = (int)Math.Round(Math.Max(0.0f, Math.Min(1.0f, mLevel)) * 100.0f);
            master["found"] = true;
            master["muted"] = mMuted;
            master["volume"] = mPct;
            if (mMuted) {
              issues.Add(BuildIssue("master_muted", "blocking", "Windows master audio output is muted"));
            } else if (mPct <= 0) {
              issues.Add(BuildIssue("master_volume_zero", "blocking", "Windows master volume is 0%"));
            }
          }

          Guid iidMgr = typeof(IAudioSessionManager2).GUID;
          object mgrObj;
          if (device.Activate(ref iidMgr, CLSCTX_ALL, IntPtr.Zero, out mgrObj) == 0 && mgrObj != null) {
            sessionMgr = (IAudioSessionManager2)mgrObj;
            if (sessionMgr.GetSessionEnumerator(out sessionEnum) == 0 && sessionEnum != null) {
              int count = 0;
              sessionEnum.GetCount(out count);
              for (int i = 0; i < count; i++) {
                IAudioSessionControl ctrl = null;
                try {
                  if (sessionEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;
                  var ctrl2 = ctrl as IAudioSessionControl2;
                  var simpleVol = ctrl as ISimpleAudioVolume;
                  if (ctrl2 == null || simpleVol == null) continue;

                  bool sMuted = false;
                  float sLevel = 1.0f;
                  simpleVol.GetMute(out sMuted);
                  simpleVol.GetMasterVolume(out sLevel);
                  int sPct = (int)Math.Round(Math.Max(0.0f, Math.Min(1.0f, sLevel)) * 100.0f);

                  if (ctrl2.IsSystemSoundsSession() == 0) {
                    systemSounds["found"] = true;
                    systemSounds["muted"] = sMuted;
                    systemSounds["volume"] = sPct;
                  } else {
                    uint pid = 0;
                    ctrl2.GetProcessId(out pid);
                    if (pid > 0) {
                      try {
                        using (var proc = Process.GetProcessById((int)pid)) {
                          if (proc.ProcessName != null && proc.ProcessName.IndexOf("Antigravity", StringComparison.OrdinalIgnoreCase) >= 0) {
                            bool prevFound = (bool)antigravitySession["found"];
                            bool prevMuted = (bool)antigravitySession["muted"];
                            int prevVol = (int)antigravitySession["volume"];
                            antigravitySession["found"] = true;
                            antigravitySession["pid"] = (int)pid;
                            antigravitySession["muted"] = prevFound ? (prevMuted || sMuted) : sMuted;
                            antigravitySession["volume"] = prevFound ? Math.Min(prevVol, sPct) : sPct;
                          }
                        }
                      } catch { }
                    }
                  }
                } finally {
                  if (ctrl != null && Marshal.IsComObject(ctrl)) Marshal.ReleaseComObject(ctrl);
                }
              }
            }
          }
        }
      } catch (Exception ex) {
        issues.Add(BuildIssue("wasapi_probe_error", "advisory", ex.Message));
      } finally {
        if (sessionEnum != null && Marshal.IsComObject(sessionEnum)) Marshal.ReleaseComObject(sessionEnum);
        if (sessionMgr != null && Marshal.IsComObject(sessionMgr)) Marshal.ReleaseComObject(sessionMgr);
        if (endpointVol != null && Marshal.IsComObject(endpointVol)) Marshal.ReleaseComObject(endpointVol);
        if (device != null && Marshal.IsComObject(device)) Marshal.ReleaseComObject(device);
        if (enumerator != null && Marshal.IsComObject(enumerator)) Marshal.ReleaseComObject(enumerator);
      }

      if ((bool)systemSounds["found"]) {
        if ((bool)systemSounds["muted"]) {
          issues.Add(BuildIssue("system_sounds_muted", "advisory", "Windows System Sounds is muted (bypassed by independent audio track)"));
        } else if ((int)systemSounds["volume"] <= 0) {
          issues.Add(BuildIssue("system_sounds_volume_zero", "advisory", "Windows System Sounds volume is 0% (bypassed by independent audio track)"));
        }
      }
      if ((bool)antigravitySession["found"]) {
        if ((bool)antigravitySession["muted"]) {
          issues.Add(BuildIssue("antigravity_session_muted", "blocking", "Antigravity audio session is muted in Volume Mixer"));
        } else if ((int)antigravitySession["volume"] <= 0) {
          issues.Add(BuildIssue("antigravity_session_volume_zero", "blocking", "Antigravity audio session volume is 0%"));
        }
      }

      string pushPath = @"Software\Microsoft\Windows\CurrentVersion\PushNotifications";
      string appPath = @"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\" + aumid;
      bool globalToastEnabled = ReadRegDword(Registry.CurrentUser, pushPath, "ToastEnabled", 1) != 0;
      bool appEnabled = ReadRegDword(Registry.CurrentUser, appPath, "Enabled", 1) != 0;
      bool appSoundEnabled = ReadRegDword(Registry.CurrentUser, appPath, "SoundEnabled", 1) != 0;

      if (!globalToastEnabled) {
        issues.Add(BuildIssue("global_toast_disabled", "blocking", "Windows global notifications (ToastEnabled) are turned off"));
      }
      if (!appEnabled) {
        issues.Add(BuildIssue("app_notifications_disabled", "blocking", "Antigravity notifications are turned off in Windows Settings"));
      }
      if (!appSoundEnabled) {
        issues.Add(BuildIssue("app_sound_disabled", "blocking", "Antigravity notification sound (SoundEnabled) is turned off in Windows Settings"));
      }

      bool hasBlocking = false;
      for (int i = 0; i < issues.Count; i++) {
        if (Convert.ToString(issues[i]["severity"]) == "blocking") {
          hasBlocking = true;
          break;
        }
      }

      var notifications = new Dictionary<string, object> {
        { "aumid", aumid },
        { "globalToastEnabled", globalToastEnabled },
        { "appEnabled", appEnabled },
        { "appSoundEnabled", appSoundEnabled }
      };

      return new Dictionary<string, object> {
        { "platform", "win32" },
        { "supported", true },
        { "healthy", !hasBlocking },
        { "independentAudioReady", true },
        { "issues", issues },
        { "master", master },
        { "systemSounds", systemSounds },
        { "antigravitySession", antigravitySession },
        { "notifications", notifications }
      };
    }

    private static void HandleCheckAudio(Dictionary<string, object> msg) {
      string id = GetString(msg, "id", "");
      string aumid = GetString(msg, "aumid", "electron.app.Antigravity");
      var state = InspectAudioState(aumid);
      state["event"] = "audio_check";
      state["id"] = id;
      state["ok"] = true;
      Emit(state);
    }

    private static void HandleFixAudio(Dictionary<string, object> msg) {
      string id = GetString(msg, "id", "");
      string aumid = GetString(msg, "aumid", "electron.app.Antigravity");
      bool fixNotifications = GetBool(msg, "fixNotifications", true);
      bool unmuteAntigravity = GetBool(msg, "unmuteAntigravity", true);
      bool unmuteSystemSounds = GetBool(msg, "unmuteSystemSounds", false);
      bool unmuteMaster = GetBool(msg, "unmuteMaster", false);
      var applied = new List<string>();

      if (fixNotifications) {
        try {
          WriteRegDword(Registry.CurrentUser, @"Software\Microsoft\Windows\CurrentVersion\PushNotifications", "ToastEnabled", 1);
          string appPath = @"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\" + aumid;
          WriteRegDword(Registry.CurrentUser, appPath, "Enabled", 1);
          WriteRegDword(Registry.CurrentUser, appPath, "SoundEnabled", 1);
          applied.Add("notifications_enabled");
        } catch { }
      }

      if (unmuteAntigravity || unmuteSystemSounds || unmuteMaster) {
        IMMDeviceEnumerator enumerator = null;
        IMMDevice device = null;
        IAudioEndpointVolume endpointVol = null;
        IAudioSessionManager2 sessionMgr = null;
        IAudioSessionEnumerator sessionEnum = null;
        Guid emptyGuid = Guid.Empty;

        try {
          enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
          if (enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia, out device) == 0 && device != null) {
            if (unmuteMaster) {
              Guid iidVol = typeof(IAudioEndpointVolume).GUID;
              object volObj;
              if (device.Activate(ref iidVol, CLSCTX_ALL, IntPtr.Zero, out volObj) == 0 && volObj != null) {
                endpointVol = (IAudioEndpointVolume)volObj;
                bool mMuted = false;
                float mLevel = 1.0f;
                endpointVol.GetMute(out mMuted);
                endpointVol.GetMasterVolumeLevelScalar(out mLevel);
                if (mMuted) {
                  endpointVol.SetMute(false, ref emptyGuid);
                  applied.Add("unmute_master");
                }
                if (mLevel < 0.05f) {
                  endpointVol.SetMasterVolumeLevelScalar(0.6f, ref emptyGuid);
                  applied.Add("raise_master_volume");
                }
              }
            }

            if (unmuteAntigravity || unmuteSystemSounds) {
              Guid iidMgr = typeof(IAudioSessionManager2).GUID;
              object mgrObj;
              if (device.Activate(ref iidMgr, CLSCTX_ALL, IntPtr.Zero, out mgrObj) == 0 && mgrObj != null) {
                sessionMgr = (IAudioSessionManager2)mgrObj;
                if (sessionMgr.GetSessionEnumerator(out sessionEnum) == 0 && sessionEnum != null) {
                  int count = 0;
                  sessionEnum.GetCount(out count);
                  for (int i = 0; i < count; i++) {
                    IAudioSessionControl ctrl = null;
                    try {
                      if (sessionEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;
                      var ctrl2 = ctrl as IAudioSessionControl2;
                      var simpleVol = ctrl as ISimpleAudioVolume;
                      if (ctrl2 == null || simpleVol == null) continue;

                      bool isSys = ctrl2.IsSystemSoundsSession() == 0;
                      bool isAgy = false;
                      if (!isSys && unmuteAntigravity) {
                        uint pid = 0;
                        ctrl2.GetProcessId(out pid);
                        if (pid > 0) {
                          try {
                            using (var proc = Process.GetProcessById((int)pid)) {
                              isAgy = proc.ProcessName != null && proc.ProcessName.IndexOf("Antigravity", StringComparison.OrdinalIgnoreCase) >= 0;
                            }
                          } catch { }
                        }
                      }

                      if ((isSys && unmuteSystemSounds) || (isAgy && unmuteAntigravity)) {
                        bool sMuted = false;
                        float sLevel = 1.0f;
                        simpleVol.GetMute(out sMuted);
                        simpleVol.GetMasterVolume(out sLevel);
                        if (sMuted) {
                          simpleVol.SetMute(false, ref emptyGuid);
                          applied.Add(isSys ? "unmute_system_sounds" : "unmute_antigravity");
                        }
                        if (sLevel < 0.05f) {
                          simpleVol.SetMasterVolume(0.6f, ref emptyGuid);
                          applied.Add(isSys ? "raise_system_sounds_volume" : "raise_antigravity_volume");
                        }
                      }
                    } finally {
                      if (ctrl != null && Marshal.IsComObject(ctrl)) Marshal.ReleaseComObject(ctrl);
                    }
                  }
                }
              }
            }
          }
        } catch {
        } finally {
          if (sessionEnum != null && Marshal.IsComObject(sessionEnum)) Marshal.ReleaseComObject(sessionEnum);
          if (sessionMgr != null && Marshal.IsComObject(sessionMgr)) Marshal.ReleaseComObject(sessionMgr);
          if (endpointVol != null && Marshal.IsComObject(endpointVol)) Marshal.ReleaseComObject(endpointVol);
          if (device != null && Marshal.IsComObject(device)) Marshal.ReleaseComObject(device);
          if (enumerator != null && Marshal.IsComObject(enumerator)) Marshal.ReleaseComObject(enumerator);
        }
      }

      var status = InspectAudioState(aumid);
      var res = new Dictionary<string, object>();
      res["event"] = "audio_fix";
      res["id"] = id;
      res["ok"] = true;
      res["applied"] = applied;
      res["status"] = status;
      Emit(res);
    }

    private static byte[] GenerateFallbackChimeWav(string category) {
      int sampleRate = 22050;
      bool isAlert = string.Equals(category, "needs_you", StringComparison.OrdinalIgnoreCase) ||
                     string.Equals(category, "error", StringComparison.OrdinalIgnoreCase);
      double f1 = isAlert ? 587.33 : 523.25; // D5 / C5
      double f2 = isAlert ? 880.00 : 659.25; // A5 / E5
      double noteDur = 0.14;
      double totalDur = 0.34;
      int totalSamples = (int)(sampleRate * totalDur);
      int dataBytes = totalSamples * 2;
      byte[] wav = new byte[44 + dataBytes];

      Encoding.ASCII.GetBytes("RIFF").CopyTo(wav, 0);
      BitConverter.GetBytes(36 + dataBytes).CopyTo(wav, 4);
      Encoding.ASCII.GetBytes("WAVEfmt ").CopyTo(wav, 8);
      BitConverter.GetBytes(16).CopyTo(wav, 16);
      BitConverter.GetBytes((short)1).CopyTo(wav, 20);
      BitConverter.GetBytes((short)1).CopyTo(wav, 22);
      BitConverter.GetBytes(sampleRate).CopyTo(wav, 24);
      BitConverter.GetBytes(sampleRate * 2).CopyTo(wav, 28);
      BitConverter.GetBytes((short)2).CopyTo(wav, 32);
      BitConverter.GetBytes((short)16).CopyTo(wav, 34);
      Encoding.ASCII.GetBytes("data").CopyTo(wav, 36);
      BitConverter.GetBytes(dataBytes).CopyTo(wav, 40);

      for (int i = 0; i < totalSamples; i++) {
        double t = (double)i / sampleRate;
        double sample = 0.0;
        if (t < noteDur) {
          double env = Math.Sin(Math.PI * (t / noteDur));
          sample += Math.Sin(2.0 * Math.PI * f1 * t) * env * 0.28;
        }
        if (t >= 0.09) {
          double t2 = t - 0.09;
          double dur2 = totalDur - 0.09;
          double env2 = Math.Exp(-t2 * 9.0) * Math.Min(1.0, t2 / 0.012);
          sample += Math.Sin(2.0 * Math.PI * f2 * t2) * env2 * 0.30;
          if (t2 > dur2) sample = 0;
        }
        short s = (short)Math.Max(-32767, Math.Min(32767, (int)(sample * 32767)));
        BitConverter.GetBytes(s).CopyTo(wav, 44 + i * 2);
      }
      return wav;
    }

    private static void HandlePlaySound(Dictionary<string, object> msg) {
      string id = GetString(msg, "id", "");
      string filePath = GetString(msg, "filePath", "");
      string category = GetString(msg, "category", "reply_finished");

      bool hasCachedFile = !string.IsNullOrEmpty(filePath) && File.Exists(filePath);
      string mode = hasCachedFile
        ? (filePath.EndsWith(".wav", StringComparison.OrdinalIgnoreCase) ? "cached_wav" : "cached_mp3")
        : "synth_wav";

      var thread = new Thread(() => {
        lock (SoundLock) {
          try {
            if (hasCachedFile && !filePath.EndsWith(".wav", StringComparison.OrdinalIgnoreCase)) {
              string alias = "agySnd" + (++SoundPlaySeq);
              string safePath = filePath.Replace("\"", "");
              int rc = mciSendStringW("open \"" + safePath + "\" alias " + alias, null, 0, IntPtr.Zero);
              if (rc == 0) {
                try {
                  mciSendStringW("play " + alias + " wait", null, 0, IntPtr.Zero);
                } finally {
                  mciSendStringW("close " + alias, null, 0, IntPtr.Zero);
                }
                return;
              }
            } else if (hasCachedFile) {
              using (var sp = new SoundPlayer(filePath)) {
                sp.PlaySync();
              }
              return;
            }
          } catch { }

          try {
            byte[] wav = GenerateFallbackChimeWav(category);
            using (var ms = new MemoryStream(wav))
            using (var sp = new SoundPlayer(ms)) {
              sp.PlaySync();
            }
          } catch { }
        }
      });
      thread.IsBackground = true;
      thread.Start();

      var res = new Dictionary<string, object>();
      res["event"] = "sound_played";
      res["id"] = id;
      res["ok"] = true;
      res["mode"] = mode;
      Emit(res);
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
        } else if (cmd == "check_audio") {
          HandleCheckAudio(msg);
        } else if (cmd == "fix_audio") {
          HandleFixAudio(msg);
        } else if (cmd == "play_sound") {
          HandlePlaySound(msg);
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
