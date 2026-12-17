using System;
using System.Collections.Generic;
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
using System.Diagnostics;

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
        public string code { get; set; }
        public string title { get; set; }
        public string modality { get; set; }
        public string text { get; set; }
        public bool custom { get; set; }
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

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            if (args.Length > 0 && args[0] == "--self-test")
            {
                Console.WriteLine("{\"ok\":true,\"runtime\":\"net4-winforms\",\"win7Compatible\":true}");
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
        readonly object _syncLock = new object();
        string _lastSyncedHash = "";
        volatile bool _finalized = false;
        volatile bool _closing = false;
        string _pacsUrl = "";

        // UI Controls
        Label _lblBrand;
        Label _lblPatientName;
        Label _lblMeta;
        Label _lblPhysioBanner;
        Label _lblStageBadge;
        Label _lblSyncStatus;
        TextBox _txtSignature;
        Button _btnFinal;
        Button _btnPacs;
        Button _btnSpecialtyAction;
        TabControl _tabs;
        TabPage _tabPriors;
        string _effectiveMode = "radiology";
        FlowLayoutPanel _tplListPanel;
        RadioButton _rbPersonalTpl;
        RadioButton _rbCenterTpl;
        ComboBox _cmbModFilter;
        TextBox _txtNewTplTitle;
        FlowLayoutPanel _snipListPanel;
        TextBox _txtQuickCode;
        TextBox _txtCustomCode;
        TextBox _txtCustomTitle;
        TextBox _txtCustomText;
        FlowLayoutPanel _priorsPanel;
        RichTextBox _rtbRecord;
        TextBox _txtRecordNote;

        List<Dictionary<string, object>> _personalTemplates = new List<Dictionary<string, object>>();
        List<Dictionary<string, object>> _centerTemplates = new List<Dictionary<string, object>>();
        List<SnippetItem> _snippets = new List<SnippetItem>();

        public CompanionForm(LaunchConfig cfg)
        {
            _cfg = cfg;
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
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
            Font = new Font("Segoe UI", 9f);
            BackColor = Color.FromArgb(248, 250, 252);
            ForeColor = Color.FromArgb(15, 23, 42);
            FormBorderStyle = FormBorderStyle.SizableToolWindow;
            StartPosition = FormStartPosition.Manual;

            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(area.Left, area.Top);
            Size = new Size(380, area.Height);
            MinimumSize = new Size(340, 520);

            Color cBg = Color.FromArgb(248, 250, 252);       // #F8FAFC
            Color cHeader = Color.FromArgb(15, 23, 42);      // #0F172A
            Color cPrimary = Color.FromArgb(15, 118, 110);   // #0F766E
            Color cPrimaryHover = Color.FromArgb(13, 148, 136); // #0D9488
            Color cDarkBtn = Color.FromArgb(30, 41, 59);     // #1E293B
            Color cDarkHover = Color.FromArgb(51, 65, 85);   // #334155
            Color cSoftBg = Color.FromArgb(241, 245, 249);   // #F1F5F9
            Color cSoftHover = Color.FromArgb(226, 232, 240); // #E2E8F0
            Color cBorder = Color.FromArgb(226, 232, 240);   // #E2E8F0
            Color cMuted = Color.FromArgb(100, 116, 139);    // #64748B

            // Top bar
            var topBar = new Panel
            {
                Dock = DockStyle.Top,
                Height = 44,
                BackColor = cHeader,
                Padding = new Padding(12, 0, 12, 0)
            };
            _lblBrand = new Label
            {
                Text = "⚡ MedCore — المساعد الطبي",
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
                AutoSize = true,
                Dock = DockStyle.Left,
                TextAlign = ContentAlignment.MiddleLeft
            };
            _lblSyncStatus = new Label
            {
                Text = "جاري التحميل...",
                ForeColor = Color.FromArgb(153, 246, 228),
                Font = new Font("Segoe UI", 8f, FontStyle.Bold),
                AutoSize = true,
                Dock = DockStyle.Right,
                TextAlign = ContentAlignment.MiddleRight
            };
            topBar.Controls.Add(_lblSyncStatus);
            topBar.Controls.Add(_lblBrand);

            // Case Card (clean white card with subtle bottom divider)
            var casePanel = new Panel
            {
                Dock = DockStyle.Top,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                BackColor = Color.White,
                Padding = new Padding(12, 10, 12, 10)
            };
            var caseDivider = new Panel { Dock = DockStyle.Top, Height = 1, BackColor = cBorder };

            var caseStack = new TableLayoutPanel
            {
                Dock = DockStyle.Top,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                ColumnCount = 1,
                RowCount = 7,
                BackColor = Color.White,
                Margin = new Padding(0),
                Padding = new Padding(0)
            };
            caseStack.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));

            // Row 0: Patient Name + Stage Badge
            var headerRow = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                ColumnCount = 2,
                RowCount = 1,
                Margin = new Padding(0, 0, 0, 4)
            };
            headerRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));
            headerRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            _lblPatientName = new Label
            {
                Text = "جاري تحميل بيانات الحالة...",
                Font = new Font("Segoe UI", 10.5f, FontStyle.Bold),
                ForeColor = Color.FromArgb(15, 23, 42),
                Dock = DockStyle.Fill,
                AutoEllipsis = true,
                Height = 24,
                TextAlign = ContentAlignment.MiddleLeft
            };
            _lblStageBadge = new Label
            {
                Text = "قيد التحميل",
                Font = new Font("Segoe UI", 7.8f, FontStyle.Bold),
                BackColor = cSoftBg,
                ForeColor = Color.FromArgb(51, 65, 85),
                TextAlign = ContentAlignment.MiddleCenter,
                AutoSize = false,
                Size = new Size(92, 22),
                Margin = new Padding(6, 1, 0, 0)
            };
            headerRow.Controls.Add(_lblPatientName, 0, 0);
            headerRow.Controls.Add(_lblStageBadge, 1, 0);

            // Row 1: Meta Info
            _lblMeta = new Label
            {
                Text = "—",
                Font = new Font("Segoe UI", 8.2f),
                ForeColor = cMuted,
                Dock = DockStyle.Fill,
                Height = 20,
                AutoEllipsis = true,
                Margin = new Padding(0, 0, 0, 8)
            };

            // Row 2: Signature Input
            var sigRow = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                ColumnCount = 2,
                RowCount = 1,
                Margin = new Padding(0, 0, 0, 8)
            };
            sigRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            sigRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));
            var lblSig = new Label
            {
                Text = "التوقيع:",
                Font = new Font("Segoe UI", 8.5f, FontStyle.Bold),
                ForeColor = Color.FromArgb(51, 65, 85),
                AutoSize = true,
                Anchor = AnchorStyles.Right,
                Margin = new Padding(0, 4, 6, 0)
            };
            _txtSignature = new TextBox
            {
                Text = _cfg.Signature ?? "",
                Dock = DockStyle.Fill,
                BorderStyle = BorderStyle.FixedSingle,
                Font = new Font("Segoe UI", 9f),
                BackColor = cBg,
                ForeColor = Color.FromArgb(15, 23, 42)
            };
            sigRow.Controls.Add(lblSig, 0, 0);
            sigRow.Controls.Add(_txtSignature, 1, 0);

            // Row 3: Primary Action Row (Draft / Partial / Final / Print)
            var actionRow1 = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                Height = 38,
                ColumnCount = 4,
                RowCount = 1,
                Margin = new Padding(0, 0, 0, 6)
            };
            for (int i = 0; i < 4; i++) actionRow1.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 25f));

            var btnDraft = MakeStyledBtn("Draft", cSoftBg, Color.FromArgb(30, 41, 59), cSoftHover, cBorder);
            var btnPartial = MakeStyledBtn("Partial", Color.FromArgb(254, 243, 199), Color.FromArgb(146, 64, 14), Color.FromArgb(253, 230, 138), Color.FromArgb(252, 211, 77));
            _btnFinal = MakeStyledBtn("اعتماد ✓", cPrimary, Color.White, cPrimaryHover, cPrimary);
            var btnPrint = MakeStyledBtn("Print 🖨", cDarkBtn, Color.White, cDarkHover, cDarkBtn);

            btnDraft.Click += (s, e) => SyncReportFromButton("draft", false);
            btnPartial.Click += (s, e) => SyncReportFromButton("partial", false);
            _btnFinal.Click += (s, e) => FinalizeReport();
            btnPrint.Click += (s, e) => PrintFinalReport();

            actionRow1.Controls.Add(btnDraft, 0, 0);
            actionRow1.Controls.Add(btnPartial, 1, 0);
            actionRow1.Controls.Add(_btnFinal, 2, 0);
            actionRow1.Controls.Add(btnPrint, 3, 0);

            // Row 4: Secondary Tools Row (Guard / PACS or Specialty / Refresh)
            var actionRow2 = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                Height = 34,
                ColumnCount = 3,
                RowCount = 1,
                Margin = new Padding(0, 0, 0, 6)
            };
            actionRow2.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 36f));
            actionRow2.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 36f));
            actionRow2.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 28f));

            var btnGuard = MakeStyledBtn("🛡 فحص الجودة", cBg, Color.FromArgb(30, 41, 59), cSoftHover, cBorder);
            var midSlot = new Panel { Dock = DockStyle.Fill, Margin = new Padding(0), Padding = new Padding(0) };
            _btnPacs = MakeStyledBtn("🩻 صور PACS", Color.FromArgb(240, 253, 250), cPrimary, Color.FromArgb(204, 251, 241), Color.FromArgb(153, 246, 228));
            _btnPacs.Visible = false;
            _btnSpecialtyAction = MakeStyledBtn("إدراج جدول", Color.FromArgb(238, 242, 255), Color.FromArgb(49, 46, 129), Color.FromArgb(224, 231, 255), Color.FromArgb(199, 210, 254));
            _btnSpecialtyAction.Visible = false;
            midSlot.Controls.Add(_btnPacs);
            midSlot.Controls.Add(_btnSpecialtyAction);
            var btnRefresh = MakeStyledBtn("↻ تحديث", cBg, Color.FromArgb(30, 41, 59), cSoftHover, cBorder);

            btnGuard.Click += (s, e) => RunClinicalGuard();
            _btnPacs.Click += (s, e) => OpenSafeHttpUrl(_pacsUrl);
            _btnSpecialtyAction.Click += (s, e) => RunSpecialtyInsertAction();
            btnRefresh.Click += (s, e) => LoadContextAsync();

            actionRow2.Controls.Add(btnGuard, 0, 0);
            actionRow2.Controls.Add(midSlot, 1, 0);
            actionRow2.Controls.Add(btnRefresh, 2, 0);

            // Row 5: Auto-save hint
            var lblHint = new Label
            {
                Text = "يتم الحفظ والمزامنة تلقائياً عند الضغط على Ctrl+S داخل Word",
                Font = new Font("Segoe UI", 7.8f),
                ForeColor = cMuted,
                Dock = DockStyle.Fill,
                Height = 18,
                Margin = new Padding(0, 2, 0, 2)
            };

            // Row 6: Physio package banner (optional)
            _lblPhysioBanner = new Label
            {
                Text = "",
                Font = new Font("Segoe UI", 8.2f, FontStyle.Bold),
                BackColor = Color.FromArgb(238, 242, 255),
                ForeColor = Color.FromArgb(55, 48, 163),
                TextAlign = ContentAlignment.MiddleCenter,
                Dock = DockStyle.Fill,
                Height = 26,
                Margin = new Padding(0, 4, 0, 0),
                Visible = false
            };

            caseStack.Controls.Add(headerRow, 0, 0);
            caseStack.Controls.Add(_lblMeta, 0, 1);
            caseStack.Controls.Add(sigRow, 0, 2);
            caseStack.Controls.Add(actionRow1, 0, 3);
            caseStack.Controls.Add(actionRow2, 0, 4);
            caseStack.Controls.Add(lblHint, 0, 5);
            caseStack.Controls.Add(_lblPhysioBanner, 0, 6);
            casePanel.Controls.Add(caseStack);

            // Tabs container with padding
            var tabsHost = new Panel { Dock = DockStyle.Fill, Padding = new Padding(8, 8, 8, 8), BackColor = cBg };
            _tabs = new TabControl
            {
                Dock = DockStyle.Fill,
                Font = new Font("Segoe UI", 8.5f, FontStyle.Bold),
                Padding = new Point(10, 5)
            };

            // Tab 1: Templates
            var tabTpl = new TabPage("القوالب") { BackColor = cBg, Padding = new Padding(0) };
            var tplTop = new TableLayoutPanel
            {
                Dock = DockStyle.Top,
                AutoSize = true,
                ColumnCount = 1,
                RowCount = 3,
                Padding = new Padding(10, 8, 10, 8),
                BackColor = Color.White
            };
            tplTop.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));

            var tplFilterRow = new TableLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, ColumnCount = 3, RowCount = 1, Margin = new Padding(0, 0, 0, 6) };
            tplFilterRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            tplFilterRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            tplFilterRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));
            _rbPersonalTpl = new RadioButton { Text = "قوالبي الخاصة", Checked = true, AutoSize = true, Font = new Font("Segoe UI", 8.5f), Margin = new Padding(0, 3, 10, 0) };
            _rbCenterTpl = new RadioButton { Text = "قوالب المركز", AutoSize = true, Font = new Font("Segoe UI", 8.5f), Margin = new Padding(0, 3, 10, 0) };
            _cmbModFilter = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Fill, Font = new Font("Segoe UI", 8.5f), FlatStyle = FlatStyle.Flat };
            _cmbModFilter.Items.AddRange(new object[] { "الكل", "CT", "MRI", "US", "X-Ray" });
            _cmbModFilter.SelectedIndex = 0;
            _rbPersonalTpl.CheckedChanged += (s, e) => RenderTemplates();
            _rbCenterTpl.CheckedChanged += (s, e) => RenderTemplates();
            _cmbModFilter.SelectedIndexChanged += (s, e) => RenderTemplates();
            tplFilterRow.Controls.Add(_rbPersonalTpl, 0, 0);
            tplFilterRow.Controls.Add(_rbCenterTpl, 1, 0);
            tplFilterRow.Controls.Add(_cmbModFilter, 2, 0);

            var tplSaveRow = new TableLayoutPanel { Dock = DockStyle.Fill, Height = 32, ColumnCount = 2, RowCount = 1, Margin = new Padding(0, 0, 0, 6) };
            tplSaveRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 60f));
            tplSaveRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 40f));
            _txtNewTplTitle = new TextBox { Dock = DockStyle.Fill, BorderStyle = BorderStyle.FixedSingle, Font = new Font("Segoe UI", 8.5f), BackColor = cBg, Margin = new Padding(0, 3, 6, 3) };
            var btnSaveSelTpl = MakeStyledBtn("＋ حفظ المحدد", cPrimary, Color.White, cPrimaryHover, cPrimary);
            btnSaveSelTpl.Font = new Font("Segoe UI", 8f, FontStyle.Bold);
            btnSaveSelTpl.Click += (s, e) => SaveWordSelectionAsTemplate();
            tplSaveRow.Controls.Add(_txtNewTplTitle, 0, 0);
            tplSaveRow.Controls.Add(btnSaveSelTpl, 1, 0);

            var lblTplSub = new Label { Text = "اضغط على أي قالب لإدراجه مباشرة عند المؤشر في Word:", Font = new Font("Segoe UI", 7.8f), ForeColor = cMuted, Dock = DockStyle.Fill, Height = 18 };
            tplTop.Controls.Add(tplFilterRow, 0, 0);
            tplTop.Controls.Add(tplSaveRow, 0, 1);
            tplTop.Controls.Add(lblTplSub, 0, 2);

            var tplDivider = new Panel { Dock = DockStyle.Top, Height = 1, BackColor = cBorder };
            _tplListPanel = MakeCardListPanel(cBg);
            tabTpl.Controls.Add(_tplListPanel);
            tabTpl.Controls.Add(tplDivider);
            tabTpl.Controls.Add(tplTop);

            // Tab 2: Snippets #
            var tabSnip = new TabPage("الاختصارات #") { BackColor = cBg, Padding = new Padding(0) };
            var snipTop = new TableLayoutPanel
            {
                Dock = DockStyle.Top,
                Height = 46,
                ColumnCount = 3,
                RowCount = 1,
                Padding = new Padding(8, 7, 8, 7),
                BackColor = Color.White
            };
            snipTop.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 42f));
            snipTop.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 24f));
            snipTop.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 34f));
            _txtQuickCode = new TextBox { Dock = DockStyle.Fill, RightToLeft = RightToLeft.No, BorderStyle = BorderStyle.FixedSingle, Font = new Font("Segoe UI", 9f), BackColor = cBg, Margin = new Padding(0, 3, 6, 3) };
            var btnInsertCode = MakeStyledBtn("إدراج", cPrimary, Color.White, cPrimaryHover, cPrimary);
            var btnExpandAll = MakeStyledBtn("توسيع بالمستند", cDarkBtn, Color.White, cDarkHover, cDarkBtn);
            btnInsertCode.Click += (s, e) => InsertQuickSnippetCode();
            btnExpandAll.Click += (s, e) => ExpandSnippetsInWord();
            snipTop.Controls.Add(_txtQuickCode, 0, 0);
            snipTop.Controls.Add(btnInsertCode, 1, 0);
            snipTop.Controls.Add(btnExpandAll, 2, 0);

            var snipTopDivider = new Panel { Dock = DockStyle.Top, Height = 1, BackColor = cBorder };

            var snipAdd = new TableLayoutPanel
            {
                Dock = DockStyle.Bottom,
                AutoSize = true,
                ColumnCount = 1,
                RowCount = 3,
                Padding = new Padding(8, 8, 8, 8),
                BackColor = Color.White
            };
            snipAdd.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));
            var snipAddRow1 = new TableLayoutPanel { Dock = DockStyle.Fill, Height = 28, ColumnCount = 2, RowCount = 1, Margin = new Padding(0, 0, 0, 5) };
            snipAddRow1.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 30f));
            snipAddRow1.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 70f));
            _txtCustomCode = new TextBox { Dock = DockStyle.Fill, RightToLeft = RightToLeft.No, Text = "#", BorderStyle = BorderStyle.FixedSingle, Font = new Font("Segoe UI", 8.5f), BackColor = cBg, Margin = new Padding(0, 1, 5, 1) };
            _txtCustomTitle = new TextBox { Dock = DockStyle.Fill, BorderStyle = BorderStyle.FixedSingle, Font = new Font("Segoe UI", 8.5f), BackColor = cBg, Margin = new Padding(0, 1, 0, 1) };
            snipAddRow1.Controls.Add(_txtCustomCode, 0, 0);
            snipAddRow1.Controls.Add(_txtCustomTitle, 1, 0);
            _txtCustomText = new TextBox { Dock = DockStyle.Fill, Height = 44, Multiline = true, BorderStyle = BorderStyle.FixedSingle, Font = new Font("Segoe UI", 8.5f), BackColor = cBg, Margin = new Padding(0, 0, 0, 6) };
            var btnAddCustom = MakeStyledBtn("＋ حفظ اختصار خاص", cDarkBtn, Color.White, cDarkHover, cDarkBtn);
            btnAddCustom.Height = 30;
            btnAddCustom.Click += (s, e) => AddCustomSnippet();
            snipAdd.Controls.Add(snipAddRow1, 0, 0);
            snipAdd.Controls.Add(_txtCustomText, 0, 1);
            snipAdd.Controls.Add(btnAddCustom, 0, 2);

            var snipBotDivider = new Panel { Dock = DockStyle.Bottom, Height = 1, BackColor = cBorder };
            _snipListPanel = MakeCardListPanel(cBg);
            tabSnip.Controls.Add(_snipListPanel);
            tabSnip.Controls.Add(snipTopDivider);
            tabSnip.Controls.Add(snipTop);
            tabSnip.Controls.Add(snipBotDivider);
            tabSnip.Controls.Add(snipAdd);

            // Tab 3: Priors
            _tabPriors = new TabPage("السابقة") { BackColor = cBg, Padding = new Padding(0) };
            _priorsPanel = MakeCardListPanel(cBg);
            _tabPriors.Controls.Add(_priorsPanel);

            // Tab 4: Patient Record
            var tabRecord = new TabPage("بطاقة المريض") { BackColor = cBg, Padding = new Padding(0) };
            _rtbRecord = new RichTextBox
            {
                Dock = DockStyle.Fill,
                ReadOnly = true,
                BackColor = Color.White,
                ForeColor = Color.FromArgb(30, 41, 59),
                Font = new Font("Segoe UI", 9f),
                BorderStyle = BorderStyle.None
            };
            var recDivider = new Panel { Dock = DockStyle.Bottom, Height = 1, BackColor = cBorder };
            var recBottom = new TableLayoutPanel
            {
                Dock = DockStyle.Bottom,
                AutoSize = true,
                ColumnCount = 1,
                RowCount = 2,
                Padding = new Padding(8, 8, 8, 8),
                BackColor = Color.White
            };
            recBottom.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));
            _txtRecordNote = new TextBox { Dock = DockStyle.Fill, Height = 46, Multiline = true, BorderStyle = BorderStyle.FixedSingle, Font = new Font("Segoe UI", 8.5f), BackColor = cBg, Margin = new Padding(0, 0, 0, 6) };
            var btnSaveNote = MakeStyledBtn("حفظ ملاحظة بالملف الدائم", cPrimary, Color.White, cPrimaryHover, cPrimary);
            btnSaveNote.Height = 30;
            btnSaveNote.Click += (s, e) => SavePatientRecordNote();
            recBottom.Controls.Add(_txtRecordNote, 0, 0);
            recBottom.Controls.Add(btnSaveNote, 0, 1);
            tabRecord.Controls.Add(_rtbRecord);
            tabRecord.Controls.Add(recDivider);
            tabRecord.Controls.Add(recBottom);

            _tabs.TabPages.AddRange(new TabPage[] { tabTpl, tabSnip, _tabPriors, tabRecord });
            tabsHost.Controls.Add(_tabs);

            Controls.Add(tabsHost);
            Controls.Add(caseDivider);
            Controls.Add(casePanel);
            Controls.Add(topBar);
        }

        Button MakeStyledBtn(string text, Color bg, Color fg, Color hoverBg, Color borderColor)
        {
            var btn = new Button
            {
                Text = text,
                BackColor = bg,
                ForeColor = fg,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 8.3f, FontStyle.Bold),
                Dock = DockStyle.Fill,
                Margin = new Padding(2, 1, 2, 1),
                Cursor = Cursors.Hand,
                UseVisualStyleBackColor = false
            };
            btn.FlatAppearance.BorderSize = 1;
            btn.FlatAppearance.BorderColor = borderColor;
            btn.FlatAppearance.MouseOverBackColor = hoverBg;
            btn.FlatAppearance.MouseDownBackColor = hoverBg;
            return btn;
        }

        FlowLayoutPanel MakeCardListPanel(Color bg)
        {
            var flp = new FlowLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoScroll = true,
                FlowDirection = FlowDirection.TopDown,
                WrapContents = false,
                BackColor = bg,
                Padding = new Padding(8, 8, 8, 8)
            };
            flp.SizeChanged += (s, e) => SyncCardWidths(flp);
            return flp;
        }

        void SyncCardWidths(FlowLayoutPanel flp)
        {
            if (flp == null) return;
            int w = Math.Max(220, flp.ClientSize.Width - flp.Padding.Horizontal - 6);
            foreach (Control c in flp.Controls)
            {
                if (c is Button) c.Width = w;
            }
        }

        void OnFormLoad(object sender, EventArgs e)
        {
            LoadSnippets();
            RenderSnippets();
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
                    BeginInvoke((Action)(() =>
                    {
                        SetSyncUi(false, "فشل التحميل");
                        MessageBox.Show("تعذر فتح التقرير:\n" + ex.Message, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        Close();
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
                SetSyncUi(true, "متصل بـ Word ✓ · " + GetRuntimeDiagnosticsTag());
            }
            catch (Exception ex)
            {
                SetSyncUi(false, "تعذر فتح Word");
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
                        SetSyncUi(true, "يتوفر تحديث جديد، جارٍ التحديث وإعادة التشغيل...");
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
            _wordPollTimer = new System.Windows.Forms.Timer { Interval = 900 };
            _wordPollTimer.Tick += (s, e) =>
            {
                if (_closing) return;
                bool stillOpen = IsSessionDocOpenInWord();
                if (!stillOpen)
                {
                    _wordPollTimer.Stop();
                    if (!_finalized)
                        ThreadPool.QueueUserWorkItem(_ => UploadIfChanged("draft", false));
                    Close();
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
            bool appAlive = false;
            if (_wordApp != null)
            {
                try
                {
                    string _ = Convert.ToString(_wordApp.Name);
                    appAlive = !string.IsNullOrEmpty(_);
                }
                catch
                {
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
                catch
                {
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
                catch { }

                if (!docAlive)
                {
                    try
                    {
                        _wordDoc = _wordApp.ActiveDocument;
                        docAlive = _wordDoc != null;
                    }
                    catch (Exception ex)
                    {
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

        void InsertTextIntoWord(string text)
        {
            if (string.IsNullOrEmpty(text)) return;

            string attachError;
            if (!EnsureWordAttached(out attachError))
            {
                try { Clipboard.SetText(text); } catch { }
                MessageBox.Show(
                    "تعذّر الحقن المباشر في Word — تم نسخ النص للحافظة، اضغط Ctrl+V داخل المستند.\n\nالتفاصيل: " + attachError + "\n(" + GetRuntimeDiagnosticsTag() + ")",
                    "MedCore / Manzouma",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            string normalized = text.Replace("\r\n", "\r").Replace("\n", "\r");
            bool isArabic = ContainsArabicChars(text);
            Exception firstComEx = null;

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
                return;
            }
            catch (Exception ex1)
            {
                firstComEx = ex1;
            }

            // Fallback 1: Clipboard + COM Selection.Paste() (preserving previous clipboard text)
            string prevClipboardText = null;
            bool hadClipboardText = false;
            Exception secondComEx = null;
            try
            {
                if (Clipboard.ContainsText())
                {
                    prevClipboardText = Clipboard.GetText();
                    hadClipboardText = true;
                }
                Clipboard.SetText(text);
                try { _wordApp.Activate(); } catch { }
                try { _wordDoc.Activate(); } catch { }
                _wordApp.Selection.Paste();
                if (hadClipboardText && prevClipboardText != null)
                {
                    try { Clipboard.SetText(prevClipboardText); } catch { }
                }
                return;
            }
            catch (Exception ex2)
            {
                secondComEx = ex2;
            }

            // Fallback 2: Focus Word window and paste via SendKeys("^v"), keeping text in clipboard if needed
            try
            {
                Clipboard.SetText(text);
                IntPtr wordHwnd = FindWordMainWindow();
                if (wordHwnd != IntPtr.Zero)
                {
                    Win32.SetForegroundWindow(wordHwnd);
                    Thread.Sleep(80);
                    SendKeys.SendWait("^v");
                    return;
                }
            }
            catch { }

            string detail = (secondComEx != null ? secondComEx.Message : "") +
                (firstComEx != null ? " | TypeText: " + firstComEx.Message : "");
            MessageBox.Show(
                "تعذّر الحقن المباشر في Word — تم نسخ النص، اضغط Ctrl+V داخل المستند.\n\nالسبب: " + detail + "\n(" + GetRuntimeDiagnosticsTag() + ")",
                "MedCore / Manzouma",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning
            );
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
                string sig = "";
                try { Invoke((Action)(() => { sig = _txtSignature.Text.Trim(); })); } catch { sig = _cfg.Signature ?? ""; }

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

        void SyncReportFromButton(string status, bool closeWord)
        {
            try
            {
                SaveWordDoc();
                var res = UploadIfChanged(status, true);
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

        void FinalizeReport()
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

                var res = UploadIfChanged("final", true);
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

        void PrintFinalReport()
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

        void LoadContextAsync()
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    var ctx = ApiRequest("GET", "/api/word-addin/studies/" + _cfg.CaseId + "/context?token=" + Uri.EscapeDataString(_cfg.Token));
                    var tpls = ApiRequest("GET", "/api/word-addin/studies/" + _cfg.CaseId + "/templates?token=" + Uri.EscapeDataString(_cfg.Token));
                    var rec = ApiRequest("GET", "/api/word-addin/studies/" + _cfg.CaseId + "/patient-record?token=" + Uri.EscapeDataString(_cfg.Token));

                    BeginInvoke((Action)(() =>
                    {
                        ApplyContext(ctx);
                        ApplyTemplates(tpls);
                        ApplyPatientRecord(rec);
                    }));
                }
                catch { }
            });
        }

        void RunSpecialtyInsertAction()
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
            bool pacsEnabled = ctx.ContainsKey("pacs_enabled")
                ? Convert.ToBoolean(ctx["pacs_enabled"])
                : string.Equals(_effectiveMode, "radiology", StringComparison.OrdinalIgnoreCase);

            var modeUi = ctx.ContainsKey("mode_ui") ? ctx["mode_ui"] as Dictionary<string, object> : null;
            string examLabel = "الفحص";
            if (modeUi != null)
            {
                string uiTitle = Convert.ToString(modeUi.ContainsKey("title") ? modeUi["title"] : "");
                string priorLabel = Convert.ToString(modeUi.ContainsKey("prior_label") ? modeUi["prior_label"] : "");
                string approveBtn = Convert.ToString(modeUi.ContainsKey("approve_btn") ? modeUi["approve_btn"] : "");
                string exLbl = Convert.ToString(modeUi.ContainsKey("exam_label") ? modeUi["exam_label"] : "");
                if (!string.IsNullOrWhiteSpace(uiTitle))
                {
                    Text = "MedCore — " + uiTitle;
                    if (_lblBrand != null) _lblBrand.Text = "⚡ " + uiTitle;
                }
                if (!string.IsNullOrWhiteSpace(priorLabel) && _tabPriors != null) _tabPriors.Text = priorLabel;
                if (!string.IsNullOrWhiteSpace(approveBtn) && _btnFinal != null) _btnFinal.Text = approveBtn;
                if (!string.IsNullOrWhiteSpace(exLbl)) examLabel = exLbl;
            }

            // Configure specialty-specific action button & strictly hide PACS outside radiology
            if (_btnSpecialtyAction != null)
            {
                if (_effectiveMode == "lab")
                {
                    _btnSpecialtyAction.Text = "📊 جدول تحليل";
                    _btnSpecialtyAction.Visible = true;
                }
                else if (_effectiveMode == "clinic")
                {
                    _btnSpecialtyAction.Text = "💊 هيكل روشتة";
                    _btnSpecialtyAction.Visible = true;
                }
                else
                {
                    _btnSpecialtyAction.Visible = false;
                }
            }

            // Physio package remaining sessions banner
            if (_lblPhysioBanner != null)
            {
                var pkgInfo = ctx.ContainsKey("physio_package_info") ? ctx["physio_package_info"] as Dictionary<string, object> : null;
                if (_effectiveMode == "physio" && pkgInfo != null)
                {
                    int rem = pkgInfo.ContainsKey("remaining_sessions") ? Convert.ToInt32(pkgInfo["remaining_sessions"]) : 0;
                    int tot = pkgInfo.ContainsKey("total_sessions") ? Convert.ToInt32(pkgInfo["total_sessions"]) : 0;
                    _lblPhysioBanner.Text = rem <= 1
                        ? "⚠ الباقة: متبقي " + rem + " من " + tot + " جلسة — يُنصح بتجديد الباقة"
                        : "الباقة: متبقي " + rem + " من " + tot + " جلسة";
                    _lblPhysioBanner.BackColor = rem <= 1 ? Color.FromArgb(254, 226, 226) : Color.FromArgb(238, 242, 255);
                    _lblPhysioBanner.ForeColor = rem <= 1 ? Color.FromArgb(153, 27, 27) : Color.FromArgb(55, 48, 163);
                    _lblPhysioBanner.Visible = true;
                }
                else
                {
                    _lblPhysioBanner.Visible = false;
                }
            }

            // Load mode-specific quick snippets from server context (+ user custom snippets)
            var serverSnips = ctx.ContainsKey("quick_snippets") ? ctx["quick_snippets"] as System.Collections.ArrayList : null;
            if (serverSnips != null && serverSnips.Count > 0)
            {
                var merged = new List<SnippetItem>();
                try
                {
                    if (File.Exists(_customSnippetsPath))
                    {
                        var custom = _json.Deserialize<List<SnippetItem>>(File.ReadAllText(_customSnippetsPath, Encoding.UTF8));
                        if (custom != null) merged.AddRange(custom);
                    }
                }
                catch { }
                foreach (Dictionary<string, object> item in serverSnips)
                {
                    merged.Add(new SnippetItem
                    {
                        code = Convert.ToString(item.ContainsKey("code") ? item["code"] : "#"),
                        title = Convert.ToString(item.ContainsKey("title") ? item["title"] : ""),
                        modality = _effectiveMode.ToUpperInvariant(),
                        text = Convert.ToString(item.ContainsKey("text") ? item["text"] : "")
                    });
                }
                _snippets = merged;
                RenderSnippets();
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
                _lblPatientName.Text = !string.IsNullOrEmpty(enName) ? enName : (!string.IsNullOrEmpty(arName) ? arName : "—");
                string age = study.ContainsKey("age") && study["age"] != null ? Convert.ToString(study["age"]) + " س" : "";
                string mod = Convert.ToString(study.ContainsKey("modality") ? study["modality"] : "");
                string sname = Convert.ToString(study.ContainsKey("study_name") ? study["study_name"] : "");
                string acc = Convert.ToString(study.ContainsKey("accession_number") ? study["accession_number"] : "");
                _lblMeta.Text = examLabel + ": " + string.Join(" · ", new[] { age, mod, sname, acc });
                SetStageBadge(Convert.ToString(study.ContainsKey("status") ? study["status"] : "waiting"));
                _pacsUrl = pacsEnabled ? Convert.ToString(study.ContainsKey("pacs_viewer_url") ? study["pacs_viewer_url"] : "") : "";
                _btnPacs.Visible = pacsEnabled && !string.IsNullOrEmpty(_pacsUrl);
                if (string.IsNullOrWhiteSpace(_txtSignature.Text) && study.ContainsKey("signature_name"))
                    _txtSignature.Text = Convert.ToString(study["signature_name"] ?? "");
            }

            _priorsPanel.Controls.Clear();
            var priors = ctx.ContainsKey("prior_studies")
                ? ctx["prior_studies"] as System.Collections.ArrayList
                : (ctx.ContainsKey("priorStudies") ? ctx["priorStudies"] as System.Collections.ArrayList : null);
            if (priors != null && priors.Count > 0)
            {
                foreach (Dictionary<string, object> p in priors)
                {
                    string dateVal = Convert.ToString(p.ContainsKey("created_at") ? p["created_at"] : (p.ContainsKey("study_date") ? p["study_date"] : ""));
                    string title = Convert.ToString(p.ContainsKey("study_name") ? p["study_name"] : examLabel + " سابق") + (string.IsNullOrEmpty(dateVal) ? "" : " (" + dateVal + ")");
                    string summary = Convert.ToString(p.ContainsKey("summary") ? p["summary"] : (p.ContainsKey("report_summary") ? p["report_summary"] : ""));
                    var card = MakeCardButton(title, summary, () => InsertTextIntoWord("\n[" + title + "]\n" + summary + "\n"), _priorsPanel);
                    _priorsPanel.Controls.Add(card);
                }
            }
            else
            {
                _priorsPanel.Controls.Add(new Label { Text = "لا توجد سجلات سابقة مسجلة.", AutoSize = true, ForeColor = Color.FromArgb(100, 116, 139), Font = new Font("Segoe UI", 8.5f), Padding = new Padding(8) });
            }
            SyncCardWidths(_priorsPanel);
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
            RenderTemplates();
        }

        void RenderTemplates()
        {
            _tplListPanel.Controls.Clear();
            var list = _rbPersonalTpl.Checked ? _personalTemplates : _centerTemplates;
            string mod = _cmbModFilter.SelectedIndex > 0 ? Convert.ToString(_cmbModFilter.SelectedItem) : "";
            foreach (var t in list)
            {
                string tMod = Convert.ToString(t.ContainsKey("modality") ? t["modality"] : "");
                if (!string.IsNullOrEmpty(mod) && !string.Equals(tMod, mod, StringComparison.OrdinalIgnoreCase)) continue;
                string title = "[" + tMod + "] " + Convert.ToString(t.ContainsKey("title") ? t["title"] : "");
                string rawHtml = Convert.ToString(t.ContainsKey("template_body") ? t["template_body"] : "");
                string body = StripHtml(rawHtml);
                _tplListPanel.Controls.Add(MakeCardButton(title, body, () => InsertHtmlIntoWord(rawHtml, body + "\n"), _tplListPanel));
            }
            SyncCardWidths(_tplListPanel);
        }

        void SaveWordSelectionAsTemplate()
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
                string title = string.IsNullOrWhiteSpace(_txtNewTplTitle.Text) ? "قالب طبي جديد" : _txtNewTplTitle.Text.Trim();
                string scope = _rbPersonalTpl.Checked ? "personal" : "center";
                ApiRequest("POST", "/api/word-addin/studies/" + _cfg.CaseId + "/templates?token=" + Uri.EscapeDataString(_cfg.Token), new
                {
                    title = title,
                    scope = scope,
                    template_body = sel
                });
                _txtNewTplTitle.Clear();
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
            var sb = new StringBuilder();
            var pat = rec.ContainsKey("patient") ? rec["patient"] as Dictionary<string, object> : null;
            if (pat != null)
            {
                sb.AppendLine("الاسم: " + Convert.ToString(pat.ContainsKey("full_name") ? pat["full_name"] : ""));
                sb.AppendLine("رقم الملف: " + Convert.ToString(pat.ContainsKey("patient_code") ? pat["patient_code"] : ""));
                sb.AppendLine("الهاتف: " + Convert.ToString(pat.ContainsKey("phone") ? pat["phone"] : ""));
                sb.AppendLine("──────────────────────");
            }
            var notes = rec.ContainsKey("notes") ? rec["notes"] as System.Collections.ArrayList : null;
            if (notes != null)
            {
                foreach (Dictionary<string, object> n in notes)
                {
                    sb.AppendLine("• " + Convert.ToString(n.ContainsKey("note_body") ? n["note_body"] : ""));
                }
            }
            _rtbRecord.Text = sb.ToString();
        }

        void SavePatientRecordNote()
        {
            string body = _txtRecordNote.Text.Trim();
            if (string.IsNullOrEmpty(body)) return;
            try
            {
                ApiRequest("POST", "/api/word-addin/studies/" + _cfg.CaseId + "/patient-record/notes?token=" + Uri.EscapeDataString(_cfg.Token), new
                {
                    note_type = "clinical_note",
                    note_body = body
                });
                _txtRecordNote.Clear();
                LoadContextAsync();
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.Message, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        void LoadSnippets()
        {
            _snippets = new List<SnippetItem>
            {
                new SnippetItem { code = "#nl", title = "Normal Liver", modality = "US/CT", text = "Liver is normal in size, smooth contour, and homogenous parenchymal echotexture/attenuation with no focal lesions." },
                new SnippetItem { code = "#nk", title = "Normal Kidneys", modality = "US/CT", text = "Both kidneys are normal in size, site, and parenchymal thickness with no calculi, masses, or hydronephrosis." },
                new SnippetItem { code = "#nbrain", title = "Normal Brain", modality = "CT/MRI", text = "Normal cerebral and cerebellar parenchyma with no acute intracranial hemorrhage, infarction, or mass effect." },
                new SnippetItem { code = "#nchest", title = "Normal Chest", modality = "CT/X-Ray", text = "Both lung fields are clear with normal cardiomediastinal silhouette and no pleural effusion or pneumothorax." },
                new SnippetItem { code = "#ngb", title = "Normal Gallbladder", modality = "US/CT", text = "Gallbladder is physiologically distended with thin regular wall and clear lumen; no calculi or pericholecystic fluid." },
                new SnippetItem { code = "#nspine", title = "Normal Spine", modality = "MRI/X-Ray", text = "Preserved vertebral body heights, alignment, and intervertebral disc spaces with no significant canal stenosis." },
                new SnippetItem { code = "#imp", title = "Impression Header", modality = "ALL", text = "\nIMPRESSION:\n- Unremarkable examination with no acute radiologic abnormality detected." }
            };
            try
            {
                if (File.Exists(_customSnippetsPath))
                {
                    var loaded = _json.Deserialize<List<SnippetItem>>(File.ReadAllText(_customSnippetsPath, Encoding.UTF8));
                    if (loaded != null) _snippets.InsertRange(0, loaded);
                }
            }
            catch { }
        }

        void RenderSnippets()
        {
            _snipListPanel.Controls.Clear();
            foreach (var s in _snippets)
            {
                _snipListPanel.Controls.Add(MakeCardButton(s.code + " — " + s.title, s.text, () => InsertTextIntoWord(s.text + "\n"), _snipListPanel));
            }
            SyncCardWidths(_snipListPanel);
        }

        void InsertQuickSnippetCode()
        {
            string code = _txtQuickCode.Text.Trim();
            if (!code.StartsWith("#")) code = "#" + code;
            var match = _snippets.Find(x => string.Equals(x.code, code, StringComparison.OrdinalIgnoreCase));
            if (match == null)
            {
                MessageBox.Show("لم يتم العثور على اختصار بهذا الكود: " + code, "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            InsertTextIntoWord(match.text + "\n");
            _txtQuickCode.Clear();
        }

        void ExpandSnippetsInWord()
        {
            string attachError;
            if (!EnsureWordAttached(out attachError))
            {
                MessageBox.Show(
                    "تعذر الاتصال بمستند Word لتوسيع الاختصارات:\n" + attachError + "\n(" + GetRuntimeDiagnosticsTag() + ")",
                    "MedCore / Manzouma",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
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
                MessageBox.Show(
                    "تعذر توسيع الاختصارات داخل Word:\n" + lastErr.Message + "\n(" + GetRuntimeDiagnosticsTag() + ")",
                    "MedCore / Manzouma",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }
            MessageBox.Show("تم توسيع " + replaced + " اختصار داخل المستند.", "MedCore / Manzouma", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        void AddCustomSnippet()
        {
            string code = _txtCustomCode.Text.Trim();
            if (!code.StartsWith("#")) code = "#" + code;
            string title = string.IsNullOrWhiteSpace(_txtCustomTitle.Text) ? code : _txtCustomTitle.Text.Trim();
            string text = _txtCustomText.Text.Trim();
            if (code.Length < 2 || string.IsNullOrEmpty(text)) return;

            var item = new SnippetItem { code = code, title = title, modality = "Custom", text = text, custom = true };
            _snippets.RemoveAll(x => string.Equals(x.code, code, StringComparison.OrdinalIgnoreCase));
            _snippets.Insert(0, item);
            try
            {
                var customs = _snippets.FindAll(x => x.custom);
                Directory.CreateDirectory(Path.GetDirectoryName(_customSnippetsPath));
                File.WriteAllText(_customSnippetsPath, _json.Serialize(customs), Encoding.UTF8);
            }
            catch { }
            _txtCustomCode.Text = "#";
            _txtCustomTitle.Clear();
            _txtCustomText.Clear();
            RenderSnippets();
        }

        List<string> CheckClinicalIssues(string text)
        {
            var issues = new List<string>();
            if (string.IsNullOrWhiteSpace(text) || text.Trim().Length < 25)
                issues.Add("نص التقرير قصير جداً أو فارغ.");
            if (string.IsNullOrWhiteSpace(_txtSignature.Text))
                issues.Add("اسم الطبيب في التوقيع غير مكتوب.");
            return issues;
        }

        void RunClinicalGuard()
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

        Control MakeCardButton(string title, string body, Action onClick, FlowLayoutPanel owner = null)
        {
            int w = owner != null ? Math.Max(220, owner.ClientSize.Width - owner.Padding.Horizontal - 6) : 320;
            var btn = new Button
            {
                Width = w,
                Height = 62,
                BackColor = Color.White,
                ForeColor = Color.FromArgb(15, 23, 42),
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 8.5f),
                TextAlign = ContentAlignment.TopRight,
                Padding = new Padding(8, 6, 8, 6),
                Cursor = Cursors.Hand,
                Margin = new Padding(0, 0, 0, 6),
                UseVisualStyleBackColor = false,
                Text = title + "\n" + (body.Length > 72 ? body.Substring(0, 72) + "..." : body)
            };
            btn.FlatAppearance.BorderSize = 1;
            btn.FlatAppearance.BorderColor = Color.FromArgb(226, 232, 240);
            btn.FlatAppearance.MouseOverBackColor = Color.FromArgb(240, 253, 250);
            btn.FlatAppearance.MouseDownBackColor = Color.FromArgb(204, 251, 241);
            btn.Click += (s, e) => onClick();
            return btn;
        }

        void SetStageBadge(string status)
        {
            string s = (status ?? "").ToLowerInvariant();
            if (s == "completed" || s == "final")
            {
                _lblStageBadge.Text = "معتمد Final ✓";
                _lblStageBadge.BackColor = Color.FromArgb(209, 250, 229);
                _lblStageBadge.ForeColor = Color.FromArgb(6, 95, 70);
            }
            else if (s == "partial")
            {
                _lblStageBadge.Text = "مبدئي Partial";
                _lblStageBadge.BackColor = Color.FromArgb(254, 243, 199);
                _lblStageBadge.ForeColor = Color.FromArgb(146, 64, 14);
            }
            else
            {
                _lblStageBadge.Text = "مسودة Draft";
                _lblStageBadge.BackColor = Color.FromArgb(224, 242, 254);
                _lblStageBadge.ForeColor = Color.FromArgb(7, 89, 133);
            }
        }

        void SetSyncUi(bool ok, string text)
        {
            if (InvokeRequired)
            {
                try { BeginInvoke((Action)(() => SetSyncUi(ok, text))); } catch { }
                return;
            }
            _lblSyncStatus.Text = text;
            _lblSyncStatus.ForeColor = ok ? Color.FromArgb(153, 246, 228) : Color.FromArgb(254, 202, 202);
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
        }
    }
}
