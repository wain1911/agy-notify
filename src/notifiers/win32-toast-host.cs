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
    private const string DEFAULT_AUMID = "Antigravity.NotifyMe";
    private const string APP_DISPLAY_NAME = "Antigravity Notify Me";
    private const string ACTIVATOR_CLSID = "6F9B1C2E-4D8A-4E73-9C51-7A2F4B8E9D10";

    private const int SW_SHOW = 5;
    private const int SW_RESTORE = 9;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

    [DllImport("ole32.dll")]
    private static extern int CoInitializeEx(IntPtr pvReserved, uint dwCoInit);

    [DllImport("ole32.dll")]
    private static extern int CoRegisterClassObject(
      [In] ref Guid rclsid,
      [MarshalAs(UnmanagedType.IUnknown)] object pUnk,
      uint dwClsContext,
      uint flags,
      out uint lpdwRegister);

    [DllImport("ole32.dll")]
    private static extern int CoRevokeClassObject(uint dwRegister);

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PROPVARIANT pvar);

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct PROPERTYKEY {
      public Guid fmtid;
      public uint pid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROPVARIANT {
      public ushort vt;
      public ushort wReserved1;
      public ushort wReserved2;
      public ushort wReserved3;
      public IntPtr val1;
      public IntPtr val2;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NOTIFICATION_USER_INPUT_DATA {
      public IntPtr Key;
      public IntPtr Value;
    }

    [ComImport, Guid("00000001-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IClassFactory {
      [PreserveSig] int CreateInstance([MarshalAs(UnmanagedType.IUnknown)] object pUnkOuter, ref Guid riid, out IntPtr ppvObject);
      [PreserveSig] int LockServer([MarshalAs(UnmanagedType.Bool)] bool fLock);
    }

    [ComImport, Guid("53E31837-6600-4A81-9395-75CFFE746F94"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface INotificationActivationCallback {
      [PreserveSig]
      int Activate(
        [MarshalAs(UnmanagedType.LPWStr)] string appUserModelId,
        [MarshalAs(UnmanagedType.LPWStr)] string invokedArgs,
        IntPtr data,
        uint dataCount);
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLinkCom { }

    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLinkW {
      [PreserveSig] int GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, uint fFlags);
      [PreserveSig] int GetIDList(out IntPtr ppidl);
      [PreserveSig] int SetIDList(IntPtr pidl);
      [PreserveSig] int GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
      [PreserveSig] int SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
      [PreserveSig] int GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
      [PreserveSig] int SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
      [PreserveSig] int GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
      [PreserveSig] int SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
      [PreserveSig] int GetHotkey(out short pwHotkey);
      [PreserveSig] int SetHotkey(short wHotkey);
      [PreserveSig] int GetShowCmd(out int piShowCmd);
      [PreserveSig] int SetShowCmd(int iShowCmd);
      [PreserveSig] int GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
      [PreserveSig] int SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
      [PreserveSig] int SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
      [PreserveSig] int Resolve(IntPtr hwnd, uint fFlags);
      [PreserveSig] int SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
    }

    [ComImport, Guid("0000010b-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPersistFile {
      [PreserveSig] int GetClassID(out Guid pClassID);
      [PreserveSig] int IsDirty();
      [PreserveSig] int Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
      [PreserveSig] int Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
      [PreserveSig] int SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
      [PreserveSig] int GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore {
      [PreserveSig] int GetCount(out uint cProps);
      [PreserveSig] int GetAt(uint iProp, out PROPERTYKEY pkey);
      [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
      [PreserveSig] int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
      [PreserveSig] int Commit();
    }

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

    private const uint MF_VERSION = 0x00020070;
    private const uint MFSTARTUP_NOSOCKET = 1;
    private const uint MF_SOURCE_READER_FIRST_AUDIO_STREAM = 0xFFFFFFFD;
    private const uint MF_SOURCE_READERF_ENDOFSTREAM = 0x00000002;
    private const int MAX_DECODED_PCM_BYTES = 16 * 1024 * 1024;
    private const int MAX_DECODED_WAV_CACHE_ENTRIES = 8;

    private static readonly Guid MF_MT_MAJOR_TYPE = new Guid("48eba18e-f8c9-4687-bf11-0a74c9f96a8f");
    private static readonly Guid MF_MT_SUBTYPE = new Guid("f7e34c9a-42e8-4714-b74b-cb29d72c35e5");
    private static readonly Guid MFMediaType_Audio = new Guid("73647561-0000-0010-8000-00aa00389b71");
    private static readonly Guid MFAudioFormat_PCM = new Guid("00000001-0000-0010-8000-00aa00389b71");
    private static readonly Guid MF_MT_AUDIO_NUM_CHANNELS = new Guid("37e48bf5-645e-4c5b-89de-ada9e29b696a");
    private static readonly Guid MF_MT_AUDIO_SAMPLES_PER_SECOND = new Guid("5faeeae7-0290-4c31-9e8a-c534f68d9dba");
    private static readonly Guid MF_MT_AUDIO_BITS_PER_SAMPLE = new Guid("f2deb57f-40fa-4764-aa33-ed4f2d1ff669");

    [DllImport("mfplat.dll", ExactSpelling = true)]
    private static extern int MFStartup(uint version, uint dwFlags);

    [DllImport("mfplat.dll", ExactSpelling = true)]
    private static extern int MFShutdown();

    [DllImport("mfplat.dll", ExactSpelling = true)]
    private static extern int MFCreateMediaType(out IMFMediaType ppMFType);

    [DllImport("mfreadwrite.dll", ExactSpelling = true)]
    private static extern int MFCreateSourceReaderFromURL(
      [MarshalAs(UnmanagedType.LPWStr)] string pwszURL,
      IntPtr pAttributes,
      out IMFSourceReader ppSourceReader);

    [ComImport, Guid("2cd2d921-c447-44a7-a13c-4adabfc247e3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMFAttributes {
      [PreserveSig] int GetItem(ref Guid guidKey, IntPtr pValue);
      [PreserveSig] int GetItemType(ref Guid guidKey, out int pType);
      [PreserveSig] int CompareItem(ref Guid guidKey, IntPtr Value, out bool pbResult);
      [PreserveSig] int Compare(IMFAttributes pTheirs, int MatchType, out bool pbResult);
      [PreserveSig] int GetUINT32(ref Guid guidKey, out uint punValue);
      [PreserveSig] int GetUINT64(ref Guid guidKey, out ulong punValue);
      [PreserveSig] int GetDouble(ref Guid guidKey, out double pfValue);
      [PreserveSig] int GetGUID(ref Guid guidKey, out Guid pguidValue);
      [PreserveSig] int GetStringLength(ref Guid guidKey, out uint pcchLength);
      [PreserveSig] int GetString(ref Guid guidKey, IntPtr pwszValue, uint cchBufSize, out uint pcchLength);
      [PreserveSig] int GetAllocatedString(ref Guid guidKey, out IntPtr ppwszValue, out uint pcchLength);
      [PreserveSig] int GetBlobSize(ref Guid guidKey, out uint pcbBlobSize);
      [PreserveSig] int GetBlob(ref Guid guidKey, IntPtr pBuf, uint cbBufSize, out uint pcbBlobSize);
      [PreserveSig] int GetAllocatedBlob(ref Guid guidKey, out IntPtr ppBuf, out uint pcbSize);
      [PreserveSig] int GetUnknown(ref Guid guidKey, ref Guid riid, out IntPtr ppv);
      [PreserveSig] int SetItem(ref Guid guidKey, IntPtr Value);
      [PreserveSig] int DeleteItem(ref Guid guidKey);
      [PreserveSig] int DeleteAllItems();
      [PreserveSig] int SetUINT32(ref Guid guidKey, uint unValue);
      [PreserveSig] int SetUINT64(ref Guid guidKey, ulong unValue);
      [PreserveSig] int SetDouble(ref Guid guidKey, double fValue);
      [PreserveSig] int SetGUID(ref Guid guidKey, ref Guid guidValue);
    }

    [ComImport, Guid("44ae0fa8-ea31-4109-8d2e-4cae4997c555"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMFMediaType : IMFAttributes {
      [PreserveSig] new int GetItem(ref Guid guidKey, IntPtr pValue);
      [PreserveSig] new int GetItemType(ref Guid guidKey, out int pType);
      [PreserveSig] new int CompareItem(ref Guid guidKey, IntPtr Value, out bool pbResult);
      [PreserveSig] new int Compare(IMFAttributes pTheirs, int MatchType, out bool pbResult);
      [PreserveSig] new int GetUINT32(ref Guid guidKey, out uint punValue);
      [PreserveSig] new int GetUINT64(ref Guid guidKey, out ulong punValue);
      [PreserveSig] new int GetDouble(ref Guid guidKey, out double pfValue);
      [PreserveSig] new int GetGUID(ref Guid guidKey, out Guid pguidValue);
      [PreserveSig] new int GetStringLength(ref Guid guidKey, out uint pcchLength);
      [PreserveSig] new int GetString(ref Guid guidKey, IntPtr pwszValue, uint cchBufSize, out uint pcchLength);
      [PreserveSig] new int GetAllocatedString(ref Guid guidKey, out IntPtr ppwszValue, out uint pcchLength);
      [PreserveSig] new int GetBlobSize(ref Guid guidKey, out uint pcbBlobSize);
      [PreserveSig] new int GetBlob(ref Guid guidKey, IntPtr pBuf, uint cbBufSize, out uint pcbBlobSize);
      [PreserveSig] new int GetAllocatedBlob(ref Guid guidKey, out IntPtr ppBuf, out uint pcbSize);
      [PreserveSig] new int GetUnknown(ref Guid guidKey, ref Guid riid, out IntPtr ppv);
      [PreserveSig] new int SetItem(ref Guid guidKey, IntPtr Value);
      [PreserveSig] new int DeleteItem(ref Guid guidKey);
      [PreserveSig] new int DeleteAllItems();
      [PreserveSig] new int SetUINT32(ref Guid guidKey, uint unValue);
      [PreserveSig] new int SetUINT64(ref Guid guidKey, ulong unValue);
      [PreserveSig] new int SetDouble(ref Guid guidKey, double fValue);
      [PreserveSig] new int SetGUID(ref Guid guidKey, ref Guid guidValue);
    }

    [ComImport, Guid("045fa593-8799-42b8-bc8d-8968c6453507"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMFMediaBuffer {
      [PreserveSig] int Lock(out IntPtr ppbBuffer, out uint pcbMaxLength, out uint pcbCurrentLength);
      [PreserveSig] int Unlock();
      [PreserveSig] int GetCurrentLength(out uint pcbCurrentLength);
      [PreserveSig] int SetCurrentLength(uint cbCurrentLength);
      [PreserveSig] int GetMaxLength(out uint pcbMaxLength);
    }

    [ComImport, Guid("c40a00f2-b93a-4d80-ae8c-5a1c634f58e4"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMFSample {
      // Inherits IMFAttributes (30 methods after IUnknown)
      [PreserveSig] int _a1(); [PreserveSig] int _a2(); [PreserveSig] int _a3(); [PreserveSig] int _a4(); [PreserveSig] int _a5();
      [PreserveSig] int _a6(); [PreserveSig] int _a7(); [PreserveSig] int _a8(); [PreserveSig] int _a9(); [PreserveSig] int _a10();
      [PreserveSig] int _a11(); [PreserveSig] int _a12(); [PreserveSig] int _a13(); [PreserveSig] int _a14(); [PreserveSig] int _a15();
      [PreserveSig] int _a16(); [PreserveSig] int _a17(); [PreserveSig] int _a18(); [PreserveSig] int _a19(); [PreserveSig] int _a20();
      [PreserveSig] int _a21(); [PreserveSig] int _a22(); [PreserveSig] int _a23(); [PreserveSig] int _a24(); [PreserveSig] int _a25();
      [PreserveSig] int _a26(); [PreserveSig] int _a27(); [PreserveSig] int _a28(); [PreserveSig] int _a29(); [PreserveSig] int _a30();
      [PreserveSig] int GetSampleFlags(out uint pdwSampleFlags);
      [PreserveSig] int SetSampleFlags(uint dwSampleFlags);
      [PreserveSig] int GetSampleTime(out long phnsSampleTime);
      [PreserveSig] int SetSampleTime(long hnsSampleTime);
      [PreserveSig] int GetSampleDuration(out long phnsSampleDuration);
      [PreserveSig] int SetSampleDuration(long hnsSampleDuration);
      [PreserveSig] int GetBufferCount(out uint pdwBufferCount);
      [PreserveSig] int GetBufferByIndex(uint dwIndex, out IMFMediaBuffer ppBuffer);
      [PreserveSig] int ConvertToContiguousBuffer(out IMFMediaBuffer ppBuffer);
    }

    [ComImport, Guid("70ae66f2-c809-4e4f-8915-bdcb406b7993"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMFSourceReader {
      [PreserveSig] int GetStreamSelection(uint dwStreamIndex, out bool pfSelected);
      [PreserveSig] int SetStreamSelection(uint dwStreamIndex, [MarshalAs(UnmanagedType.Bool)] bool fSelected);
      [PreserveSig] int GetNativeMediaType(uint dwStreamIndex, uint dwMediaTypeIndex, out IMFMediaType ppMediaType);
      [PreserveSig] int GetCurrentMediaType(uint dwStreamIndex, out IMFMediaType ppMediaType);
      [PreserveSig] int SetCurrentMediaType(uint dwStreamIndex, IntPtr pdwReserved, IMFMediaType pMediaType);
      [PreserveSig] int SetCurrentPosition(ref Guid guidTimeFormat, IntPtr varPosition);
      [PreserveSig] int ReadSample(uint dwStreamIndex, uint dwControlFlags, out uint pdwActualStreamIndex, out uint pdwStreamFlags, out long pllTimestamp, out IMFSample ppSample);
    }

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

    private sealed class CachedDecodedAudio {
      public byte[] WavBytes;
      public uint SampleRate;
      public uint Channels;
      public int PcmBytes;
    }

    private static readonly object SoundLock = new object();
    private static readonly object DecodedWavCacheLock = new object();
    private static readonly Dictionary<string, CachedDecodedAudio> DecodedWavCache =
      new Dictionary<string, CachedDecodedAudio>(StringComparer.OrdinalIgnoreCase);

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
      string aumid = GetString(msg, "aumid", DEFAULT_AUMID);
      var state = InspectAudioState(aumid);
      state["event"] = "audio_check";
      state["id"] = id;
      state["ok"] = true;
      Emit(state);
    }

    private static void HandleFixAudio(Dictionary<string, object> msg) {
      string id = GetString(msg, "id", "");
      string aumid = GetString(msg, "aumid", DEFAULT_AUMID);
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

    private static byte[] BuildPcmWavBytes(byte[] pcmData, uint sampleRate, uint channels, uint bitsPerSample) {
      int dataBytes = pcmData != null ? pcmData.Length : 0;
      uint blockAlign = channels * (bitsPerSample / 8);
      uint byteRate = sampleRate * blockAlign;
      byte[] wav = new byte[44 + dataBytes];

      Encoding.ASCII.GetBytes("RIFF").CopyTo(wav, 0);
      BitConverter.GetBytes(36 + dataBytes).CopyTo(wav, 4);
      Encoding.ASCII.GetBytes("WAVEfmt ").CopyTo(wav, 8);
      BitConverter.GetBytes(16).CopyTo(wav, 16);
      BitConverter.GetBytes((short)1).CopyTo(wav, 20);
      BitConverter.GetBytes((short)channels).CopyTo(wav, 22);
      BitConverter.GetBytes((int)sampleRate).CopyTo(wav, 24);
      BitConverter.GetBytes((int)byteRate).CopyTo(wav, 28);
      BitConverter.GetBytes((short)blockAlign).CopyTo(wav, 32);
      BitConverter.GetBytes((short)bitsPerSample).CopyTo(wav, 34);
      Encoding.ASCII.GetBytes("data").CopyTo(wav, 36);
      BitConverter.GetBytes(dataBytes).CopyTo(wav, 40);
      if (dataBytes > 0) {
        Buffer.BlockCopy(pcmData, 0, wav, 44, dataBytes);
      }
      return wav;
    }

    private static byte[] DecodeAudioFileToWavBytes(
      string filePath,
      out uint sampleRate,
      out uint channels,
      out int pcmBytes,
      out string error) {
      sampleRate = 0;
      channels = 0;
      pcmBytes = 0;
      error = "";

      int startupHr = -1;
      IMFSourceReader reader = null;
      IMFMediaType partial = null;
      IMFMediaType actual = null;
      try {
        startupHr = MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET);
        if (startupHr < 0) {
          error = "mf_startup_0x" + startupHr.ToString("X8");
          return null;
        }

        int hr = MFCreateSourceReaderFromURL(filePath, IntPtr.Zero, out reader);
        if (hr < 0 || reader == null) {
          error = "mf_open_0x" + hr.ToString("X8");
          return null;
        }

        hr = MFCreateMediaType(out partial);
        if (hr < 0 || partial == null) {
          error = "mf_type_0x" + hr.ToString("X8");
          return null;
        }

        Guid kMajor = MF_MT_MAJOR_TYPE;
        Guid vAudio = MFMediaType_Audio;
        Guid kSub = MF_MT_SUBTYPE;
        Guid vPcm = MFAudioFormat_PCM;
        Guid kBits = MF_MT_AUDIO_BITS_PER_SAMPLE;
        partial.SetGUID(ref kMajor, ref vAudio);
        partial.SetGUID(ref kSub, ref vPcm);
        partial.SetUINT32(ref kBits, 16);

        hr = reader.SetCurrentMediaType(MF_SOURCE_READER_FIRST_AUDIO_STREAM, IntPtr.Zero, partial);
        if (hr < 0) {
          error = "mf_set_pcm_0x" + hr.ToString("X8");
          return null;
        }

        hr = reader.GetCurrentMediaType(MF_SOURCE_READER_FIRST_AUDIO_STREAM, out actual);
        if (hr < 0 || actual == null) {
          error = "mf_get_type_0x" + hr.ToString("X8");
          return null;
        }

        Guid kCh = MF_MT_AUDIO_NUM_CHANNELS;
        Guid kSr = MF_MT_AUDIO_SAMPLES_PER_SECOND;
        uint bits = 0;
        actual.GetUINT32(ref kCh, out channels);
        actual.GetUINT32(ref kSr, out sampleRate);
        actual.GetUINT32(ref kBits, out bits);
        if (channels == 0 || sampleRate == 0 || bits == 0) {
          error = "mf_invalid_pcm_format";
          return null;
        }

        using (var pcmStream = new MemoryStream()) {
          while (true) {
            uint actualIdx;
            uint flags;
            long ts;
            IMFSample sample;
            hr = reader.ReadSample(MF_SOURCE_READER_FIRST_AUDIO_STREAM, 0, out actualIdx, out flags, out ts, out sample);
            if (hr < 0) {
              error = "mf_read_0x" + hr.ToString("X8");
              return null;
            }
            if ((flags & MF_SOURCE_READERF_ENDOFSTREAM) != 0) {
              if (sample != null) Marshal.ReleaseComObject(sample);
              break;
            }
            if (sample != null) {
              try {
                IMFMediaBuffer mbuf;
                if (sample.ConvertToContiguousBuffer(out mbuf) >= 0 && mbuf != null) {
                  try {
                    IntPtr ptr;
                    uint maxLen;
                    uint curLen;
                    if (mbuf.Lock(out ptr, out maxLen, out curLen) >= 0) {
                      try {
                        if (curLen > 0) {
                          if (pcmStream.Length + curLen > MAX_DECODED_PCM_BYTES) {
                            error = "mf_pcm_too_large";
                            return null;
                          }
                          byte[] chunk = new byte[curLen];
                          Marshal.Copy(ptr, chunk, 0, (int)curLen);
                          pcmStream.Write(chunk, 0, (int)curLen);
                        }
                      } finally {
                        mbuf.Unlock();
                      }
                    }
                  } finally {
                    Marshal.ReleaseComObject(mbuf);
                  }
                }
              } finally {
                Marshal.ReleaseComObject(sample);
              }
            }
          }

          if (pcmStream.Length == 0) {
            error = "mf_empty_pcm";
            return null;
          }
          byte[] pcm = pcmStream.ToArray();
          pcmBytes = pcm.Length;
          return BuildPcmWavBytes(pcm, sampleRate, channels, bits);
        }
      } catch (Exception ex) {
        error = "mf_exception_" + ex.GetType().Name;
        return null;
      } finally {
        if (actual != null && Marshal.IsComObject(actual)) Marshal.ReleaseComObject(actual);
        if (partial != null && Marshal.IsComObject(partial)) Marshal.ReleaseComObject(partial);
        if (reader != null && Marshal.IsComObject(reader)) Marshal.ReleaseComObject(reader);
        if (startupHr >= 0) {
          try { MFShutdown(); } catch { }
        }
      }
    }

    private static bool GetOrDecodeWavBytes(string filePath, out CachedDecodedAudio cached, out string error) {
      cached = null;
      error = "";
      try {
        var info = new FileInfo(filePath);
        if (!info.Exists || info.Length <= 0) {
          error = "cache_missing";
          return false;
        }
        string cacheKey = filePath + "|" + info.LastWriteTimeUtc.Ticks.ToString() + "|" + info.Length.ToString();
        lock (DecodedWavCacheLock) {
          if (DecodedWavCache.TryGetValue(cacheKey, out cached) && cached != null && cached.WavBytes != null) {
            return true;
          }
        }

        uint sampleRate;
        uint channels;
        int pcmBytes;
        byte[] wavBytes = DecodeAudioFileToWavBytes(filePath, out sampleRate, out channels, out pcmBytes, out error);
        if (wavBytes == null || wavBytes.Length == 0) {
          return false;
        }

        cached = new CachedDecodedAudio {
          WavBytes = wavBytes,
          SampleRate = sampleRate,
          Channels = channels,
          PcmBytes = pcmBytes
        };
        lock (DecodedWavCacheLock) {
          if (DecodedWavCache.Count >= MAX_DECODED_WAV_CACHE_ENTRIES) {
            DecodedWavCache.Clear();
          }
          DecodedWavCache[cacheKey] = cached;
        }
        return true;
      } catch (Exception ex) {
        error = "decode_exception_" + ex.GetType().Name;
        return false;
      }
    }

    private static void HandlePlaySound(Dictionary<string, object> msg) {
      string id = GetString(msg, "id", "");
      string filePath = GetString(msg, "filePath", "");
      string category = GetString(msg, "category", "reply_finished");
      bool dryRun = GetBool(msg, "dryRun", false);

      byte[] wavToPlay = null;
      string mode = "synth_wav";
      string fallbackReason = "";
      uint decodedSampleRate = 0;
      uint decodedChannels = 0;
      int decodedPcmBytes = 0;

      if (!string.IsNullOrEmpty(filePath) && File.Exists(filePath)) {
        if (filePath.EndsWith(".wav", StringComparison.OrdinalIgnoreCase)) {
          try {
            wavToPlay = File.ReadAllBytes(filePath);
            mode = "cached_wav";
          } catch {
            wavToPlay = null;
            fallbackReason = "wav_read_failed";
          }
        } else {
          CachedDecodedAudio decoded;
          string decodeError;
          if (GetOrDecodeWavBytes(filePath, out decoded, out decodeError)) {
            wavToPlay = decoded.WavBytes;
            mode = "cached_mp3";
            decodedSampleRate = decoded.SampleRate;
            decodedChannels = decoded.Channels;
            decodedPcmBytes = decoded.PcmBytes;
          } else {
            fallbackReason = string.IsNullOrEmpty(decodeError) ? "mp3_decode_failed" : decodeError;
          }
        }
      } else {
        fallbackReason = "cache_missing";
      }

      if (wavToPlay == null || wavToPlay.Length == 0) {
        wavToPlay = GenerateFallbackChimeWav(category);
        mode = "synth_wav";
        if (string.IsNullOrEmpty(fallbackReason)) {
          fallbackReason = "empty_audio_buffer";
        }
      }

      if (!dryRun) {
        byte[] playBytes = wavToPlay;
        var thread = new Thread(() => {
          lock (SoundLock) {
            try {
              using (var ms = new MemoryStream(playBytes))
              using (var sp = new SoundPlayer(ms)) {
                sp.PlaySync();
              }
            } catch { }
          }
        });
        thread.IsBackground = true;
        thread.Start();
      }

      var res = new Dictionary<string, object>();
      res["event"] = "sound_played";
      res["id"] = id;
      res["ok"] = true;
      res["mode"] = mode;
      if (!string.IsNullOrEmpty(fallbackReason)) {
        res["fallbackReason"] = fallbackReason;
      }
      if (mode == "cached_mp3") {
        res["sampleRate"] = (int)decodedSampleRate;
        res["channels"] = (int)decodedChannels;
        res["pcmBytes"] = decodedPcmBytes;
      }
      Emit(res);
    }

    private static readonly object ActivatedDedupeLock = new object();
    private static string LastActivatedSig = "";
    private static long LastActivatedTicks = 0;
    private static readonly ManualResetEvent ComActivatedEvent = new ManualResetEvent(false);

    private static void EmitActivatedOnce(string tag, string arguments, Dictionary<string, string> userInput, string source) {
      string replyVal = "";
      if (userInput != null) {
        userInput.TryGetValue("reply", out replyVal);
      }
      string sig = (arguments ?? "") + "|" + (replyVal ?? "");
      long nowTicks = DateTime.UtcNow.Ticks;
      lock (ActivatedDedupeLock) {
        if (!string.IsNullOrEmpty(sig) &&
            sig == LastActivatedSig &&
            (nowTicks - LastActivatedTicks) < TimeSpan.FromMilliseconds(500).Ticks) {
          return;
        }
        LastActivatedSig = sig;
        LastActivatedTicks = nowTicks;
      }

      if (string.IsNullOrEmpty(arguments) || arguments.IndexOf("action=focus", StringComparison.OrdinalIgnoreCase) >= 0) {
        FocusAntigravityWindow();
      }
      var ev = new Dictionary<string, object>();
      ev["event"] = "activated";
      ev["tag"] = tag ?? "";
      ev["arguments"] = arguments ?? "";
      ev["userInput"] = userInput ?? new Dictionary<string, string>();
      ev["source"] = source;
      Emit(ev);
      ComActivatedEvent.Set();
    }

    [ComVisible(true)]
    [Guid("6F9B1C2E-4D8A-4E73-9C51-7A2F4B8E9D10")]
    private sealed class ToastComActivator : INotificationActivationCallback {
      public int Activate(string appUserModelId, string invokedArgs, IntPtr data, uint dataCount) {
        try {
          var userInput = new Dictionary<string, string>();
          if (data != IntPtr.Zero && dataCount > 0 && dataCount < 64) {
            int structSize = Marshal.SizeOf(typeof(NOTIFICATION_USER_INPUT_DATA));
            for (uint i = 0; i < dataCount; i++) {
              IntPtr itemPtr = new IntPtr(data.ToInt64() + ((long)i * structSize));
              var item = (NOTIFICATION_USER_INPUT_DATA)Marshal.PtrToStructure(itemPtr, typeof(NOTIFICATION_USER_INPUT_DATA));
              string k = item.Key != IntPtr.Zero ? Marshal.PtrToStringUni(item.Key) : null;
              string v = item.Value != IntPtr.Zero ? Marshal.PtrToStringUni(item.Value) : "";
              if (!string.IsNullOrEmpty(k)) {
                userInput[k] = v ?? "";
              }
            }
          }
          EmitActivatedOnce("", invokedArgs ?? "", userInput, "com_activator");
        } catch (Exception ex) {
          var errEv = new Dictionary<string, object>();
          errEv["event"] = "activated_error";
          errEv["tag"] = "";
          errEv["error"] = ex.Message;
          Emit(errEv);
        }
        return 0;
      }
    }

    private sealed class ToastActivatorFactory : IClassFactory {
      private static readonly Guid IID_IUnknown = new Guid("00000000-0000-0000-C000-000000000046");
      private static readonly Guid IID_INotificationActivationCallback = new Guid("53E31837-6600-4A81-9395-75CFFE746F94");

      public int CreateInstance(object pUnkOuter, ref Guid riid, out IntPtr ppvObject) {
        ppvObject = IntPtr.Zero;
        if (pUnkOuter != null) {
          return unchecked((int)0x80040110);
        }
        var activator = new ToastComActivator();
        if (riid == IID_INotificationActivationCallback) {
          ppvObject = Marshal.GetComInterfaceForObject(activator, typeof(INotificationActivationCallback));
          return 0;
        }
        if (riid == IID_IUnknown) {
          ppvObject = Marshal.GetIUnknownForObject(activator);
          return 0;
        }
        return unchecked((int)0x80004002);
      }

      public int LockServer(bool fLock) {
        return 0;
      }
    }

    private static void EnsureToastActivatorRegistered(string exePath) {
      if (string.IsNullOrEmpty(exePath)) return;
      try {
        string clsidBraced = "{" + ACTIVATOR_CLSID + "}";
        using (var k = Registry.CurrentUser.CreateSubKey(@"Software\Classes\CLSID\" + clsidBraced + @"\LocalServer32")) {
          if (k != null) {
            k.SetValue("", "\"" + exePath + "\" -ToastActivated", RegistryValueKind.String);
          }
        }
        using (var k = Registry.CurrentUser.CreateSubKey(@"Software\Classes\AppUserModelId\" + DEFAULT_AUMID)) {
          if (k != null) {
            k.SetValue("DisplayName", APP_DISPLAY_NAME, RegistryValueKind.String);
            k.SetValue("ShowInSettings", 1, RegistryValueKind.DWord);
            k.SetValue("CustomActivator", clsidBraced, RegistryValueKind.String);
          }
        }
        string notifPath = @"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\" + DEFAULT_AUMID;
        WriteRegDword(Registry.CurrentUser, notifPath, "Enabled", 1);
        WriteRegDword(Registry.CurrentUser, notifPath, "SoundEnabled", 1);

        string programsDir = Path.Combine(
          Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
          @"Microsoft\Windows\Start Menu\Programs");
        Directory.CreateDirectory(programsDir);
        string shortcutPath = Path.Combine(programsDir, APP_DISPLAY_NAME + ".lnk");

        object shellLinkObj = null;
        try {
          shellLinkObj = new ShellLinkCom();
          var link = (IShellLinkW)shellLinkObj;
          link.SetPath(exePath);
          link.SetArguments("-ToastActivated");
          link.SetWorkingDirectory(Path.GetDirectoryName(exePath) ?? "");

          var propStore = (IPropertyStore)shellLinkObj;
          Guid appUserModelFmtId = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");

          var pkeyAumid = new PROPERTYKEY { fmtid = appUserModelFmtId, pid = 5 };
          var pvAumid = new PROPVARIANT { vt = 31, val1 = Marshal.StringToCoTaskMemUni(DEFAULT_AUMID) };
          try {
            propStore.SetValue(ref pkeyAumid, ref pvAumid);
          } finally {
            PropVariantClear(ref pvAumid);
          }

          var pkeyClsid = new PROPERTYKEY { fmtid = appUserModelFmtId, pid = 26 };
          IntPtr clsidBuf = Marshal.AllocCoTaskMem(16);
          Marshal.Copy(new Guid(ACTIVATOR_CLSID).ToByteArray(), 0, clsidBuf, 16);
          var pvClsid = new PROPVARIANT { vt = 72, val1 = clsidBuf };
          try {
            propStore.SetValue(ref pkeyClsid, ref pvClsid);
          } finally {
            PropVariantClear(ref pvClsid);
          }

          propStore.Commit();
          var persistFile = (IPersistFile)shellLinkObj;
          persistFile.Save(shortcutPath, true);
        } finally {
          if (shellLinkObj != null && Marshal.IsComObject(shellLinkObj)) {
            Marshal.ReleaseComObject(shellLinkObj);
          }
        }
      } catch {
        // Best-effort registration; fallback AUMID remains available if restricted
      }
    }

    private static void HandleShow(Dictionary<string, object> msg) {
      string id = GetString(msg, "id", "");
      string tag = GetString(msg, "tag", "");
      string group = GetString(msg, "group", "agy-notify");
      string aumid = GetString(msg, "aumid", DEFAULT_AUMID);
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
          try {
            ToastNotification removed;
            ActiveToasts.TryRemove(capturedTag, out removed);
            string arguments = "";
            var userInput = new Dictionary<string, string>();
            var args = obj as ToastActivatedEventArgs;
            if (args != null) {
              arguments = args.Arguments ?? "";
              try {
                if (args.UserInput != null) {
                  foreach (KeyValuePair<string, object> kv in args.UserInput) {
                    userInput[kv.Key] = kv.Value != null ? kv.Value.ToString() : "";
                  }
                }
              } catch { }
            }
            EmitActivatedOnce(capturedTag, arguments, userInput, "winrt_event");
          } catch (Exception ex) {
            var errEv = new Dictionary<string, object>();
            errEv["event"] = "activated_error";
            errEv["tag"] = capturedTag;
            errEv["error"] = ex.Message;
            Emit(errEv);
          }
        };

        toast.Dismissed += (sender, args) => {
          if (args == null || args.Reason != ToastDismissalReason.TimedOut) {
            ToastNotification removed;
            ActiveToasts.TryRemove(capturedTag, out removed);
          }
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

        if (ActiveToasts.Count > 50) {
          foreach (string oldKey in ActiveToasts.Keys) {
            if (ActiveToasts.Count <= 40) break;
            ToastNotification pruned;
            ActiveToasts.TryRemove(oldKey, out pruned);
          }
        }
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
      string aumid = GetString(msg, "aumid", DEFAULT_AUMID);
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

      CoInitializeEx(IntPtr.Zero, 0);
      string exePath = "";
      try {
        exePath = Process.GetCurrentProcess().MainModule.FileName;
      } catch { }
      EnsureToastActivatorRegistered(exePath);

      uint regCookie = 0;
      Guid clsid = new Guid(ACTIVATOR_CLSID);
      var factory = new ToastActivatorFactory();
      int regHr = CoRegisterClassObject(ref clsid, factory, 4 /* CLSCTX_LOCAL_SERVER */, 1 /* REGCLS_MULTIPLEUSE */, out regCookie);

      bool isToastActivatedLaunch = false;
      if (args != null) {
        for (int i = 0; i < args.Length; i++) {
          if (string.Equals(args[i], "-ToastActivated", StringComparison.OrdinalIgnoreCase)) {
            isToastActivatedLaunch = true;
            break;
          }
        }
      }

      try {
        if (isToastActivatedLaunch) {
          ComActivatedEvent.WaitOne(2500);
          return 0;
        }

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
      } finally {
        if (regHr == 0 && regCookie != 0) {
          CoRevokeClassObject(regCookie);
        }
      }
      return 0;
    }
  }
}
