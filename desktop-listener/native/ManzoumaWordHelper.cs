using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace ManzoumaWordHelper
{
    static class Win32
    {
        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOACTIVATE = 0x0010;

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    }

    static class CrashLogger
    {
        static readonly object _logLock = new object();

        public static void Log(string context, Exception ex, string rawDetails = null)
        {
            string entry = string.Format(
                "[{0:O}] [v{1}] {2}: {3}\r\n",
                DateTime.Now,
                BuildInfo.Version,
                context ?? "Unknown",
                ex != null ? ex.ToString() : (rawDetails ?? "(no details)")
            );
            lock (_logLock)
            {
                try
                {
                    Directory.CreateDirectory(@"C:\Manzouma");
                    File.AppendAllText(@"C:\Manzouma\helper-error.log", entry, Encoding.UTF8);
                }
                catch
                {
                    try
                    {
                        string fallbackDir = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                            "ManzoumaWordHelper",
                            "logs"
                        );
                        Directory.CreateDirectory(fallbackDir);
                        File.AppendAllText(Path.Combine(fallbackDir, "helper-error.log"), entry, Encoding.UTF8);
                    }
                    catch { }
                }
            }
        }
    }

    [ComImport]
    [Guid("000209FE-0000-0000-C000-000000000046")]
    [InterfaceType(ComInterfaceType.InterfaceIsIDispatch)]
    public interface IWordApplicationEvents4
    {
        [DispId(8)]
        void DocumentBeforePrint([In, MarshalAs(UnmanagedType.IDispatch)] object Doc, [In, Out] ref bool Cancel);
    }

    [ComVisible(true)]
    [ClassInterface(ClassInterfaceType.None)]
    public class WordEventSink : IWordApplicationEvents4
    {
        readonly Action<object> _onBeforePrint;
        public WordEventSink(Action<object> onBeforePrint) { _onBeforePrint = onBeforePrint; }
        public void DocumentBeforePrint(object Doc, ref bool Cancel)
        {
            if (_onBeforePrint != null) _onBeforePrint(Doc);
        }
    }

    public class SnippetItem
    {
        public int id { get; set; }
        public string code { get; set; }
        public string title { get; set; }
        public string modality { get; set; }
        public string text { get; set; }
        public bool custom { get; set; }
    }

    public class PriorItem
    {
        public string title { get; set; }
        public string modality { get; set; }
        public string date { get; set; }
        public string summary { get; set; }
    }

    public class RecordNoteItem
    {
        public string noteType { get; set; }
        public string body { get; set; }
        public string author { get; set; }
        public string createdAt { get; set; }
    }

    public class LaunchConfig
    {
        public string RawLaunchUrl;
        public string CaseId { get; set; }
        public string ServerOrigin { get; set; }
        public string Token { get; set; }
        public string TemplateId { get; set; }
        public bool ForceTemplate { get; set; }
        public string Signature { get; set; }
    }

    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            try { Win32.SetProcessDPIAware(); } catch { }
            try
            {
                // Enable TLS 1.2 alongside TLS 1.0/1.1 on Windows 7 SP1 (.NET 4.x) while preserving OS defaults
                ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072 | (SecurityProtocolType)768 | SecurityProtocolType.Tls;
            }
            catch { }

            SetBrowserFeatureEmulation();

            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (sender, e) =>
            {
                CrashLogger.Log("Application.ThreadException", e != null ? e.Exception : null);
            };
            AppDomain.CurrentDomain.UnhandledException += (sender, e) =>
            {
                CrashLogger.Log(
                    "AppDomain.UnhandledException",
                    e != null ? (e.ExceptionObject as Exception) : null,
                    e != null ? Convert.ToString(e.ExceptionObject) : null
                );
            };

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            if (args.Length > 0 && args[0] == "--self-test")
            {
                Console.WriteLine("{\"ok\":true,\"runtime\":\"net4-webbrowser\",\"win7Compatible\":true}");
                return 0;
            }

            string rawUrl = args.Length > 0 ? args[0] : "";
            LaunchConfig cfg;
            try
            {
                cfg = ParseProtocolUrl(rawUrl);
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.Message, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return 1;
            }

            bool createdNew;
            using (var mutex = new Mutex(true, "Local\\ManzoumaWordHelperSingleSession", out createdNew))
            {
                if (!createdNew)
                {
                    MessageBox.Show(
                        "توجد جلسة Word أخرى مفتوحة حالياً. احفظ وأغلق التقرير المفتوح أولاً قبل فتح حالة جديدة.",
                        "MedCore / Manzouma",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information
                    );
                    return 1;
                }

                try
                {
                    using (var form = new CompanionForm(cfg))
                    {
                        Application.Run(form);
                    }
                    return 0;
                }
                catch (Exception ex)
                {
                    MessageBox.Show(
                        "تعذر بدء المساعد الذكي للوورد:\n" + ex.Message,
                        "MedCore / Manzouma",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return 1;
                }
            }
        }

        static void SetBrowserFeatureEmulation()
        {
            try
            {
                string exeName = Path.GetFileName(Application.ExecutablePath);
                if (string.IsNullOrEmpty(exeName)) return;
                const string regPath = @"Software\Microsoft\Internet Explorer\Main\FeatureControl\FEATURE_BROWSER_EMULATION";
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(regPath))
                {
                    if (key != null)
                    {
                        // 11001 = IE11 Edge mode (gracefully falls back to highest installed IE on Win7 SP1)
                        key.SetValue(exeName, 11001, RegistryValueKind.DWord);
                    }
                }
            }
            catch { }
        }

        public static LaunchConfig ParseProtocolUrl(string rawUrl)
        {
            if (string.IsNullOrWhiteSpace(rawUrl))
                throw new ArgumentException("لم يتم تمرير رابط الحالة (manzouma://open?...).");

            Uri uri;
            if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out uri) ||
                !string.Equals(uri.Scheme, "manzouma", StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("رابط غير صالح؛ يجب أن يبدأ بـ manzouma://");
            }

            var qs = ParseQueryString(uri.Query);
            string caseId = qs.ContainsKey("caseId") ? qs["caseId"] : (qs.ContainsKey("studyId") ? qs["studyId"] : "");
            string server = qs.ContainsKey("server") ? qs["server"] : "";
            string token = qs.ContainsKey("token") ? qs["token"] : "";
            string templateId = qs.ContainsKey("templateId") ? qs["templateId"] : "";
            string signature = qs.ContainsKey("signature") ? qs["signature"] : "";
            bool forceTpl = qs.ContainsKey("forceTemplate") && (qs["forceTemplate"] == "1" || qs["forceTemplate"].Equals("true", StringComparison.OrdinalIgnoreCase));

            int parsedId;
            if (!int.TryParse(caseId, out parsedId) || parsedId <= 0)
                throw new ArgumentException("رقم الحالة (caseId) غير صالح.");

            Uri srvUri;
            if (!Uri.TryCreate(server, UriKind.Absolute, out srvUri) ||
                (srvUri.Scheme != "http" && srvUri.Scheme != "https"))
                throw new ArgumentException("عنوان السيرفر (server) غير صالح.");

            if (string.IsNullOrWhiteSpace(token))
                throw new ArgumentException("رمز الجلسة (token) مفقود.");

            return new LaunchConfig
            {
                RawLaunchUrl = rawUrl.Trim(),
                CaseId = parsedId.ToString(),
                ServerOrigin = srvUri.GetLeftPart(UriPartial.Authority).TrimEnd('/'),
                Token = token.Trim(),
                TemplateId = templateId,
                ForceTemplate = forceTpl,
                Signature = signature
            };
        }

        static Dictionary<string, string> ParseQueryString(string query)
        {
            var dict = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrEmpty(query)) return dict;
            string q = query.TrimStart('?');
            foreach (string part in q.Split('&'))
            {
                if (string.IsNullOrEmpty(part)) continue;
                int idx = part.IndexOf('=');
                if (idx < 0) dict[Uri.UnescapeDataString(part)] = "";
                else dict[Uri.UnescapeDataString(part.Substring(0, idx))] = Uri.UnescapeDataString(part.Substring(idx + 1).Replace('+', ' '));
            }
            return dict;
        }
    }

    [ComVisible(true)]
    public class ScriptBridge
    {
        readonly CompanionForm _owner;
        public ScriptBridge(CompanionForm owner) { _owner = owner; }

        void SafeCall(string name, Action action)
        {
            try { action(); }
            catch (Exception ex) { CrashLogger.Log("ScriptBridge." + name, ex); }
        }

        public string GetInitialStateJson()
        {
            try { return _owner.BuildStateJson(); }
            catch (Exception ex) { CrashLogger.Log("ScriptBridge.GetInitialStateJson", ex); return "{}"; }
        }
        public void SyncReport(string status) { SafeCall("SyncReport", () => _owner.SyncReportFromButton(status, false)); }
        public void FinalizeReport() { SafeCall("FinalizeReport", () => _owner.FinalizeReport()); }
        public void PrintFinalReport() { SafeCall("PrintFinalReport", () => _owner.PrintFinalReport()); }
        public void RunClinicalGuard() { SafeCall("RunClinicalGuard", () => _owner.RunClinicalGuard()); }
        public void OpenPacs() { SafeCall("OpenPacs", () => _owner.OpenPacsUrl()); }
        public void RunSpecialtyAction() { SafeCall("RunSpecialtyAction", () => _owner.RunSpecialtyInsertAction()); }
        public void RefreshContext() { SafeCall("RefreshContext", () => _owner.LoadContextAsync()); }
        public void SetSignature(string sig) { SafeCall("SetSignature", () => _owner.SetSignatureText(sig)); }
        public void ToggleTopMost() { SafeCall("ToggleTopMost", () => _owner.ToggleTopMostMode()); }
        public void InsertTemplate(string scope, int index) { SafeCall("InsertTemplate", () => _owner.InsertTemplateByIndex(scope, index)); }
        public void SaveSelectionAsTemplate(string title, string scope) { SafeCall("SaveSelectionAsTemplate", () => _owner.SaveWordSelectionAsTemplate(title, scope)); }
        public void InsertSnippetByIndex(int index) { SafeCall("InsertSnippetByIndex", () => _owner.InsertSnippetByIndex(index)); }
        public void InsertQuickSnippetCode(string code) { SafeCall("InsertQuickSnippetCode", () => _owner.InsertQuickSnippetCode(code)); }
        public void ExpandSnippetsInWord() { SafeCall("ExpandSnippetsInWord", () => _owner.ExpandSnippetsInWord()); }
        public void AddCustomSnippet(string code, string title, string text) { SafeCall("AddCustomSnippet", () => _owner.AddCustomSnippet(code, title, text)); }
        public void UpdateSnippet(int index, string code, string title, string text) { SafeCall("UpdateSnippet", () => _owner.UpdateSnippet(index, code, title, text)); }
        public void DeleteSnippet(int index) { SafeCall("DeleteSnippet", () => _owner.DeleteSnippet(index)); }
        public void InsertPriorByIndex(int index) { SafeCall("InsertPriorByIndex", () => _owner.InsertPriorByIndex(index)); }
        public void InsertRecordNoteByIndex(int index) { SafeCall("InsertRecordNoteByIndex", () => _owner.InsertRecordNoteByIndex(index)); }
        public void SavePatientNote(string body) { SafeCall("SavePatientNote", () => _owner.SavePatientRecordNote(body)); }
        public void LogError(string message) { CrashLogger.Log("WebUI", null, message ?? "(empty js error)"); }
    }

    public class CompanionForm : Form
    {
        readonly LaunchConfig _cfg;
        readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
        readonly string _appDataDir;
        readonly string _sessionDir;
        readonly string _docxPath;
        readonly string _recoveryDir;
        readonly string _recoveryPath;
        readonly string _customSnippetsPath;

        dynamic _wordApp;
        dynamic _wordDoc;
        IConnectionPoint _wordConnPoint;
        int _wordEventsCookie;
        WordEventSink _wordEventSink;
        FileSystemWatcher _watcher;
        System.Windows.Forms.Timer _debounceTimer;
        System.Windows.Forms.Timer _wordPollTimer;
        System.Windows.Forms.Timer _recoveryTimer;
        System.Windows.Forms.Timer _topMostTimer;
        bool _wordEverConfirmedOpen = false;
        readonly object _syncLock = new object();
        string _lastSyncedHash = "";
        volatile bool _finalized = false;
        volatile bool _closing = false;

        // Embedded WebBrowser UI
        WebBrowser _web;
        volatile bool _webReady = false;

        // Reactive View State
        string _effectiveMode = "radiology";
        bool _pacsEnabled = false;
        string _pacsUrl = "";
        string _uiTitle = "المساعد الطبي الذكي";
        string _priorLabel = "السابقة";
        string _approveBtn = "اعتماد ✓";
        string _examLabel = "الفحص";
        string _specialtyActionLabel = "";
        string _patientName = "جاري تحميل بيانات الحالة...";
        string _metaText = "—";
        string _stageStatus = "draft";
        string _signatureText = "";
        bool _syncOk = true;
        string _syncText = "جاري التحميل...";
        string _statusBannerText = "";
        string _statusBannerType = "info";
        string _priorsError = "";
        string _recordError = "";
        string _physioBannerText = "";
        bool _physioBannerUrgent = false;
        string _patientRecordHeader = "";

        List<Dictionary<string, object>> _personalTemplates = new List<Dictionary<string, object>>();
        List<Dictionary<string, object>> _centerTemplates = new List<Dictionary<string, object>>();
        List<SnippetItem> _snippets = new List<SnippetItem>();
        List<SnippetItem> _modeDefaultSnippets = new List<SnippetItem>();
        List<PriorItem> _priors = new List<PriorItem>();
        List<RecordNoteItem> _recordNotes = new List<RecordNoteItem>();

        public CompanionForm(LaunchConfig cfg)
        {
            _cfg = cfg;
            _signatureText = cfg.Signature ?? "";
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            _appDataDir = Path.Combine(localApp, "ManzoumaWordHelper");
            string nonce = Guid.NewGuid().ToString("N").Substring(0, 10);
            _sessionDir = Path.Combine(_appDataDir, "sessions", "case_" + cfg.CaseId + "_" + nonce);
            Directory.CreateDirectory(_sessionDir);
            _docxPath = Path.Combine(_sessionDir, "Report_Case_" + cfg.CaseId + ".docx");
            _recoveryDir = Path.Combine(localApp, "Manzouma", "Recovery");
            Directory.CreateDirectory(_recoveryDir);
            _recoveryPath = Path.Combine(_recoveryDir, "study_" + cfg.CaseId + ".docx");
            _customSnippetsPath = Path.Combine(_appDataDir, "custom-snippets.json");

            InitializeUi();
            Load += OnFormLoad;
            FormClosing += OnFormClosing;
        }

        static bool IsRunningAsAdministrator()
        {
            try
            {
                using (var identity = WindowsIdentity.GetCurrent())
                {
                    if (identity == null) return false;
                    var principal = new WindowsPrincipal(identity);
                    return principal.IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch
            {
                return false;
            }
        }

        string GetRuntimeDiagnosticsTag()
        {
            return "v" + BuildInfo.Version + " · " + (IsRunningAsAdministrator() ? "Admin" : "User");
        }

        void InitializeUi()
        {
            Text = "MedCore / Manzouma — المساعد الطبي الذكي (" + GetRuntimeDiagnosticsTag() + ")";
            BackColor = Color.FromArgb(15, 23, 42);
            FormBorderStyle = FormBorderStyle.SizableToolWindow;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;

            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(area.Left, area.Top);
            Size = new Size(376, area.Height);
            MinimumSize = new Size(320, 500);

            try
            {
                _web = new WebBrowser
                {
                    Dock = DockStyle.Fill,
                    ScrollBarsEnabled = true,
                    AllowWebBrowserDrop = false,
                    IsWebBrowserContextMenuEnabled = false,
                    WebBrowserShortcutsEnabled = true,
                    ScriptErrorsSuppressed = true
                };
                _web.ObjectForScripting = new ScriptBridge(this);
                _web.DocumentCompleted += (s, e) =>
                {
                    try
                    {
                        _webReady = true;
                        PushStateToUi();
                    }
                    catch (Exception ex)
                    {
                        CrashLogger.Log("WebBrowser.DocumentCompleted", ex);
                    }
                };

                Controls.Add(_web);
                _web.DocumentText = BuildEmbeddedUiHtml();
            }
            catch (Exception ex)
            {
                CrashLogger.Log("InitializeUi.WebBrowser", ex);
                Controls.Add(new Label
                {
                    Text = "تعذر تهيئة واجهة المتصفح المدمجة. راجع السجل C:\\Manzouma\\helper-error.log",
                    Dock = DockStyle.Fill,
                    ForeColor = Color.White,
                    TextAlign = ContentAlignment.MiddleCenter
                });
            }
        }

        void ApplyTopMostWindowPos(bool enable)
        {
            try
            {
                if (_closing || !IsHandleCreated) return;
                Win32.SetWindowPos(
                    Handle,
                    enable ? Win32.HWND_TOPMOST : Win32.HWND_NOTOPMOST,
                    0, 0, 0, 0,
                    Win32.SWP_NOMOVE | Win32.SWP_NOSIZE | Win32.SWP_NOACTIVATE
                );
            }
            catch (Exception ex)
            {
                CrashLogger.Log("ApplyTopMostWindowPos", ex);
            }
        }

        void ScheduleTopMostReapply()
        {
            try
            {
                if (_topMostTimer != null)
                {
                    _topMostTimer.Stop();
                    _topMostTimer.Dispose();
                    _topMostTimer = null;
                }
                _topMostTimer = new System.Windows.Forms.Timer { Interval = 2000 };
                _topMostTimer.Tick += (s, e) =>
                {
                    try
                    {
                        if (_topMostTimer != null)
                        {
                            _topMostTimer.Stop();
                            _topMostTimer.Dispose();
                            _topMostTimer = null;
                        }
                        if (!_closing && TopMost)
                        {
                            ApplyTopMostWindowPos(true);
                        }
                    }
                    catch (Exception ex)
                    {
                        CrashLogger.Log("ScheduleTopMostReapply.Tick", ex);
                    }
                };
                _topMostTimer.Start();
            }
            catch (Exception ex)
            {
                CrashLogger.Log("ScheduleTopMostReapply", ex);
            }
        }

        public void ToggleTopMostMode()
        {
            TopMost = !TopMost;
            ApplyTopMostWindowPos(TopMost);
            PushStateToUi();
        }

        public void SetSignatureText(string sig)
        {
            _signatureText = (sig ?? "").Trim();
        }

        public void OpenPacsUrl()
        {
            if (_pacsEnabled && !string.IsNullOrEmpty(_pacsUrl))
            {
                OpenSafeHttpUrl(_pacsUrl);
            }
        }

        public string BuildStateJson()
        {
            var pTpls = new List<object>();
            for (int i = 0; i < _personalTemplates.Count; i++)
            {
                var t = _personalTemplates[i];
                string tMod = Convert.ToString(t.ContainsKey("modality") ? t["modality"] : "");
                string tTitle = Convert.ToString(t.ContainsKey("title") ? t["title"] : "");
                string body = StripHtml(Convert.ToString(t.ContainsKey("template_body") ? t["template_body"] : ""));
                pTpls.Add(new
                {
                    index = i,
                    modality = tMod,
                    title = tTitle,
                    preview = body.Length > 100 ? body.Substring(0, 100) + "..." : body
                });
            }

            var cTpls = new List<object>();
            for (int i = 0; i < _centerTemplates.Count; i++)
            {
                var t = _centerTemplates[i];
                string tMod = Convert.ToString(t.ContainsKey("modality") ? t["modality"] : "");
                string tTitle = Convert.ToString(t.ContainsKey("title") ? t["title"] : "");
                string body = StripHtml(Convert.ToString(t.ContainsKey("template_body") ? t["template_body"] : ""));
                cTpls.Add(new
                {
                    index = i,
                    modality = tMod,
                    title = tTitle,
                    preview = body.Length > 100 ? body.Substring(0, 100) + "..." : body
                });
            }

            var snips = new List<object>();
            for (int i = 0; i < _snippets.Count; i++)
            {
                var s = _snippets[i];
                snips.Add(new
                {
                    index = i,
                    id = s.id,
                    code = s.code ?? "",
                    title = s.title ?? "",
                    modality = s.modality ?? "",
                    text = s.text ?? "",
                    custom = s.custom
                });
            }

            var priors = new List<object>();
            for (int i = 0; i < _priors.Count; i++)
            {
                priors.Add(new
                {
                    index = i,
                    title = _priors[i].title ?? "",
                    modality = _priors[i].modality ?? "",
                    date = _priors[i].date ?? "",
                    summary = _priors[i].summary ?? ""
                });
            }

            var recNotes = new List<object>();
            for (int i = 0; i < _recordNotes.Count; i++)
            {
                recNotes.Add(new
                {
                    index = i,
                    noteType = _recordNotes[i].noteType ?? "",
                    body = _recordNotes[i].body ?? "",
                    author = _recordNotes[i].author ?? "",
                    createdAt = _recordNotes[i].createdAt ?? ""
                });
            }

            var payload = new Dictionary<string, object>
            {
                { "version", BuildInfo.Version },
                { "diagTag", GetRuntimeDiagnosticsTag() },
                { "topMost", TopMost },
                { "syncOk", _syncOk },
                { "syncText", _syncText },
                { "statusBannerText", _statusBannerText },
                { "statusBannerType", _statusBannerType },
                { "priorsError", _priorsError },
                { "recordError", _recordError },
                { "effectiveMode", _effectiveMode },
                { "pacsEnabled", _pacsEnabled && !string.IsNullOrEmpty(_pacsUrl) },
                { "specialtyActionLabel", _specialtyActionLabel },
                { "uiTitle", _uiTitle },
                { "priorLabel", _priorLabel },
                { "approveBtn", _approveBtn },
                { "examLabel", _examLabel },
                { "patientName", _patientName },
                { "metaText", _metaText },
                { "stageStatus", _stageStatus },
                { "signature", _signatureText },
                { "physioBannerText", _physioBannerText },
                { "physioBannerUrgent", _physioBannerUrgent },
                { "personalTemplates", pTpls },
                { "centerTemplates", cTpls },
                { "snippets", snips },
                { "priors", priors },
                { "patientRecordHeader", _patientRecordHeader },
                { "recordNotes", recNotes }
            };
            return _json.Serialize(payload);
        }

        void PushStateToUi()
        {
            if (_closing) return;
            if (InvokeRequired)
            {
                try { BeginInvoke((Action)PushStateToUi); } catch { }
                return;
            }
            if (!_webReady || _web == null || _web.Document == null) return;
            try
            {
                _web.Document.InvokeScript("renderApp", new object[] { BuildStateJson() });
            }
            catch (Exception ex)
            {
                CrashLogger.Log("PushStateToUi.InvokeScript", ex);
            }
        }

        void OnFormLoad(object sender, EventArgs e)
        {
            LoadSnippets();
            PushStateToUi();
            // Non-blocking background check for newer helper binary on the local server (3s timeout)
            CheckForSelfUpdateAsync();
            // Load case context, templates, and specialty snippets immediately in parallel (non-blocking)
            LoadContextAsync();

            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    SetSyncUi(true, "جاري تحميل التقرير...");
                    byte[] docxBytes = DownloadStudyDocx();
                    File.WriteAllBytes(_docxPath, docxBytes);
                    _lastSyncedHash = Sha256Hex(docxBytes);

                    BeginInvoke((Action)(() =>
                    {
                        CheckAndOfferRecoveryBackup();
                        SetSyncUi(true, "جاري الاتصال بـ Word...");
                        OpenDocxInWordAsync();
                    }));
                }
                catch (Exception ex)
                {
                    CrashLogger.Log("OnFormLoad.DownloadStudyDocx", ex);
                    BeginInvoke((Action)(() =>
                    {
                        SetSyncUi(false, "فشل التحميل");
                        MessageBox.Show("تعذر فتح التقرير:\n" + ex.Message, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }));
                }
            });
        }

        void OpenDocxInWordAsync()
        {
            // Run COM attachment on the UI STA thread so RCWs never disconnect when a worker thread exits.
            try
            {
                OpenDocxInWord();
                StartFileWatcher();
                StartWordPollTimer();
                StartRecoveryBackupTimer();
                DockSideBySide();
                ScheduleTopMostReapply();
                SetSyncUi(true, "متصل بـ Word ✓");
            }
            catch (Exception ex)
            {
                CrashLogger.Log("OpenDocxInWordAsync", ex);
                SetSyncUi(false, "تعذر فتح Word");
                ScheduleTopMostReapply();
                MessageBox.Show("تعذر فتح المستند في Microsoft Word:\n" + ex.Message, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        static int CompareSemVer(string remoteVer, string localVer)
        {
            string[] r = (remoteVer ?? "0.0.0").Split('.');
            string[] l = (localVer ?? "0.0.0").Split('.');
            int len = Math.Max(r.Length, l.Length);
            for (int i = 0; i < len; i++)
            {
                int rv = 0, lv = 0;
                if (i < r.Length) int.TryParse(r[i], out rv);
                if (i < l.Length) int.TryParse(l[i], out lv);
                if (rv != lv) return rv.CompareTo(lv);
            }
            return 0;
        }

        void CheckForSelfUpdateAsync()
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    if (_cfg == null || string.IsNullOrEmpty(_cfg.ServerOrigin)) return;
                    string verUrl = _cfg.ServerOrigin + "/api/word-helper/version";
                    var req = (HttpWebRequest)WebRequest.Create(verUrl);
                    req.Method = "GET";
                    req.Timeout = 3000;
                    req.ReadWriteTimeout = 3000;
                    string jsonText;
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        jsonText = sr.ReadToEnd();
                    }
                    var info = _json.Deserialize<Dictionary<string, object>>(jsonText);
                    if (info == null || !info.ContainsKey("version") || !info.ContainsKey("sha256")) return;

                    string remoteVersion = Convert.ToString(info["version"]).Trim();
                    string expectedSha = Convert.ToString(info["sha256"]).Trim().ToLowerInvariant();
                    string dlRel = info.ContainsKey("download_url") ? Convert.ToString(info["download_url"]).Trim() : "/api/word-helper/download";

                    if (CompareSemVer(remoteVersion, BuildInfo.Version) <= 0) return;

                    string currentExe = Application.ExecutablePath;
                    string exeDir = Path.GetDirectoryName(currentExe);
                    if (string.IsNullOrEmpty(exeDir)) return;
                    string newExePath = Path.Combine(exeDir, "Manzouma-Word-Helper.new.exe");

                    // Download new executable
                    string dlUrl = dlRel.StartsWith("http", StringComparison.OrdinalIgnoreCase)
                        ? dlRel
                        : _cfg.ServerOrigin + (dlRel.StartsWith("/") ? dlRel : "/" + dlRel);
                    var dlReq = (HttpWebRequest)WebRequest.Create(dlUrl);
                    dlReq.Method = "GET";
                    dlReq.Timeout = 15000;
                    byte[] newBytes;
                    using (var dlResp = (HttpWebResponse)dlReq.GetResponse())
                    using (var dlStream = dlResp.GetResponseStream())
                    using (var ms = new MemoryStream())
                    {
                        if (dlStream == null) return;
                        dlStream.CopyTo(ms);
                        newBytes = ms.ToArray();
                    }
                    if (newBytes.Length < 4096) return;

                    // Verify SHA-256 integrity strictly before replacing
                    string actualSha = Sha256Hex(newBytes).ToLowerInvariant();
                    if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase)) return;

                    File.WriteAllBytes(newExePath, newBytes);

                    BeginInvoke((Action)(() =>
                    {
                        SetSyncUi(true, "يتوفر تحديث جديد، جارٍ التحديث...");
                    }));

                    int pid = Process.GetCurrentProcess().Id;
                    string batPath = Path.Combine(Path.GetTempPath(), "manzouma_update_" + pid + ".bat");
                    string argEscaped = (_cfg.RawLaunchUrl ?? "").Replace("\"", "");
                    string batContent =
                        "@echo off\r\n" +
                        "setlocal\r\n" +
                        "set PID=" + pid + "\r\n" +
                        "set COUNT=0\r\n" +
                        ":WAITLOOP\r\n" +
                        "tasklist /FI \"PID eq %PID%\" 2>NUL | find /I \"%PID%\" >NUL\r\n" +
                        "if errorlevel 1 goto DOUPDATE\r\n" +
                        "set /a COUNT+=1\r\n" +
                        "if %COUNT% GEQ 20 goto DOUPDATE\r\n" +
                        "ping 127.0.0.1 -n 2 >NUL\r\n" +
                        "goto WAITLOOP\r\n" +
                        ":DOUPDATE\r\n" +
                        "move /Y \"" + newExePath + "\" \"" + currentExe + "\" >NUL 2>&1\r\n" +
                        "start \"\" \"" + currentExe + "\" \"" + argEscaped + "\"\r\n" +
                        "del \"%~f0\" >NUL 2>&1\r\n";

                    File.WriteAllText(batPath, batContent, Encoding.Default);

                    var psi = new ProcessStartInfo("cmd.exe", "/c \"" + batPath + "\"")
                    {
                        CreateNoWindow = true,
                        UseShellExecute = false,
                        WindowStyle = ProcessWindowStyle.Hidden
                    };
                    Process.Start(psi);

                    BeginInvoke((Action)(() =>
                    {
                        Close();
                        Application.Exit();
                    }));
                }
                catch
                {
                    // Silent non-blocking failure: never slow down or interrupt the doctor if server is unreachable
                }
            });
        }

        byte[] DownloadStudyDocx()
        {
            var url = _cfg.ServerOrigin + "/api/studies/" + _cfg.CaseId + "/word-report";
            var q = new List<string>();
            if (!string.IsNullOrEmpty(_cfg.TemplateId)) q.Add("template_id=" + Uri.EscapeDataString(_cfg.TemplateId));
            if (_cfg.ForceTemplate) q.Add("force_template=1");
            if (q.Count > 0) url += "?" + string.Join("&", q.ToArray());

            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.Timeout = 45000;
            req.Headers["Authorization"] = "Bearer " + _cfg.Token;
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var stream = resp.GetResponseStream())
            using (var ms = new MemoryStream())
            {
                if (stream == null) throw new Exception("لم يتم استلام بيانات من الخادم.");
                stream.CopyTo(ms);
                byte[] bytes = ms.ToArray();
                if (bytes.Length < 4 || bytes[0] != 0x50 || bytes[1] != 0x4B)
                    throw new Exception("الملف المحمّل ليس مستند Word (.docx) صالحاً.");
                return bytes;
            }
        }

        void OpenDocxInWord()
        {
            Type wordType = Type.GetTypeFromProgID("Word.Application");
            if (wordType == null)
                throw new Exception("برنامج Microsoft Word غير مثبت على هذا الجهاز.");

            // Always reuse an already-running Word instance first to avoid slow cold launches
            try
            {
                _wordApp = Marshal.GetActiveObject("Word.Application");
            }
            catch
            {
                _wordApp = Activator.CreateInstance(wordType);
            }

            _wordApp.Visible = true;
            dynamic existingDoc = null;
            try
            {
                foreach (dynamic d in _wordApp.Documents)
                {
                    if (string.Equals((string)d.FullName, _docxPath, StringComparison.OrdinalIgnoreCase))
                    {
                        existingDoc = d;
                        break;
                    }
                }
            }
            catch { }

            if (existingDoc != null)
            {
                _wordDoc = existingDoc;
            }
            else
            {
                try
                {
                    _wordDoc = _wordApp.Documents.Open(_docxPath);
                }
                catch (COMException comEx)
                {
                    FallbackShellOpenWord(comEx);
                }
                catch (TargetInvocationException tie)
                {
                    if (tie.InnerException is COMException)
                        FallbackShellOpenWord(tie.InnerException);
                    else
                        throw;
                }
            }
            try { if (_wordApp != null) _wordApp.Activate(); } catch { }
            try { if (_wordDoc != null) _wordDoc.Activate(); } catch { }
            AttachWordBeforePrintHook();
        }

        void FallbackShellOpenWord(Exception comEx)
        {
            // Fallback for unactivated Office 2010 / restricted COM ("The Open method or property is not available because permission for this document is currently restricted")
            LogWarning("OpenDocxInWord.COMFallback", comEx);
            Process.Start(new ProcessStartInfo(_docxPath) { UseShellExecute = true });
            Thread.Sleep(2000);
            string attachErr;
            if (!EnsureWordAttached(out attachErr))
            {
                LogWarning("OpenDocxInWord.ReattachAfterFallback", new Exception(attachErr));
            }
        }

        void AttachWordBeforePrintHook()
        {
            try
            {
                var cpc = _wordApp as IConnectionPointContainer;
                if (cpc == null) return;
                Guid iid = new Guid("000209FE-0000-0000-C000-000000000046");
                IConnectionPoint cp;
                cpc.FindConnectionPoint(ref iid, out cp);
                if (cp == null) return;
                _wordEventSink = new WordEventSink(OnWordDocumentBeforePrint);
                cp.Advise(_wordEventSink, out _wordEventsCookie);
                _wordConnPoint = cp;
            }
            catch { }
        }

        void OnWordDocumentBeforePrint(object docObj)
        {
            try
            {
                dynamic printedDoc = docObj;
                if (printedDoc == null) return;
                string fullName = Convert.ToString(printedDoc.FullName);
                if (!string.Equals(fullName, _docxPath, StringComparison.OrdinalIgnoreCase)) return;
                try { printedDoc.Save(); } catch { }
                BeginInvoke((Action)(() =>
                {
                    if (_finalized || _closing) return;
                    ThreadPool.QueueUserWorkItem(_ =>
                    {
                        try
                        {
                            UploadIfChanged("final", true);
                            _finalized = true;
                            ClearRecoveryBackup();
                            BeginInvoke((Action)(() => SetStageBadge("completed")));
                        }
                        catch { }
                    });
                }));
            }
            catch { }
        }

        void DockSideBySide()
        {
            try
            {
                Rectangle area = Screen.PrimaryScreen.WorkingArea;
                int sideW = Width;
                Win32.ShowWindow(Handle, 9);
                Win32.MoveWindow(Handle, area.Left, area.Top, sideW, area.Height, true);

                string docTitle = Path.GetFileNameWithoutExtension(_docxPath);
                foreach (Process p in Process.GetProcessesByName("WINWORD"))
                {
                    if (p.MainWindowHandle != IntPtr.Zero &&
                        (string.IsNullOrEmpty(p.MainWindowTitle) || p.MainWindowTitle.IndexOf(docTitle, StringComparison.OrdinalIgnoreCase) >= 0))
                    {
                        Win32.ShowWindow(p.MainWindowHandle, 9);
                        Win32.MoveWindow(p.MainWindowHandle, area.Left + sideW, area.Top, Math.Max(480, area.Width - sideW), area.Height, true);
                        Win32.SetForegroundWindow(p.MainWindowHandle);
                        break;
                    }
                }
            }
            catch { }
        }

        void StartFileWatcher()
        {
            _debounceTimer = new System.Windows.Forms.Timer { Interval = 500 };
            _debounceTimer.Tick += (s, e) =>
            {
                _debounceTimer.Stop();
                if (!_finalized && !_closing)
                    ThreadPool.QueueUserWorkItem(_ => UploadIfChanged("draft", false));
            };

            _watcher = new FileSystemWatcher(_sessionDir, "*.docx");
            _watcher.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size;
            _watcher.Changed += (s, e) =>
            {
                if (Path.GetFileName(e.FullPath).StartsWith("~$")) return;
                try { BeginInvoke((Action)(() => { _debounceTimer.Stop(); _debounceTimer.Start(); })); } catch { }
            };
            _watcher.EnableRaisingEvents = true;
        }

        void StartWordPollTimer()
        {
            _wordPollTimer = new System.Windows.Forms.Timer { Interval = 1500 };
            _wordPollTimer.Tick += (s, e) =>
            {
                try
                {
                    if (_closing) return;
                    bool stillOpen = IsSessionDocOpenInWord();
                    if (stillOpen)
                    {
                        _wordEverConfirmedOpen = true;
                        return;
                    }
                    // Never auto-close the helper window (on unactivated Office 2010 COM may be restricted).
                    // If the document was previously confirmed open and later closed by the user, just sync draft in background.
                    if (_wordEverConfirmedOpen && !_finalized)
                    {
                        _wordEverConfirmedOpen = false;
                        ThreadPool.QueueUserWorkItem(_ =>
                        {
                            try { UploadIfChanged("draft", false); }
                            catch (Exception ex) { CrashLogger.Log("WordPollTimer.UploadDraft", ex); }
                        });
                    }
                }
                catch (Exception ex)
                {
                    CrashLogger.Log("WordPollTimer.Tick", ex);
                }
            };
            _wordPollTimer.Start();
        }

        bool IsSessionDocOpenInWord()
        {
            try
            {
                if (_wordApp == null) return false;
                int count = _wordApp.Documents.Count;
                for (int i = 1; i <= count; i++)
                {
                    dynamic d = _wordApp.Documents[i];
                    if (string.Equals((string)d.FullName, _docxPath, StringComparison.OrdinalIgnoreCase))
                        return true;
                }
                return false;
            }
            catch
            {
                return false;
            }
        }

        void SaveWordDoc()
        {
            string attachError;
            if (!EnsureWordAttached(out attachError))
                throw new Exception(attachError);
            _wordDoc.Save();
        }

        string GetWordFullText()
        {
            string attachError;
            if (!EnsureWordAttached(out attachError))
                throw new Exception(attachError);
            return ((string)_wordDoc.Content.Text ?? "").Replace('\r', '\n').TrimEnd();
        }

        string GetWordSelectedText()
        {
            string attachError;
            if (!EnsureWordAttached(out attachError))
                throw new Exception(attachError);
            return ((string)_wordApp.Selection.Text ?? "").Replace('\r', '\n').Trim();
        }

        static bool ContainsArabicChars(string value)
        {
            if (string.IsNullOrEmpty(value)) return false;
            foreach (char ch in value)
            {
                if (ch >= '\u0600' && ch <= '\u06FF') return true;
            }
            return false;
        }

        bool EnsureWordAttached(out string attachError)
        {
            attachError = "";
            try
            {
                bool appAlive = false;
                if (_wordApp != null)
                {
                    try
                    {
                        string _ = Convert.ToString(_wordApp.Name);
                        appAlive = !string.IsNullOrEmpty(_);
                    }
                    catch (Exception ex)
                    {
                        CrashLogger.Log("EnsureWordAttached.CheckApp", ex);
                        _wordApp = null;
                        _wordDoc = null;
                    }
                }

                if (!appAlive)
                {
                    try
                    {
                        _wordApp = Marshal.GetActiveObject("Word.Application");
                        appAlive = _wordApp != null;
                    }
                    catch (Exception ex)
                    {
                        CrashLogger.Log("EnsureWordAttached.GetActiveObject", ex);
                        attachError = "تعذر إعادة الربط بـ Microsoft Word (قد يكون هناك اختلاف في صلاحيات التشغيل بين المساعد وWord): " + ex.Message;
                        return false;
                    }
                }

                bool docAlive = false;
                if (_wordDoc != null)
                {
                    try
                    {
                        string _ = Convert.ToString(_wordDoc.Name);
                        docAlive = !string.IsNullOrEmpty(_);
                    }
                    catch (Exception ex)
                    {
                        CrashLogger.Log("EnsureWordAttached.CheckDoc", ex);
                        _wordDoc = null;
                    }
                }

                if (!docAlive && _wordApp != null)
                {
                    try
                    {
                        foreach (dynamic d in _wordApp.Documents)
                        {
                            if (string.Equals((string)d.FullName, _docxPath, StringComparison.OrdinalIgnoreCase))
                            {
                                _wordDoc = d;
                                docAlive = true;
                                break;
                            }
                        }
                    }
                    catch (Exception ex)
                    {
                        CrashLogger.Log("EnsureWordAttached.EnumerateDocs", ex);
                    }

                    if (!docAlive)
                    {
                        try
                        {
                            _wordDoc = _wordApp.ActiveDocument;
                            docAlive = _wordDoc != null;
                        }
                        catch (Exception ex)
                        {
                            CrashLogger.Log("EnsureWordAttached.ActiveDocument", ex);
                            attachError = "لا يوجد مستند نشط في Microsoft Word حالياً: " + ex.Message;
                            return false;
                        }
                    }
                }

                if (!docAlive)
                {
                    attachError = "لا يوجد مستند Word مفتوح حالياً لهذه الحالة.";
                    return false;
                }
                return true;
            }
            catch (Exception ex)
            {
                CrashLogger.Log("EnsureWordAttached.Unhandled", ex);
                attachError = "تعذر الربط بـ Microsoft Word: " + ex.Message;
                return false;
            }
        }

        IntPtr FindWordMainWindow()
        {
            try
            {
                string docTitle = Path.GetFileNameWithoutExtension(_docxPath) ?? "";
                foreach (var p in Process.GetProcessesByName("WINWORD"))
                {
                    if (p.MainWindowHandle != IntPtr.Zero &&
                        (string.IsNullOrEmpty(docTitle) || (p.MainWindowTitle ?? "").IndexOf(docTitle, StringComparison.OrdinalIgnoreCase) >= 0))
                    {
                        return p.MainWindowHandle;
                    }
                }
                foreach (var p in Process.GetProcessesByName("WINWORD"))
                {
                    if (p.MainWindowHandle != IntPtr.Zero) return p.MainWindowHandle;
                }
            }
            catch { }
            return IntPtr.Zero;
        }

        bool TrySetClipboardText(string text)
        {
            for (int attempt = 0; attempt < 3; attempt++)
            {
                try
                {
                    Clipboard.SetText(text, TextDataFormat.UnicodeText);
                    return true;
                }
                catch (Exception ex)
                {
                    if (attempt == 2) CrashLogger.Log("TrySetClipboardText", ex);
                    Thread.Sleep(40);
                }
            }
            return false;
        }

        void SetStatusBanner(string type, string text)
        {
            _statusBannerType = type ?? "info";
            _statusBannerText = text ?? "";
            PushStateToUi();
        }

        void InsertTextIntoWord(string text)
        {
            if (string.IsNullOrEmpty(text)) return;

            string normalized = text.Replace("\r\n", "\r").Replace("\n", "\r");
            bool isArabic = ContainsArabicChars(text);
            string attachError = "";

            // Path 1: Direct Word COM (Selection.TypeText)
            if (EnsureWordAttached(out attachError))
            {
                try
                {
                    try { _wordApp.Activate(); } catch { }
                    try { _wordDoc.Activate(); } catch { }

                    IntPtr wordHwnd = FindWordMainWindow();
                    if (wordHwnd != IntPtr.Zero)
                    {
                        try { Win32.SetForegroundWindow(wordHwnd); } catch { }
                    }

                    dynamic sel = _wordApp.Selection;
                    if (sel == null)
                        throw new Exception("تعذر العثور على موضع المؤشر (Selection) داخل مستند Word.");

                    // If cursor is outside the main document body (e.g. header/footer), move focus to main story end
                    try
                    {
                        int storyType = Convert.ToInt32(sel.StoryType);
                        if (storyType != 1) // 1 = wdMainTextStory
                        {
                            try { _wordDoc.ActiveWindow.View.SeekView = 0; } catch { } // 0 = wdSeekMainDocument
                            dynamic bodyEnd = _wordDoc.Content;
                            bodyEnd.Collapse(0); // 0 = wdCollapseEnd
                            bodyEnd.Select();
                            sel = _wordApp.Selection;
                        }
                    }
                    catch { }

                    // Set explicit ReadingOrder (1 = wdReadingOrderLtr for English, 0 = wdReadingOrderRtl for Arabic)
                    try { sel.ParagraphFormat.ReadingOrder = isArabic ? 0 : 1; } catch { }

                    sel.TypeText(normalized);
                    SetStatusBanner("ok", "تم الإدراج في Word ✓");
                    return;
                }
                catch (Exception ex1)
                {
                    CrashLogger.Log("InsertTextIntoWord.ComTypeTextFallback", ex1);
                }
            }
            else if (!string.IsNullOrEmpty(attachError))
            {
                CrashLogger.Log("InsertTextIntoWord.AttachFallback", new Exception(attachError));
            }

            // Path 2 (Automatic Fallback): Clipboard + SetForegroundWindow(Word) + SendKeys.SendWait("^v")
            bool copied = TrySetClipboardText(text);
            try
            {
                IntPtr wordHwnd = FindWordMainWindow();
                if (copied && wordHwnd != IntPtr.Zero)
                {
                    Win32.SetForegroundWindow(wordHwnd);
                    Thread.Sleep(110);
                    SendKeys.SendWait("^v");
                    if (TopMost) ApplyTopMostWindowPos(true);
                    SetStatusBanner("ok", "تم الإدراج في Word (لصق تلقائي) ✓");
                    return;
                }
            }
            catch (Exception ex2)
            {
                CrashLogger.Log("InsertTextIntoWord.SendKeysFallback", ex2);
            }

            // Path 3 (Safe Clipboard Notice in UI status bar — text stays ready in Clipboard)
            if (copied)
            {
                SetStatusBanner("warn", "تم النسخ للحافظة — اضغط Ctrl+V داخل Word");
            }
            else
            {
                SetStatusBanner("err", "تعذر النسخ أو الإدراج في Word — راجع سجل الأخطاء");
            }
        }

        void InsertHtmlIntoWord(string rawHtml, string fallbackText)
        {
            if (string.IsNullOrWhiteSpace(rawHtml) || rawHtml.IndexOf('<') < 0)
            {
                InsertTextIntoWord(fallbackText);
                return;
            }
            string attachError;
            if (!EnsureWordAttached(out attachError))
            {
                InsertTextIntoWord(fallbackText);
                return;
            }
            try
            {
                try { _wordApp.Activate(); } catch { }
                try { _wordDoc.Activate(); } catch { }
                IntPtr wordHwnd = FindWordMainWindow();
                if (wordHwnd != IntPtr.Zero)
                {
                    try { Win32.SetForegroundWindow(wordHwnd); } catch { }
                }
                string cfHtml = BuildCfHtml(rawHtml);
                var dataObj = new DataObject();
                dataObj.SetData(DataFormats.Html, cfHtml);
                dataObj.SetData(DataFormats.UnicodeText, fallbackText ?? "");
                Clipboard.SetDataObject(dataObj, true);
                _wordApp.Selection.Paste();
                SetStatusBanner("ok", "تم إدراج القالب في Word ✓");
            }
            catch (Exception ex)
            {
                LogWarning("InsertHtmlIntoWord", ex);
                InsertTextIntoWord(fallbackText);
            }
        }

        static string BuildCfHtml(string fragmentHtml)
        {
            string header = "Version:0.9\r\nStartHTML:0000000000\r\nEndHTML:0000000000\r\nStartFragment:0000000000\r\nEndFragment:0000000000\r\n";
            string pre = "<html><body><!--StartFragment--><div dir=\"auto\" style=\"font-family:'Times New Roman',Arial,sans-serif;font-size:12pt;\">";
            string post = "</div><!--EndFragment--></body></html>";
            string full = header + pre + fragmentHtml + post;
            byte[] utf8 = Encoding.UTF8.GetBytes(full);
            int startHtml = Encoding.UTF8.GetByteCount(header);
            int startFrag = Encoding.UTF8.GetByteCount(header + pre);
            int endFrag = startFrag + Encoding.UTF8.GetByteCount(fragmentHtml);
            int endHtml = utf8.Length;
            string filledHeader = string.Format(
                "Version:0.9\r\nStartHTML:{0:D10}\r\nEndHTML:{1:D10}\r\nStartFragment:{2:D10}\r\nEndFragment:{3:D10}\r\n",
                startHtml, endHtml, startFrag, endFrag
            );
            return filledHeader + pre + fragmentHtml + post;
        }

        Dictionary<string, object> ApiRequest(string method, string pathAndQuery, object bodyObj = null, byte[] rawBody = null, string contentType = "application/json; charset=utf-8")
        {
            var req = (HttpWebRequest)WebRequest.Create(_cfg.ServerOrigin + pathAndQuery);
            req.Method = method;
            req.Timeout = 30000;
            req.Headers["Authorization"] = "Bearer " + _cfg.Token;

            if (rawBody != null)
            {
                req.ContentType = contentType;
                req.ContentLength = rawBody.Length;
                using (var s = req.GetRequestStream()) s.Write(rawBody, 0, rawBody.Length);
            }
            else if (bodyObj != null)
            {
                byte[] data = Encoding.UTF8.GetBytes(_json.Serialize(bodyObj));
                req.ContentType = contentType;
                req.ContentLength = data.Length;
                using (var s = req.GetRequestStream()) s.Write(data, 0, data.Length);
            }

            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var stream = resp.GetResponseStream())
                using (var sr = new StreamReader(stream, Encoding.UTF8))
                {
                    string txt = sr.ReadToEnd();
                    return string.IsNullOrWhiteSpace(txt) ? new Dictionary<string, object>() : _json.Deserialize<Dictionary<string, object>>(txt);
                }
            }
            catch (WebException wex)
            {
                string errMsg = wex.Message;
                if (wex.Response != null)
                {
                    using (var errResp = wex.Response)
                    using (var errStream = errResp.GetResponseStream())
                    using (var sr = new StreamReader(errStream, Encoding.UTF8))
                    {
                        string raw = sr.ReadToEnd();
                        try
                        {
                            var parsed = _json.Deserialize<Dictionary<string, object>>(raw);
                            if (parsed != null && parsed.ContainsKey("error"))
                                errMsg = Convert.ToString(parsed["error"]);
                        }
                        catch (Exception parseEx) { LogWarning("ApiRequest.ParseError", parseEx); }
                    }
                }
                throw new Exception(errMsg);
            }
        }

        Dictionary<string, object> UploadIfChanged(string status, bool forceUpload)
        {
            lock (_syncLock)
            {
                byte[] bytes = ReadUnlockedBytes(_docxPath);
                if (bytes == null || bytes.Length < 4) return null;
                string hash = Sha256Hex(bytes);
                if (!forceUpload && status == "draft" && hash == _lastSyncedHash) return null;

                SetSyncUi(true, "جاري المزامنة...");
                string sig = _signatureText ?? "";

                var qs = new List<string> { "status=" + Uri.EscapeDataString(status) };
                if (!string.IsNullOrEmpty(sig)) qs.Add("signature_name=" + Uri.EscapeDataString(sig));
                if (status == "final") qs.Add("auto_queue_whatsapp=1");

                var res = ApiRequest(
                    "POST",
                    "/api/studies/" + _cfg.CaseId + "/word-sync?" + string.Join("&", qs.ToArray()),
                    null,
                    bytes,
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                );
                _lastSyncedHash = hash;
                SetSyncUi(true, status == "final" ? "تم الاعتماد ✓" : "محفوظ ✓");
                return res;
            }
        }

        public void SyncReportFromButton(string status, bool closeWord)
        {
            try
            {
                SaveWordDoc();
                UploadIfChanged(status, true);
                SetStageBadge(status);
                if (closeWord && _wordDoc != null)
                {
                    _wordDoc.Close(0);
                    if (_wordApp != null && _wordApp.Documents.Count == 0) _wordApp.Quit();
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show("تعذر حفظ التقرير:\n" + ex.Message, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        public void FinalizeReport()
        {
            try
            {
                SaveWordDoc();
                var issues = CheckClinicalIssues(GetWordFullText());
                if (issues.Count > 0)
                {
                    var dr = MessageBox.Show(
                        "تنبيه مدقق الجودة الذكي:\n- " + string.Join("\n- ", issues.ToArray()) + "\n\nهل تريد الاستمرار في الاعتماد النهائي رغم التنبيه؟",
                        "فحص الجودة الذكي",
                        MessageBoxButtons.YesNo,
                        MessageBoxIcon.Warning
                    );
                    if (dr != DialogResult.Yes) return;
                }

                UploadIfChanged("final", true);
                _finalized = true;
                ClearRecoveryBackup();
                SetStageBadge("completed");
                MessageBox.Show("تم اعتماد التقرير النهائي وحفظه في ملف الحالة بنجاح ✓", "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception ex)
            {
                MessageBox.Show("تعذر الاعتماد النهائي:\n" + ex.Message, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        public void PrintFinalReport()
        {
            try
            {
                SaveWordDoc();
                if (!_finalized)
                {
                    UploadIfChanged("final", true);
                    _finalized = true;
                    ClearRecoveryBackup();
                    SetStageBadge("completed");
                }
                string pdfUrl = _cfg.ServerOrigin + "/api/word-addin/studies/" + _cfg.CaseId + "/print-pdf?token=" + Uri.EscapeDataString(_cfg.Token);
                OpenSafeHttpUrl(pdfUrl);
            }
            catch (Exception ex)
            {
                MessageBox.Show("تعذر فتح/طباعة PDF:\n" + ex.Message, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        public void LoadContextAsync()
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                Dictionary<string, object> ctx = null;
                Dictionary<string, object> tpls = null;
                Dictionary<string, object> rec = null;
                Dictionary<string, object> srvSnips = null;
                string priorsErr = "";
                string recordErr = "";

                try
                {
                    ctx = ApiRequest("GET", "/api/word-addin/studies/" + _cfg.CaseId + "/context?token=" + Uri.EscapeDataString(_cfg.Token));
                }
                catch (Exception ex)
                {
                    CrashLogger.Log("LoadContextAsync.Context", ex);
                    priorsErr = "تعذّر جلب بيانات الفحوصات السابقة من السيرفر: " + ex.Message;
                }

                try
                {
                    tpls = ApiRequest("GET", "/api/word-addin/studies/" + _cfg.CaseId + "/templates?token=" + Uri.EscapeDataString(_cfg.Token));
                }
                catch (Exception ex)
                {
                    CrashLogger.Log("LoadContextAsync.Templates", ex);
                }

                try
                {
                    rec = ApiRequest("GET", "/api/word-addin/studies/" + _cfg.CaseId + "/patient-record?token=" + Uri.EscapeDataString(_cfg.Token));
                }
                catch (Exception ex)
                {
                    CrashLogger.Log("LoadContextAsync.PatientRecord", ex);
                    recordErr = "تعذّر جلب الملف الدائم من السيرفر: " + ex.Message;
                }

                try
                {
                    srvSnips = ApiRequest("GET", "/api/word-addin/studies/" + _cfg.CaseId + "/snippets?token=" + Uri.EscapeDataString(_cfg.Token));
                }
                catch (Exception ex)
                {
                    CrashLogger.Log("LoadContextAsync.Snippets", ex);
                }

                try
                {
                    BeginInvoke((Action)(() =>
                    {
                        _priorsError = priorsErr;
                        _recordError = recordErr;
                        if (ctx != null) ApplyContext(ctx);
                        if (tpls != null) ApplyTemplates(tpls);
                        if (rec != null) ApplyPatientRecord(rec);
                        MergeServerSnippets(srvSnips);
                        PushStateToUi();
                    }));
                }
                catch (Exception ex)
                {
                    CrashLogger.Log("LoadContextAsync.BeginInvoke", ex);
                }
            });
        }

        public void RunSpecialtyInsertAction()
        {
            if (string.Equals(_effectiveMode, "lab", StringComparison.OrdinalIgnoreCase))
            {
                string labTableHtml =
                    "<table border=\"1\" cellspacing=\"0\" cellpadding=\"6\" style=\"border-collapse:collapse;width:100%;font-family:Arial,sans-serif;font-size:10.5pt;direction:ltr;text-align:left;\">" +
                    "<thead><tr style=\"background:#0f766e;color:#ffffff;font-weight:bold;\">" +
                    "<th>Test Name</th><th>Result</th><th>Unit</th><th>Reference Range</th>" +
                    "</tr></thead><tbody>" +
                    "<tr><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>" +
                    "<tr><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>" +
                    "<tr><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>" +
                    "</tbody></table><p></p>";
                InsertHtmlIntoWord(labTableHtml, "Test Name\tResult\tUnit\tReference Range\n");
            }
            else if (string.Equals(_effectiveMode, "clinic", StringComparison.OrdinalIgnoreCase))
            {
                string rxHtml =
                    "<div style=\"font-family:Arial,sans-serif;font-size:11pt;line-height:1.6;\">" +
                    "<p><strong>Diagnosis / التشخيص:</strong> </p>" +
                    "<p><strong>Rx / العلاج الموصوف:</strong></p>" +
                    "<ol><li>&nbsp;</li><li>&nbsp;</li></ol>" +
                    "<p><strong>Instructions &amp; Follow-up / التعليمات والمتابعة:</strong> </p>" +
                    "</div>";
                InsertHtmlIntoWord(rxHtml, "Diagnosis:\n\nRx:\n1. \n2. \n\nInstructions & Follow-up:\n");
            }
        }

        void ApplyContext(Dictionary<string, object> ctx)
        {
            if (ctx == null) return;

            _effectiveMode = ctx.ContainsKey("effective_mode")
                ? Convert.ToString(ctx["effective_mode"] ?? "radiology").Trim().ToLowerInvariant()
                : "radiology";
            _pacsEnabled = ctx.ContainsKey("pacs_enabled")
                ? Convert.ToBoolean(ctx["pacs_enabled"])
                : string.Equals(_effectiveMode, "radiology", StringComparison.OrdinalIgnoreCase);

            var modeUi = ctx.ContainsKey("mode_ui") ? ctx["mode_ui"] as Dictionary<string, object> : null;
            _examLabel = "الفحص";
            if (modeUi != null)
            {
                string uiTitle = Convert.ToString(modeUi.ContainsKey("title") ? modeUi["title"] : "");
                string priorLabel = Convert.ToString(modeUi.ContainsKey("prior_label") ? modeUi["prior_label"] : "");
                string approveBtn = Convert.ToString(modeUi.ContainsKey("approve_btn") ? modeUi["approve_btn"] : "");
                string exLbl = Convert.ToString(modeUi.ContainsKey("exam_label") ? modeUi["exam_label"] : "");
                if (!string.IsNullOrWhiteSpace(uiTitle))
                {
                    _uiTitle = uiTitle;
                    Text = "MedCore — " + uiTitle + " (" + GetRuntimeDiagnosticsTag() + ")";
                }
                if (!string.IsNullOrWhiteSpace(priorLabel)) _priorLabel = priorLabel;
                if (!string.IsNullOrWhiteSpace(approveBtn)) _approveBtn = approveBtn;
                if (!string.IsNullOrWhiteSpace(exLbl)) _examLabel = exLbl;
            }

            if (_effectiveMode == "lab") _specialtyActionLabel = "📊 جدول تحليل";
            else if (_effectiveMode == "clinic") _specialtyActionLabel = "💊 هيكل روشتة";
            else _specialtyActionLabel = "";

            var pkgInfo = ctx.ContainsKey("physio_package_info") ? ctx["physio_package_info"] as Dictionary<string, object> : null;
            if (_effectiveMode == "physio" && pkgInfo != null)
            {
                int rem = pkgInfo.ContainsKey("remaining_sessions") ? Convert.ToInt32(pkgInfo["remaining_sessions"]) : 0;
                int tot = pkgInfo.ContainsKey("total_sessions") ? Convert.ToInt32(pkgInfo["total_sessions"]) : 0;
                _physioBannerUrgent = rem <= 1;
                _physioBannerText = rem <= 1
                    ? "⚠ الباقة: متبقي " + rem + " من " + tot + " جلسة — يُنصح بتجديد الباقة"
                    : "الباقة: متبقي " + rem + " من " + tot + " جلسة";
            }
            else
            {
                _physioBannerText = "";
                _physioBannerUrgent = false;
            }

            // Load mode-specific quick snippets from server context (+ user custom snippets)
            var serverSnips = ctx.ContainsKey("quick_snippets") ? ctx["quick_snippets"] as System.Collections.ArrayList : null;
            if (serverSnips != null && serverSnips.Count > 0)
            {
                _modeDefaultSnippets = new List<SnippetItem>();
                foreach (Dictionary<string, object> item in serverSnips)
                {
                    _modeDefaultSnippets.Add(new SnippetItem
                    {
                        id = 0,
                        code = Convert.ToString(item.ContainsKey("code") ? item["code"] : "#"),
                        title = Convert.ToString(item.ContainsKey("title") ? item["title"] : ""),
                        modality = _effectiveMode.ToUpperInvariant(),
                        text = Convert.ToString(item.ContainsKey("text") ? item["text"] : ""),
                        custom = false
                    });
                }
                RebuildMergedSnippets(null);
            }

            var study = ctx.ContainsKey("study") ? ctx["study"] as Dictionary<string, object> : null;
            if (study != null)
            {
                string enName = study.ContainsKey("report_patient_name") && study["report_patient_name"] != null
                    ? Convert.ToString(study["report_patient_name"]).Trim()
                    : (study.ContainsKey("english_name") && study["english_name"] != null
                        ? Convert.ToString(study["english_name"]).Trim()
                        : "");
                string arName = study.ContainsKey("full_name") && study["full_name"] != null
                    ? Convert.ToString(study["full_name"]).Trim()
                    : "";
                _patientName = !string.IsNullOrEmpty(enName) ? enName : (!string.IsNullOrEmpty(arName) ? arName : "—");
                string age = study.ContainsKey("age") && study["age"] != null ? Convert.ToString(study["age"]) + " س" : "";
                string mod = Convert.ToString(study.ContainsKey("modality") ? study["modality"] : "");
                string sname = Convert.ToString(study.ContainsKey("study_name") ? study["study_name"] : "");
                string acc = Convert.ToString(study.ContainsKey("accession_number") ? study["accession_number"] : "");
                var metaParts = new List<string>();
                if (!string.IsNullOrEmpty(age)) metaParts.Add(age);
                if (!string.IsNullOrEmpty(mod)) metaParts.Add(mod);
                if (!string.IsNullOrEmpty(sname)) metaParts.Add(sname);
                if (!string.IsNullOrEmpty(acc)) metaParts.Add(acc);
                _metaText = _examLabel + ": " + string.Join(" · ", metaParts.ToArray());
                _stageStatus = Convert.ToString(study.ContainsKey("status") ? study["status"] : "waiting");
                _pacsUrl = _pacsEnabled ? Convert.ToString(study.ContainsKey("pacs_viewer_url") ? study["pacs_viewer_url"] : "") : "";
                if (string.IsNullOrWhiteSpace(_signatureText) && study.ContainsKey("signature_name"))
                    _signatureText = Convert.ToString(study["signature_name"] ?? "");
            }

            _priors.Clear();
            var priors = ctx.ContainsKey("prior_studies")
                ? ctx["prior_studies"] as System.Collections.ArrayList
                : (ctx.ContainsKey("priorStudies") ? ctx["priorStudies"] as System.Collections.ArrayList : null);
            if (priors != null && priors.Count > 0)
            {
                foreach (Dictionary<string, object> p in priors)
                {
                    string dateVal = Convert.ToString(p.ContainsKey("created_at") ? p["created_at"] : (p.ContainsKey("study_date") ? p["study_date"] : ""));
                    if (dateVal.Length > 10) dateVal = dateVal.Substring(0, 10);
                    string modVal = Convert.ToString(p.ContainsKey("modality") ? p["modality"] : "");
                    string title = Convert.ToString(p.ContainsKey("study_name") ? p["study_name"] : _examLabel + " سابق");
                    string summary = Convert.ToString(p.ContainsKey("summary") ? p["summary"] : (p.ContainsKey("report_summary") ? p["report_summary"] : ""));
                    if (string.IsNullOrWhiteSpace(summary) && p.ContainsKey("report_plain_text"))
                        summary = Convert.ToString(p["report_plain_text"] ?? "");
                    _priors.Add(new PriorItem { title = title, modality = modVal, date = dateVal, summary = (summary ?? "").Trim() });
                }
            }
        }

        void ApplyTemplates(Dictionary<string, object> tpls)
        {
            _personalTemplates.Clear();
            _centerTemplates.Clear();
            if (tpls != null)
            {
                var pList = tpls.ContainsKey("personal") ? tpls["personal"] as System.Collections.ArrayList : null;
                if (pList != null)
                    foreach (Dictionary<string, object> item in pList) _personalTemplates.Add(item);
                var cList = tpls.ContainsKey("center") ? tpls["center"] as System.Collections.ArrayList : null;
                if (cList != null)
                    foreach (Dictionary<string, object> item in cList) _centerTemplates.Add(item);
            }
        }

        public void InsertTemplateByIndex(string scope, int index)
        {
            var list = string.Equals(scope, "center", StringComparison.OrdinalIgnoreCase) ? _centerTemplates : _personalTemplates;
            if (index < 0 || index >= list.Count) return;
            var t = list[index];
            string rawHtml = Convert.ToString(t.ContainsKey("template_body") ? t["template_body"] : "");
            string body = StripHtml(rawHtml);
            InsertHtmlIntoWord(rawHtml, body + "\n");
        }

        public void SaveWordSelectionAsTemplate(string rawTitle, string rawScope)
        {
            try
            {
                string sel = GetWordSelectedText();
                if (string.IsNullOrWhiteSpace(sel)) sel = GetWordFullText();
                if (string.IsNullOrWhiteSpace(sel))
                {
                    MessageBox.Show("حدد نصاً داخل Word أولاً لحفظه كقالب.", "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
                string title = string.IsNullOrWhiteSpace(rawTitle) ? "قالب طبي جديد" : rawTitle.Trim();
                string scope = string.Equals(rawScope, "center", StringComparison.OrdinalIgnoreCase) ? "center" : "personal";
                ApiRequest("POST", "/api/word-addin/studies/" + _cfg.CaseId + "/templates?token=" + Uri.EscapeDataString(_cfg.Token), new
                {
                    title = title,
                    scope = scope,
                    template_body = sel
                });
                LoadContextAsync();
                MessageBox.Show("تم حفظ القالب بنجاح ✓", "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception ex)
            {
                MessageBox.Show("تعذر حفظ القالب:\n" + ex.Message, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        void ApplyPatientRecord(Dictionary<string, object> rec)
        {
            if (rec == null) return;
            var root = rec.ContainsKey("record") && rec["record"] is Dictionary<string, object>
                ? (Dictionary<string, object>)rec["record"]
                : rec;

            var sb = new StringBuilder();
            var pat = root.ContainsKey("patient") ? root["patient"] as Dictionary<string, object> : null;
            if (pat != null)
            {
                string arName = Convert.ToString(pat.ContainsKey("full_name") ? pat["full_name"] : "");
                string enName = Convert.ToString(pat.ContainsKey("english_name") ? pat["english_name"] : "");
                string code = Convert.ToString(pat.ContainsKey("patient_code") ? pat["patient_code"] : "");
                string phone = Convert.ToString(pat.ContainsKey("phone") ? pat["phone"] : "");
                sb.AppendLine("الاسم: " + (!string.IsNullOrWhiteSpace(arName) ? arName : enName));
                if (!string.IsNullOrWhiteSpace(enName) && !string.Equals(arName, enName, StringComparison.OrdinalIgnoreCase))
                    sb.AppendLine("English: " + enName);
                if (!string.IsNullOrWhiteSpace(code)) sb.AppendLine("رقم الملف: " + code);
                if (!string.IsNullOrWhiteSpace(phone)) sb.AppendLine("الهاتف: " + phone);
            }
            var summary = root.ContainsKey("summary") ? root["summary"] as Dictionary<string, object> : null;
            if (summary != null)
            {
                int visits = summary.ContainsKey("total_visits") ? Convert.ToInt32(summary["total_visits"]) : 0;
                int approved = summary.ContainsKey("approved_examinations") ? Convert.ToInt32(summary["approved_examinations"]) : 0;
                sb.AppendLine("الزيارات: " + visits + " · التقارير المعتمدة: " + approved);
            }
            _patientRecordHeader = sb.ToString().Trim();

            _recordNotes.Clear();
            var notes = root.ContainsKey("notes") ? root["notes"] as System.Collections.ArrayList : null;
            if (notes != null)
            {
                foreach (Dictionary<string, object> n in notes)
                {
                    string body = Convert.ToString(n.ContainsKey("note_body") ? n["note_body"] : "");
                    if (string.IsNullOrWhiteSpace(body)) continue;
                    string nType = Convert.ToString(n.ContainsKey("note_type") ? n["note_type"] : "clinical_note");
                    string author = Convert.ToString(n.ContainsKey("author_name") ? n["author_name"] : (n.ContainsKey("created_by_name") ? n["created_by_name"] : ""));
                    string createdAt = Convert.ToString(n.ContainsKey("created_at") ? n["created_at"] : "");
                    if (createdAt.Length > 16) createdAt = createdAt.Substring(0, 16);
                    _recordNotes.Add(new RecordNoteItem { noteType = nType, body = body.Trim(), author = author, createdAt = createdAt });
                }
            }
        }

        public void InsertRecordNoteByIndex(int index)
        {
            if (index < 0 || index >= _recordNotes.Count) return;
            var n = _recordNotes[index];
            string header = !string.IsNullOrWhiteSpace(n.createdAt) ? "[ملاحظة طبية - " + n.createdAt + "]\n" : "";
            InsertTextIntoWord(header + n.body + "\n");
        }

        public void SavePatientRecordNote(string rawBody)
        {
            string body = (rawBody ?? "").Trim();
            if (string.IsNullOrEmpty(body)) return;
            try
            {
                ApiRequest("POST", "/api/word-addin/studies/" + _cfg.CaseId + "/patient-record/notes?token=" + Uri.EscapeDataString(_cfg.Token), new
                {
                    note_type = "clinical_note",
                    note_body = body
                });
                SetStatusBanner("ok", "تم حفظ الملاحظة في الملف الدائم ✓");
                LoadContextAsync();
            }
            catch (Exception ex)
            {
                CrashLogger.Log("SavePatientRecordNote", ex);
                SetStatusBanner("err", "تعذر حفظ الملاحظة: " + ex.Message);
            }
        }

        void SaveLocalCustomSnippetsCache()
        {
            try
            {
                var customs = _snippets.FindAll(x => x.custom);
                Directory.CreateDirectory(Path.GetDirectoryName(_customSnippetsPath));
                File.WriteAllText(_customSnippetsPath, _json.Serialize(customs), Encoding.UTF8);
            }
            catch (Exception ex)
            {
                CrashLogger.Log("SaveLocalCustomSnippetsCache", ex);
            }
        }

        List<SnippetItem> ReadLocalCustomSnippetsCache()
        {
            try
            {
                if (File.Exists(_customSnippetsPath))
                {
                    var loaded = _json.Deserialize<List<SnippetItem>>(File.ReadAllText(_customSnippetsPath, Encoding.UTF8));
                    if (loaded != null)
                    {
                        foreach (var item in loaded) item.custom = true;
                        return loaded;
                    }
                }
            }
            catch (Exception ex)
            {
                CrashLogger.Log("ReadLocalCustomSnippetsCache", ex);
            }
            return new List<SnippetItem>();
        }

        void MergeServerSnippets(Dictionary<string, object> srvRes)
        {
            var serverCustom = new List<SnippetItem>();
            if (srvRes != null && srvRes.ContainsKey("snippets"))
            {
                var arr = srvRes["snippets"] as System.Collections.ArrayList;
                if (arr != null)
                {
                    foreach (Dictionary<string, object> row in arr)
                    {
                        serverCustom.Add(new SnippetItem
                        {
                            id = row.ContainsKey("id") ? Convert.ToInt32(row["id"]) : 0,
                            code = Convert.ToString(row.ContainsKey("code") ? row["code"] : "#"),
                            title = Convert.ToString(row.ContainsKey("title") ? row["title"] : ""),
                            modality = Convert.ToString(row.ContainsKey("modality") ? row["modality"] : "Custom"),
                            text = Convert.ToString(row.ContainsKey("text") ? row["text"] : ""),
                            custom = true
                        });
                    }
                }
            }
            RebuildMergedSnippets(serverCustom);
        }

        void RebuildMergedSnippets(List<SnippetItem> serverCustom)
        {
            var merged = new List<SnippetItem>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            if (serverCustom != null)
            {
                foreach (var s in serverCustom)
                {
                    if (!string.IsNullOrWhiteSpace(s.code) && seen.Add(s.code)) merged.Add(s);
                }
            }
            foreach (var s in ReadLocalCustomSnippetsCache())
            {
                if (!string.IsNullOrWhiteSpace(s.code) && seen.Add(s.code)) merged.Add(s);
            }
            var defaults = _modeDefaultSnippets.Count > 0 ? _modeDefaultSnippets : GetBuiltInDefaultSnippets();
            foreach (var s in defaults)
            {
                if (!string.IsNullOrWhiteSpace(s.code) && seen.Add(s.code)) merged.Add(s);
            }
            _snippets = merged;
        }

        static List<SnippetItem> GetBuiltInDefaultSnippets()
        {
            return new List<SnippetItem>
            {
                new SnippetItem { code = "#nl", title = "Normal Liver", modality = "US/CT", text = "Liver is normal in size, smooth contour, and homogenous parenchymal echotexture/attenuation with no focal lesions." },
                new SnippetItem { code = "#nk", title = "Normal Kidneys", modality = "US/CT", text = "Both kidneys are normal in size, site, and parenchymal thickness with no calculi, masses, or hydronephrosis." },
                new SnippetItem { code = "#nbrain", title = "Normal Brain", modality = "CT/MRI", text = "Normal cerebral and cerebellar parenchyma with no acute intracranial hemorrhage, infarction, or mass effect." },
                new SnippetItem { code = "#nchest", title = "Normal Chest", modality = "CT/X-Ray", text = "Both lung fields are clear with normal cardiomediastinal silhouette and no pleural effusion or pneumothorax." },
                new SnippetItem { code = "#ngb", title = "Normal Gallbladder", modality = "US/CT", text = "Gallbladder is physiologically distended with thin regular wall and clear lumen; no calculi or pericholecystic fluid." },
                new SnippetItem { code = "#nspine", title = "Normal Spine", modality = "MRI/X-Ray", text = "Preserved vertebral body heights, alignment, and intervertebral disc spaces with no significant canal stenosis." },
                new SnippetItem { code = "#imp", title = "Impression Header", modality = "ALL", text = "\nIMPRESSION:\n- Unremarkable examination with no acute radiologic abnormality detected." }
            };
        }

        void LoadSnippets()
        {
            _modeDefaultSnippets = GetBuiltInDefaultSnippets();
            RebuildMergedSnippets(null);
        }

        public void InsertSnippetByIndex(int index)
        {
            if (index < 0 || index >= _snippets.Count) return;
            InsertTextIntoWord((_snippets[index].text ?? "") + "\n");
        }

        public void InsertPriorByIndex(int index)
        {
            if (index < 0 || index >= _priors.Count) return;
            var p = _priors[index];
            string datePart = string.IsNullOrWhiteSpace(p.date) ? "" : " (" + p.date + ")";
            InsertTextIntoWord("\n[" + p.title + datePart + "]\n" + p.summary + "\n");
        }

        public void InsertQuickSnippetCode(string rawCode)
        {
            string code = (rawCode ?? "").Trim();
            if (string.IsNullOrEmpty(code)) return;
            if (!code.StartsWith("#")) code = "#" + code;
            var match = _snippets.Find(x => string.Equals(x.code, code, StringComparison.OrdinalIgnoreCase));
            if (match == null)
            {
                SetStatusBanner("warn", "لم يتم العثور على اختصار بالكود: " + code);
                return;
            }
            InsertTextIntoWord(match.text + "\n");
        }

        public void ExpandSnippetsInWord()
        {
            string attachError;
            if (!EnsureWordAttached(out attachError))
            {
                SetStatusBanner("warn", "توسيع الكل يتطلب اتصال COM — استخدم زر [إدراج] بجانب كل اختصار");
                return;
            }
            int replaced = 0;
            Exception lastErr = null;
            try { _wordApp.Activate(); } catch { }
            try { _wordDoc.Activate(); } catch { }
            foreach (var s in _snippets)
            {
                try
                {
                    dynamic find = _wordDoc.Content.Find;
                    find.ClearFormatting();
                    find.Replacement.ClearFormatting();
                    find.Text = s.code;
                    find.Replacement.Text = (s.text ?? "").Replace("\r\n", "\r").Replace("\n", "\r");
                    if ((bool)find.Execute(Replace: 2)) replaced++;
                }
                catch (Exception ex)
                {
                    lastErr = ex;
                    LogWarning("ExpandSnippetsInWord:" + s.code, ex);
                }
            }
            if (replaced == 0 && lastErr != null)
            {
                SetStatusBanner("warn", "تعذر التوسيع التلقائي في Word — استخدم [إدراج] المباشر");
                return;
            }
            SetStatusBanner("ok", "تم توسيع " + replaced + " اختصار داخل المستند ✓");
        }

        public void AddCustomSnippet(string rawCode, string rawTitle, string rawText)
        {
            string code = (rawCode ?? "").Trim().Replace(" ", "");
            if (string.IsNullOrEmpty(code)) { SetStatusBanner("warn", "يرجى إدخال كود الاختصار."); return; }
            if (!code.StartsWith("#")) code = "#" + code;
            string title = string.IsNullOrWhiteSpace(rawTitle) ? code : rawTitle.Trim();
            string text = (rawText ?? "").Trim();
            if (code.Length < 2 || string.IsNullOrEmpty(text))
            {
                SetStatusBanner("warn", "يرجى إدخال كود ونص الاختصار.");
                return;
            }

            var item = new SnippetItem { id = 0, code = code, title = title, modality = "Custom", text = text, custom = true };
            bool syncedServer = false;
            try
            {
                var res = ApiRequest("POST", "/api/word-addin/studies/" + _cfg.CaseId + "/snippets?token=" + Uri.EscapeDataString(_cfg.Token), new
                {
                    code = code,
                    title = title,
                    modality = "Custom",
                    text = text
                });
                if (res != null && res.ContainsKey("snippet") && res["snippet"] is Dictionary<string, object>)
                {
                    var sObj = (Dictionary<string, object>)res["snippet"];
                    if (sObj.ContainsKey("id")) item.id = Convert.ToInt32(sObj["id"]);
                }
                syncedServer = true;
            }
            catch (Exception ex)
            {
                CrashLogger.Log("AddCustomSnippet.ServerSync", ex);
            }

            _snippets.RemoveAll(x => string.Equals(x.code, code, StringComparison.OrdinalIgnoreCase));
            _snippets.Insert(0, item);
            SaveLocalCustomSnippetsCache();
            SetStatusBanner(syncedServer ? "ok" : "warn", syncedServer ? "تم حفظ الاختصار ومزامنته مع السيرفر ✓" : "تم حفظ الاختصار محلياً (تعذر المزامنة مع السيرفر)");
        }

        public void UpdateSnippet(int index, string rawCode, string rawTitle, string rawText)
        {
            if (index < 0 || index >= _snippets.Count) return;
            string code = (rawCode ?? "").Trim().Replace(" ", "");
            if (string.IsNullOrEmpty(code)) { SetStatusBanner("warn", "يرجى إدخال كود الاختصار."); return; }
            if (!code.StartsWith("#")) code = "#" + code;
            string title = string.IsNullOrWhiteSpace(rawTitle) ? code : rawTitle.Trim();
            string text = (rawText ?? "").Trim();
            if (code.Length < 2 || string.IsNullOrEmpty(text))
            {
                SetStatusBanner("warn", "يرجى إدخال كود ونص الاختصار.");
                return;
            }

            var target = _snippets[index];
            bool syncedServer = false;
            try
            {
                if (target.id > 0)
                {
                    ApiRequest("PUT", "/api/word-addin/studies/" + _cfg.CaseId + "/snippets/" + target.id + "?token=" + Uri.EscapeDataString(_cfg.Token), new
                    {
                        code = code,
                        title = title,
                        modality = target.modality ?? "Custom",
                        text = text
                    });
                }
                else
                {
                    var res = ApiRequest("POST", "/api/word-addin/studies/" + _cfg.CaseId + "/snippets?token=" + Uri.EscapeDataString(_cfg.Token), new
                    {
                        code = code,
                        title = title,
                        modality = "Custom",
                        text = text
                    });
                    if (res != null && res.ContainsKey("snippet") && res["snippet"] is Dictionary<string, object>)
                    {
                        var sObj = (Dictionary<string, object>)res["snippet"];
                        if (sObj.ContainsKey("id")) target.id = Convert.ToInt32(sObj["id"]);
                    }
                }
                syncedServer = true;
            }
            catch (Exception ex)
            {
                CrashLogger.Log("UpdateSnippet.ServerSync", ex);
            }

            target.code = code;
            target.title = title;
            target.text = text;
            target.custom = true;
            SaveLocalCustomSnippetsCache();
            SetStatusBanner(syncedServer ? "ok" : "warn", syncedServer ? "تم تحديث الاختصار بنجاح ✓" : "تم تحديث الاختصار محلياً (تعذر المزامنة مع السيرفر)");
        }

        public void DeleteSnippet(int index)
        {
            if (index < 0 || index >= _snippets.Count) return;
            var target = _snippets[index];
            DialogResult dr = MessageBox.Show(
                "هل تريد حذف الاختصار " + (target.code ?? "") + "؟",
                "تأكيد الحذف — MedCore / Manzouma",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question
            );
            if (dr != DialogResult.Yes) return;
            bool syncedServer = true;
            if (target.id > 0)
            {
                try
                {
                    ApiRequest("DELETE", "/api/word-addin/studies/" + _cfg.CaseId + "/snippets/" + target.id + "?token=" + Uri.EscapeDataString(_cfg.Token));
                }
                catch (Exception ex)
                {
                    syncedServer = false;
                    CrashLogger.Log("DeleteSnippet.ServerSync", ex);
                }
            }
            _snippets.RemoveAt(index);
            SaveLocalCustomSnippetsCache();
            SetStatusBanner(syncedServer ? "ok" : "warn", syncedServer ? "تم حذف الاختصار ✓" : "تم حذف الاختصار محلياً (تعذر الحذف من السيرفر)");
        }

        List<string> CheckClinicalIssues(string text)
        {
            var issues = new List<string>();
            if (string.IsNullOrWhiteSpace(text) || text.Trim().Length < 25)
                issues.Add("نص التقرير قصير جداً أو فارغ.");
            if (string.IsNullOrWhiteSpace(_signatureText))
                issues.Add("اسم الطبيب في التوقيع غير مكتوب.");
            return issues;
        }

        public void RunClinicalGuard()
        {
            try
            {
                var issues = CheckClinicalIssues(GetWordFullText());
                if (issues.Count == 0)
                    MessageBox.Show("التقرير مستوفٍ لشروط الجودة والتوقيع ✓", "فحص الجودة الذكي", MessageBoxButtons.OK, MessageBoxIcon.Information);
                else
                    MessageBox.Show("ملاحظات فحص الجودة:\n- " + string.Join("\n- ", issues.ToArray()), "فحص الجودة الذكي", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            catch (Exception ex)
            {
                MessageBox.Show("تعذر فحص التقرير داخل Word:\n" + ex.Message + "\n(" + GetRuntimeDiagnosticsTag() + ")", "فحص الجودة الذكي", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        void SetStageBadge(string status)
        {
            _stageStatus = (status ?? "draft").ToLowerInvariant();
            PushStateToUi();
        }

        void SetSyncUi(bool ok, string text)
        {
            _syncOk = ok;
            _syncText = text ?? "";
            PushStateToUi();
        }

        static string StripHtml(string html)
        {
            if (string.IsNullOrEmpty(html)) return "";
            string s = Regex.Replace(html, "<br\\s*/?>", "\n", RegexOptions.IgnoreCase);
            s = Regex.Replace(s, "</(p|div|li|h[1-6]|tr)>", "\n", RegexOptions.IgnoreCase);
            s = Regex.Replace(s, "<[^>]+>", "");
            return WebUtility.HtmlDecode(s).Trim();
        }

        static byte[] ReadUnlockedBytes(string path)
        {
            for (int i = 0; i < 6; i++)
            {
                try
                {
                    using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                    using (var ms = new MemoryStream())
                    {
                        fs.CopyTo(ms);
                        return ms.ToArray();
                    }
                }
                catch { Thread.Sleep(120); }
            }
            return null;
        }

        static string Sha256Hex(byte[] bytes)
        {
            using (var sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(bytes);
                var sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }

        void OpenSafeHttpUrl(string rawUrl)
        {
            if (string.IsNullOrWhiteSpace(rawUrl)) return;
            Uri uri;
            if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out uri) ||
                (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            {
                MessageBox.Show("الرابط غير صالح أو غير مدعوم.", "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
        }

        void LogWarning(string context, Exception ex)
        {
            CrashLogger.Log(context, ex);
            try
            {
                string logsDir = Path.Combine(_appDataDir, "logs");
                Directory.CreateDirectory(logsDir);
                string logFile = Path.Combine(logsDir, "native-helper.log");
                File.AppendAllText(logFile, string.Format("[{0:O}] {1}: {2}\r\n", DateTime.Now, context, ex != null ? ex.Message : ""), Encoding.UTF8);
            }
            catch { }
        }

        void CheckAndOfferRecoveryBackup()
        {
            try
            {
                if (!File.Exists(_recoveryPath)) return;
                byte[] recBytes = ReadUnlockedBytes(_recoveryPath);
                if (recBytes == null || recBytes.Length < 100) return;
                string recHash = Sha256Hex(recBytes);
                if (string.Equals(recHash, _lastSyncedHash, StringComparison.OrdinalIgnoreCase)) return;

                DateTime recTime = File.GetLastWriteTime(_recoveryPath);
                DialogResult dr = MessageBox.Show(
                    "تم العثور على نسخة استرداد محلية غير معتمدة لهذه الحالة بتاريخ:\n" +
                    recTime.ToString("yyyy-MM-dd HH:mm:ss") +
                    "\n\nهل تريد استعادة المسودة المحلية بدلاً من نسخة الخادم؟",
                    "استرداد مسودة التقرير — MedCore / Manzouma",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question
                );
                if (dr == DialogResult.Yes)
                {
                    File.WriteAllBytes(_docxPath, recBytes);
                }
            }
            catch { }
        }

        void StartRecoveryBackupTimer()
        {
            _recoveryTimer = new System.Windows.Forms.Timer { Interval = 20000 };
            _recoveryTimer.Tick += (s, ev) =>
            {
                if (_finalized || _closing) return;
                try
                {
                    if (!File.Exists(_docxPath)) return;
                    byte[] bytes = ReadUnlockedBytes(_docxPath);
                    if (bytes == null || bytes.Length < 100) return;
                    Directory.CreateDirectory(_recoveryDir);
                    string tmpPath = _recoveryPath + ".tmp";
                    File.WriteAllBytes(tmpPath, bytes);
                    File.Copy(tmpPath, _recoveryPath, true);
                    try { File.Delete(tmpPath); } catch { }
                }
                catch { }
            };
            _recoveryTimer.Start();
        }

        void ClearRecoveryBackup()
        {
            try
            {
                if (File.Exists(_recoveryPath)) File.Delete(_recoveryPath);
            }
            catch { }
        }

        void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            _closing = true;
            try
            {
                if (_wordConnPoint != null && _wordEventsCookie != 0)
                {
                    _wordConnPoint.Unadvise(_wordEventsCookie);
                    _wordEventsCookie = 0;
                    _wordConnPoint = null;
                }
            }
            catch { }
            try { if (_watcher != null) _watcher.EnableRaisingEvents = false; } catch { }
            try { if (_debounceTimer != null) _debounceTimer.Stop(); } catch { }
            try { if (_wordPollTimer != null) _wordPollTimer.Stop(); } catch { }
            try { if (_recoveryTimer != null) _recoveryTimer.Stop(); } catch { }
            try { if (_topMostTimer != null) _topMostTimer.Stop(); } catch { }
        }

        static string BuildEmbeddedUiHtml()
        {
            return @"<!DOCTYPE html>
<html lang=""ar"" dir=""rtl"">
<head>
<meta http-equiv=""X-UA-Compatible"" content=""IE=edge"" />
<meta charset=""utf-8"" />
<meta name=""viewport"" content=""width=device-width, initial-scale=1"" />
<title>MedCore / Manzouma</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; height: 100%; width: 100%;
    background: #f1f5f9; color: #0f172a;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px; line-height: 1.45;
    overflow-y: auto; overflow-x: hidden;
  }
  .app-shell { display: block; width: 100%; min-height: 100%; }
  .app-top { display: block; width: 100%; }
  .app-body-row { display: block; width: 100%; }
  .app-body-cell { display: block; width: 100%; padding: 8px 8px 48px 8px; overflow-y: auto; }
  #snipList { padding-bottom: 48px; }

  /* Header */
  .topbar {
    background: #0f172a;
    background: -ms-linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
    background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
    color: #ffffff;
    padding: 9px 10px;
    border-bottom: 1px solid #1e293b;
  }
  .topbar-row { display: table; width: 100%; }
  .topbar-right { display: table-cell; vertical-align: middle; text-align: right; }
  .topbar-left { display: table-cell; vertical-align: middle; text-align: left; white-space: nowrap; }
  .brand { font-size: 13px; font-weight: 700; color: #ffffff; letter-spacing: 0.1px; }
  .brand-sub { font-size: 10px; color: #94a3b8; margin-top: 1px; }
  .pill-btn {
    display: inline-block; padding: 3px 8px; border-radius: 999px;
    font-size: 10.5px; font-weight: 700; cursor: pointer; border: 1px solid rgba(255,255,255,0.18);
    background: rgba(255,255,255,0.1); color: #e2e8f0; margin-right: 4px;
    transition: background 0.15s ease;
  }
  .pill-btn:hover { background: rgba(255,255,255,0.2); }
  .pill-btn.pin-on { background: #0d9488; border-color: #14b8a6; color: #ffffff; }
  .sync-pill {
    display: inline-block; padding: 3px 8px; border-radius: 999px;
    font-size: 10.5px; font-weight: 700;
    background: rgba(20,184,166,0.18); color: #99f6e4; border: 1px solid rgba(45,212,191,0.35);
  }
  .sync-pill.err { background: rgba(239,68,68,0.2); color: #fecaca; border-color: rgba(248,113,113,0.45); }

  /* Card */
  .card {
    background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px;
    padding: 10px; margin-bottom: 8px;
    box-shadow: 0 1px 3px rgba(15,23,42,0.06);
  }
  .case-head { display: table; width: 100%; margin-bottom: 4px; }
  .case-name { display: table-cell; font-size: 14px; font-weight: 700; color: #0f172a; vertical-align: middle; }
  .case-stage-cell { display: table-cell; text-align: left; vertical-align: middle; white-space: nowrap; }
  .stage-badge {
    display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 700;
  }
  .stage-draft { background: #e0f2fe; color: #075985; border: 1px solid #bae6fd; }
  .stage-partial { background: #fef3c7; color: #92400e; border: 1px solid #fde68a; }
  .stage-final { background: #d1fae5; color: #065f46; border: 1px solid #a7f3d0; }
  .case-meta { font-size: 11px; color: #64748b; margin-bottom: 8px; word-wrap: break-word; }

  .physio-banner {
    padding: 6px 8px; border-radius: 7px; font-size: 11px; font-weight: 700; text-align: center;
    background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe; margin-bottom: 8px;
  }
  .physio-banner.urgent { background: #fee2e2; color: #991b1b; border-color: #fecaca; }

  .sig-row { display: table; width: 100%; margin-bottom: 8px; }
  .sig-lbl { display: table-cell; width: 46px; font-size: 11px; font-weight: 700; color: #475569; vertical-align: middle; }
  .sig-inp-cell { display: table-cell; vertical-align: middle; }

  .inp, .sel, .txt {
    width: 100%; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 7px;
    background: #f8fafc; color: #0f172a; font-family: inherit; font-size: 11.5px;
    outline: none;
  }
  .inp:focus, .sel:focus, .txt:focus { border-color: #0d9488; background: #ffffff; }
  .txt { resize: vertical; min-height: 46px; }

  /* Action Grids */
  .grid-4, .grid-3, .grid-2 { display: table; width: 100%; table-layout: fixed; border-spacing: 4px 0; margin: 0 -4px 6px -4px; }
  .g-cell { display: table-cell; vertical-align: middle; }

  .btn {
    display: block; width: 100%; padding: 7px 6px; border-radius: 7px;
    font-family: inherit; font-size: 11.5px; font-weight: 700; text-align: center;
    cursor: pointer; border: 1px solid transparent;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .btn-draft { background: #f1f5f9; color: #1e293b; border-color: #cbd5e1; }
  .btn-draft:hover { background: #e2e8f0; }
  .btn-partial { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
  .btn-partial:hover { background: #fde68a; }
  .btn-final { background: #0f766e; color: #ffffff; border-color: #0f766e; }
  .btn-final:hover { background: #0d9488; }
  .btn-print { background: #1e293b; color: #ffffff; border-color: #1e293b; }
  .btn-print:hover { background: #334155; }
  .btn-soft { background: #f8fafc; color: #334155; border-color: #cbd5e1; font-size: 11px; padding: 6px 5px; }
  .btn-soft:hover { background: #e2e8f0; }
  .btn-pacs { background: #f0fdfa; color: #0f766e; border-color: #99f6e4; font-size: 11px; padding: 6px 5px; }
  .btn-pacs:hover { background: #ccfbf1; }
  .btn-spec { background: #eef2ff; color: #3730a3; border-color: #c7d2fe; font-size: 11px; padding: 6px 5px; }
  .btn-spec:hover { background: #e0e7ff; }

  .hint { font-size: 10.5px; color: #64748b; text-align: center; margin-top: 2px; }

  /* Tabs */
  .tabs {
    display: table; width: 100%; table-layout: fixed;
    background: #ffffff; border: 1px solid #e2e8f0; border-radius: 9px;
    padding: 3px; margin-bottom: 8px;
  }
  .tab-cell { display: table-cell; padding: 0 2px; }
  .tab-btn {
    display: block; width: 100%; padding: 6px 2px; border: 0; border-radius: 6px;
    background: transparent; color: #475569; font-family: inherit; font-size: 11px; font-weight: 700;
    cursor: pointer; text-align: center;
  }
  .tab-btn:hover { background: #f1f5f9; color: #0f172a; }
  .tab-btn.active { background: #0f766e; color: #ffffff; }

  .tab-panel { display: none; }
  .tab-panel.active { display: block; }

  /* Scope Switch & Pills */
  .scope-row { display: table; width: 100%; margin-bottom: 6px; }
  .scope-btn {
    display: table-cell; width: 50%; padding: 5px; text-align: center; font-size: 11px; font-weight: 700;
    background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; cursor: pointer;
  }
  .scope-btn.active { background: #0f172a; color: #ffffff; border-color: #0f172a; }

  /* List Cards */
  .item-card {
    display: block; width: 100%; text-align: right;
    background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px;
    padding: 8px 10px; margin-bottom: 6px; cursor: pointer;
    box-shadow: 0 1px 2px rgba(15,23,42,0.03);
    transition: background 0.12s ease, border-color 0.12s ease;
  }
  .item-card:hover { background: #f0fdfa; border-color: #5eead4; }
  .item-title { font-size: 11.5px; font-weight: 700; color: #0f172a; margin-bottom: 2px; }
  .item-code {
    display: inline-block; padding: 1px 6px; border-radius: 4px;
    background: #e0f2fe; color: #0369a1; font-family: Consolas, monospace; font-size: 10.5px;
    margin-left: 5px; direction: ltr;
  }
  .item-mod {
    display: inline-block; padding: 1px 5px; border-radius: 4px;
    background: #f1f5f9; color: #475569; font-size: 10px; margin-left: 4px;
  }
  .item-body { font-size: 10.5px; color: #64748b; word-wrap: break-word; }
  .item-actions { margin-top: 6px; padding-top: 5px; border-top: 1px dashed #e2e8f0; text-align: left; }
  .mini-btn {
    display: inline-block; padding: 3px 8px; border-radius: 5px; font-family: inherit;
    font-size: 10.5px; font-weight: 700; cursor: pointer; border: 1px solid #cbd5e1;
    background: #f8fafc; color: #334155; margin-right: 4px;
  }
  .mini-btn:hover { background: #e2e8f0; }
  .mini-btn-ins { background: #0f766e; border-color: #0f766e; color: #ffffff; }
  .mini-btn-ins:hover { background: #0d9488; }
  .mini-btn-del { background: #fef2f2; border-color: #fecaca; color: #b91c1c; }
  .mini-btn-del:hover { background: #fee2e2; }
  .status-banner {
    padding: 7px 10px; font-size: 11px; font-weight: 700; text-align: center;
    border-bottom: 1px solid #e2e8f0;
  }
  .sb-ok { background: #ecfdf5; color: #065f46; border-bottom-color: #a7f3d0; }
  .sb-warn { background: #fffbeb; color: #92400e; border-bottom-color: #fde68a; }
  .sb-err { background: #fef2f2; color: #991b1b; border-bottom-color: #fecaca; }
  .err-box {
    background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px;
    padding: 10px; color: #991b1b; font-size: 11px; text-align: center; margin-bottom: 8px;
  }
  .empty-box { text-align: center; color: #94a3b8; font-size: 11px; padding: 14px 8px; }

  .record-pre {
    white-space: pre-wrap; word-wrap: break-word; font-family: inherit; font-size: 11.5px;
    color: #1e293b; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;
    padding: 9px; margin: 0 0 8px 0;
  }
  .mb6 { margin-bottom: 6px; }
  .hidden { display: none !important; }
</style>
</head>
<body>
<div class=""app-shell"">
  <div class=""app-top"">
    <div class=""topbar"">
      <div class=""topbar-row"">
        <div class=""topbar-right"">
          <div class=""brand"" id=""brandTitle"">⚡ المساعد الطبي الذكي</div>
          <div class=""brand-sub"" id=""diagTag"">MedCore / Manzouma</div>
        </div>
        <div class=""topbar-left"">
          <span class=""sync-pill"" id=""syncPill"">جاري التحميل...</span>
          <button type=""button"" class=""pill-btn pin-on"" id=""pinBtn"" onclick=""onTogglePin()"" title=""تثبيت النافذة فوق Word"">📌 مثبت</button>
        </div>
      </div>
    </div>
    <div class=""status-banner hidden"" id=""statusBanner""></div>
  </div>

  <div class=""app-body-row"">
    <div class=""app-body-cell"">
      <!-- Case Card -->
      <div class=""card"">
        <div class=""case-head"">
          <div class=""case-name"" id=""patientName"">جاري تحميل بيانات الحالة...</div>
          <div class=""case-stage-cell""><span class=""stage-badge stage-draft"" id=""stageBadge"">قيد التحميل</span></div>
        </div>
        <div class=""case-meta"" id=""metaText"">—</div>
        <div class=""physio-banner hidden"" id=""physioBanner""></div>

        <div class=""sig-row"">
          <div class=""sig-lbl"">التوقيع:</div>
          <div class=""sig-inp-cell"">
            <input type=""text"" class=""inp"" id=""sigInput"" placeholder=""اسم الطبيب الموقّع..."" oninput=""onSigChange()"" onchange=""onSigChange()"" />
          </div>
        </div>

        <div class=""grid-4"">
          <div class=""g-cell""><button type=""button"" class=""btn btn-draft"" onclick=""callExt('SyncReport','draft')"">Draft</button></div>
          <div class=""g-cell""><button type=""button"" class=""btn btn-partial"" onclick=""callExt('SyncReport','partial')"">Partial</button></div>
          <div class=""g-cell""><button type=""button"" class=""btn btn-final"" id=""btnFinal"" onclick=""callExt('FinalizeReport')"">اعتماد ✓</button></div>
          <div class=""g-cell""><button type=""button"" class=""btn btn-print"" onclick=""callExt('PrintFinalReport')"">Print 🖨</button></div>
        </div>

        <div class=""grid-3"">
          <div class=""g-cell""><button type=""button"" class=""btn btn-soft"" onclick=""callExt('RunClinicalGuard')"">🛡 فحص الجودة</button></div>
          <div class=""g-cell"" id=""midSlotCell"">
            <button type=""button"" class=""btn btn-pacs hidden"" id=""btnPacs"" onclick=""callExt('OpenPacs')"">🩻 صور PACS</button>
            <button type=""button"" class=""btn btn-spec hidden"" id=""btnSpecialty"" onclick=""callExt('RunSpecialtyAction')""></button>
          </div>
          <div class=""g-cell""><button type=""button"" class=""btn btn-soft"" onclick=""callExt('RefreshContext')"">↻ تحديث</button></div>
        </div>

        <div class=""hint"">يتم الحفظ والمزامنة تلقائياً عند الضغط على Ctrl+S داخل Word</div>
      </div>

      <!-- Tabs -->
      <div class=""tabs"">
        <div class=""tab-cell""><button type=""button"" class=""tab-btn active"" id=""tabBtn_templates"" onclick=""switchTab('templates')"">القوالب (<span id=""cntTpl"">0</span>)</button></div>
        <div class=""tab-cell""><button type=""button"" class=""tab-btn"" id=""tabBtn_snippets"" onclick=""switchTab('snippets')"">الاختصارات #</button></div>
        <div class=""tab-cell""><button type=""button"" class=""tab-btn"" id=""tabBtn_priors"" onclick=""switchTab('priors')""><span id=""lblPriorTab"">السابقة</span> (<span id=""cntPriors"">0</span>)</button></div>
        <div class=""tab-cell""><button type=""button"" class=""tab-btn"" id=""tabBtn_record"" onclick=""switchTab('record')"">الملف الدائم</button></div>
      </div>

      <!-- Panel: Templates -->
      <div class=""tab-panel active"" id=""panel_templates"">
        <div class=""card"">
          <div class=""scope-row"">
            <div class=""scope-btn active"" id=""scopePersonal"" onclick=""setScope('personal')"">قوالبي (<span id=""cntPersonal"">0</span>)</div>
            <div class=""scope-btn"" id=""scopeCenter"" onclick=""setScope('center')"">المركز (<span id=""cntCenter"">0</span>)</div>
          </div>
          <div class=""mb6"">
            <select class=""sel"" id=""modFilter"" onchange=""renderTemplates()"">
              <option value="""">كل التخصصات</option>
              <option value=""CT"">CT</option>
              <option value=""MRI"">MRI</option>
              <option value=""US"">US</option>
              <option value=""X-Ray"">X-Ray</option>
            </select>
          </div>
          <div class=""grid-2"">
            <div class=""g-cell"" style=""width:62%;""><input type=""text"" class=""inp"" id=""newTplTitle"" placeholder=""عنوان القالب الجديد..."" /></div>
            <div class=""g-cell"" style=""width:38%;""><button type=""button"" class=""btn btn-final"" onclick=""onSaveTemplate()"">＋ حفظ المحدد</button></div>
          </div>
        </div>
        <div id=""tplList""></div>
      </div>

      <!-- Panel: Snippets -->
      <div class=""tab-panel"" id=""panel_snippets"">
        <div class=""card"">
          <div class=""grid-3"">
            <div class=""g-cell"" style=""width:40%;""><input type=""text"" class=""inp"" id=""quickCode"" dir=""ltr"" placeholder=""#nl"" onkeydown=""if(event.keyCode===13)onInsertQuickCode()"" /></div>
            <div class=""g-cell"" style=""width:25%;""><button type=""button"" class=""btn btn-final"" onclick=""onInsertQuickCode()"">إدراج</button></div>
            <div class=""g-cell"" style=""width:35%;""><button type=""button"" class=""btn btn-print"" onclick=""callExt('ExpandSnippetsInWord')"">توسيع الكل</button></div>
          </div>
        </div>
        <div class=""card"" id=""snippetFormCard"">
          <div style=""font-size:11px;font-weight:700;color:#334155;margin-bottom:6px;"" id=""snipFormTitle"">＋ إضافة اختصار خاص جديد</div>
          <div class=""grid-2"">
            <div class=""g-cell"" style=""width:32%;""><input type=""text"" class=""inp"" id=""custCode"" dir=""ltr"" value=""#"" placeholder=""#code"" /></div>
            <div class=""g-cell"" style=""width:68%;""><input type=""text"" class=""inp"" id=""custTitle"" placeholder=""اسم الاختصار..."" /></div>
          </div>
          <div class=""mb6""><textarea class=""txt"" id=""custText"" placeholder=""النص الطبي الذي سيتم إدراجه...""></textarea></div>
          <div class=""grid-2"">
            <div class=""g-cell"" style=""width:70%;""><button type=""button"" class=""btn btn-final"" id=""snipSubmitBtn"" onclick=""onSubmitSnippetForm()"">حفظ الاختصار</button></div>
            <div class=""g-cell hidden"" id=""snipCancelCell"" style=""width:30%;""><button type=""button"" class=""btn btn-soft"" onclick=""onCancelEditSnippet()"">إلغاء</button></div>
          </div>
        </div>
        <div id=""snipList""></div>
      </div>

      <!-- Panel: Priors -->
      <div class=""tab-panel"" id=""panel_priors"">
        <div id=""priorsList""></div>
      </div>

      <!-- Panel: Patient Record -->
      <div class=""tab-panel"" id=""panel_record"">
        <div id=""recordErrBox"" class=""hidden""></div>
        <div class=""card"">
          <pre class=""record-pre"" id=""recordHeaderBox"">جاري تحميل بطاقة المريض...</pre>
          <div class=""mb6""><textarea class=""txt"" id=""recordNote"" placeholder=""أضف ملاحظة طبية للملف الدائم...""></textarea></div>
          <button type=""button"" class=""btn btn-final"" onclick=""onSaveRecordNote()"">حفظ ملاحظة بالملف الدائم</button>
        </div>
        <div id=""recordNotesList""></div>
      </div>
    </div>
  </div>
</div>

<script>
var APP = {
  state: null,
  activeTab: 'templates',
  tplScope: 'personal',
  editingSnippetIndex: -1
};

function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/""/g, '&quot;');
}

function showStatus(msg, type) {
  try {
    var sb = document.getElementById('statusBanner');
    if (!sb) return;
    if (!msg) {
      sb.className = 'status-banner hidden';
      sb.innerText = '';
      return;
    }
    var cls = type === 'err' ? 'sb-err' : (type === 'warn' ? 'sb-warn' : 'sb-ok');
    sb.innerText = String(msg);
    sb.className = 'status-banner ' + cls;
  } catch (e) {}
}

function reportJsError(prefix, e) {
  var msg = (e && e.message) ? e.message : String(e || 'unknown');
  showStatus('خطأ في الواجهة: ' + msg, 'err');
  try { window.external.LogError('JS:' + prefix + ': ' + msg); } catch (_) {}
}

function callExt(fn, a, b, c, d) {
  try {
    if (!window.external) return;
    if (fn === 'SyncReport') window.external.SyncReport(a);
    else if (fn === 'FinalizeReport') window.external.FinalizeReport();
    else if (fn === 'PrintFinalReport') window.external.PrintFinalReport();
    else if (fn === 'RunClinicalGuard') window.external.RunClinicalGuard();
    else if (fn === 'OpenPacs') window.external.OpenPacs();
    else if (fn === 'RunSpecialtyAction') window.external.RunSpecialtyAction();
    else if (fn === 'RefreshContext') window.external.RefreshContext();
    else if (fn === 'SetSignature') window.external.SetSignature(a);
    else if (fn === 'ToggleTopMost') window.external.ToggleTopMost();
    else if (fn === 'InsertTemplate') window.external.InsertTemplate(a, b);
    else if (fn === 'SaveSelectionAsTemplate') window.external.SaveSelectionAsTemplate(a, b);
    else if (fn === 'InsertSnippetByIndex') window.external.InsertSnippetByIndex(a);
    else if (fn === 'InsertQuickSnippetCode') window.external.InsertQuickSnippetCode(a);
    else if (fn === 'ExpandSnippetsInWord') window.external.ExpandSnippetsInWord();
    else if (fn === 'AddCustomSnippet') window.external.AddCustomSnippet(a, b, c);
    else if (fn === 'UpdateSnippet') window.external.UpdateSnippet(a, b, c, d);
    else if (fn === 'DeleteSnippet') window.external.DeleteSnippet(a);
    else if (fn === 'InsertPriorByIndex') window.external.InsertPriorByIndex(a);
    else if (fn === 'InsertRecordNoteByIndex') window.external.InsertRecordNoteByIndex(a);
    else if (fn === 'SavePatientNote') window.external.SavePatientNote(a);
  } catch (e) {
    reportJsError(fn, e);
  }
}

function switchTab(name) {
  APP.activeTab = name;
  var names = ['templates', 'snippets', 'priors', 'record'];
  for (var i = 0; i < names.length; i++) {
    var n = names[i];
    var btn = document.getElementById('tabBtn_' + n);
    var pnl = document.getElementById('panel_' + n);
    if (btn) btn.className = 'tab-btn' + (n === name ? ' active' : '');
    if (pnl) pnl.className = 'tab-panel' + (n === name ? ' active' : '');
  }
}

function setScope(sc) {
  APP.tplScope = sc;
  document.getElementById('scopePersonal').className = 'scope-btn' + (sc === 'personal' ? ' active' : '');
  document.getElementById('scopeCenter').className = 'scope-btn' + (sc === 'center' ? ' active' : '');
  renderTemplates();
}

function onTogglePin() { callExt('ToggleTopMost'); }
function onSigChange() { callExt('SetSignature', document.getElementById('sigInput').value || ''); }

function onSaveTemplate() {
  var inp = document.getElementById('newTplTitle');
  callExt('SaveSelectionAsTemplate', inp.value || '', APP.tplScope);
  inp.value = '';
}

function onInsertQuickCode() {
  var inp = document.getElementById('quickCode');
  var val = (inp.value || '').replace(/^\s+|\s+$/g, '');
  if (!val) return;
  callExt('InsertQuickSnippetCode', val);
  inp.value = '';
}

function onSubmitSnippetForm() {
  try {
    var c = document.getElementById('custCode');
    var t = document.getElementById('custTitle');
    var b = document.getElementById('custText');
    if (APP.editingSnippetIndex >= 0) {
      callExt('UpdateSnippet', APP.editingSnippetIndex, c.value || '', t.value || '', b.value || '');
      onCancelEditSnippet();
    } else {
      callExt('AddCustomSnippet', c.value || '', t.value || '', b.value || '');
      c.value = '#'; t.value = ''; b.value = '';
    }
  } catch (e) {
    reportJsError('onSubmitSnippetForm', e);
  }
}

function insertSnippetByIdx(idx) {
  try {
    callExt('InsertSnippetByIndex', Number(idx));
  } catch (e) {
    reportJsError('insertSnippetByIdx', e);
  }
}

function editSnippetByIdx(idx) {
  try {
    var nIdx = Number(idx);
    var st = APP.state;
    if (!st || !st.snippets || nIdx < 0 || nIdx >= st.snippets.length) return;
    var s = st.snippets[nIdx];
    APP.editingSnippetIndex = nIdx;
    document.getElementById('custCode').value = s.code || '#';
    document.getElementById('custTitle').value = s.title || '';
    document.getElementById('custText').value = s.text || '';
    document.getElementById('snipFormTitle').innerText = '✎ تعديل الاختصار: ' + (s.code || '');
    document.getElementById('snipSubmitBtn').innerText = 'حفظ التعديل ✓';
    document.getElementById('snipCancelCell').className = 'g-cell';
    try { document.getElementById('snippetFormCard').scrollIntoView(true); } catch (ex) {}
  } catch (e) {
    reportJsError('editSnippetByIdx', e);
  }
}

function onCancelEditSnippet() {
  try {
    APP.editingSnippetIndex = -1;
    document.getElementById('custCode').value = '#';
    document.getElementById('custTitle').value = '';
    document.getElementById('custText').value = '';
    document.getElementById('snipFormTitle').innerText = '＋ إضافة اختصار خاص جديد';
    document.getElementById('snipSubmitBtn').innerText = 'حفظ الاختصار';
    document.getElementById('snipCancelCell').className = 'g-cell hidden';
  } catch (e) {
    reportJsError('onCancelEditSnippet', e);
  }
}

function deleteSnippetByIdx(idx) {
  try {
    var nIdx = Number(idx);
    if (APP.editingSnippetIndex === nIdx) onCancelEditSnippet();
    callExt('DeleteSnippet', nIdx);
  } catch (e) {
    reportJsError('deleteSnippetByIdx', e);
  }
}

function onSaveRecordNote() {
  var inp = document.getElementById('recordNote');
  var val = (inp.value || '').replace(/^\s+|\s+$/g, '');
  if (!val) return;
  callExt('SavePatientNote', val);
  inp.value = '';
}

function renderTemplates() {
  var st = APP.state;
  if (!st) return;
  var list = APP.tplScope === 'center' ? (st.centerTemplates || []) : (st.personalTemplates || []);
  var mod = (document.getElementById('modFilter').value || '').toUpperCase();
  var html = '';
  for (var i = 0; i < list.length; i++) {
    var item = list[i];
    if (mod && String(item.modality || '').toUpperCase() !== mod) continue;
    html += '<button type=""button"" class=""item-card"" onclick=""callExt(\'InsertTemplate\',\'' + APP.tplScope + '\',' + item.index + ')"">' +
      '<div class=""item-title"">' + (item.modality ? '<span class=""item-mod"">' + esc(item.modality) + '</span>' : '') + esc(item.title) + '</div>' +
      '<div class=""item-body"">' + esc(item.preview) + '</div>' +
      '</button>';
  }
  if (!html) html = '<div class=""empty-box"">لا توجد قوالب مطابقة حالياً. حدد نصاً في Word واضغط ""حفظ المحدد"".</div>';
  document.getElementById('tplList').innerHTML = html;
}

function renderSnippets() {
  var st = APP.state;
  if (!st) return;
  var list = st.snippets || [];
  var html = '';
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    var preview = s.text && s.text.length > 95 ? s.text.substring(0, 95) + '...' : (s.text || '');
    html += '<div class=""item-card"" style=""cursor:default;"">' +
      '<div class=""item-title""><span class=""item-code"">' + esc(s.code) + '</span>' + esc(s.title) + '</div>' +
      '<div class=""item-body"">' + esc(preview) + '</div>' +
      '<div class=""item-actions"">' +
        '<button type=""button"" class=""mini-btn mini-btn-ins"" onclick=""insertSnippetByIdx(' + i + ')"">إدراج</button>' +
        '<button type=""button"" class=""mini-btn"" onclick=""editSnippetByIdx(' + i + ')"">تعديل</button>' +
        '<button type=""button"" class=""mini-btn mini-btn-del"" onclick=""deleteSnippetByIdx(' + i + ')"">حذف</button>' +
      '</div>' +
      '</div>';
  }
  if (!html) html = '<div class=""empty-box"">لا توجد اختصارات متاحة. أضف اختصاراً جديداً من النموذج أعلاه.</div>';
  document.getElementById('snipList').innerHTML = html;
}

function renderPriors() {
  var st = APP.state;
  if (!st) return;
  if (st.priorsError) {
    document.getElementById('priorsList').innerHTML =
      '<div class=""err-box""><div class=""mb6"">' + esc(st.priorsError) + '</div>' +
      '<button type=""button"" class=""mini-btn mini-btn-ins"" onclick=""callExt(\'RefreshContext\')"">↻ إعادة المحاولة</button></div>';
    return;
  }
  var list = st.priors || [];
  var html = '';
  for (var i = 0; i < list.length; i++) {
    var p = list[i];
    var preview = p.summary && p.summary.length > 130 ? p.summary.substring(0, 130) + '...' : (p.summary || '');
    html += '<div class=""item-card"" style=""cursor:default;"">' +
      '<div class=""item-title"">' + (p.modality ? '<span class=""item-mod"">' + esc(p.modality) + '</span>' : '') + esc(p.title) + (p.date ? ' <span class=""item-mod"">' + esc(p.date) + '</span>' : '') + '</div>' +
      '<div class=""item-body"">' + esc(preview || 'لا يوجد ملخص مكتوب لهذا الفحص.') + '</div>' +
      '<div class=""item-actions"">' +
        '<button type=""button"" class=""mini-btn mini-btn-ins"" onclick=""callExt(\'InsertPriorByIndex\',' + p.index + ')"">إدراج في Word</button>' +
      '</div>' +
      '</div>';
  }
  if (!html) html = '<div class=""empty-box"">لا توجد فحوصات سابقة مسجلة لهذا المريض.</div>';
  document.getElementById('priorsList').innerHTML = html;
}

function renderRecord() {
  var st = APP.state;
  if (!st) return;
  var errEl = document.getElementById('recordErrBox');
  if (st.recordError) {
    errEl.className = 'err-box';
    errEl.innerHTML = '<div class=""mb6"">' + esc(st.recordError) + '</div>' +
      '<button type=""button"" class=""mini-btn mini-btn-ins"" onclick=""callExt(\'RefreshContext\')"">↻ إعادة المحاولة</button>';
  } else {
    errEl.className = 'hidden';
    errEl.innerHTML = '';
  }
  document.getElementById('recordHeaderBox').innerText = st.patientRecordHeader || 'لا توجد بيانات بطاقة مريض متاحة حالياً.';
  var notes = st.recordNotes || [];
  var html = '';
  for (var i = 0; i < notes.length; i++) {
    var n = notes[i];
    html += '<div class=""item-card"" style=""cursor:default;"">' +
      '<div class=""item-title"">' + esc(n.author || 'ملاحظة طبية') + (n.createdAt ? ' <span class=""item-mod"">' + esc(n.createdAt) + '</span>' : '') + '</div>' +
      '<div class=""item-body"">' + esc(n.body) + '</div>' +
      '<div class=""item-actions"">' +
        '<button type=""button"" class=""mini-btn mini-btn-ins"" onclick=""callExt(\'InsertRecordNoteByIndex\',' + n.index + ')"">إدراج في Word</button>' +
      '</div>' +
      '</div>';
  }
  if (!html) html = '<div class=""empty-box"">لا توجد ملاحظات مسجلة في الملف الدائم حتى الآن.</div>';
  document.getElementById('recordNotesList').innerHTML = html;
}

function renderApp(jsonStr) {
  try {
    var st = JSON.parse(jsonStr);
    APP.state = st;
    document.getElementById('brandTitle').innerText = '⚡ ' + (st.uiTitle || 'المساعد الطبي الذكي');
    document.getElementById('diagTag').innerText = 'MedCore · ' + (st.diagTag || '');

    var syncPill = document.getElementById('syncPill');
    syncPill.innerText = st.syncText || '';
    syncPill.className = 'sync-pill' + (st.syncOk ? '' : ' err');

    var sb = document.getElementById('statusBanner');
    if (st.statusBannerText) {
      var sbType = st.statusBannerType === 'err' ? 'sb-err' : (st.statusBannerType === 'warn' ? 'sb-warn' : 'sb-ok');
      sb.innerText = st.statusBannerText;
      sb.className = 'status-banner ' + sbType;
    } else {
      sb.className = 'status-banner hidden';
    }

    var pinBtn = document.getElementById('pinBtn');
    pinBtn.className = 'pill-btn' + (st.topMost ? ' pin-on' : '');
    pinBtn.innerText = st.topMost ? '📌 مثبت' : '📌 حر';

    document.getElementById('patientName').innerText = st.patientName || '—';
    document.getElementById('metaText').innerText = st.metaText || '—';

    var stg = String(st.stageStatus || 'draft').toLowerCase();
    var badge = document.getElementById('stageBadge');
    if (stg === 'completed' || stg === 'final') {
      badge.innerText = 'معتمد Final ✓';
      badge.className = 'stage-badge stage-final';
    } else if (stg === 'partial') {
      badge.innerText = 'مبدئي Partial';
      badge.className = 'stage-badge stage-partial';
    } else {
      badge.innerText = 'مسودة Draft';
      badge.className = 'stage-badge stage-draft';
    }

    var sigInp = document.getElementById('sigInput');
    if (document.activeElement !== sigInp && st.signature !== undefined) {
      sigInp.value = st.signature || '';
    }

    document.getElementById('btnFinal').innerText = st.approveBtn || 'اعتماد ✓';
    document.getElementById('lblPriorTab').innerText = st.priorLabel || 'السابقة';

    var pb = document.getElementById('physioBanner');
    if (st.physioBannerText) {
      pb.innerText = st.physioBannerText;
      pb.className = 'physio-banner' + (st.physioBannerUrgent ? ' urgent' : '');
    } else {
      pb.className = 'physio-banner hidden';
    }

    var pacsBtn = document.getElementById('btnPacs');
    var specBtn = document.getElementById('btnSpecialty');
    var midCell = document.getElementById('midSlotCell');
    if (st.pacsEnabled) {
      pacsBtn.className = 'btn btn-pacs';
      specBtn.className = 'btn btn-spec hidden';
      midCell.className = 'g-cell';
    } else if (st.specialtyActionLabel) {
      pacsBtn.className = 'btn btn-pacs hidden';
      specBtn.innerText = st.specialtyActionLabel;
      specBtn.className = 'btn btn-spec';
      midCell.className = 'g-cell';
    } else {
      pacsBtn.className = 'btn btn-pacs hidden';
      specBtn.className = 'btn btn-spec hidden';
      midCell.className = 'g-cell hidden';
    }

    var pCount = (st.personalTemplates || []).length;
    var cCount = (st.centerTemplates || []).length;
    document.getElementById('cntPersonal').innerText = String(pCount);
    document.getElementById('cntCenter').innerText = String(cCount);
    document.getElementById('cntTpl').innerText = String(pCount + cCount);
    document.getElementById('cntPriors').innerText = String((st.priors || []).length);

    renderTemplates();
    renderSnippets();
    renderPriors();
    renderRecord();
  } catch (e) {}
}

window.onload = function() {
  try {
    if (window.external) {
      var initialJson = window.external.GetInitialStateJson();
      if (initialJson) renderApp(initialJson);
    }
  } catch (e) {
    reportJsError('onload', e);
  }
};
</script>
</body>
</html>";
        }
    }
}
