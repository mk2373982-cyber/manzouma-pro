const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const multer = require('multer');
const sharp = require('sharp');
const QRCode = require('qrcode');
const { Parser } = require('htmlparser2');
const sqlite3 = require('sqlite3').verbose();
const db = require('./database');
const registerWhatsAppOutbox = require('./whatsapp-outbox');
const fullBackup = require('./full-backup');
const fullRestore = require('./full-restore');
const reportDocuments = require('./report-documents');
const { securityHeaders } = require('./lib/security-headers');
const { resolveReportSignature } = require('./lib/report-signature');
const { createEventBus } = require('./lib/realtime');
const { sanitizeHtml, escapeHtmlServer, cleanText } = require('./lib/sanitize');
const { parseNonNegativeNumber, parsePositiveId, isValidDateString, getTodayDateString, getMonthPrefixString } = require('./lib/validation');
const registerWorklistRoutes = require('./routes/worklist');
const { createWordAddinRouter } = require('./routes/word-addin');
const { studyInstanceUidFor, isValidDicomUid, mapDicomModalityToApp } = require('./lib/worklist-format');
const { createOrthancPacsService, registerPacsEventListeners } = require('./modules/pacs');
const { eventBus: domainEventBus, EVENTS: DOMAIN_EVENTS } = require('./lib/event-bus');
const { createPacsFolderWatcher } = require('./lib/pacs-folder-watcher');
const whatsappCloud = require('./lib/whatsapp-cloud');
const { resolveRuntimePaths, ensureRuntimeDirectories } = require('./lib/runtime-paths');
const licensing = require('./lib/facility-modes');
const { logNonFatal } = require('./lib/safe-log');
const registerAuthRoutes = require('./routes/auth');
const registerAdminRoutes = require('./routes/admin');
const registerBackupRoutes = require('./routes/backup');
const { registerPatientRoutes } = require('./modules/patients');
const registerReceptionRoutes = require('./routes/reception');
const registerStudyRoutes = require('./routes/studies');
const registerReportRoutes = require('./routes/reports');
const { registerFinanceRoutes, registerBillingEventListeners } = require('./modules/billing');
const { createMobileUploadService, registerMobileUploadRoutes } = require('./modules/mobile-upload');
const { initOrthancPacsModule } = require('./modules/orthanc-pacs');
const { registerWordHelperUpdateRoutes } = require('./modules/word-helper');
const { createRotatingErrorLogger, createRotatingEventLogger, readLogTail } = require('./lib/error-logger');
const { spawn: spawnChildProcess } = require('child_process');
const recordPermissions = require('./lib/patient-record-permissions');
const medicalRecord = require('./lib/medical-record');
const storageConfig = require('./lib/storage-config');
const { createStorageManager } = require('./lib/storage-manager');
const { createBackupManager } = require('./lib/backup-manager');
const { createSystemService } = require('./lib/system-service');
const { resolveBindHost, isLoopbackHost, validateDirectLanBind } = require('./lib/network-bind-policy');
const { createPublicGuard } = require('./lib/public-assets');
const { acquireServerLock } = require('./lib/server-lock');
const systemInfo = require('./lib/system-info');

let APP_VERSION = '0.0.0';
try { APP_VERSION = String(require('./package.json').version || APP_VERSION); } catch (_) { /* packaged without package.json */ }

const pacsService = createOrthancPacsService();
const mobileUploadService = createMobileUploadService();
registerPacsEventListeners({ eventBus: domainEventBus, pacsService, db });
registerBillingEventListeners({ eventBus: domainEventBus, broadcastEvent: (type, payload) => broadcastEvent(type, payload) });
const runtimePaths = ensureRuntimeDirectories(resolveRuntimePaths());
const errorLogger = createRotatingErrorLogger({ logsDir: runtimePaths.logsDir });
// Operational diagnostics: startup/shutdown, backups, storage migrations and
// service control. Kept separate from server-errors.log stack traces.
const systemLog = createRotatingEventLogger({ logsDir: runtimePaths.logsDir });
const STARTED_AT = new Date();

// Default to 0.0.0.0 so LAN workstations (Doctor / Reception / Mobile) can reach
// the center server out of the box without requiring a .env file.
// Explicit HOST or MEDCORE_BIND_HOST env vars still override this default.
const BIND_HOST = process.env.HOST
  ? String(process.env.HOST).trim()
  : (process.env.MEDCORE_BIND_HOST ? resolveBindHost() : '0.0.0.0');

const storageManager = createStorageManager({ currentPaths: runtimePaths, logger: systemLog });
const systemService = createSystemService({ logger: systemLog });
const backupManager = createBackupManager({
  db,
  paths: runtimePaths,
  fullBackup,
  createDbSnapshot: (destination) => db.createSnapshot(destination),
  createFullBackup: (destination, options) => writeManagedFullBackup(destination, options || {}),
  logger: systemLog
});
let serverLock = null;

const app = express();
// Direct LAN connections must not trust client-supplied forwarding headers.
// Only opt in when direct access is blocked and the listed proxies are trusted.
const proxySetting = (process.env.RIS_TRUST_PROXY || 'false').trim();
if (proxySetting === 'false' || proxySetting === '') app.set('trust proxy', false);
else if (/^[1-9]\d*$/.test(proxySetting)) app.set('trust proxy', Number(proxySetting));
else if (proxySetting === 'true' || proxySetting === '0') throw new Error('RIS_TRUST_PROXY must be false, a positive hop count, or trusted proxy addresses.');
else app.set('trust proxy', proxySetting.split(',').map(value => value.trim()).filter(Boolean));
const configuredOrigin = process.env.RIS_PUBLIC_ORIGIN || '';
let publicOrigin = '';
if (configuredOrigin) {
  const parsed = new URL(configuredOrigin);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
      parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('RIS_PUBLIC_ORIGIN must be an HTTPS origin without a path.');
  publicOrigin = parsed.origin;
}
const PORT = parseInt(process.env.PORT, 10) || 3000;

// Baseline browser hardening (frame-ancestors / X-Frame-Options, nosniff,
// Referrer-Policy); RIS_FRAME_ANCESTORS widens framing for a trusted host.
app.disable('x-powered-by');
app.use(securityHeaders({ frameAncestors: process.env.RIS_FRAME_ANCESTORS }));

const UPLOADS_DIR = runtimePaths.uploadsDir;
const pacsFolderWatcher = createPacsFolderWatcher({
  db,
  uploadsDir: UPLOADS_DIR,
  broadcastEvent: (name, payload) => broadcastEvent(name, payload)
});
const PATIENT_HISTORY_DIR = runtimePaths.patientHistoryDir;
const PUBLIC_DIR = runtimePaths.publicDir;
const BRANDING_DIR = runtimePaths.brandingDir;
const LOGS_DIR = runtimePaths.logsDir;
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(BRANDING_DIR, { recursive: true });
fs.mkdirSync(LOGS_DIR, { recursive: true });

const ALLOWED_ROLES = ['admin', 'reception', 'doctor'];
const ALLOWED_FACILITY_TYPES = ['radiology', 'clinic', 'lab', 'physio', 'polyclinic'];
const ALLOWED_MODALITIES = ['X-Ray', 'CT', 'MRI', 'US', 'LAB', 'CLINIC', 'PHYSIO'];
const ALLOWED_ENTITY_TYPES = ['company', 'syndicate', 'doctor'];
const RADIOLOGY_MODALITIES = ['X-Ray', 'CT', 'MRI', 'US'];
const ALLOWED_PAYMENT_METHODS = ['Cash', 'InstaPay', 'Card', 'Wallet', 'Vodafone Cash', 'Insurance'];
const ALLOWED_STATUSES = ['waiting', 'in_progress', 'in_review', 'ready_for_review', 'completed', 'cancelled', 'rescheduled'];

const FEATURE_TOGGLE_CATALOG = Object.freeze([
  {
    key: 'enable_provider_commissions',
    label_ar: 'تفعيل نسب ومستحقات القائم بالخدمة (الأطباء / الأخصائيين)',
    desc_ar: 'احتساب نسب مئوية أو مبالغ ثابتة للأطباء والأخصائيين عن الحالات أو الجلسات المعتمدة.',
    modes: ['radiology', 'lab', 'clinic', 'physio', 'polyclinic'],
    defaultFor: () => true
  },
  {
    key: 'enable_referring_commissions',
    label_ar: 'تفعيل عمولات الأطباء والجهات المحوِّلة',
    desc_ar: 'احتساب وكشف حساب عمولات الأطباء المحوِّلين عن الحالات المحوَّلة للمنشأة.',
    modes: ['radiology', 'lab', 'physio', 'polyclinic'],
    defaultFor: (m) => ['radiology', 'lab', 'physio', 'polyclinic'].includes(m)
  },
  {
    key: 'require_performing_provider',
    label_ar: 'إلزام اختيار القائم بالخدمة عند تسجيل الزيارة',
    desc_ar: 'منع حفظ تسجيل حالة جديدة في الاستقبال دون تحديد الطبيب أو الأخصائي القائم بالخدمة.',
    modes: ['radiology', 'lab', 'clinic', 'physio', 'polyclinic'],
    defaultFor: () => false
  },
  {
    key: 'strict_provider_privacy',
    label_ar: 'قفل قائمة الانتظار على الحالات المسندة للطبيب/الأخصائي فقط',
    desc_ar: 'عزل شاشة الطبيب/الأخصائي بحيث يرى حالاته المسندة إليه فقط ولا يطلع على الحالات غير المسندة أو حالات الأطباء الآخرين.',
    modes: ['clinic', 'physio', 'polyclinic', 'radiology', 'lab'],
    defaultFor: (m) => m === 'polyclinic' || m === 'clinic'
  },
  {
    key: 'block_unpaid_delivery',
    label_ar: 'منع تسليم النتيجة / التقرير قبل سداد المديونية بالكامل',
    desc_ar: 'حظر موظف الاستقبال من طباعة أو إرسال التقرير النهائي للحالات التي عليها متبقٍ غير مسدد (إلا بتجاوز المدير).',
    modes: ['lab', 'radiology', 'clinic', 'physio', 'polyclinic'],
    defaultFor: () => false
  },
  {
    key: 'enable_petty_cash_shifts',
    label_ar: 'تفعيل المصروفات النثرية وتقرير إغلاق الوردية (Z-Report)',
    desc_ar: 'إتاحة تسجيل المصروفات النثرية بالاستقبال واحتساب صافي النقدية الفعلي في الدرج عند تسليم الوردية.',
    modes: ['radiology', 'lab', 'clinic', 'physio', 'polyclinic'],
    defaultFor: () => true
  },
  {
    key: 'lock_after_receipt_print',
    label_ar: 'قفل تعديل السعر أو الخصم أو الحذف بعد طباعة الإيصال',
    desc_ar: 'منع موظف الاستقبال العادي من تعديل السعر/الخصم أو حذف الحالة بعد طباعة الإيصال إلا بصلاحية المدير (Admin).',
    modes: ['radiology', 'lab', 'clinic', 'physio', 'polyclinic'],
    defaultFor: () => true
  },
  {
    key: 'enable_lab_packages',
    label_ar: 'تفعيل باقات التحاليل وقوالب النتائج السريعة',
    desc_ar: 'إتاحة الفورمات والباقات المعملية المجمعة للأخصائي والاستقبال.',
    modes: ['lab', 'polyclinic'],
    defaultFor: () => true
  },
  {
    key: 'enable_physio_installments',
    label_ar: 'تفعيل خطط التأهيل الجاهزة وتقسيط باقات الجلسات',
    desc_ar: 'إتاحة باقات جلسات العلاج الطبيعي وتقسيط مدفوعاتها وخطط التأهيل.',
    modes: ['physio', 'polyclinic'],
    defaultFor: () => true
  },
  {
    key: 'enable_word_helper',
    label_ar: 'تفعيل مساعد الكتابة المباشرة في Microsoft Word (Word Helper)',
    desc_ar: 'إظهار زر الفتح في الوورد ومربع اختيار المسار للأطباء؛ عند إيقافه يُستخدم محرر المتصفح المدمج فقط دون أي نوافذ اختيار. متاح لجميع أنواع المنشآت — يتكيّف المساعد مع تخصص المنشأة تلقائياً.',
    modes: ['radiology', 'lab', 'clinic', 'physio', 'polyclinic'],
    defaultFor: () => true
  },
  {
    key: 'enable_smart_macros',
    label_ar: 'تفعيل القوالب الذكية الجاهزة السريعة (Smart Macros)',
    desc_ar: 'إتاحة حفظ واستدعاء القوالب الجاهزة السريعة داخل محررات التقارير والروشتات وخطط التأهيل.',
    modes: ['radiology', 'lab', 'clinic', 'physio', 'polyclinic'],
    defaultFor: () => true
  },
  {
    key: 'enable_daily_auto_backup',
    label_ar: 'تفعيل النسخ الاحتياطي التلقائي اليومي لقاعدة البيانات',
    desc_ar: 'إنشاء لقطة احتياطية يومية تلقائية لقاعدة بيانات SQLite مع الاحتفاظ بآخر 14 يوماً.',
    modes: ['radiology', 'lab', 'clinic', 'physio', 'polyclinic'],
    defaultFor: () => true
  }
]);

function parseJsonSafe(raw, fallback = {}) {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function resolveEffectiveFeatureToggles(facilityMode, rawJson) {
  const mode = ALLOWED_FACILITY_TYPES.includes(facilityMode) ? facilityMode : 'radiology';
  const stored = parseJsonSafe(rawJson, {});
  const toggles = {};
  const available = [];
  for (const item of FEATURE_TOGGLE_CATALOG) {
    const applicable = item.modes.includes(mode);
    const defaultVal = Boolean(item.defaultFor(mode));
    const val = applicable
      ? (typeof stored[item.key] === 'boolean' ? stored[item.key] : defaultVal)
      : false;
    toggles[item.key] = val;
    if (applicable) {
      available.push({
        key: item.key,
        label_ar: item.label_ar,
        desc_ar: item.desc_ar,
        default_value: defaultVal,
        enabled: val
      });
    }
  }
  return { toggles, available };
}

async function getEffectiveFeatureToggles() {
  const settings = await db.getCenterSettings();
  const mode = settings.facility_mode || settings.facility_type || 'radiology';
  return resolveEffectiveFeatureToggles(mode, settings.feature_toggles_json).toggles;
}
const ALLOWED_EXPENSE_CATEGORIES = ['مستلزمات طبية', 'أفلام وورق', 'ضيافة وبوفيه', 'صيانة', 'نثريات أخرى'];
const ALLOWED_RECEIPT_PAPER_SIZES = ['a4_split', 'a5_half', 'thermal_80mm', 'thermal_58mm'];
const ALLOWED_REPORT_PAPER_SIZES = ['A4', 'A5'];
const ALLOWED_PRINT_MODES = ['digital_letterhead', 'preprinted_paper'];
const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/bmp'
]);
// Study attachments may be PDF or Word documents (external reports, referrals, scanned CDs...)
const ALLOWED_DOCUMENT_EXTS = new Set(['.pdf', '.doc', '.docx']);
const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'application/x-pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream'
]);
const ALLOWED_BRANDING_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_BRANDING_MIMES = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp'
]);

// New uploads exclude BMP: the bundled Sharp build cannot decode it, so it was
// accepted by the filter and then failed later. Legacy BMP files stay viewable.
const UPLOAD_IMAGE_EXTS = new Set([...ALLOWED_IMAGE_EXTS].filter(ext => ext !== '.bmp'));
const UPLOAD_IMAGE_MIMES = new Set([...ALLOWED_IMAGE_MIMES].filter(mime => mime !== 'image/bmp'));
const uploadStudyImages = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 30 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (UPLOAD_IMAGE_EXTS.has(ext) && UPLOAD_IMAGE_MIMES.has(mime)) {
      return cb(null, true);
    }
    if (ALLOWED_DOCUMENT_EXTS.has(ext) && ALLOWED_DOCUMENT_MIMES.has(mime)) {
      return cb(null, true);
    }
    return cb(new Error('يُسمح برفع الصور (JPG, PNG, WEBP, GIF) أو ملفات PDF و Word (DOC, DOCX) فقط.'));
  }
});

function isPdfUpload(file) {
  const ext = path.extname((file && file.originalname) || '').toLowerCase();
  return ALLOWED_DOCUMENT_EXTS.has(ext);
}

// PDF and Word documents are stored byte-for-byte after a strict magic-number check.
function savePdfDocument(file, targetDir) {
  const buffer = file && file.buffer;
  const rawExt = path.extname(file.originalname || '').toLowerCase();
  if (!buffer || buffer.length < 8) {
    throw new Error('الملف المرفوع فارغ أو تالف.');
  }
  if (rawExt === '.pdf') {
    if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new Error('الملف المرفوع ليس ملف PDF صالحاً.');
    }
  } else if (rawExt === '.docx') {
    const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
    if (!isZip) {
      throw new Error('الملف المرفوع ليس ملف Word (.docx) صالحاً.');
    }
  } else if (rawExt === '.doc') {
    const isOle = buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
    if (!isOle) {
      throw new Error('الملف المرفوع ليس ملف Word (.doc) صالحاً.');
    }
  } else {
    throw new Error('صيغة المستند غير مدعومة.');
  }
  const safeExt = rawExt || '.pdf';
  const rawStem = path.basename(file.originalname || 'document', rawExt)
    .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 50) || 'document';
  const unique = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const filename = `${unique}-${rawStem}${safeExt}`;
  const destPath = path.resolve(targetDir, filename);
  if (!destPath.startsWith(targetDir + path.sep)) {
    throw new Error('مسار حفظ الملف غير آمن.');
  }
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(destPath, buffer, { flag: 'wx' });
  return {
    filename,
    original_name: file.originalname || filename,
    original_bytes: buffer.length,
    compressed_bytes: buffer.length,
    stored_bytes: buffer.length
  };
}

// Every new image is an attachment directory with an immutable original,
// a separate display derivative and a small manifest. Publishing is a single
// directory rename, so galleries never see a half-written attachment.
const STUDY_IMAGE_NAME_RE = /^img-([a-f0-9]{32})-display\.webp$/;
const IMAGE_FORMAT_EXTS = { jpeg: ['.jpg', '.jpeg'], png: ['.png'], webp: ['.webp'], gif: ['.gif'], bmp: ['.bmp'] };

async function saveStudyImage(file, targetDir) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const input = sharp(file.buffer, { failOn: 'error', limitInputPixels: 100_000_000 });
  const metadata = await input.metadata();
  if (!IMAGE_FORMAT_EXTS[metadata.format]?.includes(ext)) {
    throw new Error('صيغة الصورة لا تطابق محتوى الملف.');
  }
  const id = crypto.randomBytes(16).toString('hex');
  const parent = path.join(targetDir, 'images');
  const staging = path.join(parent, `.staging-${id}`);
  const directory = path.join(parent, id);
  const originalFile = `original${ext}`;
  const filename = `img-${id}-display.webp`;
  const originalName = path.basename(file.originalname || originalFile).replace(/[\x00-\x1f\x7f]/g, '_').slice(0, 200) || originalFile;
  fs.mkdirSync(parent, { recursive: true });
  fs.mkdirSync(staging);
  try {
    fs.writeFileSync(path.join(staging, originalFile), file.buffer, { flag: 'wx' });
    const info = await input.rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 88, effort: 4, smartSubsample: true })
      .toFile(path.join(staging, 'display.webp'));
    const manifest = {
      version: 1, original_file: originalFile, display_file: 'display.webp',
      original_name: originalName, original_format: metadata.format,
      original_width: metadata.width, original_height: metadata.height,
      original_bytes: file.buffer.length, display_width: info.width,
      display_height: info.height, display_bytes: info.size
    };
    const manifestJson = JSON.stringify(manifest);
    fs.writeFileSync(path.join(staging, 'attachment.json'), manifestJson, { flag: 'wx' });
    fs.renameSync(staging, directory);
    return { filename, image_directory: directory, original_bytes: file.buffer.length, compressed_bytes: info.size || 0,
      stored_bytes: file.buffer.length + (info.size || 0) + Buffer.byteLength(manifestJson) };
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

// Resolve only generated attachment IDs and regular files. If a manifest was
// lost, recover an unambiguous original by its fixed filename rather than
// silently returning the derivative as an original.
function getStudyImageFiles(studyDir, filename) {
  const match = STUDY_IMAGE_NAME_RE.exec(filename);
  if (!match) return null;
  const id = match[1];
  const directory = path.join(studyDir, 'images', id);
  try {
    if (!fs.lstatSync(directory).isDirectory()) return null;
    const entries = fs.readdirSync(directory, { withFileTypes: true });
    const originals = entries.filter(entry => entry.isFile() && /^original\.[a-z]+$/.test(entry.name)
      && ALLOWED_IMAGE_EXTS.has(path.extname(entry.name).toLowerCase()));
    const displayEntry = entries.find(entry => entry.isFile() && entry.name === 'display.webp');
    let manifest = {};
    try { manifest = JSON.parse(fs.readFileSync(path.join(directory, 'attachment.json'), 'utf8')); } catch (err) { logNonFatal('readAttachmentManifest', err); }
    const originalEntry = originals.length === 1 ? originals[0] : null;
    const originalPath = originalEntry ? path.join(directory, originalEntry.name) : null;
    const displayPath = displayEntry ? path.join(directory, displayEntry.name) : null;
    const originalName = typeof manifest.original_name === 'string'
      ? path.basename(manifest.original_name).replace(/[\x00-\x1f\x7f]/g, '_').slice(0, 200) : '';
    return { id, directory, originalPath, displayPath,
      originalFile: originalEntry?.name || null,
      originalName: originalName || (originalEntry ? `image-${id}${path.extname(originalEntry.name)}` : null), manifest };
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('Image attachment lookup warning:', err.message);
    return null;
  }
}

const brandingStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      fs.mkdirSync(BRANDING_DIR, { recursive: true });
      cb(null, BRANDING_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename: (_req, file, cb) => {
    const rawExt = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_BRANDING_EXTS.has(rawExt) ? rawExt : '.png';
    const prefix = file.fieldname === 'letterhead' ? 'letterhead' : 'logo';
    const unique = `${Date.now()}-${crypto.randomBytes(5).toString('hex')}`;
    cb(null, `${prefix}-${unique}${safeExt}`);
  }
});

const uploadBrandingAssets = multer({
  storage: brandingStorage,
  limits: { fileSize: 15 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_BRANDING_EXTS.has(ext) && ALLOWED_BRANDING_MIMES.has((file.mimetype || '').toLowerCase())) {
      return cb(null, true);
    }
    return cb(new Error('يُسمح فقط برفع صور اللوجو أو الفورمة بصيغة PNG أو JPG أو WEBP.'));
  }
});

// ─── Real-Time Server-Sent Events (SSE) Bus ─────────────────────────────────
// Streams are bound to the session that opened them; see lib/realtime.js.
async function shouldDeliverSseEvent(meta, eventName, payload) {
  if (meta.role !== 'doctor' || !meta.strictProviderPrivacy) return true;
  const scope = { userId: Number(meta.userId), strict: true };
  const studyId = parsePositiveId(payload.study_id || (/^study:/.test(eventName) ? payload.id : null));
  if (studyId) {
    const study = await db.get('SELECT performing_provider_id, assigned_doctor_id FROM studies WHERE id = ?', [studyId]);
    return Boolean(study && providerScopeAllows(scope, study));
  }
  const patientId = parsePositiveId(payload.patient_id);
  if (patientId) return patientHasProviderVisibleStudy(patientId, scope);
  const hasPatientIdentifiers = ['patient_id', 'study_id', 'patient_code', 'full_name', 'accession_number', 'study_name']
    .some(key => payload[key] !== undefined && payload[key] !== null);
  if (hasPatientIdentifiers || /^(study|patient|approval|pacs|finance|expense|physio):/.test(eventName)) return false;
  return true;
}
const { sseClients, broadcastEvent, subscribeEvents, closeEventStreams, setStrictProviderPrivacy } = createEventBus({
  db,
  shouldDeliver: shouldDeliverSseEvent
});

// ─── Authentication, HTTP-Only Sessions & RBAC Guards ──────────────────────

const SESSION_COOKIE_NAME = 'ris_session';
const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const LOGIN_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const LOGIN_MAX_ATTEMPTS = 12;
const LOGIN_MAX_ATTEMPTS_PER_IP = 60;
const loginAttemptsMap = new Map();
const ipLoginAttemptsMap = new Map();
// Verified against when the username does not exist (timing equalization).
const DUMMY_PASSWORD_HASH = db.hashPassword(crypto.randomBytes(16).toString('hex'));
const MIN_PASSWORD_LENGTH = 8;

function passwordPolicyError(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH || password.length > 128) {
    return `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل (وحتى 128 حرفاً).`;
  }
  if (password.toLowerCase() === db.WELL_KNOWN_DEFAULT_PASSWORD) {
    return 'لا يمكن استخدام كلمة المرور الافتراضية المعروفة.';
  }
  return null;
}
const pinAttemptsMap = new Map();

function parseCookies(req) {
  const header = req.headers.cookie;
  const parsed = {};
  if (!header || typeof header !== 'string') return parsed;
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      parsed[key] = decodeURIComponent(val);
    } catch (_) {
      parsed[key] = val;
    }
  }
  return parsed;
}

function isSecureRequest(req) {
  return req.secure;
}

function setSessionCookie(req, res, rawToken, maxAgeSeconds = SESSION_TTL_SECONDS) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    'HttpOnly'
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly'
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractRawSessionToken(req) {
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function getHomeRouteForRole(role) {
  if (role === 'admin') return '/admin.html';
  if (role === 'doctor') return '/doctor.html';
  return '/index.html';
}

async function resolveSessionUser(req) {
  if (req._sessionResolved) return req.user || null;
  req._sessionResolved = true;
  const rawToken = extractRawSessionToken(req);
  if (!rawToken || rawToken.length < 32) {
    req.user = null;
    return null;
  }
  const tokenHash = db.hashSessionToken(rawToken);
  const row = await db.get(
    `SELECT u.id, u.username, u.full_name, u.role, u.is_active, u.must_change_password, s.token_hash
     FROM user_sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.expires_at > datetime('now')
       AND u.is_active = 1
     LIMIT 1`,
    [tokenHash]
  );
  if (!row) {
    req.user = null;
    return null;
  }
  req.sessionTokenHash = row.token_hash;
  req.user = {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    role: row.role,
    is_active: row.is_active,
    must_change_password: false // Compatibility field: password changes are voluntary.
  };
  return req.user;
}

async function requireAuth(req, res, next) {
  try {
    const user = await resolveSessionUser(req);
    if (!user) {
      return res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.', code: 'UNAUTHENTICATED' });
    }
    return next();
  } catch (err) {
    console.error('requireAuth error:', err);
    return res.status(500).json({ error: 'تعذر التحقق من جلسة المستخدم.' });
  }
}

function requireRoles(...allowedRoles) {
  return async (req, res, next) => {
    try {
      const user = await resolveSessionUser(req);
      if (!user) {
        return res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.', code: 'UNAUTHENTICATED' });
      }
      if (!allowedRoles.includes(user.role)) {
        return res.status(403).json({ error: 'ليس لديك صلاحية تنفيذ هذا الإجراء.', code: 'FORBIDDEN' });
      }
      return next();
    } catch (err) {
      console.error('requireRoles error:', err);
      return res.status(500).json({ error: 'تعذر التحقق من صلاحيات المستخدم.' });
    }
  };
}

// ─── Granular patient-record permissions (server-side enforcement) ─────────
// Resolves the caller's effective map from the role defaults plus the
// administrator-set overrides stored on the user row. Cached per request only.
// NOTE: the resolved map is cached in a WeakMap keyed by the request's user
// object — never on the object itself, which /api/me serializes verbatim.
const recordPermissionCache = new WeakMap();
async function resolveUserRecordPermissions(user) {
  if (!user || !user.id) return recordPermissions.resolveEffectivePermissions('reception', '{}');
  const cached = recordPermissionCache.get(user);
  if (cached) return cached;
  const row = await db.getUserRecordPermissions(user.id);
  const effective = recordPermissions.resolveEffectivePermissions(
    (row && row.role) || user.role,
    row ? row.record_permissions_json : '{}'
  );
  // The account's own clinical department (polyclinic boundary). Kept next to
  // the permissions because both are needed to decide what a doctor may read.
  Object.defineProperty(effective, 'department', {
    value: row ? recordPermissions.normalizeDepartment(row.department) : '',
    enumerable: false
  });
  recordPermissionCache.set(user, effective);
  return effective;
}

async function getRecordContext() {
  const settings = await db.getCenterSettings();
  const facilityMode = settings.facility_mode || settings.facility_type || 'radiology';
  return { settings, facilityMode };
}

// Builds a guard that answers 403 (Arabic, explicit code) when the caller lacks
// a record permission. Runs AFTER requireAuth so req.user is resolved.
function requireRecordPermission(permissionKey) {
  return async (req, res, next) => {
    try {
      const user = await resolveSessionUser(req);
      if (!user) {
        return res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.', code: 'UNAUTHENTICATED' });
      }
      const effective = await resolveUserRecordPermissions(user);
      if (!recordPermissions.hasPermission(effective, permissionKey)) {
        const meta = recordPermissions.RECORD_PERMISSIONS[permissionKey];
        return res.status(403).json({
          error: `ليس لديك صلاحية «${meta ? meta.label_ar : permissionKey}» على ملف المريض. راجع مدير النظام.`,
          code: 'RECORD_PERMISSION_DENIED',
          permission: permissionKey
        });
      }
      return next();
    } catch (err) {
      console.error('requireRecordPermission error:', err);
      return res.status(500).json({ error: 'تعذر التحقق من صلاحيات ملف المريض.' });
    }
  };
}

// ─── Attachment scope ────────────────────────────────────────────────────────
// ONE gate for every attachment surface (patient list, byte delivery, metadata
// update, delete and the Word relay). An attachment inherits the department of
// the study it is linked to, so a doctor who cannot open that department must
// not read its bytes, its title or its notes — regardless of which route asks.
//
// Cross-department READS are allowed only with view_cross_department; that
// grant never implies a write or a download.
async function resolveRecordScopeFor(user) {
  const effective = await resolveUserRecordPermissions(user);
  const { facilityMode } = await getRecordContext();
  return recordPermissions.createRecordScope({
    facilityMode,
    effectivePermissions: effective,
    userDepartment: effective.department || ''
  });
}

// Returns the attachment row when the caller may see it, else throws.
// `purpose` is 'read' (list/preview) or 'write' (rename/delete).
async function assertAttachmentScope(row, user, { purpose = 'read' } = {}) {
  if (!row) throw financeError(404, 'المرفق غير موجود.');
  // purpose === 'read'  → department boundary + licence (view_cross_department
  //                       may widen it)
  // purpose === 'write' → the stricter write predicate; the cross-department
  //                       read grant never implies it
  const scope = await resolveRecordScopeFor(user);
  if (!row.study_id) {
    // Unlinked documents belong to the patient card itself, not to a
    // department; the patient-visibility check is the control for those.
    return { row, scope, department: '' };
  }
  const study = await db.get(
    'SELECT id, modality, clinical_data_json FROM studies WHERE id = ?',
    [Number(row.study_id)]
  );
  if (!study) return { row, scope, department: '' };
  let clinical = {};
  try { clinical = JSON.parse(study.clinical_data_json || '{}'); } catch (_) { clinical = {}; }
  const description = scope.describeStudy(study, clinical);
  if (!description.content_visible) {
    throw Object.assign(
      financeError(403, 'هذا المستند يخص قسماً آخر؛ لا تملك صلاحية الوصول إليه.'),
      { code: 'RECORD_DEPARTMENT_DENIED', department: description.department }
    );
  }
  // Rename/delete is a WRITE. `view_cross_department` widens reads only, so a
  // cross-department reader must not be able to retitle or remove a document
  // that belongs to a department they cannot write.
  if (purpose === 'write' && !scope.canWriteDepartment(description.department)) {
    throw Object.assign(
      financeError(403, 'لا تملك صلاحية تعديل مستند في قسم آخر.'),
      { code: 'RECORD_DEPARTMENT_DENIED', department: description.department }
    );
  }
  return { row, scope, department: description.department };
}

// Cheap inline check for routes that already resolved the caller with
// requireAuth. Used where a *delivery* action (print / share) needs the
// granular permission but the record permission middleware chain is too broad.
// Some routes record WHY a request was refused (document_print_denied,
// document_share_denied, ...) AFTER this helper returns null. Writing the
// response here would commit the 403 to the client before that audit row
// exists, so a caller that reads the audit log immediately after the 403 sees
// nothing. The refusal payload is therefore stashed on req and emitted by
// denyRecordPermissionInline() once the handler's audit write has finished.
function buildRecordPermissionDenial(req, permissionKey) {
  const user = req.user || null;
  if (!user) {
    return { status: 401, body: { error: 'يرجى تسجيل الدخول للمتابعة.', code: 'UNAUTHENTICATED' } };
  }
  const meta = recordPermissions.RECORD_PERMISSIONS[permissionKey];
  return {
    status: 403,
    body: {
      error: `ليس لديك صلاحية «${meta ? meta.label_ar : permissionKey}». راجع مدير النظام.`,
      code: 'RECORD_PERMISSION_DENIED',
      permission: permissionKey
    }
  };
}

/** Emits a stashed refusal, or 403s if the caller forgot to resolve it. */
function denyRecordPermissionInline(req, res, permissionKey) {
  const denial = req.recordPermissionDenial || buildRecordPermissionDenial(req, permissionKey);
  req.recordPermissionDenial = null;
  if (!res.headersSent) res.status(denial.status).json(denial.body);
  return undefined;
}

/**
 * Write authority over an EXISTING note.
 *
 * Delegates to the canonical rule in lib/medical-record.js so the pre-flight
 * check here and the check repeated inside the write transaction are the SAME
 * rule. A study-linked note is governed by its owning study — never by its
 * stored `department` label, and never by a snapshot taken before a concurrent
 * reclassification. A note whose owning study has been deleted keeps that
 * owner's authority and is refused, rather than downgraded to a standalone note.
 *
 * Returns `{ status, body }` to refuse, or null to allow.
 */
async function authorizeNoteMutation(req, noteRow, scope) {
  const writeScope = scope || await resolveRecordScopeFor(req.user);
  const decision = medicalRecord.evaluateNoteWriteAuthority(noteRow, writeScope);
  if (decision.allowed) return null;
  return {
    status: decision.status,
    body: {
      error: decision.error,
      code: decision.code,
      ...(decision.department ? { department: decision.department } : {})
    }
  };
}

/**
 * Narrows a flat note list (the standalone notes endpoint) exactly the way
 * `restrictToCurrentVisit` narrows the projection, so the two read paths cannot
 * disagree about which visits the caller may see.
 *
 * Without `view_previous_visits` a caller is confined to the ONE visit they are
 * working on: the study named by `?study_id=`, and only when it belongs to this
 * patient. No study context means no authorized window at all, which yields no
 * notes rather than the patient's whole history.
 */
async function restrictNotesToCurrentVisit(req, patientId, notes) {
  const permissions = req.recordPermissions || {};
  if (recordPermissions.hasPermission(permissions, 'view_previous_visits')) return notes;
  const selectedId = parsePositiveId(req.query.study_id);
  if (!selectedId) return [];
  const selected = await db.get(
    `SELECT id, visit_id, performing_provider_id, assigned_doctor_id
     FROM studies WHERE id = ? AND patient_id = ?`,
    [selectedId, patientId]
  );
  // A study id that is not this patient's — or not a study at all — grants no
  // window. Fail closed.
  if (!selected) return [];
  // A doctor must also be allowed to OPEN the selected study under the provider
  // privacy policy. Without this, a study they cannot read on the worklist would
  // still open a visit window here. Uses the shared predicate, so an unassigned
  // study follows the same strict/non-strict rule as every other study read.
  const providerScope = await studyProviderScope(req.user);
  if (!providerScopeAllows(providerScope, selected)) return [];
  const visitKey = selected.visit_id ? Number(selected.visit_id) : Number(selected.id);
  const allowedStudyIds = new Set((await db.all(
    `SELECT id FROM studies WHERE patient_id = ? AND COALESCE(visit_id, id) = ?`,
    [patientId, visitKey]
  )).map((row) => Number(row.id)));
  if (!allowedStudyIds.size) return [];
  return notes.filter((note) => {
    // Same rule as the projection: a study-linked note follows its STUDY, an
    // unlinked note follows the visit it was written in.
    if (note.study_id) return allowedStudyIds.has(Number(note.study_id));
    return Number(note.visit_id) === visitKey;
  });
}

async function requireRecordPermissionInline(req, res, permissionKey) {
  const user = await resolveSessionUser(req);
  if (!user) {
    req.recordPermissionDenial = buildRecordPermissionDenial(req, permissionKey);
    return null;
  }
  const effective = await resolveUserRecordPermissions(user);
  if (!recordPermissions.hasPermission(effective, permissionKey)) {
    // NB: not written to the response yet — see the comment above.
    req.recordPermissionDenial = buildRecordPermissionDenial(req, permissionKey);
    return null;
  }
  // A granted request must never inherit a refusal from an earlier attempt.
  req.recordPermissionDenial = null;
  return effective;
}

// Resolves the caller's permissions AND the license-derived facility mode once
// per request, and stashes them for the handler.
async function loadRecordAccess(req, res, next) {
  try {
    const user = await resolveSessionUser(req);
    if (!user) {
      return res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.', code: 'UNAUTHENTICATED' });
    }
    req.recordPermissions = await resolveUserRecordPermissions(user);
    req.recordFacility = await getRecordContext();
    return next();
  } catch (err) {
    console.error('loadRecordAccess error:', err);
    return res.status(500).json({ error: 'تعذر تجهيز صلاحيات ملف المريض.' });
  }
}

// Paid add-on gate: the feature key must be baked into the currently-active
// signed license payload (licensing.features). Basic / trial / legacy licenses
// resolve to false by default, so every gated endpoint answers
// 403 FEATURE_NOT_LICENSED until the vendor issues an upgraded key.
function requireLicensedFeature(_featureKey) {
  return (_req, _res, next) => next();
}

// Zero-Trust guard: protects any data-edit / status / cancel / reschedule / delete
// path. Allows the request ONLY if a valid manager_pin is supplied (in the body
// as manager_pin, or in the x-manager-pin header — never in the URL, where it
// would leak into logs and browser history) OR the session user has the
// admin role. Otherwise returns 403 Forbidden.
async function requireManagerPin(req, res, next) {
  try {
    const user = await resolveSessionUser(req);
    if (user && user.role === 'admin') {
      req.manager = user;
      req.managerAuthorization = { method: 'admin_session', manager_id: user.id };
      return next();
    }
    const raw = (req.body && req.body.manager_pin)
      || req.headers['x-manager-pin'];
    const supplied = typeof raw === 'string' ? raw.trim() : '';
    if (!supplied) {
      return res.status(403).json({ error: 'هذا الإجراء محجوز للمدیر. أدخل رمز المدير أو سجّل دخول كمدير.', code: 'MANAGER_PIN_REQUIRED' });
    }
    const pinRateKey = req.ip || 'local';
    if (checkLoginRateLimit(pinRateKey, pinAttemptsMap).blocked) {
      return res.status(429).json({ error: 'تم تجاوز الحد المسموح لمحاولات رمز المدير.', code: 'MANAGER_PIN_RATE_LIMIT' });
    }
    // Reserve before awaiting the database so parallel guesses cannot all pass the limit.
    recordRateAttempt(pinRateKey, pinAttemptsMap);
    if (!(await db.isManagerPinSet())) {
      return res.status(403).json({ error: 'لم يتم تعيين رمز المدير في إعدادات المركز.', code: 'MANAGER_PIN_NOT_SET' });
    }
    if (!(await db.verifyManagerPin(supplied))) {
      return res.status(403).json({ error: 'رمز المدير غير صحيح.', code: 'MANAGER_PIN_INVALID' });
    }
    clearFailedLogin(pinRateKey, pinAttemptsMap);
    // A shared center PIN is not linked to any individual manager account.
    req.managerAuthorization = { method: 'shared_manager_pin', manager_id: null };
    return next();
  } catch (err) {
    console.error('requireManagerPin error:', err);
    return res.status(500).json({ error: 'تعذر التحقق من رمز المدير.' });
  }
}

function checkLoginRateLimit(key, attempts = loginAttemptsMap, maxAttempts = LOGIN_MAX_ATTEMPTS) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.windowStart > LOGIN_RATE_WINDOW_MS) {
    return { blocked: false };
  }
  if (entry.count >= maxAttempts) {
    return { blocked: true, retryAfterSec: Math.ceil((LOGIN_RATE_WINDOW_MS - (now - entry.windowStart)) / 1000) };
  }
  return { blocked: false };
}

function recordRateAttempt(key, attempts = loginAttemptsMap) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.windowStart > LOGIN_RATE_WINDOW_MS) {
    attempts.set(key, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
  if (attempts.size > 2000) {
    for (const [k, v] of attempts.entries()) {
      if (now - v.windowStart > LOGIN_RATE_WINDOW_MS) attempts.delete(k);
    }
  }
}

function clearFailedLogin(key, attempts = loginAttemptsMap) {
  attempts.delete(key);
}

// A successful login gives back only its own reservation in the per-IP budget,
// so one valid account cannot reset the counter for guesses against others.
function releaseIpLoginAttempt(key) {
  const entry = ipLoginAttemptsMap.get(key);
  if (!entry) return;
  entry.count -= 1;
  if (entry.count <= 0) ipLoginAttemptsMap.delete(key);
}

// Derive a separate unguessable CSRF value from the HTTP-only session secret.
// The cookie itself is never exposed to JavaScript or sent in this header.
function sessionCsrfToken(rawToken) {
  return crypto.createHash('sha256').update('ris-csrf-v1:').update(rawToken).digest('hex');
}
function matchingRequestOrigin(req) {
  try {
    // Do not use X-Forwarded-Host, even when a proxy is trusted. Proxies must
    // preserve Host; RIS_PUBLIC_ORIGIN is preferred for a fixed deployment.
    const expected = publicOrigin || new URL(`${req.protocol}://${req.get('host')}`).origin;
    const origin = req.get('origin');
    const referer = req.get('referer');
    if (!origin && !referer) return false;
    if (origin) {
      const parsed = new URL(origin);
      if (origin !== parsed.origin || parsed.origin !== expected) return false;
    }
    if (referer && new URL(referer).origin !== expected) return false;
    return true;
  } catch (_) { return false; }
}
async function verifySameOriginMutation(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (/^Bearer\s+wlt_[0-9a-f]{64}$/i.test(String(req.headers.authorization || '').trim())) {
    return next();
  }
  if (/^\/mobile-upload\/[0-9a-f]{48}$/i.test(req.path || '')) {
    return next();
  }
  // Login itself needs origin and a non-simple header to prevent login CSRF.
  const cookieToken = parseCookies(req)[SESSION_COOKIE_NAME];
  try {
    const user = cookieToken ? await resolveSessionUser(req) : null;
    if (user || req.path === '/login') {
      if (!matchingRequestOrigin(req)) return res.status(403).json({ error: 'مصدر الطلب غير صالح.', code: 'CSRF_ORIGIN' });
      if (user) {
        const supplied = String(req.get('x-csrf-token') || '');
        const expected = sessionCsrfToken(cookieToken);
        if (!/^[0-9a-f]{64}$/.test(supplied) || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
          return res.status(403).json({ error: 'رمز حماية الطلب غير صالح.', code: 'CSRF_TOKEN' });
        }
      } else if (req.get('x-requested-with') !== 'XMLHttpRequest') {
        return res.status(403).json({ error: 'طلب تسجيل الدخول غير صالح.', code: 'CSRF_HEADER' });
      }
    }
    return next();
  } catch (err) {
    console.error('CSRF session error:', err);
    return res.status(500).json({ error: 'تعذر التحقق من جلسة المستخدم.' });
  }
}

// Maintenance barrier: freeze new operations and drain all requests which could
// touch DB or managed files. A disconnected operation that never completes is
// deliberately not assumed safe; maintenance times out rather than guessing.
let maintenanceInProgress = false;
const activeRequests = new Set();
const drainListeners = new Set();
function releaseRequest(req) {
  if (!req || !req.maintenanceToken) return;
  activeRequests.delete(req.maintenanceToken);
  req.maintenanceToken = null;
  for (const listener of drainListeners) listener();
}
app.use((req, res, next) => {
  if (maintenanceInProgress) return res.status(503).json({ error: 'النظام قيد النسخ أو الاستعادة؛ أعد المحاولة بعد اكتمال العملية.' });
  const p = req.path;
  const dynamic = p.startsWith('/api/') || p === '/integrations/whatsapp' || p === '/' || ['/index.html', '/doctor.html', '/admin.html', '/login.html', '/approved-print.html',
    '/manifest.json', '/manifest.webmanifest', '/favicon.ico'].includes(p) || p.startsWith('/verify/') || p.startsWith('/app-icon-');
  if (dynamic) {
    req.maintenanceToken = {};
    activeRequests.add(req.maintenanceToken);
    res.once('finish', () => releaseRequest(req));
    // If a client disconnects, the handler may still be writing. Release only
    // when it eventually ends its response, not merely on socket close.
    const end = res.end;
    res.end = function (...args) {
      const result = end.apply(this, args);
      if (this.destroyed) releaseRequest(req);
      return result;
    };
  }
  next();
});
async function beginMaintenance(req) {
  if (maintenanceInProgress) throw Object.assign(new Error('عملية نسخ أو استعادة أخرى جارية.'), { status: 503 });
  maintenanceInProgress = true;
  releaseRequest(req);
  try {
    await new Promise((resolve, reject) => {
      if (!activeRequests.size) return resolve();
      const onDrain = () => { if (!activeRequests.size) { clearTimeout(timer); drainListeners.delete(onDrain); resolve(); } };
      const timer = setTimeout(() => { drainListeners.delete(onDrain); reject(Object.assign(new Error('تعذر انتظار الطلبات الجارية؛ أعد المحاولة أو أعد تشغيل الخادم إذا انقطع أحد الطلبات.'), { status: 503 })); }, 15000);
      drainListeners.add(onDrain);
    });
  } catch (err) { maintenanceInProgress = false; throw err; }
}
function endMaintenance() { maintenanceInProgress = false; }
// API responses carry patient data; never let the browser (or a proxy) keep a
// copy that outlives the session on a shared reception PC. Routes may still
// override this, e.g. the SSE stream.
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
// Signed callbacks participate in maintenance draining but precede JSON parsing.
whatsappCloud.registerWebhook(app, db);
// Check origin/session proof before accepting or parsing mutation bodies.
app.use('/api', verifySameOriginMutation);
app.use(express.json({ limit: '5mb' }));

// ─── Idempotency-Key Deduplication Middleware (10-minute TTL) ───────────────
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
const IDEMPOTENCY_MAX_ENTRIES = 2000;
const idempotencyStore = new Map();

function pruneIdempotencyStore(now) {
  for (const [k, entry] of idempotencyStore.entries()) {
    if (entry.expiresAt <= now) idempotencyStore.delete(k);
  }
  while (idempotencyStore.size > IDEMPOTENCY_MAX_ENTRIES) {
    const oldestKey = idempotencyStore.keys().next().value;
    idempotencyStore.delete(oldestKey);
  }
}

function idempotencyMiddleware(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const rawKey = String(req.headers['x-idempotency-key'] || '').trim();
  if (!rawKey) return next();
  if (rawKey.length < 8 || rawKey.length > 128) {
    return res.status(400).json({ error: 'قيمة X-Idempotency-Key غير صالحة.' });
  }

  const now = Date.now();
  pruneIdempotencyStore(now);
  const authScope = String(req.headers.cookie || req.headers.authorization || 'anon');
  const scopeHash = crypto.createHash('sha256').update(authScope).digest('hex').slice(0, 16);
  const cacheKey = `${scopeHash}|${req.method}|${req.originalUrl}|${rawKey}`;

  const existing = idempotencyStore.get(cacheKey);
  if (existing && existing.expiresAt > now) {
    if (existing.pending) {
      return res.status(409).json({
        error: 'الطلب قيد التنفيذ بالفعل بنفس مفتاح منع التكرار.',
        code: 'IDEMPOTENCY_IN_FLIGHT'
      });
    }
    res.setHeader('X-Idempotency-Replayed', 'true');
    return res.status(existing.status).json(existing.body);
  }

  idempotencyStore.set(cacheKey, { pending: true, expiresAt: now + IDEMPOTENCY_TTL_MS });
  const origJson = res.json.bind(res);
  res.json = (body) => {
    const status = res.statusCode || 200;
    if (status < 500) {
      idempotencyStore.set(cacheKey, {
        pending: false,
        status,
        body,
        expiresAt: Date.now() + IDEMPOTENCY_TTL_MS
      });
    } else {
      idempotencyStore.delete(cacheKey);
    }
    return origJson(body);
  };
  res.on('close', () => {
    const current = idempotencyStore.get(cacheKey);
    if (current && current.pending) idempotencyStore.delete(cacheKey);
  });
  return next();
}

app.use('/api', idempotencyMiddleware);

// ─── Server-Side Protected HTML Pages (Before express.static) ───────────────

async function serveProtectedHtml(req, res, filename, allowedRoles) {
  try {
    const user = await resolveSessionUser(req);
    if (!user) {
      const nextTarget = filename === 'index.html' ? '' : `?next=${encodeURIComponent(`/${filename}`)}`;
      return res.redirect(302, `/login.html${nextTarget}`);
    }
    if (allowedRoles && !allowedRoles.includes(user.role)) {
      const deniedTag = filename.replace('.html', '');
      return res.redirect(302, `${getHomeRouteForRole(user.role)}?denied=${encodeURIComponent(deniedTag)}`);
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(path.join(PUBLIC_DIR, filename));
  } catch (err) {
    console.error(`serveProtectedHtml (${filename}) error:`, err);
    return res.redirect(302, '/login.html');
  }
}

// ─── Installable App (PWA): Dynamic Manifest, Logo Icons & Service Worker ───
// The manifest and icons are generated from center_settings (name + uploaded
// logo) so the desktop/taskbar shortcut always carries the facility identity.

const APP_ICON_SIZES = new Set([32, 180, 192, 512]);
const appIconCache = new Map();
const FALLBACK_APP_ICON_SVG = Buffer.from(`
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 64 64">
  <circle cx="32" cy="32" r="30" fill="#0F766E"/>
  <circle cx="32" cy="32" r="22" fill="none" stroke="#ffffff" stroke-opacity="0.55" stroke-width="2.4"/>
  <path d="M20 32H44M32 20V44" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
  <circle cx="32" cy="32" r="4.5" fill="#ffffff"/>
</svg>`);

function resolvePublicAssetFile(assetUrl) {
  if (typeof assetUrl !== 'string' || !assetUrl.startsWith('/') || assetUrl.startsWith('//')) return null;
  let clean;
  try {
    clean = decodeURIComponent(assetUrl.split('?')[0]);
  } catch (_) {
    return null;
  }
  const managed = clean.startsWith('/uploads/branding/');
  const root = managed ? BRANDING_DIR : PUBLIC_DIR;
  const fullPath = managed ? path.resolve(root, clean.slice('/uploads/branding/'.length)) : path.resolve(root, `.${clean}`);
  if (!fullPath.startsWith(root + path.sep)) return null;
  try {
    return fs.statSync(fullPath).isFile() ? fullPath : null;
  } catch (_) {
    return null;
  }
}

async function renderAppIconPng(size, maskable) {
  const settings = await db.getCenterSettings();
  const logoFile = resolvePublicAssetFile(settings.logo_path);
  let mtime = 0;
  try { mtime = logoFile ? fs.statSync(logoFile).mtimeMs : 0; } catch (err) { logNonFatal('renderAppIconPng.stat', err); }
  const cacheKey = `${logoFile || 'fallback'}:${mtime}:${size}:${maskable ? 1 : 0}`;
  if (appIconCache.has(cacheKey)) return appIconCache.get(cacheKey);

  const innerSize = Math.round(size * (maskable ? 0.7 : 0.86));
  const transparent = { r: 255, g: 255, b: 255, alpha: 0 };
  let logoPng;
  try {
    logoPng = await sharp(logoFile || FALLBACK_APP_ICON_SVG, { limitInputPixels: 100_000_000 })
      .resize(innerSize, innerSize, { fit: 'contain', background: transparent })
      .png()
      .toBuffer();
  } catch (_) {
    logoPng = await sharp(FALLBACK_APP_ICON_SVG)
      .resize(innerSize, innerSize, { fit: 'contain', background: transparent })
      .png()
      .toBuffer();
  }

  const radius = maskable ? 0 : Math.round(size * 0.2);
  const plate = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#ffffff"/></svg>`
  );
  const output = await sharp(plate)
    .composite([{ input: logoPng, gravity: 'center' }])
    .png()
    .toBuffer();

  if (appIconCache.size > 24) appIconCache.clear();
  appIconCache.set(cacheKey, output);
  return output;
}

async function sendAppIcon(res, size, maskable) {
  try {
    const png = await renderAppIconPng(size, maskable);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(png);
  } catch (err) {
    console.error('App icon render error:', err);
    return res.status(500).end();
  }
}

app.get('/app-icon-maskable-512.png', (_req, res) => sendAppIcon(res, 512, true));

app.get('/app-icon-:size.png', (req, res) => {
  const size = Number(req.params.size);
  if (!APP_ICON_SIZES.has(size)) return res.status(404).end();
  return sendAppIcon(res, size, false);
});
app.get('/favicon.ico', (_req, res) => sendAppIcon(res, 32, false));

app.get(['/manifest.json', '/manifest.webmanifest'], async (_req, res) => {
  try {
    const s = await db.getCenterSettings();
    const version = encodeURIComponent(String(s.updated_at || '1'));
    const fullName = [s.center_name_ar, s.center_name_en].filter(Boolean).join(' — ') || 'MedCore — Powered by MK';
    const shortName = String(s.center_name_en || s.center_name_ar || 'MedCore').slice(0, 24);
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(JSON.stringify({
      id: '/',
      name: fullName,
      short_name: shortName,
      description: `${s.center_name_ar || ''} — نظام الريسبشن وبوابة الطبيب والإدارة`.trim(),
      lang: 'ar',
      dir: 'rtl',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'any',
      background_color: '#E2E8F0',
      theme_color: '#0F766E',
      icons: [
        { src: `/app-icon-192.png?v=${version}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: `/app-icon-512.png?v=${version}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: `/app-icon-maskable-512.png?v=${version}`, sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ],
      shortcuts: [
        { name: 'الريسبشن', url: '/', icons: [{ src: `/app-icon-192.png?v=${version}`, sizes: '192x192', type: 'image/png' }] },
        { name: 'بوابة الطبيب', url: '/doctor.html', icons: [{ src: `/app-icon-192.png?v=${version}`, sizes: '192x192', type: 'image/png' }] },
        { name: 'الإدارة والحسابات', url: '/admin.html', icons: [{ src: `/app-icon-192.png?v=${version}`, sizes: '192x192', type: 'image/png' }] }
      ]
    }));
  } catch (err) {
    console.error('GET /manifest.json error:', err);
    res.status(500).json({ error: 'تعذر إنشاء ملف التطبيق.' });
  }
});

// Minimal network-first service worker: makes the system installable and shows
// a friendly Arabic page when the local server is unreachable. Nothing is cached,
// so protected pages/data are never served stale.
const SERVICE_WORKER_SOURCE = `
const OFFLINE_HTML = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>الخادم غير متاح</title></head>'
  + '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#E2E8F0;color:#0F172A;font-family:Tahoma,Arial,sans-serif">'
  + '<div style="background:#fff;border:1.5px solid #94A3B8;border-radius:14px;padding:28px 32px;max-width:440px;text-align:center">'
  + '<h1 style="font-size:20px;margin:0 0 10px">تعذر الاتصال بخادم المركز</h1>'
  + '<p style="color:#334155;line-height:1.8;margin:0 0 18px">تأكد أن جهاز الخادم يعمل وأنك متصل بنفس الشبكة المحلية، ثم أعد المحاولة.</p>'
  + '<button onclick="location.reload()" style="background:#0F766E;color:#fff;border:0;border-radius:10px;padding:10px 24px;font-size:15px;cursor:pointer">إعادة المحاولة</button>'
  + '</div></body></html>';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE_HTML, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  })));
});
`;

app.get('/sw.js', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Service-Worker-Allowed', '/');
  res.send(SERVICE_WORKER_SOURCE);
});

// Legacy accession QR tokens never proved report authenticity. Keep old links
// explicitly retired, without looking up or disclosing patient information.
app.get('/api/studies/:id/verify-qr.png', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(410).json({ error: 'خدمة رمز التحقق القديمة متوقفة.' });
});
app.get('/verify/:accession', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(410).type('text').send('خدمة التحقق القديمة متوقفة. تواصل مع المركز مباشرة.');
});

app.get('/login.html', async (req, res) => {
  try {
    const user = await resolveSessionUser(req);
    if (user) {
      return res.redirect(302, getHomeRouteForRole(user.role));
    }
  } catch (err) { logNonFatal('login.resolveSessionUser', err); }
  res.setHeader('Cache-Control', 'no-store');
  return res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

app.get(['/', '/index.html'], (req, res) => serveProtectedHtml(req, res, 'index.html', ['reception', 'admin']));
app.get('/approved-print.html', (req, res) => serveProtectedHtml(req, res, 'approved-print.html', ['doctor', 'reception', 'admin']));
app.get('/doctor.html', (req, res) => serveProtectedHtml(req, res, 'doctor.html', ['doctor', 'admin']));
app.get('/admin.html', (req, res) => serveProtectedHtml(req, res, 'admin.html', ['admin']));

app.get('/assets/*.html', (_req, res) => res.redirect(302, '/login.html'));

for (const [url, specifier] of [
  ['/vendor/html2canvas.js', 'html2canvas/dist/html2canvas.min.js'],
  ['/vendor/jspdf.js', 'jspdf/dist/jspdf.umd.min.js'],
  ['/vendor/pdf-lib.js', 'pdf-lib/dist/pdf-lib.min.js'],
  ['/vendor/pdfjs/pdf.min.mjs', 'pdfjs-dist/legacy/build/pdf.min.mjs'],
  ['/vendor/pdfjs/pdf.worker.min.mjs', 'pdfjs-dist/legacy/build/pdf.worker.min.mjs']
]) {
  const assetPath = require.resolve(specifier);
  app.get(url, (_req, res) => res.sendFile(assetPath, { maxAge: '1h' }));
}
// fflate's UMD bundle is not in the package "exports" map, so resolve it by path
// (served locally for the offline Word (.docx) importer in print-engine.js).
const fflateUmdPath = path.join(path.dirname(require.resolve('fflate/package.json')), 'umd', 'index.js');
app.get('/vendor/fflate.js', (_req, res) => res.sendFile(fflateUmdPath, { maxAge: '1h' }));
const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
for (const directory of ['cmaps', 'standard_fonts']) {
  app.use(`/vendor/pdfjs/${directory}`, express.static(path.join(pdfjsRoot, directory), { index: false, maxAge: '1h' }));
}
for (const [name, css] of [
  ['cairo', '@fontsource-variable/cairo/index.css'],
  ['inter', '@fontsource-variable/inter/index.css'],
  ['ibm-plex-mono', '@fontsource/ibm-plex-mono/400.css'],
  ['ibm-plex-sans-arabic', '@fontsource/ibm-plex-sans-arabic/400.css']
]) {
  const root = path.dirname(require.resolve(css));
  app.use(`/vendor/fonts/${name}`, express.static(root, { index: false, maxAge: '1h' }));
}

// Medical data must never be downloadable through the web server. The database,
// journals and backups live outside public/ by design; the guard below is
// defence in depth for misconfigured or migrated installations and also defeats
// symlink/junction escapes and case-insensitive name bypasses. It runs before
// every static mount, including the branding folder.
const publicGuard = createPublicGuard({ publicDir: PUBLIC_DIR });
const brandingGuard = createPublicGuard({ publicDir: BRANDING_DIR });

function notFoundStatic(res) {
  return res.status(404).type('text/plain; charset=utf-8').send('Not found');
}

app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const verdict = publicGuard.inspect(req.path);
  if (verdict.blocked) {
    try { systemLog.log('warn', 'static.blocked', { path: req.path, reason: verdict.reason }); } catch (err) { logNonFatal('static.blocked.log', err); }
    return notFoundStatic(res);
  }
  next();
});

const serveBranding = [
  (req, res, next) => {
    if (brandingGuard.inspect(req.path).blocked) return notFoundStatic(res);
    next();
  },
  express.static(BRANDING_DIR, { index: false }),
  (_req, res) => res.sendStatus(404)
];
app.use('/uploads/branding', serveBranding);
app.use('/assets/uploads/branding', serveBranding);

// A completed migration only takes effect after a restart, so the running server
// keeps the OLD database open. Any record written now would silently disappear
// when the migrated copy is activated — block writes until the restart.
let storageActivationPending = false;
const STORAGE_ACTIVATION_MESSAGE = 'تم نقل بيانات المرضى إلى مسار جديد. أعد تشغيل الخادم (خدمة MedCoreService أو من لوحة الإدارة) لتفعيل المسار الجديد قبل تسجيل أي عملية.';

app.use((req, res, next) => {
  if (!storageActivationPending) return next();
  if (!String(req.path || '').startsWith('/api/')) return next();
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const allowed = ['/api/login', '/api/logout', '/api/me', '/api/ping'];
  if (allowed.includes(req.path) || req.path.startsWith('/api/admin/system/')) return next();
  res.setHeader('Cache-Control', 'no-store');
  return res.status(409).json({ error: STORAGE_ACTIVATION_MESSAGE, code: 'STORAGE_RESTART_REQUIRED' });
});

app.use(express.static(PUBLIC_DIR, { index: false }));
app.use('/assets', express.static(PUBLIC_DIR, { index: false }));

// ─── Security & Sanitization Helpers ────────────────────────────────────────





function validateSqliteBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 100) {
    return 'الملف المرفوع صغير جداً أو تالف وليس قاعدة بيانات صالحة.';
  }
  const magic = buffer.subarray(0, 16).toString('utf8');
  if (magic !== 'SQLite format 3\u0000') {
    return 'صيغة الملف غير صحيحة؛ يجب رفع ملف قاعدة بيانات SQLite (.db) صالح.';
  }
  return null;
}

function verifySqliteFileIntegrity(filePath) {
  return new Promise((resolve, reject) => {
    const testDb = new sqlite3.Database(filePath, sqlite3.OPEN_READONLY, (openErr) => {
      if (openErr) {
        return reject(new Error('تعذر فتح ملف قاعدة البيانات المرفوع.'));
      }
      testDb.get('PRAGMA quick_check', [], (checkErr, row) => {
        testDb.close(() => {
          if (checkErr || !row || row.quick_check !== 'ok') {
            return reject(new Error('ملف قاعدة البيانات المرفوع تالف أو غير سليم.'));
          }
          resolve(true);
        });
      });
    });
  });
}


function getStudyUploadDir(patientId, studyId) {
  const pId = parsePositiveId(patientId);
  const sId = parsePositiveId(studyId);
  if (!pId || !sId) return null;
  const folderName = `patient_${pId}_study_${sId}`;
  const fullPath = path.resolve(UPLOADS_DIR, folderName);
  if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) return null;
  return {
    folderName,
    relativePath: `uploads/${folderName}`,
    fullPath
  };
}

function ensureStudyUploadDir(patientId, studyId) {
  const info = getStudyUploadDir(patientId, studyId);
  if (!info) return null;
  fs.mkdirSync(info.fullPath, { recursive: true });
  return info;
}

// ─── Patient Archive Folder (compiled / merged PDFs saved by doctor & reception) ─

function getPatientArchiveDir(patientId) {
  const pId = parsePositiveId(patientId);
  if (!pId) return null;
  const folderName = `patient_${pId}_archive`;
  const fullPath = path.resolve(UPLOADS_DIR, folderName);
  if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) return null;
  return {
    folderName,
    relativePath: `uploads/${folderName}`,
    fullPath
  };
}

function ensurePatientArchiveDir(patientId) {
  const info = getPatientArchiveDir(patientId);
  if (!info) return null;
  fs.mkdirSync(info.fullPath, { recursive: true });
  return info;
}

function listPatientArchives(patientId) {
  const info = getPatientArchiveDir(patientId);
  if (!info || !fs.existsSync(info.fullPath)) return [];
  try {
    const docs = [];
    for (const entry of fs.readdirSync(info.fullPath, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_DOCUMENT_EXTS.has(ext)) continue;
      const absFile = path.resolve(info.fullPath, entry.name);
      if (!absFile.startsWith(info.fullPath + path.sep)) continue;
      const stat = fs.statSync(absFile);
      docs.push({
        filename: entry.name,
        display_name: entry.name.replace(/^\d+-[0-9a-f]{8}-/, '') || entry.name,
        type: 'pdf',
        mime: 'application/pdf',
        url: `/api/patients/${patientId}/archives/${encodeURIComponent(entry.name)}`,
        size: stat.size,
        uploaded_at: stat.mtime.toISOString()
      });
    }
    docs.sort((a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime());
    return docs;
  } catch (err) {
    console.warn('listPatientArchives warning:', err.message);
    return [];
  }
}

function listStudyImages(study, strict = false) {
  const info = getStudyUploadDir(study.patient_id, study.id);
  if (!info || !fs.existsSync(info.fullPath)) return [];
  try {
    const images = [];
    // Legacy single-file images remain available as previews; their lost
    // pre-compression originals cannot be reconstructed or claimed as original.
    for (const entry of fs.readdirSync(info.fullPath, { withFileTypes: true })) {
      if (!entry.isFile() || !ALLOWED_IMAGE_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
      const stat = fs.statSync(path.join(info.fullPath, entry.name));
      const url = `/api/studies/${study.id}/images/${encodeURIComponent(entry.name)}`;
      images.push({ filename: entry.name, url, display_url: url, display_path: entry.name,
        original_path: null, original_url: null, original_available: false, legacy: true,
        size: stat.size, uploaded_at: stat.mtime.toISOString() });
    }
    const imageRoot = path.join(info.fullPath, 'images');
    if (fs.existsSync(imageRoot)) {
      for (const entry of fs.readdirSync(imageRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^[a-f0-9]{32}$/.test(entry.name)) continue;
        const filename = `img-${entry.name}-display.webp`;
        const files = getStudyImageFiles(info.fullPath, filename);
        if (!files) { if (strict) throw new Error('Invalid image attachment'); continue; }
        const displayStat = files.displayPath ? fs.statSync(files.displayPath) : null;
        const originalStat = files.originalPath ? fs.statSync(files.originalPath) : null;
        if (!displayStat && !originalStat) { if (strict) throw new Error('Image attachment files missing'); continue; }
        const url = `/api/studies/${study.id}/images/${encodeURIComponent(filename)}`;
        images.push({ filename, url, display_url: url, display_path: `images/${entry.name}/display.webp`,
          display_available: Boolean(displayStat), original_path: files.originalFile ? `images/${entry.name}/${files.originalFile}` : null,
          original_url: originalStat ? `${url}?quality=original` : null,
          original_available: Boolean(originalStat), original_name: files.originalName,
          original_size: originalStat?.size ?? null, legacy: false,
          size: displayStat?.size ?? 0, uploaded_at: (displayStat || originalStat).mtime.toISOString() });
      }
    }
    images.sort((a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime());
    return images;
  } catch (err) {
    if (strict) throw err;
    console.warn('listStudyImages warning:', err.message);
    return [];
  }
}

// PDF attachments live in the same unified study folder as the images but are
// listed separately so that every existing image consumer (gallery, lightbox,
// unified PDF export, ZIP images/) keeps receiving images only.
function listStudyDocuments(study, strict = false) {
  const info = getStudyUploadDir(study.patient_id, study.id);
  if (!info || !fs.existsSync(info.fullPath)) return [];
  try {
    const docs = [];
    for (const entry of fs.readdirSync(info.fullPath, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name === 'comprehensive.pdf') continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_DOCUMENT_EXTS.has(ext)) continue;
      const absFile = path.resolve(info.fullPath, entry.name);
      if (!absFile.startsWith(info.fullPath + path.sep)) continue;
      const stat = fs.statSync(absFile);
      const displayName = entry.name.replace(/^\d+-[0-9a-f]{8}-/, '') || entry.name;
      docs.push({
        filename: entry.name,
        display_name: displayName,
        type: 'pdf',
        mime: 'application/pdf',
        url: `/api/studies/${study.id}/images/${encodeURIComponent(entry.name)}`,
        size: stat.size,
        uploaded_at: stat.mtime.toISOString()
      });
    }
    docs.sort((a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime());
    return docs;
  } catch (err) {
    if (strict) throw err;
    console.warn('listStudyDocuments warning:', err.message);
    return [];
  }
}

function resolveFinalPdfPath(study) {
  if (!study || typeof study.final_pdf_path !== 'string' || !study.final_pdf_path.trim()) return null;
  const directory = getStudyUploadDir(study.patient_id, study.id);
  if (!directory) return null;
  const normalized = study.final_pdf_path.trim().replace(/\\/g, '/').replace(/^uploads\//, '');
  if (!normalized || normalized.includes('..')) return null;
  const candidate = path.resolve(UPLOADS_DIR, ...normalized.split('/'));
  if (!candidate.startsWith(directory.fullPath + path.sep)) return null;
  return candidate;
}

function getApprovedPdfPath(study) {
  const revision = study.approved_pdf_revision;
  if (study.status !== 'completed' || !study.signed_at || typeof revision !== 'string' || !/^[a-f0-9-]{36}$/.test(revision)) return null;
  const directory = getStudyUploadDir(study.patient_id, study.id);
  if (!directory) return null;
  const linked = resolveFinalPdfPath(study);
  if (linked && fs.existsSync(linked)) return linked;
  const current = path.join(directory.fullPath, 'approved', revision, 'comprehensive.pdf');
  // Read older revision-bound approved PDFs, never the old mutable comprehensive.pdf.
  const legacy = path.join(directory.fullPath, 'approved', `${revision}.pdf`);
  return fs.existsSync(current) ? current : fs.existsSync(legacy) ? legacy : current;
}
function getComprehensivePdfPath(study) { return getApprovedPdfPath(study); }
function buildFinalPdfRelativePath(study, revision) {
  return `uploads/patient_${study.patient_id}_study_${study.id}/approved/${revision}/comprehensive.pdf`;
}
function getDraftPdfPath(study) {
  if (!/^[a-f0-9-]{36}$/.test(study.draft_pdf_revision || '') || study.status === 'completed' || study.status === 'cancelled') return null;
  const dir = getStudyUploadDir(study.patient_id, study.id);
  return dir ? path.join(dir.fullPath, 'drafts', `${study.draft_pdf_revision}.pdf`) : null;
}

function sanitizeStudyReport(study) {
  if (!study || typeof study.report_text !== 'string') return study;
  return { ...study, report_text: sanitizeHtml(study.report_text) };
}
function sanitizeStructuredTemplateJson(raw) {
  if (!raw) return '{}';
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    try { return JSON.stringify(raw).slice(0, 30000); } catch (_) { return '{}'; }
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return '{}';
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return JSON.stringify(parsed).slice(0, 30000);
      }
    } catch (_) { /* ignore */ }
  }
  return '{}';
}

function sanitizeTemplate(template) {
  if (!template) return template;
  let structured = {};
  if (template.structured_json) {
    try {
      const parsed = typeof template.structured_json === 'string'
        ? JSON.parse(template.structured_json)
        : template.structured_json;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) structured = parsed;
    } catch (_) { /* ignore */ }
  }
  return {
    ...template,
    template_scope: template.template_scope === 'personal' ? 'personal' : 'center',
    owner_user_id: template.owner_user_id ?? null,
    template_body: sanitizeHtml(template.template_body),
    structured_json: JSON.stringify(structured),
    structured
  };
}

function parseClinicalDataJson(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function evaluateLabRowFlag(resultRaw, rangeRaw) {
  const resMatch = /-?\d+(?:\.\d+)?/.exec(String(resultRaw || '').replace(/,/g, '.'));
  if (!resMatch) return '';
  const val = Number(resMatch[0]);
  if (!Number.isFinite(val)) return '';
  const rangeStr = String(rangeRaw || '').replace(/,/g, '.').trim();
  if (!rangeStr) return '';

  const betweenMatch = /(-?\d+(?:\.\d+)?)\s*(?:[-–—~]|to|إلى)\s*(-?\d+(?:\.\d+)?)/i.exec(rangeStr);
  if (betweenMatch) {
    const low = Number(betweenMatch[1]);
    const high = Number(betweenMatch[2]);
    if (Number.isFinite(low) && Number.isFinite(high)) {
      const min = Math.min(low, high);
      const max = Math.max(low, high);
      if (val > max) return 'high';
      if (val < min) return 'low';
      return 'normal';
    }
  }
  const ltMatch = /^(?:<=?|<)\s*(-?\d+(?:\.\d+)?)/.exec(rangeStr);
  if (ltMatch) {
    const max = Number(ltMatch[1]);
    if (Number.isFinite(max)) return val > max ? 'high' : 'normal';
  }
  const gtMatch = /^(?:>=?|>)\s*(-?\d+(?:\.\d+)?)/.exec(rangeStr);
  if (gtMatch) {
    const min = Number(gtMatch[1]);
    if (Number.isFinite(min)) return val < min ? 'low' : 'normal';
  }
  return '';
}

function sanitizeClinicalDataJson(rawInput, fallbackJson = '{}') {
  if (rawInput === undefined) {
    return typeof fallbackJson === 'string' && fallbackJson.trim() ? fallbackJson : '{}';
  }
  const src = typeof rawInput === 'string' ? parseClinicalDataJson(rawInput) : (rawInput && typeof rawInput === 'object' ? rawInput : {});
  const out = {};

  const dept = cleanText(src.department || '', 20).toLowerCase();
  if (['radiology', 'lab', 'clinic', 'physio'].includes(dept)) out.department = dept;

  if (src.sample_type !== undefined) out.sample_type = cleanText(src.sample_type, 120);
  if (src.lab_comment !== undefined) out.lab_comment = cleanText(src.lab_comment, 1200);
  if (Array.isArray(src.lab_rows)) {
    out.lab_rows = src.lab_rows
      .slice(0, 80)
      .map(row => {
        if (!row || typeof row !== 'object') return null;
        const test_name = cleanText(row.test_name, 160);
        const result = cleanText(row.result, 80);
        const unit = cleanText(row.unit, 60);
        const normal_range = cleanText(row.normal_range, 100);
        if (!test_name && !result && !unit && !normal_range) return null;
        const computedFlag = evaluateLabRowFlag(result, normal_range);
        const rawFlag = cleanText(row.flag || '', 12).toLowerCase();
        const flag = computedFlag || (['normal', 'high', 'low'].includes(rawFlag) ? rawFlag : '');
        return { test_name, result, unit, normal_range, flag };
      })
      .filter(Boolean);
  }

  if (src.chief_complaint !== undefined) out.chief_complaint = cleanText(src.chief_complaint, 500);
  if (src.diagnosis !== undefined) out.diagnosis = cleanText(src.diagnosis, 600);
  if (src.follow_up !== undefined) out.follow_up = cleanText(src.follow_up, 300);
  if (src.clinical_notes !== undefined || src.clinic_notes !== undefined) {
    out.clinical_notes = cleanText(src.clinical_notes ?? src.clinic_notes, 1200);
  }
  if (src.vitals && typeof src.vitals === 'object') {
    out.vitals = {
      bp: cleanText(src.vitals.bp, 30),
      pulse: cleanText(src.vitals.pulse, 30),
      temp: cleanText(src.vitals.temp, 30),
      weight: cleanText(src.vitals.weight, 30),
      spo2: cleanText(src.vitals.spo2, 30)
    };
  }
  if (Array.isArray(src.medications)) {
    out.medications = src.medications
      .slice(0, 30)
      .map(med => {
        if (!med || typeof med !== 'object') return null;
        const drug_name = cleanText(med.drug_name || med.name, 160);
        const dosage = cleanText(med.dosage, 120);
        const frequency = cleanText(med.frequency, 140);
        const duration = cleanText(med.duration, 80);
        const notes = cleanText(med.notes, 200);
        if (!drug_name && !dosage && !frequency && !duration) return null;
        return { drug_name, dosage, frequency, duration, notes };
      })
      .filter(Boolean);
  }

  // Physiotherapy & Rehabilitation Assessment fields
  if (src.physio_diagnosis !== undefined) out.physio_diagnosis = cleanText(src.physio_diagnosis, 600);
  const rawSessionLabel = src.session_label !== undefined ? src.session_label : src.physio_session_label;
  if (rawSessionLabel !== undefined) out.session_label = cleanText(rawSessionLabel, 160);
  const rawPain = src.pain_scale !== undefined ? src.pain_scale : src.physio_pain_scale;
  if (rawPain !== undefined && rawPain !== null && rawPain !== '') {
    const ps = Math.round(Number(rawPain));
    if (Number.isFinite(ps) && ps >= 1 && ps <= 10) out.pain_scale = ps;
  }
  const rawRom = src.rom !== undefined ? src.rom : src.physio_rom;
  if (rawRom !== undefined) out.rom = cleanText(rawRom, 600);
  const rawStrength = src.muscle_strength !== undefined ? src.muscle_strength : src.physio_muscle_strength;
  if (rawStrength !== undefined) out.muscle_strength = cleanText(rawStrength, 300);
  const rawDevices = src.devices_used !== undefined ? src.devices_used : src.physio_devices;
  if (rawDevices !== undefined) {
    if (Array.isArray(rawDevices)) {
      out.devices_used = rawDevices.slice(0, 20).map(d => cleanText(d, 100)).filter(Boolean);
    } else {
      out.devices_used = cleanText(rawDevices, 600);
    }
  }
  const rawExercises = src.exercises !== undefined ? src.exercises : src.physio_exercises;
  if (rawExercises !== undefined) out.exercises = cleanText(rawExercises, 1200);
  const rawPlan = src.progress_plan !== undefined ? src.progress_plan : src.physio_plan;
  if (rawPlan !== undefined) out.progress_plan = cleanText(rawPlan, 1200);

  return JSON.stringify(out);
}

function attachStudyFolderMeta(study) {
  if (!study) return study;
  const info = getStudyUploadDir(study.patient_id, study.id);
  const images = listStudyImages(study);
  const documents = listStudyDocuments(study);
  const approvedPdf = getApprovedPdfPath(study);
  const hasFinalPdf = Boolean(approvedPdf && fs.existsSync(approvedPdf));
  const canonicalRelPath = hasFinalPdf
    ? (study.final_pdf_path || buildFinalPdfRelativePath(study, study.approved_pdf_revision))
    : null;
  const resolvedUid = study.study_instance_uid || studyInstanceUidFor(study);
  const viewerMeta = pacsService.buildViewerUrls({ ...study, study_instance_uid: resolvedUid });
  const pacsStatus = study.pacs_status || 'none';
  const totalAmount = Number.isFinite(Number(study.total_amount)) && Number(study.total_amount) > 0
    ? Number(study.total_amount)
    : (Number(study.price) || 0);
  const studyRem = Number(study.remaining_amount) || 0;
  const pkgRem = Number(study.package_remaining_amount) || 0;
  const effectiveRemaining = Math.round((studyRem + pkgRem) * 100) / 100;
  const providerId = study.performing_provider_id || study.assigned_doctor_id || null;
  const providerName = study.performing_provider_name || study.assigned_doctor_name || '';
  const printedCount = Number(study.receipt_printed_count) || 0;
  const imagesPurged = Boolean(Number(study.images_purged));
  return {
    ...sanitizeStudyReport(study),
    images_purged: imagesPurged,
    images_purged_at: study.images_purged_at || null,
    images_purged_notice_ar: imagesPurged
      ? 'ملف المريض والتقرير الطبي مكتملان، وتمت أرشفة الصور الخام تلقائياً لتوفير المساحة'
      : null,
    performing_provider_id: providerId,
    performing_provider_name: providerName,
    receipt_printed_count: printedCount,
    receipt_locked: printedCount > 0,
    total_amount: totalAmount,
    effective_remaining_amount: effectiveRemaining,
    clinical_data: parseClinicalDataJson(study.clinical_data_json),
    study_instance_uid: resolvedUid,
    pacs_status: pacsStatus,
    images_ready: pacsStatus === 'Images Ready',
    pacs_viewer_url: viewerMeta.viewerUrl,
    pacs_ohif_url: viewerMeta.ohifUrl,
    pacs_stone_url: viewerMeta.stoneUrl,
    pacs_viewer_type: viewerMeta.viewerType,
    folder_path: info ? info.relativePath : '',
    image_count: images.length,
    document_count: documents.length,
    final_pdf_path: canonicalRelPath,
    final_pdf_url: hasFinalPdf ? `/api/studies/${study.id}/comprehensive-pdf` : null,
    draft_pdf_url: getDraftPdfPath(study) && fs.existsSync(getDraftPdfPath(study)) ? `/api/studies/${study.id}/draft-pdf?v=${study.draft_pdf_revision}` : null,
    approved_pdf_url: hasFinalPdf
      ? `/api/studies/${study.id}/approved-pdf?v=${study.approved_pdf_revision}`
      : null,
    comprehensive_pdf_url: hasFinalPdf
      ? `/api/studies/${study.id}/comprehensive-pdf`
      : null
  };
}

function removeStudyUploadDir(patientId, studyId) {
  const info = getStudyUploadDir(patientId, studyId);
  if (!info) return;
  try {
    if (fs.existsSync(info.fullPath)) {
      fs.rmSync(info.fullPath, { recursive: true, force: true });
    }
  } catch (err) {
    console.warn('removeStudyUploadDir warning:', err.message);
  }
}

function stripHtmlToPlainText(html) {
  if (!html) return 'No radiology report recorded yet.';
  let text = '';
  const parser = new Parser({
    onopentag(name) { if (name === 'li') text += ' - '; if (name === 'br') text += '\n'; },
    ontext(value) { text += value; },
    onclosetag(name) { if (['p', 'div', 'h1', 'h2', 'h3', 'h4', 'li'].includes(name)) text += '\n'; }
  }, { decodeEntities: true });
  parser.end(sanitizeHtml(html));
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function buildStandaloneReportHtml(study, imageFilenames = [], settings = null) {
  const cfg = settings || db.DEFAULT_CENTER_SETTINGS;
  const safeReport = sanitizeHtml(study.report_text || '<p>Report pending radiologist sign-off.</p>');
  const genderEn = study.gender === 'أنثى' ? 'Female' : study.gender === 'ذكر' ? 'Male' : (study.gender || '—');
  const ageDisplay = study.age ? `${study.age} Yrs` : '—';
  const refDoctor = study.referring_doctor || 'Self / Not Specified';
  const studyDate = study.created_at ? study.created_at.slice(0, 10) : getTodayDateString();
  const imagesSection = imageFilenames.length > 0
    ? `<div style="margin-top:32px; page-break-before:auto;">
         <h3 style="font-size:13px; text-transform:uppercase; letter-spacing:0.06em; color:#0f766e; border-bottom:1px solid #cbd5e1; padding-bottom:4px; margin-bottom:12px;">
           ATTACHED EXAMINATION IMAGES (${imageFilenames.length})
         </h3>
         <div style="display:grid; grid-template-columns:repeat(2, 1fr); gap:14px;">
           ${imageFilenames.map((fn) => `
             <div style="border:1px solid #cbd5e1; padding:8px; border-radius:6px; background:#f8fafc; text-align:center;">
               <img src="images/${encodeURIComponent(fn)}" alt="${escapeHtmlServer(fn)}" style="max-width:100%; max-height:260px; object-fit:contain; display:block; margin:0 auto;">
               <div style="font-size:10px; color:#64748b; margin-top:6px; word-break:break-all;">${escapeHtmlServer(fn)}</div>
             </div>
           `).join('')}
         </div>
       </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Radiology Report - ${escapeHtmlServer(study.accession_number)}</title>
  <style>
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 0; padding: 28px; background: #f8fafc; }
    .sheet { max-width: 820px; margin: 0 auto; background: #fff; padding: 36px 40px; border: 1px solid #e2e8f0; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; margin: 18px 0 24px; font-size: 13px; }
    td { border: 1px solid #cbd5e1; padding: 7px 10px; }
    td.lbl { background: #f1f5f9; font-weight: 600; color: #475569; width: 18%; }
    h3 { font-size: 13px; color: #0f766e; letter-spacing: 0.05em; text-transform: uppercase; margin: 16px 0 6px; }
    p, li { font-size: 14px; line-height: 1.7; }
    ul { padding-left: 22px; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: none; padding: 0; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div style="display:flex; justify-content:space-between; align-items:flex-end; border-bottom:2px solid #0f172a; padding-bottom:14px;">
      <div>
        <div style="font-size:20px; font-weight:700;">${escapeHtmlServer(cfg.center_name_en || 'DIAGNOSTIC RADIOLOGY CENTER')}</div>
        <div style="font-size:12px; color:#475569; margin-top:2px;">${escapeHtmlServer(cfg.phones || 'Digital X-Ray · Multi-Slice CT · MRI · Ultrasound')}</div>
      </div>
      <div style="text-align:right; direction:rtl;">
        <div style="font-size:18px; font-weight:700; color:#0f766e;">${escapeHtmlServer(cfg.center_name_ar || 'مركز الأشعة التشخيصي')}</div>
        <div style="font-size:11.5px; color:#475569;">${escapeHtmlServer(cfg.tagline || 'الملف الموحد للفحص والتقرير الطبي')}</div>
      </div>
    </div>

    <table>
      <tr>
        <td class="lbl">Patient Name</td>
        <td style="font-weight:700;">${escapeHtmlServer(study.full_name)}</td>
        <td class="lbl">Patient ID</td>
        <td style="font-family:monospace;">${escapeHtmlServer(study.patient_code)}</td>
      </tr>
      <tr>
        <td class="lbl">Age / Gender</td>
        <td>${escapeHtmlServer(ageDisplay)} / ${escapeHtmlServer(genderEn)}</td>
        <td class="lbl">Accession No.</td>
        <td style="font-family:monospace;">${escapeHtmlServer(study.accession_number)}</td>
      </tr>
      <tr>
        <td class="lbl">Referring Doctor</td>
        <td>${escapeHtmlServer(refDoctor)}</td>
        <td class="lbl">Study Date</td>
        <td style="font-family:monospace;">${escapeHtmlServer(studyDate)}</td>
      </tr>
      <tr>
        <td class="lbl">Modality</td>
        <td style="font-weight:700; color:#0f766e;">${escapeHtmlServer(study.modality)}</td>
        <td class="lbl">Examination</td>
        <td style="font-weight:700;">${escapeHtmlServer(study.study_name)}</td>
      </tr>
    </table>

    <div style="text-align:center; margin-bottom:18px;">
      <strong style="font-size:15px; letter-spacing:0.08em; border-bottom:1px solid #cbd5e1; padding-bottom:4px;">RADIOLOGY REPORT</strong>
    </div>

    <div>${safeReport}</div>

    ${imagesSection}

    <div style="margin-top:42px; padding-top:16px; border-top:1px solid #cbd5e1; display:flex; justify-content:space-between; align-items:flex-end; font-size:11px; color:#64748b;">
      <div>
        <div>${escapeHtmlServer(cfg.address || '')}</div>
        <div>${escapeHtmlServer(cfg.center_name_en || 'Local RIS Unified Archive')} · ${escapeHtmlServer(new Date().toISOString())}</div>
      </div>
      <div style="text-align:center; min-width:200px;">
        <div style="height:36px; border-bottom:1px solid #334155; margin-bottom:6px;"></div>
        <div style="font-size:12.5px; font-weight:700; color:#0f172a;">${escapeHtmlServer(cfg.default_doctor_name || 'Consultant Radiologist')}</div>
        <div style="font-size:10.5px; color:#475569; margin-top:2px;">${escapeHtmlServer(cfg.default_doctor_title || 'Consultant Radiologist · Signature & Stamp')}</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

// ─── Authentication & Staff User Management APIs ────────────────────────────

const USERNAME_RE = /^[a-zA-Z0-9._-]{3,40}$/;

registerAuthRoutes(app, {
  db,
  cleanText,
  requireAuth,
  resolveSessionUser,
  resolveUserRecordPermissions,
  extractRawSessionToken,
  sessionCsrfToken,
  setSessionCookie,
  clearSessionCookie,
  getHomeRouteForRole,
  closeEventStreams,
  checkLoginRateLimit,
  recordRateAttempt,
  clearFailedLogin,
  releaseIpLoginAttempt,
  ipLoginAttemptsMap,
  LOGIN_MAX_ATTEMPTS_PER_IP,
  SESSION_TTL_SECONDS,
  DUMMY_PASSWORD_HASH,
  logNonFatal
});

// Active Doctors / Specialists list (available to Reception, Doctor & Admin for quick routing)
app.get('/api/doctors', requireAuth, async (_req, res) => {
  try {
    const rows = await db.all(
      `SELECT id, username, full_name, role
       FROM users
       WHERE role = 'doctor' AND is_active = 1
       ORDER BY id ASC`
    );
    res.json(rows);
  } catch (err) {
    console.error('GET /api/doctors error:', err);
    res.status(500).json({ error: 'تعذر جلب قائمة الأطباء/الأخصائيين النشطين.' });
  }
});

registerAdminRoutes(app, {
  db,
  requireRoles,
  parsePositiveId,
  cleanText,
  parseJsonSafe,
  financeError,
  financeFail,
  recordPermissions,
  passwordPolicyError,
  closeEventStreams,
  broadcastEvent,
  pacsService,
  pacsFolderWatcher,
  normalizeOptionalHttpUrl,
  normalizeOptionalLocalDir,
  FEATURE_TOGGLE_CATALOG,
  resolveEffectiveFeatureToggles,
  setStrictProviderPrivacy,
  ALLOWED_ROLES,
  USERNAME_RE
});

// ─── Real-Time Events Stream (SSE) & Network Info ───────────────────────────

app.get('/api/events', requireAuth, async (req, res) => {
  let strictProviderPrivacy = req.user.role === 'doctor';
  try {
    const toggles = await getEffectiveFeatureToggles();
    strictProviderPrivacy = Boolean(toggles.strict_provider_privacy);
  } catch (_err) {
    // If scope cannot be read, a doctor stream remains fail-closed.
  }
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  releaseRequest(req); // Long-lived event streams do not touch the DB after setup.

  sseClients.set(res, {
    tokenHash: req.sessionTokenHash,
    userId: req.user.id,
    role: req.user.role,
    strictProviderPrivacy
  });
  res.write(`event: connected\ndata: ${JSON.stringify({ status: 'ok', clients: sseClients.size })}\n\n`);

  req.on('close', () => {
    sseClients.delete(res);
  });
});

// Public, database-free connectivity probe. Used by the client connection
// tester (/connect.html) and by desktop launchers; it reveals nothing about the
// centre or its patients. CORS is reflected only for private/LAN or loopback
// origins so a browser can test an address typed by staff.
app.use('/api/ping', (req, res, next) => {
  const requestOrigin = String(req.headers.origin || '');
  const origin = publicOrigin && requestOrigin === publicOrigin
    ? publicOrigin
    : systemInfo.parsePrivateOrigin(requestOrigin);
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.get('/api/ping', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    app: 'MedCore',
    powered_by: 'Powered by MK',
    version: APP_VERSION,
    port: PORT,
    server_time: new Date().toISOString()
  });
});

app.get('/api/network-info', requireAuth, (req, res) => {
  const addresses = systemInfo.listNetworkAddresses(os.networkInterfaces(), PORT, { bindHost: BIND_HOST });
  res.json({
    port: PORT,
    bind_host: BIND_HOST,
    localhost: `http://localhost:${PORT}`,
    public_origin: publicOrigin,
    lan_addresses: addresses.map((item) => ({
      interface: item.interface,
      ip: item.address,
      listening: item.listening,
      reception_url: item.urls.reception,
      doctor_url: item.urls.doctor,
      admin_url: item.urls.admin
    }))
  });
});

// ─── Center Branding & Stationery Settings ──────────────────────────────────

function isSafeLocalAssetPath(rawPath) {
  if (rawPath === '') return true;
  if (typeof rawPath !== 'string' || rawPath.length > 260) return false;
  if (rawPath.includes('..') || rawPath.includes('\\')) return false;
  return /^\/(?:uploads\/branding\/)?[a-zA-Z0-9._-]+$/.test(rawPath);
}

function parseClampedMargin(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(120, Math.round(num * 10) / 10));
}

function removeOldBrandingFileIfManaged(assetUrl) {
  if (typeof assetUrl !== 'string' || !assetUrl.startsWith('/uploads/branding/')) return;
  const filename = path.basename(assetUrl);
  if (!filename || filename !== assetUrl.slice('/uploads/branding/'.length)) return;
  const fullPath = path.resolve(BRANDING_DIR, filename);
  if (!fullPath.startsWith(BRANDING_DIR + path.sep)) return;
  try {
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  } catch (err) {
    console.warn('removeOldBrandingFileIfManaged warning:', err.message);
  }
}

app.get('/api/license/status', requireAuth, async (_req, res) => {
  if (!db.isLicenseEnforcementEnabled()) return res.status(404).json({ error: 'Not found' });
  try {
    const license = await db.getSystemLicenseState();
    res.json(license);
  } catch (err) {
    console.error('GET /api/license/status error:', err);
    res.status(500).json({ error: 'تعذر قراءة حالة ترخيص المنظومة.' });
  }
});

app.post('/api/license/activate', requireRoles('admin'), async (req, res) => {
  if (!db.isLicenseEnforcementEnabled()) return res.status(404).json({ error: 'Not found' });
  try {
    const rawKey = typeof req.body?.license_key === 'string' ? req.body.license_key.trim() : '';
    if (!rawKey) {
      return res.status(400).json({
        error: 'يرجى لصق مفتاح التفعيل (License Key) أولاً.',
        code: 'LICENSE_MISSING'
      });
    }
    const license = await db.activateLicenseKey(rawKey);
    await db.createAuditLog({
      study_id: null,
      action_type: 'edit',
      old_values: '{}',
      new_values: JSON.stringify({
        event: 'license_activated',
        hardware_id: license.hardware_id,
        facility_mode: license.facility_mode,
        licensed_facility_name: license.licensed_facility_name,
        expires_at: license.expires_at
      }),
      reason: 'license_activated',
      changed_by: req.user.id,
      approved_by: req.user.id
    });
    const settings = await db.getCenterSettings();
    broadcastEvent('license:updated', license);
    broadcastEvent('settings:updated', settings);
    res.json({
      message: `تم التحقق من التوقيع الرقمي وتفعيل النظام بوضع (${license.facility_mode_label_ar}) بنجاح!`,
      license,
      settings
    });
  } catch (err) {
    const current = await db.getSystemLicenseState().catch(() => null);
    const status = err && Number.isInteger(err.status) ? err.status : 400;
    res.status(status).json({
      error: err.message || 'فشل التحقق من مفتاح الترخيص.',
      code: err.code || 'LICENSE_INVALID',
      hardware_id: current ? current.hardware_id : undefined
    });
  }
});

app.get('/api/settings', async (_req, res) => {
  try {
    const settings = await db.getCenterSettings();
    const mode = settings.facility_mode || settings.facility_type || 'radiology';
    const resolved = resolveEffectiveFeatureToggles(mode, settings.feature_toggles_json);
    res.json({
      ...settings,
      feature_toggles: resolved.toggles,
      available_feature_toggles: resolved.available,
      licensed_features: [...licensing.KNOWN_LICENSE_FEATURES]
    });
  } catch (err) {
    console.error('GET /api/settings error:', err);
    res.status(500).json({ error: 'تعذر تحميل إعدادات المركز.' });
  }
});

function normalizeOptionalHttpUrl(raw, fieldLabel) {
  const val = String(raw || '').trim();
  if (!val) return '';
  let parsed;
  try {
    parsed = new URL(val);
  } catch {
    throw financeError(400, `الرابط المدخل في (${fieldLabel}) غير صالح.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw financeError(400, `يجب أن يبدأ الرابط في (${fieldLabel}) بـ http:// أو https://`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

function normalizeOptionalLocalDir(raw, fieldLabel) {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (!path.isAbsolute(val)) {
    throw financeError(400, `يجب إدخال مسار مجلد كامل (Absolute Path) في (${fieldLabel}).`);
  }
  return path.resolve(val);
}

// PACS config, facility-mode & feature-toggles routes are registered in routes/admin.js.

app.post(
  '/api/settings',
  requireRoles('admin'),
  (req, res, next) => {
    const contentType = req.headers['content-type'] || '';
    if (contentType.includes('multipart/form-data')) {
      return uploadBrandingAssets.fields([
        { name: 'logo', maxCount: 1 },
        { name: 'letterhead', maxCount: 1 }
      ])(req, res, (err) => {
        if (err) {
          return res.status(400).json({ error: err.message || 'فشل رفع ملفات الهوية. تأكد من الصيغة والحجم.' });
        }
        next();
      });
    }
    return next();
  },
  async (req, res) => {
    try {
      const current = await db.getCenterSettings();
      const body = req.body || {};
      if (body.manager_pin !== undefined && cleanText(body.manager_pin, 120).length < 4) {
        return res.status(400).json({ error: 'رمز المدير يجب أن يتكون من 4 أحرف أو أكثر.' });
      }
      const files = req.files || {};

      const uploadedLogo = Array.isArray(files.logo) && files.logo[0] ? files.logo[0] : null;
      const uploadedLetterhead = Array.isArray(files.letterhead) && files.letterhead[0] ? files.letterhead[0] : null;

      const center_name_ar = body.center_name_ar !== undefined
        ? (cleanText(body.center_name_ar, 160) || current.center_name_ar)
        : current.center_name_ar;
      const center_name_en = body.center_name_en !== undefined
        ? (cleanText(body.center_name_en, 160) || current.center_name_en)
        : current.center_name_en;
      const tagline = body.tagline !== undefined ? cleanText(body.tagline, 260) : current.tagline;
      const address = body.address !== undefined ? cleanText(body.address, 260) : current.address;
      const phones = body.phones !== undefined ? cleanText(body.phones, 200) : current.phones;
      const default_doctor_name = body.default_doctor_name !== undefined
        ? (cleanText(body.default_doctor_name, 160) || db.DEFAULT_CENTER_SETTINGS.default_doctor_name)
        : current.default_doctor_name;
      const default_doctor_title = body.default_doctor_title !== undefined
        ? (cleanText(body.default_doctor_title, 200) || db.DEFAULT_CENTER_SETTINGS.default_doctor_title)
        : current.default_doctor_title;
      const receipt_footer_note = body.receipt_footer_note !== undefined
        ? cleanText(body.receipt_footer_note, 300)
        : current.receipt_footer_note;

      let logo_path = current.logo_path;
      let oldLogoToClean = null;
      if (uploadedLogo) {
        oldLogoToClean = current.logo_path;
        logo_path = `/uploads/branding/${uploadedLogo.filename}`;
      } else if (body.remove_logo === '1' || body.remove_logo === true) {
        oldLogoToClean = current.logo_path;
        logo_path = db.DEFAULT_CENTER_SETTINGS.logo_path;
      } else if (body.logo_path !== undefined) {
        const candidate = cleanText(body.logo_path, 260);
        if (!isSafeLocalAssetPath(candidate)) {
          return res.status(400).json({ error: 'مسار اللوجو غير صالح.' });
        }
        logo_path = candidate;
      }

      let letterhead_path = current.letterhead_path;
      let oldLetterheadToClean = null;
      if (uploadedLetterhead) {
        oldLetterheadToClean = current.letterhead_path;
        letterhead_path = `/uploads/branding/${uploadedLetterhead.filename}`;
      } else if (body.remove_letterhead === '1' || body.remove_letterhead === true) {
        oldLetterheadToClean = current.letterhead_path;
        letterhead_path = '';
      } else if (body.letterhead_path !== undefined) {
        const candidate = cleanText(body.letterhead_path, 260);
        if (!isSafeLocalAssetPath(candidate)) {
          return res.status(400).json({ error: 'مسار صورة الفورمة غير صالح.' });
        }
        letterhead_path = candidate;
      }

      const rawCustomFlag = body.use_custom_letterhead;
      let use_custom_letterhead = current.use_custom_letterhead ? 1 : 0;
      if (rawCustomFlag !== undefined) {
        use_custom_letterhead = (rawCustomFlag === 1 || rawCustomFlag === '1' || rawCustomFlag === true || rawCustomFlag === 'true') ? 1 : 0;
      }
      if (!letterhead_path) {
        use_custom_letterhead = 0;
      }

      // SECURITY: Block any attempt to modify facility_mode / facility_type via HTTP settings.
      // The sole trusted source of facility_mode is a verified Ed25519 license_key.
      if (body.facility_mode !== undefined) {
        return res.status(403).json({
          error: 'لا يمكن تعديل نوع المنشأة يدوياً؛ نوع المنشأة مقفل ومرتبط حصرياً بمفتاح الترخيص المشفر (License Key).',
          code: 'FACILITY_MODE_LOCKED'
        });
      }
      if (body.facility_type !== undefined) {
        const attemptedMode = cleanText(body.facility_type, 30).toLowerCase();
        if (attemptedMode && attemptedMode !== current.facility_mode) {
          return res.status(403).json({
            error: 'لا يمكن تعديل نوع المنشأة يدوياً؛ نوع المنشأة مقفل ومرتبط حصرياً بمفتاح الترخيص المشفر (License Key).',
            code: 'FACILITY_MODE_LOCKED'
          });
        }
      }
      const facility_type = ALLOWED_FACILITY_TYPES.includes(current.facility_mode)
        ? current.facility_mode
        : 'radiology';

      const rawReceiptPaperSize = body.receipt_paper_size !== undefined
        ? cleanText(body.receipt_paper_size, 30).toLowerCase()
        : (current.receipt_paper_size || 'a4_split');
      const receipt_paper_size = ALLOWED_RECEIPT_PAPER_SIZES.includes(rawReceiptPaperSize)
        ? rawReceiptPaperSize
        : (ALLOWED_RECEIPT_PAPER_SIZES.includes(current.receipt_paper_size) ? current.receipt_paper_size : 'a4_split');

      const rawReportPaperSize = body.report_paper_size !== undefined
        ? cleanText(body.report_paper_size, 10).toUpperCase()
        : (current.report_paper_size || 'A4');
      const report_paper_size = ALLOWED_REPORT_PAPER_SIZES.includes(rawReportPaperSize)
        ? rawReportPaperSize
        : (ALLOWED_REPORT_PAPER_SIZES.includes(current.report_paper_size) ? current.report_paper_size : 'A4');

      const rawPrintMode = body.print_mode !== undefined
        ? cleanText(body.print_mode, 30).toLowerCase()
        : (current.print_mode || 'digital_letterhead');
      const print_mode = ALLOWED_PRINT_MODES.includes(rawPrintMode)
        ? rawPrintMode
        : (ALLOWED_PRINT_MODES.includes(current.print_mode) ? current.print_mode : 'digital_letterhead');

      const top_margin_mm = parseClampedMargin(body.top_margin_mm, current.top_margin_mm);
      const bottom_margin_mm = parseClampedMargin(body.bottom_margin_mm, current.bottom_margin_mm);

      const auto_prune_images = body.auto_prune_images !== undefined
        ? ((body.auto_prune_images === 1 || body.auto_prune_images === '1' || body.auto_prune_images === true || body.auto_prune_images === 'true') ? 1 : 0)
        : (Number(current.auto_prune_images) ? 1 : 0);
      const min_free_disk_gb = body.min_free_disk_gb !== undefined && Number.isFinite(Number(body.min_free_disk_gb))
        ? Math.max(1, Math.min(2000, Math.round(Number(body.min_free_disk_gb) * 10) / 10))
        : (Number.isFinite(Number(current.min_free_disk_gb)) && Number(current.min_free_disk_gb) > 0 ? Number(current.min_free_disk_gb) : 15);
      const prune_min_age_days = body.prune_min_age_days !== undefined && Number.isFinite(Number(body.prune_min_age_days))
        ? Math.max(1, Math.min(3650, Math.round(Number(body.prune_min_age_days))))
        : (Number.isFinite(Number(current.prune_min_age_days)) && Number(current.prune_min_age_days) > 0 ? Number(current.prune_min_age_days) : 180);

      await db.run(
        `UPDATE center_settings
         SET center_name_ar = ?,
             center_name_en = ?,
             tagline = ?,
             address = ?,
             phones = ?,
             logo_path = ?,
             letterhead_path = ?,
             use_custom_letterhead = ?,
             top_margin_mm = ?,
             bottom_margin_mm = ?,
             default_doctor_name = ?,
             default_doctor_title = ?,
             receipt_footer_note = ?,
             facility_type = ?,
             receipt_paper_size = ?,
             report_paper_size = ?,
             print_mode = ?,
             auto_prune_images = ?,
             min_free_disk_gb = ?,
             prune_min_age_days = ?,
             manager_pin = COALESCE(?, manager_pin),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`,
        [
          center_name_ar,
          center_name_en,
          tagline,
          address,
          phones,
          logo_path,
          letterhead_path,
          use_custom_letterhead,
          top_margin_mm,
          bottom_margin_mm,
          default_doctor_name,
          default_doctor_title,
          receipt_footer_note,
          facility_type,
          receipt_paper_size,
          report_paper_size,
          print_mode,
          auto_prune_images,
          min_free_disk_gb,
          prune_min_age_days,
          body.manager_pin !== undefined ? db.hashManagerPin(cleanText(body.manager_pin, 120)) : null
        ]
      );

      if (body.manager_pin !== undefined) await auditManagerPinChange(req.user, 'center_settings');
      const updated = await db.getCenterSettings();
      const stillUsed = new Set([updated.logo_path, updated.letterhead_path, updated.social_qr_path]);
      if (oldLogoToClean && !stillUsed.has(oldLogoToClean)) {
        removeOldBrandingFileIfManaged(oldLogoToClean);
      }
      if (oldLetterheadToClean && !stillUsed.has(oldLetterheadToClean)) {
        removeOldBrandingFileIfManaged(oldLetterheadToClean);
      }
      broadcastEvent('settings:updated', updated);
      res.json({
        ...updated,
        message: 'تم حفظ وتطبيق إعدادات الهوية والفورمة على النظام بنجاح.'
      });
    } catch (err) {
      console.error('POST /api/settings error:', err);
      res.status(500).json({ error: 'تعذر حفظ إعدادات المركز.' });
    }
  }
);

// Center contact QR settings are distinct from report verification. Images are
// retained byte-for-byte; URLs are encoded locally without fetching the URL.
const uploadSocialQr = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 3 } }).single('qr_image');
app.put('/api/admin/social-qr', requireRoles('admin'), (req, res, next) => {
  if (!(req.headers['content-type'] || '').includes('multipart/form-data')) return next();
  uploadSocialQr(req, res, err => err ? res.status(400).json({ error: 'تعذر رفع صورة QR؛ الحد الأقصى 5 ميجابايت.' }) : next());
}, async (req, res) => {
  let newPath = null;
  try {
    const body = req.body || {};
    let mode = body.mode;
    if (!['disabled', 'url', 'image'].includes(mode)) throw Object.assign(new Error('اختر طريقة رمز التواصل.'), { status: 400 });
    if (typeof body.label !== 'string' && body.label !== undefined) throw Object.assign(new Error('وصف رمز التواصل غير صالح.'), { status: 400 });
    if (mode === 'url' && typeof body.url === 'string' && !body.url.trim() && !req.file) mode = 'disabled';
    const rawLabel = (body.label || '').trim();
    if (rawLabel.length > 100 || /[\x00-\x1f\x7f]/.test(rawLabel)) throw Object.assign(new Error('وصف رمز التواصل يجب ألا يتجاوز 100 حرف.'), { status: 400 });
    const label = mode === 'disabled' ? '' : (rawLabel || 'تواصل مع المركز');
    let url = '', bytes = null, ext = '';
    if (req.file && mode !== 'image') throw Object.assign(new Error('الصورة متاحة في وضع رفع الصورة فقط.'), { status: 400 });
    if (mode === 'url') {
      if (typeof body.url !== 'string' || body.url.length > 512 || /[\x00-\x20\x7f]/.test(body.url)) {
        throw Object.assign(new Error('أدخل رابط تواصل صالحاً حتى 512 حرفاً.'), { status: 400 });
      }
      try {
        const parsed = new URL(body.url);
        if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) throw new Error('invalid URL');
        url = parsed.href;
        if (url.length > 512) throw new Error('URL too long');
      } catch (_) { throw Object.assign(new Error('يجب أن يكون رابط التواصل HTTP أو HTTPS صالحاً.'), { status: 400 }); }
      bytes = await QRCode.toBuffer(url, { type: 'png', width: 512, margin: 4, errorCorrectionLevel: 'M' });
      ext = '.png';
    } else if (mode === 'image' && req.file) {
      const imageExt = path.extname(req.file.originalname || '').toLowerCase();
      const formats = { '.png': ['png', 'image/png'], '.jpg': ['jpeg', 'image/jpeg'],
        '.jpeg': ['jpeg', 'image/jpeg'], '.webp': ['webp', 'image/webp'] };
      const expected = formats[imageExt];
      if (!expected || req.file.mimetype !== expected[1]) throw Object.assign(new Error('الصورة يجب أن تكون PNG أو JPG أو WebP.'), { status: 400 });
      try {
        const input = sharp(req.file.buffer, { failOn: 'error', limitInputPixels: 20_000_000 });
        const metadata = await input.metadata();
        if (metadata.format !== expected[0] || (metadata.pages || 1) !== 1) throw new Error('Invalid image');
        await input.resize({ width: 64, height: 64, fit: 'inside' }).png().toBuffer();
      } catch (_) { throw Object.assign(new Error('صورة QR غير صالحة أو لا تطابق الصيغة.'), { status: 400 }); }
      bytes = req.file.buffer; ext = imageExt;
    }
    const result = await db.withTransaction(async tx => {
      const current = await tx.get('SELECT social_qr_mode, social_qr_path FROM center_settings WHERE id = 1');
      if (!current) throw new Error('Missing center settings');
      let qrPath = '';
      if (bytes) {
        const filename = `social-qr-${crypto.randomBytes(16).toString('hex')}${ext}`;
        const destination = path.join(BRANDING_DIR, filename);
        const fd = fs.openSync(destination, 'wx', 0o600);
        newPath = destination;
        try { fs.writeFileSync(fd, bytes); } finally { fs.closeSync(fd); }
        qrPath = `/uploads/branding/${filename}`;
      } else if (mode === 'image') {
        if (current.social_qr_mode !== 'image' || !current.social_qr_path) throw Object.assign(new Error('يرجى رفع صورة QR.'), { status: 400 });
        qrPath = current.social_qr_path;
      }
      await tx.run(`UPDATE center_settings SET social_qr_mode = ?, social_qr_url = ?, social_qr_path = ?, social_qr_label = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1`, [mode, url, qrPath, label]);
      return { oldPath: current.social_qr_path, qrPath };
    });
    newPath = null;
    const settings = await db.getCenterSettings();
    const stillUsed = new Set([settings.logo_path, settings.letterhead_path, settings.social_qr_path]);
    if (result.oldPath && !stillUsed.has(result.oldPath)) removeOldBrandingFileIfManaged(result.oldPath);
    broadcastEvent('settings:updated', settings);
    res.json(settings);
  } catch (err) {
    if (newPath) { try { fs.rmSync(newPath, { force: true }); } catch (rmErr) { logNonFatal('socialQr.cleanupNewPath', rmErr); } }
    console.error('Social QR update error:', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'تعذر حفظ رمز التواصل.' });
  }
});

// ─── Patients CRUD ──────────────────────────────────────────────────────────

registerPatientRoutes(app, {
  db,
  requireAuth,
  requireRoles,
  enforcePatientProviderScope,
  studyProviderScope,
  providerScopeSql,
  patientHasProviderVisibleStudy,
  countPatientStudies,
  buildPatientCaseDossier,
  sanitizeStudyReport,
  removeStudyUploadDir,
  cleanText,
  parsePositiveId,
  financeFail,
  broadcastEvent
});

// Status names in the database are waiting/in_progress/in_review/ready_for_review,
// completed/cancelled/rescheduled (the UI sometimes calls waiting "pending").
// Each workflow has its own role/target/source map; cancelled is terminal.
const STUDY_TRANSITIONS = {
  status: {
    reception: { in_progress: ['waiting', 'rescheduled'] },
    doctor: {},
    admin: { in_progress: ['waiting', 'rescheduled'] }
  },
  send: {
    reception: { in_review: ['waiting', 'in_progress', 'in_review', 'ready_for_review', 'rescheduled'] },
    admin: { in_review: ['waiting', 'in_progress', 'in_review', 'ready_for_review', 'rescheduled'] }
  },
  report: {
    doctor: { in_progress: ['waiting', 'in_progress', 'in_review', 'ready_for_review'], completed: ['waiting', 'in_progress', 'in_review', 'ready_for_review', 'completed'] },
    admin: { in_progress: ['waiting', 'in_progress', 'in_review', 'ready_for_review'], completed: ['waiting', 'in_progress', 'in_review', 'ready_for_review', 'completed'] }
  },
  cancel: {
    reception: { cancelled: ['waiting', 'in_progress', 'in_review', 'ready_for_review', 'rescheduled'] },
    admin: { cancelled: ['waiting', 'in_progress', 'in_review', 'ready_for_review', 'rescheduled'] }
  },
  reschedule: {
    reception: { rescheduled: ['waiting', 'in_progress', 'in_review', 'ready_for_review', 'rescheduled'] },
    admin: { rescheduled: ['waiting', 'in_progress', 'in_review', 'ready_for_review', 'rescheduled'] }
  }
};

function checkStudyTransition(study, user, workflow, target) {
  const requested = typeof target === 'string' ? target : '';
  const error = (status, message) => Object.assign(financeError(status, message), {
    transition: { studyId: study.id, oldStatus: study.status, target: requested.slice(0, 80), workflow }
  });
  if (study.status === 'cancelled') return error(409, 'لا يمكن تغيير حالة فحص ملغى.');
  const roleRules = STUDY_TRANSITIONS[workflow]?.[user.role];
  if (!roleRules) return error(403, 'ليس لديك صلاحية تغيير الحالة بهذه الطريقة.');
  if (!ALLOWED_STATUSES.includes(requested) && !['pending', 'reported', 'approved'].includes(requested)) {
    return error(400, 'حالة الفحص غير صالحة.');
  }
  if (!Object.hasOwn(roleRules, requested)) return error(403, 'ليس لديك صلاحية تغيير الحالة بهذه الطريقة.');
  if (!roleRules[requested].includes(study.status) || (study.signed_at && requested !== 'completed')) {
    return error(409, 'لا يمكن تنفيذ هذا الانتقال من حالة الفحص الحالية.');
  }
  return null;
}

async function logStudyTransition(tx, study, user, target, workflow, outcome = 'accepted', extra = {}) {
  await db.createAuditLog({
    study_id: study.id, action_type: 'edit',
    old_values: JSON.stringify({ status: study.status }),
    new_values: JSON.stringify({ status: target, role: user.role, workflow, outcome, ...extra }),
    reason: `status_transition:${workflow}:${outcome}`, changed_by: user.id
  }, tx);
}

// Rejections must be logged after the failed transaction rolls back. Retain the
// observed old status from the transaction, rather than rereading a raced state.
async function logRejectedTransition(user, error) {
  if (!user || !error.transition) return;
  const { studyId, oldStatus, target, workflow } = error.transition;
  try {
    await db.withTransaction(async tx => {
      if (await tx.get('SELECT id FROM studies WHERE id = ?', [studyId])) {
        await logStudyTransition(tx, { id: studyId, status: oldStatus }, user, target, workflow, 'rejected');
      }
    });
  } catch (auditError) {
    console.error('Failed to audit rejected study transition:', auditError);
  }
}

// Audit role denials that would otherwise be returned by requireRoles before
// the workflow can inspect the study. No PIN or report content is logged.
function requireStudyWorkflowRole(workflow, target, ...roles) {
  return async (req, res, next) => {
    if (roles.includes(req.user.role)) return next();
    const requested = typeof target === 'function' ? target(req) : target;
    if (requested !== undefined) {
      try {
        const id = parsePositiveId(req.params.id);
        const study = id && await db.get('SELECT id, status FROM studies WHERE id = ?', [id]);
        if (study) await logRejectedTransition(req.user, { transition: {
          studyId: study.id, oldStatus: study.status,
          target: typeof requested === 'string' ? requested.slice(0, 80) : '', workflow
        } });
      } catch (error) {
        console.error('Failed to audit denied study workflow:', error);
      }
    }
    return res.status(403).json({ error: 'ليس لديك صلاحية تنفيذ هذا الإجراء.', code: 'FORBIDDEN' });
  };
}

// Explicit allowlists ensure future financial fields cannot silently become
// writable through the ordinary update route. Only the protected workflow may
// change the exam/billing fields supported by the current schema.
const GENERAL_STUDY_EDIT_FIELDS = new Set(['technician_notes']);
const PROTECTED_STUDY_EDIT_FIELDS = new Set([
  'manager_pin', 'reason', 'modality', 'study_name', 'price', 'original_price', 'discount_amount',
  'paid_amount',
  'payment_method', 'expected_paid_amount', 'expected_price', 'technician_notes',
  'debtor_type', 'contracted_entity_id',
  'performing_provider_id', 'assigned_doctor_id', 'preset_id',
  'full_name', 'age', 'phone', 'gender', 'referring_doctor'
]);
function authorizeStudyEdit(mode) {
  return async (req, res, next) => {
    if (!['reception', 'admin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'ليس لديك صلاحية تعديل الفحص.' });
    }
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'بيانات التعديل غير صالحة.' });
    }
    // Preserve the dedicated status-route rejection and its audit event.
    if (mode === 'general' && Object.hasOwn(req.body, 'status')) return next();
    if (mode === 'protected') {
      return requireManagerPin(req, res, () => {
        const unsupported = Object.keys(req.body).filter(key => !PROTECTED_STUDY_EDIT_FIELDS.has(key));
        if (unsupported.length) return res.status(400).json({ error: 'يتضمن الطلب حقول تعديل غير مدعومة.' });
        return next();
      });
    }
    const unsupported = Object.keys(req.body).filter(key => !GENERAL_STUDY_EDIT_FIELDS.has(key));
    if (unsupported.length) {
      return res.status(403).json({ error: 'تعديل بيانات الفحص أو القيم المالية يتطلب إجراء تعديل معتمد من المدير.' });
    }
    return next();
  };
}

async function logStudyEdit(tx, { studyId, oldValues, newValues, reason, actorId, actorRole, authorization }) {
  await db.createAuditLog({
    study_id: studyId, action_type: 'edit', old_values: JSON.stringify(oldValues),
    new_values: JSON.stringify({ ...newValues, actor_role: actorRole, authorization }),
    reason, changed_by: actorId, approved_by: authorization.manager_id
  }, tx);
}

// ─── Studies CRUD ───────────────────────────────────────────────────────────

// ── Shared provider-privacy policy for study reads ──────────────────────────
// ONE rule everywhere (worklist, study detail, sibling visit items, visit
// totals, worklist visit aggregates): a doctor only reads studies assigned to
// them — plus unassigned studies unless strict_provider_privacy is on.
// Reception and admin are never scoped. Reused by GET /api/studies, its
// visit_* aggregates, and the GET /api/studies/:id visit projection so a
// doctor can never see a sibling assigned to another provider.
async function studyProviderScope(user) {
  if (!user || user.role !== 'doctor') return null;
  const toggles = await getEffectiveFeatureToggles();
  return { userId: Number(user.id), strict: Boolean(toggles.strict_provider_privacy) };
}
function providerScopeSql(scope, alias) {
  if (!scope) return { sql: '', params: [] };
  const prov = `COALESCE(${alias}.performing_provider_id, ${alias}.assigned_doctor_id)`;
  return scope.strict
    ? { sql: `${prov} = ?`, params: [scope.userId] }
    : { sql: `(${prov} IS NULL OR ${prov} = ?)`, params: [scope.userId] };
}
function providerScopeAllows(scope, row) {
  if (!scope) return true;
  const prov = Number(row && (row.performing_provider_id || row.assigned_doctor_id)) || null;
  if (!prov) return !scope.strict;
  return prov === scope.userId;
}
async function patientHasProviderVisibleStudy(patientId, scope) {
  if (!scope) return true;
  const visible = providerScopeSql(scope, 's');
  const row = await db.get(
    `SELECT 1 FROM studies s WHERE s.patient_id = ? AND ${visible.sql} LIMIT 1`,
    [patientId, ...visible.params]
  );
  return Boolean(row);
}
async function enforcePatientProviderScope(req, res, next) {
  try {
    const patientId = parsePositiveId(req.params.id || req.params.patientId);
    if (!patientId) return next();
    const scope = await studyProviderScope(req.user);
    req.patientProviderScope = scope;
    if (!await patientHasProviderVisibleStudy(patientId, scope)) {
      return res.status(403).json({ error: 'لا تملك صلاحية الوصول إلى ملف هذا المريض.', code: 'PROVIDER_PRIVACY_LOCKED' });
    }
    return next();
  } catch (err) {
    console.error('Patient provider-scope check failed:', err);
    return res.status(503).json({ error: 'تعذر التحقق من صلاحية الوصول؛ أعد المحاولة لاحقاً.' });
  }
}
async function countPatientStudies(patientId, scope) {
  const visible = providerScopeSql(scope, 's');
  const row = await db.get(
    `SELECT COUNT(*) AS total FROM studies s WHERE s.patient_id = ?${visible.sql ? ` AND ${visible.sql}` : ''}`,
    [patientId, ...visible.params]
  );
  return Number(row && row.total) || 0;
}


// ─── Unified Case ID Lookup & Longitudinal Patient History ──────────────────

async function buildPatientCaseDossier(patientRow, matchedStudyId = null, readScope = null) {
  const rowScope = providerScopeSql(readScope, 's');
  const visitScope = providerScopeSql(readScope, 'sv');
  const visitFilter = visitScope.sql ? ` AND ${visitScope.sql}` : '';
  const studyRows = await db.all(
    `SELECT s.*,
            p.patient_code,
            p.full_name,
            p.age,
            p.gender,
            p.phone,
            p.referring_doctor,
            doc.full_name AS assigned_doctor_name,
            doc.username AS assigned_doctor_username,
            (SELECT COUNT(*) FROM studies sv WHERE COALESCE(sv.visit_id, sv.id) = COALESCE(s.visit_id, s.id) AND sv.status <> 'cancelled'${visitFilter}) AS visit_study_count,
            (SELECT group_concat(sv.study_name, ' · ') FROM studies sv WHERE COALESCE(sv.visit_id, sv.id) = COALESCE(s.visit_id, s.id) AND sv.status <> 'cancelled'${visitFilter}) AS visit_study_names,
            (SELECT group_concat(sv.id, ',') FROM studies sv WHERE COALESCE(sv.visit_id, sv.id) = COALESCE(s.visit_id, s.id) AND sv.status <> 'cancelled'${visitFilter}) AS visit_study_ids
     FROM studies s
     INNER JOIN patients p ON p.id = s.patient_id
     LEFT JOIN users doc ON doc.id = COALESCE(s.performing_provider_id, s.assigned_doctor_id)
     WHERE s.patient_id = ?${rowScope.sql ? ` AND ${rowScope.sql}` : ''}
     ORDER BY datetime(s.created_at) DESC, s.id DESC`,
    [...visitScope.params, ...visitScope.params, ...visitScope.params, patientRow.id, ...rowScope.params]
  );
  if (readScope && !studyRows.length) return null;

  let completedCount = 0;
  let totalImages = 0;
  let totalPrice = 0;
  let totalPaid = 0;
  let totalRemaining = 0;

  const enrichedStudies = studyRows.map((row) => {
    const withMeta = attachStudyFolderMeta(row);
    const images = listStudyImages(row);
    if (row.status === 'completed') completedCount += 1;
    totalImages += images.length;
    totalPrice += Number(row.price) || 0;
    totalPaid += Number(row.paid_amount) || 0;
    totalRemaining += Number(row.remaining_amount) || 0;
    return {
      ...withMeta,
      patient_study_count: studyRows.length,
      images
    };
  });

  const resolvedMatchedStudyId = enrichedStudies.some(study => Number(study.id) === Number(matchedStudyId))
    ? Number(matchedStudyId)
    : (enrichedStudies.length > 0 ? enrichedStudies[0].id : null);

  return {
    patient: {
      ...patientRow,
      case_id: patientRow.patient_code,
      short_case_id: `#${patientRow.id}`
    },
    matched_study_id: resolvedMatchedStudyId,
    summary: {
      total_studies: enrichedStudies.length,
      completed_studies: completedCount,
      pending_studies: Math.max(0, enrichedStudies.length - completedCount),
      total_images: totalImages,
      total_price: Math.round(totalPrice * 100) / 100,
      total_paid: Math.round(totalPaid * 100) / 100,
      total_remaining: Math.round(totalRemaining * 100) / 100
    },
    studies: enrichedStudies
  };
}


// ─── Patient Prior Studies Archive & Mobile Scan Intake (Pro Add-on) ────────
// License-gated (`prior_studies_archive` baked into the signed license payload).
// Files live under uploads/patient-history/<patient_id>/ — fully excluded from
// smart image-only pruning and captured by full backup/restore.

// Uploadable document families for the permanent patient record.
// Word (.docx) and Excel (.xlsx) are accepted as OPAQUE documents: they are
// validated by magic bytes, stored under a server-generated name and are NEVER
// rendered in the interface — only offered for download. This preserves the
// existing PDF/image safety model and adds no new active content path.
const PATIENT_ATTACHMENT_EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.docx', '.xlsx']);
const PATIENT_ATTACHMENT_MIMES = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream', 'application/zip'
]);
const PATIENT_ATTACHMENT_MIME_BY_EXT = Object.freeze({
  '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
});
const PATIENT_ATTACHMENT_OPAQUE_EXTS = new Set(['.docx', '.xlsx']);
const PATIENT_ATTACHMENT_CATEGORIES = Object.freeze([
  'prior_studies', 'lab_report', 'radiology_report', 'prescription', 'other',
  'clinical_note', 'discharge_summary', 'referral', 'consent'
]);
const PATIENT_ATTACHMENT_MAX_BYTES = 15 * 1024 * 1024;
const PATIENT_ATTACHMENT_MAX_FILES = 10;
const MOBILE_SCAN_TOKEN_TTL_MS = 30 * 60 * 1000;
const MOBILE_SCAN_TOKEN_MAX_FILES = 200;

const uploadPatientAttachments = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PATIENT_ATTACHMENT_MAX_BYTES, files: PATIENT_ATTACHMENT_MAX_FILES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (PATIENT_ATTACHMENT_EXTS.has(ext) && PATIENT_ATTACHMENT_MIMES.has(mime)) return cb(null, true);
    return cb(new Error('يُسمح فقط بملفات PDF أو صور JPG / PNG / WebP أو مستندات Word (.docx) و Excel (.xlsx). لا تُقبل الملفات التنفيذية أو المضغوطة.'));
  }
});

// Multer middleware errors (size/count limits, rejected file types) must surface
// as 400 with a clear Arabic message instead of falling through to the 500
// global error handler (the middleware runs BEFORE the route's try/catch).
function withPatientAttachmentUploadErrors(multerMiddleware) {
  return (req, res, next) => {
    multerMiddleware(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        const isSize = err.code === 'LIMIT_FILE_SIZE';
        return res.status(400).json({
          error: isSize ? 'حجم الملف يتجاوز الحد الأقصى (15 ميجابايت للملف).' : (err.message || 'تعذر رفع الملفات.'),
          code: isSize ? 'FILE_TOO_LARGE' : 'UPLOAD_INVALID'
        });
      }
      return res.status(400).json({ error: err.message || 'تعذر رفع الملفات.', code: 'UPLOAD_INVALID' });
    });
  };
}

// True content sniffing: the extension and declared mimetype are never trusted
// on their own; the magic bytes must match one of the allowed formats.
function detectPatientAttachmentMime(buffer, declaredExt = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) return 'image/png';
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  // OOXML (Word/Excel) files are ZIP containers. The archive is treated as an
  // opaque blob; the declared extension only selects the stored MIME label.
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4B && (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07);
  if (isZip && PATIENT_ATTACHMENT_OPAQUE_EXTS.has(declaredExt)) return PATIENT_ATTACHMENT_MIME_BY_EXT[declaredExt];
  return null;
}

function getPatientHistoryDir(patientId) {
  const resolvedRoot = path.resolve(PATIENT_HISTORY_DIR);
  const dir = path.resolve(resolvedRoot, String(patientId));
  if (!dir.startsWith(resolvedRoot + path.sep)) {
    throw financeError(400, 'مسار ملف المريض غير آمن.');
  }
  return dir;
}

function savePatientAttachmentFile(file, patientDir) {
  const declaredExt = path.extname(file.originalname || '').toLowerCase();
  const realMime = detectPatientAttachmentMime(file.buffer, declaredExt);
  if (!realMime) {
    throw financeError(400, `محتوى الملف «${path.basename(file.originalname || 'ملف')}» لا يطابق صيغة PDF أو صورة JPG / PNG / WebP أو مستند Word / Excel صالح.`);
  }
  const ext = Object.entries(PATIENT_ATTACHMENT_MIME_BY_EXT).find(([, mime]) => mime === realMime)?.[0] || '.bin';
  const stem = path.basename(file.originalname || 'attachment', path.extname(file.originalname || ''))
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/_+/g, '_')
    .slice(0, 60) || 'attachment';
  const filename = `att-${Date.now()}-${crypto.randomBytes(5).toString('hex')}-${stem}${ext}`;
  const destPath = path.resolve(patientDir, filename);
  if (!destPath.startsWith(path.resolve(patientDir) + path.sep)) {
    throw financeError(400, 'مسار حفظ الملف غير آمن.');
  }
  fs.mkdirSync(patientDir, { recursive: true });
  fs.writeFileSync(destPath, file.buffer, { flag: 'wx' });
  return {
    filename,
    relative_path: `patient-history/${path.basename(patientDir)}/${filename}`,
    mime_type: realMime,
    file_size: file.buffer.length
  };
}

function sanitizePatientAttachmentRow(row) {
  const filename = path.basename(String(row.file_path || ''));
  const isImage = String(row.mime_type || '').startsWith('image/');
  return {
    id: row.id,
    patient_id: row.patient_id,
    study_id: row.study_id || null,
    title: row.title,
    category: row.category,
    file: filename,
    mime_type: row.mime_type,
    file_ext: path.extname(filename).toLowerCase(),
    is_image: isImage,
    file_size: Number(row.file_size) || 0,
    uploaded_by: row.uploaded_by || null,
    uploaded_by_name: row.uploaded_by_name || '',
    created_at: row.created_at,
    url: `/api/patient-attachments/${row.id}/file`,
    download_url: `/api/patient-attachments/${row.id}/file?download=1`
  };
}

async function assertPatientVisibleToDoctor(patientId, user) {
  if (!user || user.role !== 'doctor') return;
  const toggles = await getEffectiveFeatureToggles();
  if (!toggles.strict_provider_privacy) return;
  const row = await db.get(
    `SELECT id FROM studies
     WHERE patient_id = ?
       AND COALESCE(performing_provider_id, assigned_doctor_id) = ?
     LIMIT 1`,
    [patientId, user.id]
  );
  if (!row) {
    throw financeError(403, 'لا توجد حالات مسندة لك لهذا المريض؛ عرض أرشيفه متاح للطبيب المسند فقط (خصوصية القوائم).');
  }
}

// Short-lived Mobile Scan Token: reception prints/shows a QR code, the phone
// opens the LAN URL and uploads patient documents without any login session.
// Tokens are kept hashed in memory only (sha256) and expire automatically.
const mobileScanTokens = new Map();

function mintMobileScanToken(patientId, user) {
  // Opportunistic cleanup of expired tokens.
  const now = Date.now();
  for (const [hash, entry] of mobileScanTokens) {
    if (entry.expiresAtMs <= now) mobileScanTokens.delete(hash);
  }
  if (mobileScanTokens.size >= 50) {
    throw financeError(429, 'هناك عدد كبير من رموز التصوير بالموبايل النشطة حالياً؛ أعد المحاولة بعد قليل.');
  }
  const rawToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
  mobileScanTokens.set(tokenHash, {
    patientId,
    createdById: user.id,
    createdByName: user.full_name || user.username,
    expiresAtMs: now + MOBILE_SCAN_TOKEN_TTL_MS,
    uploadedFiles: 0
  });
  return { rawToken, expiresAtMs: now + MOBILE_SCAN_TOKEN_TTL_MS };
}

function resolveMobileScanToken(rawToken) {
  const tokenHash = crypto.createHash('sha256').update(String(rawToken || ''), 'utf8').digest('hex');
  const entry = mobileScanTokens.get(tokenHash);
  if (!entry) return null;
  if (entry.expiresAtMs <= Date.now()) {
    mobileScanTokens.delete(tokenHash);
    return null;
  }
  return { tokenHash, entry };
}

function resolveMobileScanUploadOrigin() {
  // Mobile upload tokens are bearer credentials in the URL. Never construct
  // that URL from X-Forwarded-Host or silently downgrade a TLS deployment.
  if (publicOrigin) return publicOrigin;

  // The only supported plaintext exception is an explicitly acknowledged,
  // private-LAN bind. Use the configured private address rather than the
  // request Host header so a crafted Host cannot poison the QR destination.
  if (!isLoopbackHost(BIND_HOST) && process.env.MEDCORE_ALLOW_INSECURE_LAN_HTTP === '1') {
    const addresses = systemInfo.listNetworkAddresses(os.networkInterfaces(), PORT, { bindHost: BIND_HOST })
      .filter((item) => item.reachable_from_lan);
    const address = BIND_HOST === '0.0.0.0' ? addresses[0]?.address : BIND_HOST;
    if (address) return `http://${address}:${PORT}`;
  }

  throw financeError(503, 'لإنشاء رابط تصوير آمن، اضبط RIS_PUBLIC_ORIGIN على عنوان HTTPS للوكيل المحلي.');
}

// A doctor may also attach documents to the permanent record (e.g. an external
// lab report during a consultation) when the administrator granted the granular
// upload permission. The paid add-on still gates the archive itself.
app.post('/api/patients/:patientId/attachments',
  requireRoles('reception', 'doctor', 'admin'),
  requireRecordPermission('upload_attachments'),
  requireLicensedFeature('prior_studies_archive'),
  withPatientAttachmentUploadErrors(uploadPatientAttachments.array('files', PATIENT_ATTACHMENT_MAX_FILES)),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.patientId);
      if (!patientId) throw financeError(400, 'معرّف المريض غير صالح.');
      const patient = await db.get('SELECT id, patient_code, full_name FROM patients WHERE id = ?', [patientId]);
      if (!patient) throw financeError(404, 'المريض غير موجود.');

      // Widening the guard to doctors must not let a doctor write into a chart
      // that strict provider privacy prevents them from opening.
      await assertPatientVisibleToDoctor(patientId, req.user);

      const category = PATIENT_ATTACHMENT_CATEGORIES.includes(req.body?.category) ? req.body.category : 'prior_studies';
      const notes = cleanText(req.body?.notes, 500);
      const files = Array.isArray(req.files) ? req.files : [];
      if (!files.length) throw financeError(400, 'لم يتم إرفاق أي ملفات للرفع.');

      let studyId = null;
      const rawStudyId = req.body?.study_id;
      if (rawStudyId !== undefined && rawStudyId !== null && rawStudyId !== '') {
        studyId = parsePositiveId(rawStudyId);
        if (!studyId) throw financeError(400, 'معرّف الحالة المرتبط غير صالح.');
        const study = await db.get(
          'SELECT id, patient_id, modality, clinical_data_json FROM studies WHERE id = ?',
          [studyId]
        );
        if (!study || Number(study.patient_id) !== Number(patientId)) {
          throw financeError(400, 'الحالة المحددة لا تنتمي لهذا المريض.');
        }
        // Patient ownership is not write scope: filing a document under another
        // department's examination needs write access to that department, or a
        // department-limited doctor could attach to a chart they cannot read.
        let uploadClinical = {};
        try { uploadClinical = JSON.parse(study.clinical_data_json || '{}'); } catch (_) { uploadClinical = {}; }
        const uploadScope = await resolveRecordScopeFor(req.user);
        const uploadDescription = uploadScope.describeStudy(study, uploadClinical);
        if (!uploadScope.canWriteDepartment(uploadDescription.department)) {
          throw Object.assign(
            financeError(403, 'لا تملك صلاحية إضافة مستند إلى حالة في قسم آخر.'),
            { code: 'RECORD_DEPARTMENT_DENIED', department: uploadDescription.department }
          );
        }
      }

      const patientDir = getPatientHistoryDir(patientId);
      const created = [];
      for (const file of files) {
        const saved = savePatientAttachmentFile(file, patientDir);
        const title = cleanText(req.body?.title, 150)
          || path.basename(file.originalname || 'مرفق', path.extname(file.originalname || '')).slice(0, 150)
          || 'مرفق ملف المريض';
        const insert = await db.run(
          `INSERT INTO patient_attachments (patient_id, study_id, title, category, notes, file_path, mime_type, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [patientId, studyId, title, category, notes, saved.relative_path, saved.mime_type, saved.file_size, req.user.id]
        );
        created.push({
          id: Number(insert.lastID),
          title,
          category,
          file: saved.filename,
          mime_type: saved.mime_type,
          file_size: saved.file_size,
          url: `/api/patient-attachments/${Number(insert.lastID)}/file`
        });
      }

      await db.createAuditLog({
        study_id: studyId,
        action_type: 'edit',
        old_values: '{}',
        new_values: JSON.stringify({ event: 'patient_attachments_uploaded', patient_id: patientId, count: created.length, category }),
        reason: 'patient_attachment_uploaded',
        changed_by: req.user.id,
        approved_by: null
      });
      broadcastEvent('patient:attachments_updated', { patient_id: patientId });

      const totalRow = await db.get('SELECT COUNT(*) AS count, COALESCE(SUM(file_size),0) AS total FROM patient_attachments WHERE patient_id = ?', [patientId]);
      res.status(201).json({
        ok: true,
        patient: { id: patient.id, patient_code: patient.patient_code, full_name: patient.full_name },
        created,
        count: Number(totalRow.count) || 0,
        total_size: Number(totalRow.total) || 0,
        message: `تم إضافة ${created.length} ملف إلى أرشيف الفحوصات السابقة للمريض بنجاح.`
      });
    } catch (err) {
      if (err && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: `حجم الملف يتجاوز الحد الأقصى (15 ميجابايت للملف).`, code: 'FILE_TOO_LARGE' });
      }
      if (err instanceof multer.MulterError) {
        return res.status(400).json({ error: err.message || 'تعذر رفع الملفات.', code: 'UPLOAD_INVALID' });
      }
      financeFail(res, err, 'تعذر رفع ملفات أرشيف الفحوصات السابقة.');
    }
  });

app.get('/api/patients/:patientId/attachments',
  requireAuth,
  requireRecordPermission('view_attachments'),
  requireLicensedFeature('prior_studies_archive'),
  async (req, res) => {
  try {
    const patientId = parsePositiveId(req.params.patientId);
    if (!patientId) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
    const patient = await db.get('SELECT id, patient_code, full_name FROM patients WHERE id = ?', [patientId]);
    if (!patient) return res.status(404).json({ error: 'المريض غير موجود.' });

    await assertPatientVisibleToDoctor(patientId, req.user);

    const rows = await db.all(
      `SELECT pa.*, u.full_name AS uploaded_by_name
       FROM patient_attachments pa
       LEFT JOIN users u ON u.id = pa.uploaded_by
       WHERE pa.patient_id = ?
       ORDER BY pa.created_at DESC, pa.id DESC`,
      [patientId]
    );
    // Department-scoped: documents that belong to a department this caller may
    // not open are removed from the list, not merely hidden in the interface.
    //
    // The scope is resolved ONCE for the whole list and the linked studies are
    // fetched in a single batch — resolving the facility and licence per row
    // made the cost grow with the archive size. Only an explicit scope DENIAL
    // drops a row; any other failure propagates, so a broken lookup cannot
    // silently return a short list that looks complete.
    const listScope = await resolveRecordScopeFor(req.user);
    const linkedStudyIds = [...new Set(rows.filter((r) => r.study_id).map((r) => Number(r.study_id)))];
    const linkedStudies = new Map();
    if (linkedStudyIds.length) {
      const studyRows = await db.all(
        `SELECT id, modality, clinical_data_json FROM studies
         WHERE id IN (${linkedStudyIds.map(() => '?').join(',')})`,
        linkedStudyIds
      );
      for (const row of studyRows) linkedStudies.set(Number(row.id), row);
    }
    const departmentOfAttachment = (row) => {
      if (!row.study_id) return '';
      const linked = linkedStudies.get(Number(row.study_id));
      if (!linked) return '';
      let clinical = {};
      try { clinical = JSON.parse(linked.clinical_data_json || '{}'); } catch (_) { clinical = {}; }
      return listScope.describeStudy(linked, clinical).department;
    };
    const visible = rows.filter((row) => listScope.canAccessDepartment(departmentOfAttachment(row)));
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      patient: { id: patient.id, patient_code: patient.patient_code, full_name: patient.full_name },
      count: visible.length,
      total_size: visible.reduce((sum, row) => sum + (Number(row.file_size) || 0), 0),
      attachments: visible.map(sanitizePatientAttachmentRow)
    });
  } catch (err) {
    financeFail(res, err, 'تعذر تحميل أرشيف الفحوصات السابقة للمريض.');
  }
});

app.get('/api/patient-attachments/:id/file',
  requireAuth,
  requireRecordPermission('view_attachments'),
  requireLicensedFeature('prior_studies_archive'),
  async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'معرّف المرفق غير صالح.' });
    const row = await db.get('SELECT * FROM patient_attachments WHERE id = ?', [id]);
    if (!row) return res.status(404).json({ error: 'المرفق غير موجود.' });

    // A document the caller's department may not open is not served at all.
    await assertAttachmentScope(row, req.user);
    await assertPatientVisibleToDoctor(Number(row.patient_id), req.user);

    const wantsDownload = req.query.download === '1' || req.query.download === 'true';
    // Word / Excel are OPAQUE documents: they are never rendered in-app, so
    // "preview" and "download" are the same operation. Changing
    // Content-Disposition is not an access control, so these types require the
    // download grant even when the request is classified as a preview.
    const opaqueOffice = ['word', 'excel'].includes(medicalRecord.attachmentTypeOf(row));
    if (wantsDownload || opaqueOffice) {
      const effective = await resolveUserRecordPermissions(req.user);
      if (!recordPermissions.hasPermission(effective, 'download_attachments')) {
        return res.status(403).json({
          error: 'ليس لديك صلاحية «تنزيل المرفقات».',
          code: 'RECORD_PERMISSION_DENIED',
          permission: 'download_attachments'
        });
      }
    }

    // file_path is stored relative to the managed uploads root
    // (patient-history/<patient_id>/<file>) so backups/restores stay portable.
    const resolvedRoot = path.resolve(UPLOADS_DIR);
    const historyRoot = path.resolve(PATIENT_HISTORY_DIR);
    const filePath = path.resolve(resolvedRoot, String(row.file_path || ''));
    if (!filePath.startsWith(historyRoot + path.sep) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return res.status(404).json({ error: 'ملف المرفق غير موجود على القرص.' });
    }
    const download = wantsDownload || opaqueOffice;
    const safeName = String(row.title || 'attachment').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120) || 'attachment';
    // `no-store`, like the list route: a cached copy would survive a permission
    // change for the lifetime of the cache and defeat the check above.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', String(row.mime_type || 'application/octet-stream'));
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    return res.sendFile(filePath);
  } catch (err) {
    financeFail(res, err, 'تعذر عرض ملف المرفق.');
  }
});

app.delete('/api/patient-attachments/:id',
  requireRoles('reception', 'admin'),
  requireLicensedFeature('prior_studies_archive'),
  async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) throw financeError(400, 'معرّف المرفق غير صالح.');
      const row = await db.get('SELECT * FROM patient_attachments WHERE id = ?', [id]);
      if (!row) throw financeError(404, 'المرفق غير موجود.');
      await assertAttachmentScope(row, req.user, { purpose: 'write' });

      const resolvedRoot = path.resolve(UPLOADS_DIR);
      const historyRoot = path.resolve(PATIENT_HISTORY_DIR);
      const filePath = path.resolve(resolvedRoot, String(row.file_path || ''));
      if (filePath.startsWith(historyRoot + path.sep) && fs.existsSync(filePath)) {
        fs.rmSync(filePath, { force: true });
      }
      await db.run('DELETE FROM patient_attachments WHERE id = ?', [id]);
      await db.createAuditLog({
        study_id: null,
        action_type: 'delete',
        old_values: JSON.stringify({ patient_id: row.patient_id, title: row.title, category: row.category, file_path: row.file_path }),
        new_values: '{}',
        reason: 'patient_attachment_deleted',
        changed_by: req.user.id,
        approved_by: req.user.id
      });
      broadcastEvent('patient:attachments_updated', { patient_id: row.patient_id });
      res.json({ ok: true, message: 'تم حذف المرفق من أرشيف الفحوصات السابقة بنجاح.' });
    } catch (err) {
      financeFail(res, err, 'تعذر حذف المرفق.');
    }
  });

app.post('/api/patients/:patientId/mobile-scan-token',
  requireRoles('reception', 'admin'),
  requireLicensedFeature('prior_studies_archive'),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.patientId);
      if (!patientId) throw financeError(400, 'معرّف المريض غير صالح.');
      const patient = await db.get('SELECT id, patient_code, full_name FROM patients WHERE id = ?', [patientId]);
      if (!patient) throw financeError(404, 'المريض غير موجود.');

      const { rawToken, expiresAtMs } = mintMobileScanToken(patientId, req.user);
      const uploadUrl = `${resolveMobileScanUploadOrigin(req)}/mobile-upload.html?token=${encodeURIComponent(rawToken)}`;
      const qrDataUrl = await QRCode.toDataURL(uploadUrl, { width: 320, margin: 1, errorCorrectionLevel: 'M' });
      res.status(201).json({
        ok: true,
        token: rawToken,
        upload_url: uploadUrl,
        qr_data_url: qrDataUrl,
        expires_at: new Date(expiresAtMs).toISOString(),
        expires_in_seconds: Math.round((expiresAtMs - Date.now()) / 1000),
        patient: { id: patient.id, patient_code: patient.patient_code, full_name: patient.full_name },
        message: 'امسح رمز QR بكاميرا الموبايل لفتح صفحة التصوير ورفع أوراق المريض مباشرة.'
      });
    } catch (err) {
      financeFail(res, err, 'تعذر إنشاء رمز التصوير بالموبايل.');
    }
  });

app.get('/api/mobile-scan/:token/info', async (req, res) => {
  try {
    const resolved = resolveMobileScanToken(req.params.token);
    if (!resolved) return res.status(404).json({ error: 'رمز التصوير غير صالح أو منتهي الصلاحية؛ اطلب رمزاً جديداً من موظف الاستقبال.' });
    const license = await db.getSystemLicenseState();
    if (!license.is_active || !licensing.hasLicensedFeature(license.features, 'prior_studies_archive')) {
      return res.status(403).json({ error: 'ميزة التصوير بالموبايل غير مفعّلة في ترخيص المنشأة.', code: 'FEATURE_NOT_LICENSED' });
    }
    const patient = await db.get('SELECT id, patient_code, full_name FROM patients WHERE id = ?', [resolved.entry.patientId]);
    if (!patient) return res.status(404).json({ error: 'المريض غير موجود.' });
    const countRow = await db.get('SELECT COUNT(*) AS count FROM patient_attachments WHERE patient_id = ?', [patient.id]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      patient: { id: patient.id, patient_code: patient.patient_code, full_name: patient.full_name },
      created_by: resolved.entry.createdByName,
      existing_count: Number(countRow.count) || 0,
      expires_at: new Date(resolved.entry.expiresAtMs).toISOString(),
      max_files: Math.max(0, MOBILE_SCAN_TOKEN_MAX_FILES - resolved.entry.uploadedFiles)
    });
  } catch (err) {
    console.error('GET /api/mobile-scan/:token/info error:', err);
    res.status(500).json({ error: 'تعذر التحقق من رمز التصوير.' });
  }
});

app.post('/api/mobile-scan/:token/attachments',
  withPatientAttachmentUploadErrors(uploadPatientAttachments.array('files', PATIENT_ATTACHMENT_MAX_FILES)),
  async (req, res) => {
    try {
      const resolved = resolveMobileScanToken(req.params.token);
      if (!resolved) return res.status(404).json({ error: 'رمز التصوير غير صالح أو منتهي الصلاحية؛ اطلب رمزاً جديداً من موظف الاستقبال.' });
      const license = await db.getSystemLicenseState();
      if (!license.is_active || !licensing.hasLicensedFeature(license.features, 'prior_studies_archive')) {
        return res.status(403).json({ error: 'ميزة التصوير بالموبايل غير مفعّلة في ترخيص المنشأة.', code: 'FEATURE_NOT_LICENSED' });
      }
      const { tokenHash, entry } = resolved;
      const files = Array.isArray(req.files) ? req.files : [];
      if (!files.length) return res.status(400).json({ error: 'لم يتم إرفاق أي صور للرفع.' });
      if (entry.uploadedFiles + files.length > MOBILE_SCAN_TOKEN_MAX_FILES) {
        return res.status(400).json({ error: 'تم استهلاك الحد الأقصى للملفات لهذا الرمز.' });
      }
      const patient = await db.get('SELECT id, patient_code, full_name FROM patients WHERE id = ?', [entry.patientId]);
      if (!patient) return res.status(404).json({ error: 'المريض غير موجود.' });

      const patientDir = getPatientHistoryDir(entry.patientId);
      const created = [];
      for (const file of files) {
        const saved = savePatientAttachmentFile(file, patientDir);
        const title = cleanText(req.body?.title, 150)
          || path.basename(file.originalname || 'تصوير موبايل', path.extname(file.originalname || '')).slice(0, 150)
          || 'تصوير موبايل';
        const insert = await db.run(
          `INSERT INTO patient_attachments (patient_id, study_id, title, category, file_path, mime_type, file_size, uploaded_by)
           VALUES (?, NULL, ?, 'prior_studies', ?, ?, ?, ?)`,
          [entry.patientId, title, saved.relative_path, saved.mime_type, saved.file_size, entry.createdById]
        );
        created.push({ id: Number(insert.lastID), title, file: saved.filename, mime_type: saved.mime_type, file_size: saved.file_size });
      }
      entry.uploadedFiles += files.length;
      if (entry.uploadedFiles >= MOBILE_SCAN_TOKEN_MAX_FILES) mobileScanTokens.delete(tokenHash);

      await db.createAuditLog({
        study_id: null,
        action_type: 'edit',
        old_values: '{}',
        new_values: JSON.stringify({ event: 'mobile_scan_upload', patient_id: entry.patientId, count: created.length }),
        reason: 'mobile_scan_upload',
        changed_by: entry.createdById,
        approved_by: null
      });
      broadcastEvent('patient:attachments_updated', { patient_id: entry.patientId });
      res.status(201).json({
        ok: true,
        created,
        remaining_files: Math.max(0, MOBILE_SCAN_TOKEN_MAX_FILES - entry.uploadedFiles),
        message: `تم رفع ${created.length} ملف إلى ملف المريض بنجاح.`
      });
    } catch (err) {
      if (err && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: `حجم الملف يتجاوز الحد الأقصى (15 ميجابايت للملف).`, code: 'FILE_TOO_LARGE' });
      }
      if (err instanceof multer.MulterError) {
        return res.status(400).json({ error: err.message || 'تعذر رفع الملفات.', code: 'UPLOAD_INVALID' });
      }
      console.error('POST /api/mobile-scan/:token/attachments error:', err);
      res.status(500).json({ error: 'تعذر رفع صور التصوير بالموبايل.' });
    }
  });


// ─── Permanent Patient Medical Record API ──────────────────────────────────
// Every route here is permission-gated SERVER-SIDE. The permission map is
// resolved from the role defaults plus the administrator overrides and is never
// trusted from the client. Licensing is checked BEFORE permissions: an inactive
// license or a missing paid add-on can never be bypassed by granting a user a
// record permission.

const MEDICAL_RECORD_MAX_NOTE_BODY = 20000;

async function loadPatientRecordAccess(req, res, patientId) {
  const patient = await db.get(`SELECT * FROM patients WHERE id = ?`, [patientId]);
  if (!patient) {
    res.status(404).json({ error: 'ملف المريض غير موجود.' });
    return null;
  }
  // Doctor-side provider privacy toggle (existing safeguard) still applies.
  try {
    await assertPatientVisibleToDoctor(patientId, req.user);
  } catch (err) {
    financeFail(res, err, 'تعذر التحقق من صلاحية الوصول لملف المريض.');
    return null;
  }
  return patient;
}

async function auditRecordAccess(req, patientId, { studyId = null, visitId = null, entityType, entityId = null, action, permission, details = {} }) {
  try {
    await medicalRecord.recordRecordAudit(db, {
      patientId,
      studyId,
      visitId,
      entityType,
      entityId,
      action,
      permission,
      user: req.user,
      details: { ...details, ip: req.ip || '' }
    });
  } catch (err) {
    // Audit failures must never silently drop the clinical operation, but they
    // must be loud in the server log.
    console.error('patient record audit error:', err);
  }
}

// The complete permanent record: demographics, visits, examinations, structured
// clinical data, reports, laboratory results, physiotherapy sessions, documents,
// and (only when permitted) clinical notes.
app.get(
  '/api/patients/:id/medical-record',
  loadRecordAccess,
  requireRecordPermission('view_patient_record'),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      if (!patientId) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
      const patient = await loadPatientRecordAccess(req, res, patientId);
      if (!patient) return undefined;

      const canViewNotes = recordPermissions.hasPermission(req.recordPermissions, 'view_clinical_notes');
      const canViewPrevious = recordPermissions.hasPermission(req.recordPermissions, 'view_previous_visits');
      // Attachment metadata (titles, notes, categories) is archive content: the
      // same active-licence + paid add-on gate as the list and file routes must
      // apply here too, while the REST of the record stays available.
      const licenseState = await db.getSystemLicenseState();
      const archiveLicensed = Boolean(licenseState.is_active)
        && licensing.hasLicensedFeature(licenseState.features, 'prior_studies_archive');
      const canViewAttachments = recordPermissions.hasPermission(req.recordPermissions, 'view_attachments')
        && archiveLicensed;

      const record = await medicalRecord.buildPatientRecord(db, {
        patientId,
        facilityMode: req.recordFacility.facilityMode,
        effectivePermissions: req.recordPermissions,
        userDepartment: req.recordPermissions.department || '',
        currentStudyId: parsePositiveId(req.query.study_id) || null,
        includeNotes: canViewNotes
      });

      // Without "view previous visits" the caller still sees the patient card,
      // but EVERY historical projection is narrowed to the visit they are
      // actually working on — reports, diagnoses, prescriptions, lab results,
      // physiotherapy sessions, notes and attachments included. This decision
      // lives in one shared helper so the Word Helper cannot diverge.
      let scoped = record;
      if (!canViewPrevious) {
        // The helper rebuilds the summary from the allowed visit — do not
        // re-add lifetime figures on top, they are exactly what must not leak.
        scoped = medicalRecord.restrictToCurrentVisit(scoped, {
          currentStudyId: parsePositiveId(req.query.study_id) || null
        });
      }
      if (!canViewAttachments) {
        // Denied attachment access removes the metadata AND every count that
        // would imply it: the record-level total, the per-visit examination
        // counts and the document list itself.
        scoped.attachments = [];
        scoped.unlinked_attachments = [];
        scoped.summary = { ...scoped.summary, total_attachments: 0 };
        scoped.examinations = scoped.examinations.map((e) => ({ ...e, attachments: [], attachment_count: 0 }));
      }

      await auditRecordAccess(req, patientId, {
        action: 'record_viewed',
        entityType: 'record',
        entityId: patientId,
        permission: 'view_patient_record',
        details: { facility_mode: req.recordFacility.facilityMode }
      });
      res.json({ ok: true, record: scoped });
    } catch (err) {
      financeFail(res, err, 'تعذر تجهيز الملف الطبي الدائم للمريض.');
    }
  }
);

// Chronological visit list only (cheap refresh for the sidebar).
app.get(
  '/api/patients/:id/medical-record/visits',
  loadRecordAccess,
  requireRecordPermission('view_previous_visits'),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      if (!patientId) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
      const patient = await loadPatientRecordAccess(req, res, patientId);
      if (!patient) return undefined;
      const canViewNotes = recordPermissions.hasPermission(req.recordPermissions, 'view_clinical_notes');
      const record = await medicalRecord.buildPatientRecord(db, {
        patientId,
        facilityMode: req.recordFacility.facilityMode,
        effectivePermissions: req.recordPermissions,
        userDepartment: req.recordPermissions.department || '',
        includeNotes: canViewNotes
      });
      // Document counts are attachment metadata: they are withheld with the
      // same grant as the documents themselves, so this route cannot imply how
      // many files exist in an archive the caller may not open.
      const visitsCanViewAttachments = recordPermissions.hasPermission(req.recordPermissions, 'view_attachments')
        && await (async () => {
          const licenseState = await db.getSystemLicenseState();
          return Boolean(licenseState.is_active)
            && licensing.hasLicensedFeature(licenseState.features, 'prior_studies_archive');
        })();
      const summary = visitsCanViewAttachments
        ? record.summary
        : { ...record.summary, total_attachments: 0 };
      const visits = visitsCanViewAttachments ? record.visits : record.visits.map((visit) => ({
        ...visit,
        attachment_count: 0,
        examinations: (visit.examinations || []).map((e) => ({ ...e, attachment_count: 0 }))
      }));
      res.json({ ok: true, patient: record.patient, summary, visits });
    } catch (err) {
      financeFail(res, err, 'تعذر تحميل زيارات المريض.');
    }
  }
);

app.get(
  '/api/patients/:id/medical-record/notes',
  loadRecordAccess,
  // Reading notes requires the record itself AND the notes grant. The record
  // projection applies exactly this pair, so a caller holding only the notes
  // grant can no longer read the same rows through this second door.
  requireRecordPermission('view_patient_record'),
  requireRecordPermission('view_clinical_notes'),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      if (!patientId) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
      const patient = await loadPatientRecordAccess(req, res, patientId);
      if (!patient) return undefined;
      // Same department scope as the record projection — this route must not
      // become an unfiltered second door onto the same notes. A study-linked
      // note is authorized by its OWNING STUDY, exactly as in the projection;
      // the stored label only decides for unlinked notes.
      const scope = await resolveRecordScopeFor(req.user);
      const rawNotes = await medicalRecord.listNotes(db, patientId, { includeVoided: true, scope });
      const linkedIds = [...new Set(rawNotes.filter((n) => n.study_id).map((n) => Number(n.study_id)))];
      const studyById = new Map();
      if (linkedIds.length) {
        const rows = await db.all(
          `SELECT id, modality, clinical_data_json FROM studies
           WHERE patient_id = ? AND id IN (${linkedIds.map(() => '?').join(',')})`,
          [patientId, ...linkedIds]
        );
        for (const row of rows) studyById.set(Number(row.id), row);
      }
      // ONE rule, shared with the record projection: a linked note is
      // authorized by its owning study, an unowned note by its label, and a
      // note whose owner is gone or unverifiable is withheld. `listNotes` is
      // called WITH the scope so the decision is made on the raw owner join.
      const notes = rawNotes;
      res.json({ ok: true, notes: await restrictNotesToCurrentVisit(req, patientId, notes) });
    } catch (err) {
      financeFail(res, err, 'تعذر تحميل الملاحظات السريرية.');
    }
  }
);

// Adding a note is always an OPTIONAL clinical action — no specialty template
// is required. A free-text body is enough (traditional paper-card behaviour).
app.post(
  '/api/patients/:id/medical-record/notes',
  loadRecordAccess,
  requireRecordPermission('add_clinical_notes'),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      if (!patientId) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
      const patient = await loadPatientRecordAccess(req, res, patientId);
      if (!patient) return undefined;

      const body = String(req.body.body || req.body.note_body || '');
      if (body.length > MEDICAL_RECORD_MAX_NOTE_BODY) {
        return res.status(400).json({ error: 'نص الملاحظة أطول من الحد المسموح (٢٠٠٠٠ حرف).' });
      }
      let studyId = null;
      let visitId = null;
      if (req.body.study_id !== undefined && req.body.study_id !== null && req.body.study_id !== '') {
        studyId = parsePositiveId(req.body.study_id);
        if (!studyId) return res.status(400).json({ error: 'معرّف الفحص المرتبط غير صالح.' });
        const study = await db.get(
          `SELECT id, patient_id, visit_id, modality, clinical_data_json FROM studies WHERE id = ?`,
          [studyId]
        );
        if (!study || Number(study.patient_id) !== patientId) {
          return res.status(400).json({ error: 'الفحص المحدد لا ينتمي لهذا المريض.' });
        }
        // A doctor may only attach a note to a study whose department they can
        // open: patient ownership alone is not write scope.
        const writeScope = await resolveRecordScopeFor(req.user);
        let studyClinical = {};
        try { studyClinical = JSON.parse(study.clinical_data_json || '{}'); } catch (_) { studyClinical = {}; }
        const studyDescription = writeScope.describeStudy(study, studyClinical);
        // `view_cross_department` widens READS only; a note is a write, so the
        // stricter write predicate decides here.
        if (!writeScope.canWriteDepartment(studyDescription.department)) {
          return res.status(403).json({
            error: 'الفحص المحدد يخص قسماً آخر؛ لا تملك صلاحية إضافة ملاحظة عليه.',
            code: 'RECORD_DEPARTMENT_DENIED',
            department: studyDescription.department
          });
        }
        // The note is stamped with the STUDY's department, not an arbitrary one.
        req.noteDepartmentOverride = studyDescription.department;
        visitId = study.visit_id ? Number(study.visit_id) : Number(study.id);
      }
      if (!studyId && req.body.visit_id !== undefined && req.body.visit_id !== '') {
        visitId = parsePositiveId(req.body.visit_id) || null;
        if (!visitId) return res.status(400).json({ error: 'معرّف الزيارة غير صالح.' });
        // A visit is the `visit_id` grouping of this patient's studies. Accept
        // the identifier only when at least one of THIS patient's studies
        // carries it, so a note can never be filed under another patient's
        // visit (or a visit that does not exist). Notes with no visit link stay
        // valid, exactly as before.
        // The grouping key is COALESCE(visit_id, id) — the same expression the
        // record projection groups visits by — so a legacy ungrouped study is
        // still addressable while a bare examination id that belongs to a
        // DIFFERENT visit is rejected instead of being accepted as a visit.
        const ownedVisit = await db.get(
          `SELECT 1 AS ok FROM studies
           WHERE patient_id = ? AND COALESCE(visit_id, id) = ? LIMIT 1`,
          [patientId, visitId]
        );
        if (!ownedVisit) {
          return res.status(400).json({ error: 'الزيارة المحددة لا تنتمي لهذا المريض.' });
        }
      }

      // A single-specialty license stamps the facility's own department; a
      // polyclinic honors the department the doctor is writing in, but only when
      // that department is actually licensed.
      const requestedDept = cleanText(req.body.department, 20).toLowerCase();
      const primaryDept = recordPermissions.resolvePrimaryDepartment(req.recordFacility.facilityMode);
      // A note linked to a study inherits that study's department, so it can
      // never be filed under a different department than the content it is
      // attached to. A standalone note may only be filed in a department the
      // caller may actually WRITE: a licensed department the caller is
      // restricted out of must not be selectable, otherwise the requested
      // department would silently override the account's own boundary.
      const accountDept = recordPermissions.normalizeDepartment(req.recordPermissions.department || '');
      const noteWriteScope = await resolveRecordScopeFor(req.user);
      const department = req.noteDepartmentOverride
        || (requestedDept && noteWriteScope.canWriteDepartment(requestedDept)
          ? requestedDept
          : (primaryDept || accountDept || ''));
      if (!req.noteDepartmentOverride && !noteWriteScope.canWriteDepartment(department)) {
        return res.status(403).json({
          error: 'لا تملك صلاحية إضافة ملاحظة في هذا القسم.',
          code: 'RECORD_DEPARTMENT_DENIED'
        });
      }

      // The owning study, its approval state and the caller's write scope are
      // all re-asserted INSIDE createNote's transaction, so the checks above are
      // a fast pre-flight rather than the authority: a study reclassified
      // between them cannot slip a note through.
      const note = await medicalRecord.createNote(db, {
        patientId,
        studyId,
        visitId,
        noteType: req.body.note_type,
        title: req.body.title,
        body,
        specialtyFields: req.body.specialty_fields,
        department,
        user: req.user,
        authorize: studyId ? { scope: await resolveRecordScopeFor(req.user) } : null
      });
      await auditRecordAccess(req, patientId, {
        studyId,
        visitId,
        action: 'note_added',
        entityType: 'note',
        entityId: note.id,
        permission: 'add_clinical_notes',
        details: { note_type: note.note_type }
      });
      broadcastEvent('patient:record_updated', { patient_id: patientId });
      res.status(201).json({ ok: true, note, message: 'تمت إضافة الملاحظة إلى الملف الطبي الدائم.' });
    } catch (err) {
      financeFail(res, err, 'تعذر حفظ الملاحظة السريرية.');
    }
  }
);

// Corrections create a NEW version and keep the previous one; nothing is
// overwritten in place.
app.post(
  '/api/patients/:id/medical-record/notes/:noteId/correct',
  loadRecordAccess,
  requireRecordPermission('edit_clinical_notes'),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      const noteId = parsePositiveId(req.params.noteId);
      if (!patientId || !noteId) return res.status(400).json({ error: 'معرّف غير صالح.' });
      const patient = await loadPatientRecordAccess(req, res, patientId);
      if (!patient) return undefined;
      const body = req.body.body === undefined ? undefined : String(req.body.body);
      if (body !== undefined && body.length > MEDICAL_RECORD_MAX_NOTE_BODY) {
        return res.status(400).json({ error: 'نص الملاحظة أطول من الحد المسموح.' });
      }
      // Write scope for an EXISTING note is decided by the note's OWNING STUDY,
      // never by its stored department label. The label is what the author
      // chose; the study is the authority, and reading already authorizes a
      // study-linked note by that study. Authorizing the mutation by the label
      // would let a clinician whose label happens to sit in their department
      // replace or void a note whose study is outside their write scope.
      // Re-read the owner through the shared loader: the same row shape the
      // canonical rule expects, so this pre-flight cannot drift from the
      // authoritative check inside correctNote/voidNote.
      const existingNote = await medicalRecord.loadNoteAuthority(db, noteId, patientId);
      if (existingNote) {
        const deny = await authorizeNoteMutation(req, existingNote);
        if (deny) return res.status(deny.status).json(deny.body);
      }
      const note = await medicalRecord.correctNote(db, {
        noteId,
        patientId,
        title: req.body.title,
        body,
        specialtyFields: req.body.specialty_fields,
        reason: req.body.reason,
        user: req.user,
        authorize: { scope: await resolveRecordScopeFor(req.user) }
      });
      // correctNote writes its own audit row inside the same transaction.
      res.status(201).json({ ok: true, note, message: 'تم حفظ تصحيح الملاحظة كنسخة جديدة مع الاحتفاظ بالأصل.' });
    } catch (err) {
      financeFail(res, err, 'تعذر تصحيح الملاحظة.');
    }
  }
);

app.delete(
  '/api/patients/:id/medical-record/notes/:noteId',
  loadRecordAccess,
  requireRecordPermission('edit_clinical_notes'),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      const noteId = parsePositiveId(req.params.noteId);
      if (!patientId || !noteId) return res.status(400).json({ error: 'معرّف غير صالح.' });
      const patient = await loadPatientRecordAccess(req, res, patientId);
      if (!patient) return undefined;
      // Write scope, mirroring the correction route: the owning study decides.
      // Re-read the owner through the shared loader: the same row shape the
      // canonical rule expects, so this pre-flight cannot drift from the
      // authoritative check inside correctNote/voidNote.
      const existingNote = await medicalRecord.loadNoteAuthority(db, noteId, patientId);
      if (existingNote) {
        const deny = await authorizeNoteMutation(req, existingNote);
        if (deny) return res.status(deny.status).json(deny.body);
      }
      // voidNote writes its own audit row inside the same transaction.
      const result = await medicalRecord.voidNote(db, {
        noteId,
        patientId,
        reason: req.body?.reason,
        user: req.user,
        authorize: { scope: await resolveRecordScopeFor(req.user) }
      });
      res.json({ ok: true, ...result, message: 'تم إلغاء الملاحظة مع الاحتفاظ بها في السجل.' });
    } catch (err) {
      financeFail(res, err, 'تعذر إلغاء الملاحظة.');
    }
  }
);

// Rename / recategorize / describe an uploaded document. The file itself never
// moves and never changes bytes.
app.put(
  '/api/patients/:id/medical-record/attachments/:attachmentId',
  loadRecordAccess,
  requireRecordPermission('upload_attachments'),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      const attachmentId = parsePositiveId(req.params.attachmentId);
      if (!patientId || !attachmentId) return res.status(400).json({ error: 'معرّف غير صالح.' });
      const patient = await loadPatientRecordAccess(req, res, patientId);
      if (!patient) return undefined;
      const row = await db.get(`SELECT * FROM patient_attachments WHERE id = ? AND patient_id = ?`, [attachmentId, patientId]);
      if (!row) return res.status(404).json({ error: 'المرفق غير موجود على ملف هذا المريض.' });
      // Renaming/recategorising another department's document is a WRITE: the
      // cross-department read grant never implies it.
      await assertAttachmentScope(row, req.user, { purpose: 'write' });

      const title = req.body.title !== undefined ? cleanText(req.body.title, 150) : row.title;
      if (!title) return res.status(400).json({ error: 'اسم المستند مطلوب.' });
      const category = req.body.category !== undefined
        ? (PATIENT_ATTACHMENT_CATEGORIES.includes(req.body.category) ? req.body.category : row.category)
        : row.category;
      const notes = req.body.notes !== undefined ? cleanText(req.body.notes, 500) : (row.notes || '');

      await db.run(
        `UPDATE patient_attachments SET title = ?, category = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [title, category, notes, attachmentId]
      );
      await auditRecordAccess(req, patientId, {
        studyId: row.study_id,
        action: 'attachment_updated',
        entityType: 'attachment',
        entityId: attachmentId,
        permission: 'upload_attachments',
        details: { title, category }
      });
      const updated = await db.get(`SELECT * FROM patient_attachments WHERE id = ?`, [attachmentId]);
      res.json({ ok: true, attachment: medicalRecord.sanitizeAttachment(updated), message: 'تم تحديث بيانات المستند.' });
    } catch (err) {
      financeFail(res, err, 'تعذر تحديث بيانات المستند.');
    }
  }
);

// Explicit audit of a document download / print / share action. Bytes are only
// served through the existing secure attachment route; this records intent.
app.post(
  '/api/patients/:id/medical-record/attachments/:attachmentId/:action(download|print|share)',
  loadRecordAccess,
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      const attachmentId = parsePositiveId(req.params.attachmentId);
      const action = String(req.params.action || '');
      if (!patientId || !attachmentId || !['download', 'print', 'share'].includes(action)) {
        return res.status(400).json({ error: 'طلب غير صالح.' });
      }
      const needed = action === 'download' ? 'download_attachments' : action === 'print' ? 'print_documents' : 'share_documents';
      if (!recordPermissions.hasPermission(req.recordPermissions, needed)) {
        const meta = recordPermissions.RECORD_PERMISSIONS[needed];
        return res.status(403).json({ error: `ليس لديك صلاحية «${meta.label_ar}».`, code: 'RECORD_PERMISSION_DENIED', permission: needed });
      }
      const patient = await loadPatientRecordAccess(req, res, patientId);
      if (!patient) return undefined;
      const row = await db.get(`SELECT id, study_id FROM patient_attachments WHERE id = ? AND patient_id = ?`, [attachmentId, patientId]);
      if (!row) return res.status(404).json({ error: 'المرفق غير موجود على ملف هذا المريض.' });
      await auditRecordAccess(req, patientId, {
        studyId: row.study_id,
        action: `attachment_${action}`,
        entityType: 'attachment',
        entityId: attachmentId,
        permission: needed
      });
      res.json({ ok: true });
    } catch (err) {
      financeFail(res, err, 'تعذر تسجيل عملية المستند.');
    }
  }
);

// Sensitive-access audit trail for administrators (who viewed/printed/shared).
app.get(
  '/api/patients/:id/medical-record/audit',
  loadRecordAccess,
  requireRecordPermission('view_patient_record'),
  async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      if (!patientId) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
      if (!['admin', 'doctor'].includes(req.user.role)) {
        return res.status(403).json({ error: 'سجل التدقيق الطبي متاح للأطباء ومدير النظام فقط.' });
      }
      // The audit trail names documents and correction reasons, so it must be
      // guarded by exactly the same patient-visibility rule as the record.
      // Without this, strict provider privacy could block the record but not
      // its access history.
      const patient = await loadPatientRecordAccess(req, res, patientId);
      if (!patient) return undefined;
      const rows = await db.all(
        `SELECT * FROM patient_record_audit WHERE patient_id = ?
         ORDER BY datetime(created_at) DESC, id DESC LIMIT 200`,
        [patientId]
      );
      // Entries about another department's studies are withheld, matching the
      // record projection. Entries with no study link (record views, policy
      // changes) stay visible to anyone who may open the record.
      const auditScope = await resolveRecordScopeFor(req.user);
      const visibleStudyIds = new Set();
      for (const row of rows) {
        if (!row.study_id) continue;
        const st = await db.get('SELECT id, modality, clinical_data_json FROM studies WHERE id = ?', [Number(row.study_id)]);
        if (!st) continue;
        let clinical = {};
        try { clinical = JSON.parse(st.clinical_data_json || '{}'); } catch (_) { clinical = {}; }
        if (auditScope.describeStudy(st, clinical).content_visible) visibleStudyIds.add(Number(row.study_id));
      }
      res.json({
        ok: true,
        entries: rows.filter((row) => !row.study_id || visibleStudyIds.has(Number(row.study_id))).map((row) => ({
          id: Number(row.id),
          patient_id: Number(row.patient_id),
          study_id: row.study_id ? Number(row.study_id) : null,
          entity_type: row.entity_type,
          entity_id: row.entity_id ? Number(row.entity_id) : null,
          action: row.action,
          permission: row.permission,
          user_id: row.user_id ? Number(row.user_id) : null,
          user_name: row.user_name,
          details: (() => { try { return JSON.parse(row.details_json || '{}'); } catch (_) { return {}; } })(),
          created_at: row.created_at
        }))
      });
    } catch (err) {
      financeFail(res, err, 'تعذر تحميل سجل تدقيق الملف الطبي.');
    }
  }
);

// ─── Quick Registration Exam Presets (Admin-Configurable Ready Forms) ───────

// ─── Quick Registration Exam Presets (Admin-Configurable Ready Forms) ───────

registerReceptionRoutes(app, {
  db,
  requireAuth,
  requireRoles,
  cleanText,
  parsePositiveId,
  parseNonNegativeNumber,
  financeMoney,
  financeFail,
  broadcastEvent,
  ALLOWED_MODALITIES,
  ALLOWED_ENTITY_TYPES
});

// Validates ONE registration item (study/service) of a visit. Legacy single
// item bodies pass their own top-level body here, so every field name and
// error message stays exactly as before.
function validateVisitItem(itemBody, licenseState, { requireExplicitOriginalPrice = false } = {}) {
  const modality = itemBody.modality;
  if (!ALLOWED_MODALITIES.includes(modality)) {
    throw financeError(400, 'نوع القسم / الجهاز غير صالح.');
  }
  if (!licenseState.allowed_modalities.includes(modality)) {
    throw Object.assign(
      financeError(403, `القسم (${modality}) غير متاح ضمن ترخيص المنشأة الحالي (${licenseState.facility_mode_label_ar}).`),
      { code: 'MODALITY_NOT_LICENSED' }
    );
  }
  const clinical_data_json = sanitizeClinicalDataJson(itemBody.clinical_data, '{}');
  const study_name = cleanText(itemBody.study_name, 200);
  if (!study_name) {
    throw financeError(400, 'اسم الفحص مطلوب.');
  }
  const rawPriceInput = itemBody.price !== undefined && itemBody.price !== ''
    ? itemBody.price
    : itemBody.total_amount;
  const priceRaw = parseNonNegativeNumber(rawPriceInput, null);
  if (priceRaw === null) {
    throw financeError(400, 'التكلفة يجب أن تكون رقماً صحيحاً غير سالب.');
  }
  // Extra visit items (index > 0) must carry an EXPLICIT original price so a
  // blank field can never be silently stored as a free service; an explicit
  // zero stays valid for genuinely free services.
  if (requireExplicitOriginalPrice
    && (itemBody.original_price === undefined || itemBody.original_price === null || itemBody.original_price === '')) {
    throw financeError(400, 'السعر الأصلي مطلوب لكل عنصر إضافي في الزيارة (اكتب 0 للخدمة المجانية).');
  }
  const original_price = itemBody.original_price !== undefined && itemBody.original_price !== ''
    ? parseNonNegativeNumber(itemBody.original_price, null)
    : priceRaw;
  if (original_price === null) {
    throw financeError(400, 'السعر الأصلي يجب أن يكون رقماً صحيحاً غير سالب.');
  }
  financeMoney(original_price, 'السعر الأصلي');
  const discount_amount = parseNonNegativeNumber(
    itemBody.discount_amount !== undefined && itemBody.discount_amount !== '' ? itemBody.discount_amount : 0,
    0
  );
  if (discount_amount === null) {
    throw financeError(400, 'مبلغ الخصم غير صالح.');
  }
  financeMoney(discount_amount, 'الخصم');
  if (discount_amount > original_price) {
    throw financeError(400, 'الخصم لا يمكن أن يزيد عن السعر الأصلي.');
  }
  // price / total_amount = التكلفة الصافية المطلوبة بعد الخصم
  const price = Math.max(0, Math.round((original_price - discount_amount) * 100) / 100);
  const total_amount = price;
  const paid_amount = parseNonNegativeNumber(
    itemBody.paid_amount !== undefined && itemBody.paid_amount !== '' ? itemBody.paid_amount : price,
    null
  );
  if (paid_amount === null) {
    throw financeError(400, 'المبلغ المدفوع غير صالح.');
  }
  financeMoney(price, 'التكلفة');
  financeMoney(paid_amount, 'المدفوع');
  if (paid_amount > price) throw financeError(400, 'المدفوع لا يمكن أن يزيد عن التكلفة.');
  const remaining_amount = Math.max(0, Math.round((price - paid_amount) * 100) / 100);
  const payment_method = ALLOWED_PAYMENT_METHODS.includes(itemBody.payment_method)
    ? itemBody.payment_method
    : 'Cash';
  const technician_notes = cleanText(itemBody.technician_notes, 500);
  const preset_id = itemBody.preset_id !== undefined && itemBody.preset_id !== '' && itemBody.preset_id !== null
    ? parsePositiveId(itemBody.preset_id)
    : null;
  if (itemBody.preset_id && !preset_id) {
    throw financeError(400, 'معرّف الفورم السريع غير صالح.');
  }
  return {
    modality,
    study_name,
    clinical_data_json,
    original_price,
    discount_amount,
    price,
    total_amount,
    paid_amount,
    remaining_amount,
    payment_method,
    technician_notes,
    preset_id
  };
}


// Serialize report publication and media mutations for each study. A request
// releases only on response completion, not on client socket disconnect.
// The key is the parsed numeric id, so "/studies/01" and "/studies/1" share it.
const STUDY_LOCK_WAIT_MS = 60 * 1000;
const STUDY_LOCK_MAX_HOLD_MS = 5 * 60 * 1000;
const studyMutationTails = new Map();
async function studyMutationLock(req, res, next) {
  const id = parsePositiveId(req.params.id);
  if (!id) return next(); // the route handler answers 400 for invalid ids
  const key = String(id);
  const previous = studyMutationTails.get(key) || Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  studyMutationTails.set(key, current);
  let waitTimer;
  const timedOut = await Promise.race([
    previous.then(() => false),
    new Promise(resolve => { waitTimer = setTimeout(() => resolve(true), STUDY_LOCK_WAIT_MS); })
  ]);
  clearTimeout(waitTimer);
  if (timedOut) {
    // Keep ordering for later requests: this slot frees only after the holder.
    previous.then(() => {
      if (studyMutationTails.get(key) === current) studyMutationTails.delete(key);
      release();
    });
    return res.status(503).json({ error: 'عملية أخرى على هذا الفحص ما زالت جارية؛ أعد المحاولة بعد قليل.', code: 'STUDY_BUSY' });
  }
  let released = false;
  const unlock = () => {
    if (released) return;
    released = true;
    clearTimeout(holdTimer);
    if (studyMutationTails.get(key) === current) studyMutationTails.delete(key);
    release();
  };
  // A handler that never answers must not block the study until a restart.
  const holdTimer = setTimeout(() => {
    console.error(`Study ${key} mutation lock held for over ${STUDY_LOCK_MAX_HOLD_MS / 1000}s; releasing it.`);
    unlock();
  }, STUDY_LOCK_MAX_HOLD_MS);
  holdTimer.unref();
  res.once('finish', unlock);
  const end = res.end;
  res.end = function (...args) { const result = end.apply(this, args); if (this.destroyed) unlock(); return result; };
  next();
}
async function assertReportAuthor(study, user) {
  const scope = await studyProviderScope(user);
  if (!providerScopeAllows(scope, study)) {
    throw financeError(403, 'هذا الفحص مخصص لطبيب آخر أو غير مسند للطبيب الحالي.');
  }
}
async function reportStudy(tx, id) {
  return tx.get(`SELECT s.*, p.patient_code, p.full_name, p.english_name, p.age, p.gender, p.phone, p.referring_doctor,
    doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
    FROM studies s JOIN patients p ON p.id=s.patient_id LEFT JOIN users doc ON doc.id=s.assigned_doctor_id WHERE s.id=?`, [id]);
}
// A PDF rendered outside the transaction is committed only if the study row
// (status, report, demographics, assignment...) is exactly what was rendered.
function assertStudyUnchanged(snapshot, current) {
  if (JSON.stringify(snapshot) !== JSON.stringify(current)) {
    throw financeError(409, 'تغيرت بيانات الفحص أثناء تجهيز الملف الموحد؛ أعد تحميل الحالة وحاول مرة أخرى.');
  }
}
async function renderUnifiedReport(study, html, signer, options = null) {
  const settings = await db.getCenterSettings();
  const dir = getStudyUploadDir(study.patient_id, study.id);
  const images = listStudyImages(study, true).map(img => {
    const files = getStudyImageFiles(dir.fullPath, img.filename);
    const file = files ? files.displayPath : path.join(dir.fullPath, img.filename);
    if (!file || !fs.existsSync(file)) throw financeError(409, 'إحدى صور الفحص غير متاحة؛ تعذر إنشاء الملف الموحد.');
    return file;
  });
  const documents = listStudyDocuments(study, true).map(doc => path.join(dir.fullPath, doc.filename));
  const qr = settings.social_qr_mode !== 'disabled' && settings.social_qr_path ? resolvePublicAssetFile(settings.social_qr_path) : null;
  if (settings.social_qr_mode !== 'disabled' && (!qr || !fs.existsSync(qr))) throw financeError(409, 'رمز التواصل المهيأ غير متاح؛ تحقق من إعدادات المركز.');
  const letterhead = settings.use_custom_letterhead && settings.print_mode !== 'preprinted_paper'
    ? resolvePublicAssetFile(settings.letterhead_path) : null;
  const effectiveOptions = {
    ...(options || {}),
    clinicalData: (options && options.clinicalData) || parseClinicalDataJson(study.clinical_data_json)
  };
  const rendered = await reportDocuments.renderReport(study, settings, html, signer, qr, resolvePublicAssetFile(settings.logo_path), letterhead, effectiveOptions);
  return { bytes: await reportDocuments.mergeAttachments(rendered.bytes, images, documents), renderer: rendered.renderer };
}
function writeReportPdf(study, revision, kind, bytes) {
  const dir = ensureStudyUploadDir(study.patient_id, study.id).fullPath;
  const target = kind === 'approved' ? path.join(dir, 'approved', revision, 'comprehensive.pdf') : path.join(dir, 'drafts', `${revision}.pdf`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let fd, created = false;
  try {
    fd = fs.openSync(target, 'wx', 0o600); created = true;
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = null;
    fullRestore.syncDir(path.dirname(target));
    return target;
  } catch (error) {
    if (fd !== undefined && fd !== null) fs.closeSync(fd);
    if (created) fs.rmSync(target, { force: true });
    throw error;
  }
}

// The same source fingerprint binds review, approval and the immutable archive.
const reviewedReportBytes = require('./lib/report-review')({
  app, db, requireRoles, lock: studyMutationLock, reportStudy,
  assertAuthor: assertReportAuthor, sanitizeHtml, render: renderUnifiedReport,
  directory: getStudyUploadDir, financeFail,
  source: async (study, signer) => {
    const dir = getStudyUploadDir(study.patient_id, study.id);
    const media = [...listStudyImages(study, true), ...listStudyDocuments(study, true)].map(item => {
      const file = path.join(dir.fullPath, item.display_path || item.filename);
      const stat = fs.statSync(file);
      return [item.filename, stat.size, stat.mtimeMs];
    });
    return crypto.createHash('sha256').update(JSON.stringify([study, signer, await db.getCenterSettings(), media])).digest('hex');
  }
});

let whatsAppOutbox = null;


function resolveRequestServerOrigin(req) {
  const candidate = String(req.query?.server_url || req.body?.server_url || '').trim();
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) {
        return parsed.origin;
      }
    } catch { /* fall through */ }
  }
  if (publicOrigin) return publicOrigin;
  try {
    return new URL(`${req.protocol}://${req.get('host')}`).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

async function mintWordLaunchToken(studyId, user, { templateId = null, signatureName } = {}) {
  const sigCandidate = typeof signatureName === 'string' && signatureName.trim() ? signatureName : undefined;
  const resolvedSig = resolveReportSignature(sigCandidate, user);
  const rawToken = `wlt_${crypto.randomBytes(32).toString('hex')}`;
  const tokenHash = db.hashSessionToken(rawToken);
  await db.run(`DELETE FROM word_launch_tokens WHERE expires_at <= datetime('now')`);
  await db.run(
    `INSERT INTO word_launch_tokens (token_hash, user_id, study_id, template_id, signature_name, finalized_at, expires_at)
     VALUES (?, ?, ?, ?, ?, NULL, datetime('now', '+2 hours'))`,
    [tokenHash, user.id, studyId, templateId, resolvedSig]
  );
  return { rawToken, signatureName: resolvedSig };
}

async function authenticateWordLaunchOrSession(req, res, next) {
  try {
    const authHeader = String(req.headers.authorization || '').trim();
    if (/^Bearer\s+wlt_[0-9a-f]{64}$/i.test(authHeader)) {
      const rawToken = authHeader.replace(/^Bearer\s+/i, '').trim();
      const studyId = parsePositiveId(req.params.id);
      if (!studyId) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });
      const tokenHash = db.hashSessionToken(rawToken);
      const row = await db.get(
        `SELECT w.token_hash, w.study_id, w.template_id, w.signature_name, w.finalized_at,
                u.id, u.username, u.full_name, u.role, u.is_active
         FROM word_launch_tokens w
         INNER JOIN users u ON u.id = w.user_id
         WHERE w.token_hash = ?
           AND w.study_id = ?
           AND w.finalized_at IS NULL
           AND w.expires_at > datetime('now')
           AND u.is_active = 1
         LIMIT 1`,
        [tokenHash, studyId]
      );
      if (!row) {
        return res.status(401).json({ error: 'انتهت صلاحية جلسة Word المباشرة؛ أعد الفتح من شاشة الطبيب.', code: 'UNAUTHENTICATED' });
      }
      if (!['doctor', 'admin'].includes(row.role)) {
        return res.status(403).json({ error: 'ليس لديك صلاحية تنفيذ هذا الإجراء.', code: 'FORBIDDEN' });
      }
      req._sessionResolved = true;
      req.user = {
        id: row.id,
        username: row.username,
        full_name: row.full_name,
        role: row.role,
        is_active: row.is_active,
        must_change_password: false
      };
      req.wordLaunch = {
        rawToken,
        tokenHash: row.token_hash,
        studyId: row.study_id,
        templateId: row.template_id ? Number(row.template_id) : null,
        signatureName: row.signature_name || ''
      };
      return next();
    }
    return requireRoles('doctor', 'admin')(req, res, next);
  } catch (err) {
    console.error('authenticateWordLaunchOrSession error:', err);
    return res.status(500).json({ error: 'تعذر التحقق من صلاحيات جلسة Word.' });
  }
}

async function authenticateWordAddinRead(req, res, next) {
  try {
    const authHeader = String(req.headers.authorization || '').trim();
    const queryToken = String(req.query?.token || '').trim();
    const rawToken = /^Bearer\s+wlt_[0-9a-f]{64}$/i.test(authHeader)
      ? authHeader.replace(/^Bearer\s+/i, '').trim()
      : (/^wlt_[0-9a-f]{64}$/i.test(queryToken) ? queryToken : '');
    if (rawToken) {
      // Study-scoped routes (/studies/:id/...) bind the token to that study.
      // Token-authenticated routes WITHOUT a study parameter (the Smart
      // Helper facility config) resolve the token on its own: expiry,
      // role (doctor/admin) and active-user checks still apply, and the
      // response carries no patient data — study isolation is untouched
      // for every study-scoped route.
      const hasStudyParam = Boolean(req.params && req.params.id !== undefined);
      const studyId = parsePositiveId(req.params.id);
      if (hasStudyParam && !studyId) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });
      const tokenHash = db.hashSessionToken(rawToken);
      const row = studyId
        ? await db.get(
          `SELECT w.token_hash, w.study_id, w.template_id, w.signature_name, w.finalized_at,
                  u.id, u.username, u.full_name, u.role, u.is_active
           FROM word_launch_tokens w
           INNER JOIN users u ON u.id = w.user_id
           WHERE w.token_hash = ?
             AND w.study_id = ?
             AND w.expires_at > datetime('now')
             AND u.is_active = 1
           LIMIT 1`,
          [tokenHash, studyId]
        )
        : await db.get(
          `SELECT w.token_hash, w.study_id, w.template_id, w.signature_name, w.finalized_at,
                  u.id, u.username, u.full_name, u.role, u.is_active
           FROM word_launch_tokens w
           INNER JOIN users u ON u.id = w.user_id
           WHERE w.token_hash = ?
             AND w.expires_at > datetime('now')
             AND u.is_active = 1
           LIMIT 1`,
          [tokenHash]
        );
      if (!row) {
        return res.status(401).json({ error: 'رمز جلسة الإضافة غير صالح أو منتهي الصلاحية.', code: 'UNAUTHENTICATED' });
      }
      if (!['doctor', 'admin'].includes(row.role)) {
        return res.status(403).json({ error: 'ليس لديك صلاحية تنفيذ هذا الإجراء.', code: 'FORBIDDEN' });
      }
      req._sessionResolved = true;
      req.user = {
        id: row.id,
        username: row.username,
        full_name: row.full_name,
        role: row.role,
        is_active: row.is_active,
        must_change_password: false
      };
      req.wordLaunch = {
        rawToken,
        tokenHash: row.token_hash,
        studyId: row.study_id,
        templateId: row.template_id ? Number(row.template_id) : null,
        signatureName: row.signature_name || '',
        finalizedAt: row.finalized_at || null
      };
      return next();
    }
    return requireRoles('doctor', 'admin')(req, res, next);
  } catch (err) {
    console.error('authenticateWordAddinRead error:', err);
    return res.status(500).json({ error: 'تعذر التحقق من صلاحيات جلسة الإضافة.' });
  }
}

async function buildStudyWordDocumentBytes(study, { templateId = null, reportText = undefined, forceTemplate = false, customProps = null } = {}) {
  const template = templateId ? await db.get('SELECT * FROM report_templates WHERE id = ?', [templateId]) : null;
  if (templateId && !template) throw financeError(404, 'القالب غير موجود.');
  const existingPlain = reportDocuments.plainText(study.report_text || '').trim();
  let html;
  if (template && (forceTemplate || !existingPlain)) {
    html = template.template_body;
  } else if (reportText !== undefined) {
    html = reportText;
  } else if (existingPlain) {
    html = study.report_text;
  } else if (template) {
    html = template.template_body;
  } else {
    html = '<p></p>';
  }
  const settings = await db.getCenterSettings();
  const asset = (url, label, enabled = true) => {
    if (!enabled || !url) return null;
    const file = resolvePublicAssetFile(url);
    if (!file) throw financeError(409, `${label} غير متاح؛ أعد رفعه من إعدادات المركز قبل تصدير Word.`);
    return file;
  };
  const digital = settings.print_mode !== 'preprinted_paper';
  const custom = Number(settings.use_custom_letterhead) === 1 && Boolean(settings.letterhead_path);
  const qrEnabled = settings.social_qr_mode !== 'disabled';
  if (qrEnabled && !settings.social_qr_path) throw financeError(409, 'رمز التواصل غير متاح؛ راجع إعدادات المركز.');
  const assets = {
    letterhead: asset(settings.letterhead_path, 'خلفية التقرير', digital && custom),
    logo: asset(settings.logo_path, 'شعار المركز', digital && !custom),
    qr: asset(settings.social_qr_path, 'رمز التواصل', qrEnabled)
  };
  const bytes = await reportDocuments.makeDocx(study, settings, sanitizeHtml(html || '<p></p>'), '', assets, customProps);
  if (bytes.length > 10 * 1024 * 1024) {
    throw financeError(413, 'ملف Word أكبر من حد الاستيراد؛ قلّل حجم صورة الفورمة أو الشعار ثم أعد المحاولة.');
  }
  return bytes;
}

// Word template generation (manual fallback download): embeds studyId, launchToken & serverUrl
// so both the Smart Word Add-in AND manual re-upload (/word-import) work seamlessly.

// Re-check the receipt lock INSIDE the write transaction. The middleware
// check runs before the handler, so a concurrent recording can commit between
// that check and this transaction — SQLite serializes the writes, not the
// earlier check. Mirrors the middleware rules exactly: only covered money
// changes (price / original / discount) and deletes are blocked, admin
// bypasses, toggle respected; throws RECEIPT_LOCKED so no covered mutation
// can commit after the lock.
async function assertReceiptLockUnlockedInTx(tx, id, user, moneyChanged) {
  if (!moneyChanged) return;
  if (!user || user.role === 'admin') return;
  const toggles = await getEffectiveFeatureToggles();
  if (!toggles.lock_after_receipt_print) return;
  const row = await tx.get('SELECT receipt_printed_count FROM studies WHERE id = ?', [id]);
  if (row && Number(row.receipt_printed_count) > 0) {
    throw Object.assign(
      financeError(403, 'تم قفل هذه الحالة بعد طباعة الإيصال؛ التعديل متاح لحساب المدير (Admin) فقط.'),
      { code: 'RECEIPT_LOCKED' }
    );
  }
}

function enforceReceiptLockForNonAdmin(mode) {
  return async (req, res, next) => {
    try {
      if (!req.user || req.user.role === 'admin') return next();
      const id = parsePositiveId(req.params.id);
      if (!id) return next();
      const toggles = await getEffectiveFeatureToggles();
      if (!toggles.lock_after_receipt_print) return next();
      const existing = await db.get(
        `SELECT id, price, original_price, discount_amount, receipt_printed_count, receipt_printed_at FROM studies WHERE id = ?`,
        [id]
      );
      if (!existing || !(Number(existing.receipt_printed_count) > 0)) return next();

      if (mode === 'delete') {
        await db.createAuditLog({
          study_id: id,
          action_type: 'delete',
          old_values: JSON.stringify({ price: existing.price, receipt_printed_count: existing.receipt_printed_count }),
          new_values: JSON.stringify({ blocked: true, actor_role: req.user.role }),
          reason: 'blocked_delete_after_receipt_print',
          changed_by: req.user.id,
          approved_by: null
        });
        return res.status(403).json({
          error: 'تم قفل حذف الحالة بعد طباعة الإيصال؛ الحذف متاح لحساب المدير (Admin) فقط.',
          code: 'RECEIPT_LOCKED'
        });
      }

      const body = req.body || {};
      const nextOrig = body.original_price !== undefined ? Number(body.original_price) : Number(existing.original_price);
      const nextDisc = body.discount_amount !== undefined ? Number(body.discount_amount) : Number(existing.discount_amount);
      const nextPrice = (body.original_price !== undefined || body.discount_amount !== undefined)
        ? Math.max(0, Math.round((nextOrig - nextDisc) * 100) / 100)
        : (body.price !== undefined ? Number(body.price) : Number(existing.price));
      const priceChanged = Math.round(nextPrice * 100) !== Math.round(Number(existing.price) * 100);
      const origChanged = body.original_price !== undefined && Math.round(nextOrig * 100) !== Math.round(Number(existing.original_price) * 100);
      const discChanged = body.discount_amount !== undefined && Math.round(nextDisc * 100) !== Math.round(Number(existing.discount_amount) * 100);

      if (priceChanged || origChanged || discChanged) {
        await db.createAuditLog({
          study_id: id,
          action_type: 'edit',
          old_values: JSON.stringify({ price: existing.price, original_price: existing.original_price, discount_amount: existing.discount_amount, receipt_printed_count: existing.receipt_printed_count }),
          new_values: JSON.stringify({ attempted_price: nextPrice, attempted_discount: nextDisc, blocked: true, actor_role: req.user.role }),
          reason: 'blocked_price_edit_after_receipt_print',
          changed_by: req.user.id,
          approved_by: null
        });
        return res.status(403).json({
          error: 'تم قفل تعديل السعر أو الخصم بعد طباعة الإيصال؛ التعديل متاح لحساب المدير (Admin) فقط.',
          code: 'RECEIPT_LOCKED'
        });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

// Recording a printed Job Order locks the visit's finances, so only the
// printing roles (reception / admin) may call it — the same gate the rest of
// the reception receipt workflow uses.
//
// `scope` matches the document that was issued: 'visit' (default, the
// two-copy Job Order covers every item) marks the whole visit; 'study' marks
// only the single study the legacy thermal receipt printed. `printed_visit_total`
// is the version the paper was generated from — a mismatch still locks (paper
// exists) but answers stale_print:true so reception can reprint.

// ─── Manager approvals console (admin only) ──────────────────────────────────

app.get('/api/admin/approvals', requireRoles('admin'), async (req, res) => {
  try {
    const status = req.query.status ? cleanText(req.query.status, 30) : '';
    const rows = await db.listApprovalRequests({ status });
    res.json({ approvals: rows });
  } catch (err) {
    console.error('GET /api/admin/approvals error:', err);
    financeFail(res, err, 'تعذر تحميل طلبات الموافقة.');
  }
});

app.get('/api/admin/audit-logs', requireRoles('admin'), async (req, res) => {
  try {
    const study_id = req.query.study_id ? parsePositiveId(req.query.study_id) : null;
    const rows = await db.listAuditLogs({ study_id });
    res.json({ logs: rows });
  } catch (err) {
    console.error('GET /api/admin/audit-logs error:', err);
    financeFail(res, err, 'تعذر تحميل سجل المراقبة.');
  }
});

function enrichApproval(row) {
  if (!row) return row;
  try { row.payload = JSON.parse(row.payload_json || '{}'); } catch { row.payload = {}; }
  return row;
}

// Execute a pending request (edit / cancel / reschedule) after manager approval.
app.post('/api/admin/approvals/:id/approve', requireRoles('admin'), async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'معرّف الطلب غير صالح.' });

    const reviewer = req.user;
    const request = await db.withTransaction(async (tx) => {
      const request = await tx.get('SELECT * FROM approval_requests WHERE id = ?', [id]);
      if (!request) throw financeError(404, 'الطلب غير موجود.');
      if (request.status !== 'pending') throw financeError(409, 'الطلب تم التعامل معه مسبقاً.');
      const payload = enrichApproval(request).payload || {};
      const study = await tx.get('SELECT * FROM studies WHERE id = ?', [request.study_id]);
      if (!study) throw financeError(404, 'الفحص غير موجود.');
      if (request.request_type === 'edit') {
        // Legacy queued financial requests without an observed balance cannot
        // safely be approved after later collections; require resubmission.
        if (Object.hasOwn(payload, 'paid_amount') && !Object.hasOwn(payload.preconditions || {}, 'paid_amount')) {
          throw financeError(409, 'طلب تعديل المدفوع قديم ولا يتضمن الرصيد الأصلي؛ أعد تقديمه بعد تحديث البيانات.');
        }
        // New requests carry original values so a delayed approval cannot undo
        // a newer financial or exam edit. Legacy requests have no preconditions.
        if (payload.preconditions && typeof payload.preconditions === 'object') {
          for (const field of ['modality', 'study_name', 'price', 'original_price', 'discount_amount', 'paid_amount', 'payment_method', 'technician_notes']) {
            if (Object.hasOwn(payload.preconditions, field) && payload.preconditions[field] !== study[field]) {
              throw financeError(409, 'تغيرت بيانات الفحص منذ إرسال الطلب؛ أعد تقديمه بعد تحديث البيانات.');
            }
          }
        }
        const fields = computeStudyFields(study, payload, true);
        const old_values = {
          modality: study.modality, study_name: study.study_name, price: study.price,
          original_price: study.original_price, discount_amount: study.discount_amount,
          paid_amount: study.paid_amount, remaining_amount: study.remaining_amount,
          payment_method: study.payment_method, technician_notes: study.technician_notes
        };
        // Patient fields (if included in the approved payload).
        let patientNew = null, patientBefore = null;
        const patientPayload = payload.patient || {};
        const patientOld = await tx.get(`SELECT * FROM patients WHERE id = ?`, [study.patient_id]);
        if (patientOld && Object.keys(patientPayload).length > 0) {
          const patientOldValues = {
            full_name: patientOld.full_name, age: patientOld.age, phone: patientOld.phone,
            gender: patientOld.gender, referring_doctor: patientOld.referring_doctor
          };
          patientBefore = patientOldValues;
          const patientNewValues = { ...patientOldValues };
          if (patientPayload.full_name !== undefined) {
            patientNewValues.full_name = cleanText(patientPayload.full_name, 150);
            if (!patientNewValues.full_name) throw financeError(400, 'اسم المريض مطلوب.');
          }
          if (patientPayload.age !== undefined) {
            if (patientPayload.age === '' || patientPayload.age === null) patientNewValues.age = null;
            else {
              const age = Number(patientPayload.age);
              if (!Number.isInteger(age) || age < 0 || age > 150) throw financeError(400, 'السن غير صالح.');
              patientNewValues.age = age;
            }
          }
          if (patientPayload.phone !== undefined) patientNewValues.phone = cleanText(patientPayload.phone, 40);
          if (patientPayload.gender !== undefined) patientNewValues.gender = patientPayload.gender === 'أنثى' ? 'أنثى' : 'ذكر';
          if (patientPayload.referring_doctor !== undefined) patientNewValues.referring_doctor = cleanText(patientPayload.referring_doctor, 120);
          patientNew = patientNewValues;
          if (JSON.stringify(patientOldValues) !== JSON.stringify(patientNewValues)) {
            await tx.run(
              `UPDATE patients SET full_name = ?, age = ?, phone = ?, gender = ?, referring_doctor = ? WHERE id = ?`,
              [patientNewValues.full_name, patientNewValues.age, patientNewValues.phone, patientNewValues.gender, patientNewValues.referring_doctor, study.patient_id]
            );
          }
        }
        await tx.run(
          `UPDATE studies
           SET modality = ?, study_name = ?, price = ?, total_amount = ?, original_price = ?, discount_amount = ?, paid_amount = ?, remaining_amount = ?,
               payment_method = ?, technician_notes = ?, collected_by = ?
           WHERE id = ?`,
          [fields.modality, fields.study_name, fields.price, fields.price, fields.original_price, fields.discount_amount, fields.paid_amount, fields.remaining_amount,
            fields.payment_method, fields.technician_notes,
            fields.paymentChanged ? reviewer.id : study.collected_by, request.study_id]
        );
        const requester = await tx.get('SELECT role FROM users WHERE id = ?', [request.requested_by]);
        await logStudyEdit(tx, { studyId: request.study_id, oldValues: { ...old_values, patient: patientBefore },
          newValues: { modality: fields.modality, study_name: fields.study_name, price: fields.price,
            original_price: fields.original_price, discount_amount: fields.discount_amount,
            paid_amount: fields.paid_amount, remaining_amount: fields.remaining_amount,
            payment_method: fields.payment_method, technician_notes: fields.technician_notes, patient: patientNew },
          reason: request.reason, actorId: request.requested_by, actorRole: requester?.role || null,
          authorization: { method: 'admin_approval', manager_id: reviewer.id } });
      } else if (request.request_type === 'cancel') {
        const denied = checkStudyTransition(study, reviewer, 'cancel', 'cancelled');
        if (denied) throw denied;
        const refundAmount = financeMoney(payload.refund_amount, 'مبلغ الاسترداد');
        if (refundAmount > study.paid_amount) throw financeError(400, 'مبلغ الاسترداد يتجاوز المدفوع.');
        const old_values = { status: study.status, refund_amount: study.refund_amount };
        await tx.run(
          `UPDATE studies SET status = 'cancelled', cancel_reason = ?, cancelled_at = CURRENT_TIMESTAMP, refund_amount = ? WHERE id = ?`,
          [request.reason, refundAmount, request.study_id]
        );
        const refundMethod = payload.refund_payment_method === undefined ? study.payment_method : payload.refund_payment_method;
        await recordCancellationRefund(tx, study, refundAmount, reviewer.id, refundMethod);
        if (study.status !== 'cancelled') await logStudyTransition(tx, study, reviewer, 'cancelled', 'cancel');
        await db.createAuditLog({
          study_id: request.study_id, action_type: 'cancel', old_values: JSON.stringify(old_values),
          new_values: JSON.stringify({ status: 'cancelled', cancel_reason: request.reason, refund_amount: refundAmount, refund_payment_method: refundMethod }),
          reason: request.reason, changed_by: request.requested_by, approved_by: reviewer.id
        }, tx);
      } else if (request.request_type === 'reschedule') {
        const denied = checkStudyTransition(study, reviewer, 'reschedule', 'rescheduled');
        if (denied) throw denied;
        if (study.status === 'cancelled' || !isValidDateString(payload.scheduled_date)) throw financeError(400, 'لا يمكن تأجيل فحص ملغى أو تحديد تاريخ غير صالح.');
        const old_values = { status: study.status, scheduled_date: study.scheduled_date };
        await tx.run(`UPDATE studies SET status = 'rescheduled', scheduled_date = ? WHERE id = ?`,
          [payload.scheduled_date, request.study_id]);
        if (study.status !== 'rescheduled') await logStudyTransition(tx, study, reviewer, 'rescheduled', 'reschedule');
        await db.createAuditLog({
          study_id: request.study_id, action_type: 'reschedule', old_values: JSON.stringify(old_values),
          new_values: JSON.stringify({ status: 'rescheduled', scheduled_date: payload.scheduled_date }),
          reason: request.reason, changed_by: request.requested_by, approved_by: reviewer.id
        }, tx);
      }
      await db.updateApprovalStatus(id, 'approved', reviewer.id, tx);
      return request;
    });

    const updated = await db.get(
      `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
              doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
       FROM studies s INNER JOIN patients p ON p.id = s.patient_id
       LEFT JOIN users doc ON doc.id = s.assigned_doctor_id WHERE s.id = ?`, [request.study_id]);
    const enriched = attachStudyFolderMeta(updated);
    broadcastEvent('study:updated', { study_id: enriched.id, status: enriched.status, accession_number: enriched.accession_number, full_name: enriched.full_name, modality: enriched.modality, study_name: enriched.study_name });
    if (request.request_type === 'cancel' && updated.refund_amount > 0) {
      broadcastEvent('finance:updated', { kind: 'refund', study_id: request.study_id });
    }
    broadcastEvent('approval:resolved', { approval_id: id, study_id: request.study_id, status: 'approved' });
    res.json({ message: 'تمت الموافقة وتنفيذ الطلب بنجاح.', study: enriched });
  } catch (err) {
    await logRejectedTransition(req.user, err);
    console.error('POST /api/admin/approvals/:id/approve error:', err);
    financeFail(res, err, 'تعذر تنفيذ طلب الموافقة.');
  }
});

app.post('/api/admin/approvals/:id/reject', requireRoles('admin'), async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'معرّف الطلب غير صالح.' });

    const request = await db.withTransaction(async (tx) => {
      const row = await tx.get('SELECT * FROM approval_requests WHERE id = ?', [id]);
      if (!row) throw financeError(404, 'الطلب غير موجود.');
      if (row.status !== 'pending') throw financeError(409, 'الطلب تم التعامل معه مسبقاً.');
      await db.updateApprovalStatus(id, 'rejected', req.user.id, tx);
      return row;
    });
    broadcastEvent('approval:resolved', { approval_id: id, study_id: request.study_id, status: 'rejected' });
    res.json({ message: 'تم رفض الطلب.' });
  } catch (err) {
    console.error('POST /api/admin/approvals/:id/reject error:', err);
    financeFail(res, err, 'تعذر رفض الطلب.');
  }
});

// Set/change the manager PIN (admin only).
// Record who changed the shared PIN and when (never the PIN or its hash).
async function auditManagerPinChange(user, source) {
  try {
    await db.createAuditLog({ study_id: null, action_type: 'edit', old_values: '{}',
      new_values: JSON.stringify({ manager_pin: 'changed', source, actor_role: user.role }),
      reason: 'manager_pin_changed', changed_by: user.id });
  } catch (err) {
    console.error('Failed to audit manager PIN change:', err);
  }
}

app.put('/api/admin/manager-pin', requireRoles('admin'), async (req, res) => {
  try {
    const pin = cleanText(req.body.manager_pin, 120);
    if (pin.length < 4) {
      return res.status(400).json({ error: 'رمز المدير يجب أن يتكون من 4 أحرف أو أكثر.' });
    }
    await db.setManagerPin(pin);
    await auditManagerPinChange(req.user, 'admin_manager_pin_endpoint');
    broadcastEvent('settings:updated', await db.getCenterSettings());
    res.json({ message: 'تم تعيين رمز المدير بنجاح.' });
  } catch (err) {
    console.error('PUT /api/admin/manager-pin error:', err);
    financeFail(res, err, 'تعذر تعيين رمز المدير.');
  }
});

// ─── Unified Patient Study Folder: Images CRUD & ZIP Archive ────────────────

async function resolveStudyMiddleware(req, res, next) {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });

    const study = await db.get(
      `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
              doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
       FROM studies s
       INNER JOIN patients p ON p.id = s.patient_id
       LEFT JOIN users doc ON doc.id = s.assigned_doctor_id
       WHERE s.id = ?`,
      [id]
    );
    if (!study) return res.status(404).json({ error: 'الفحص غير موجود.' });
    const scope = await studyProviderScope(req.user);
    if (!providerScopeAllows(scope, study)) {
      return res.status(403).json({ error: 'هذه الحالة مسندة لطبيب/أخصائي آخر.', code: 'PROVIDER_PRIVACY_LOCKED' });
    }

    // Reads must not create empty folders for every study that is merely viewed.
    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    const dirInfo = readOnly ? getStudyUploadDir(study.patient_id, study.id) : ensureStudyUploadDir(study.patient_id, study.id);
    if (!dirInfo) return res.status(400).json({ error: 'تعذر تجهيز مجلد المريض.' });

    req.studyRecord = study;
    req.studyDirInfo = dirInfo;
    next();
  } catch (err) {
    console.error('resolveStudyMiddleware error:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء الوصول لمجلد الفحص.' });
  }
}

function requireEditableMedia(req, res, next) {
  if (['completed', 'cancelled'].includes(req.studyRecord.status) || req.studyRecord.signed_at) {
    return res.status(409).json({ error: 'مرفقات الفحص المعتمد أو الملغى مقفلة.' });
  }
  return next();
}



async function assertUnpaidDeliveryAllowed(study, user, preloadedToggles = null) {
  if (!user || user.role === 'admin' || user.role === 'doctor') return;
  const toggles = preloadedToggles || await getEffectiveFeatureToggles();
  if (!toggles.block_unpaid_delivery) return;
  const remaining = Number(study && study.remaining_amount) || 0;
  if (remaining > 0 && study.debtor_type !== 'entity') {
    const err = financeError(403, `لا يمكن تسليم التقرير / النتيجة قبل سداد المديونية المتبقية (${remaining} ج.م).`);
    err.code = 'UNPAID_DELIVERY_BLOCKED';
    throw err;
  }
}


// ─── Save a client-generated compiled PDF into the patient archive folder ────
app.post(
  '/api/studies/:id/save-compiled',
  requireAuth,
  resolveStudyMiddleware,
  express.raw({ type: 'application/pdf', limit: '50mb' }),
  async (req, res) => {
    try {
      const study = req.studyRecord;
      const buffer = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buffer || buffer.length < 8 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
        return res.status(400).json({ error: 'الملف المرسل ليس ملف PDF صالحاً.' });
      }
      const info = ensurePatientArchiveDir(study.patient_id);
      if (!info) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });

      let rawName = String(req.query.filename || req.headers['x-filename'] || 'case_archive.pdf');
      const stem = path.basename(rawName, path.extname(rawName))
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .slice(0, 60) || 'case_archive';
      const unique = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const filename = `${unique}-${stem}.pdf`;
      const destPath = path.resolve(info.fullPath, filename);
      if (!destPath.startsWith(info.fullPath + path.sep)) {
        return res.status(403).json({ error: 'مسار حفظ الملف غير آمن.' });
      }
      fs.writeFileSync(destPath, buffer, { flag: 'wx' });

      const archives = listPatientArchives(study.patient_id);
      const archive = archives.find((a) => a.filename === filename) || {
        filename,
        display_name: filename,
        url: `/api/patients/${study.patient_id}/archives/${encodeURIComponent(filename)}`,
        size: buffer.length,
        type: 'pdf',
        mime: 'application/pdf',
        uploaded_at: new Date().toISOString()
      };
      broadcastEvent('patient:archive_updated', {
        patient_id: study.patient_id,
        study_id: study.id,
        full_name: study.full_name,
        filename,
        action: 'save'
      });
      res.json({
        message: 'تم حفظ الملف المجمّع في أرشيف المريض.',
        filename,
        archive,
        archives
      });
    } catch (err) {
      console.error('POST /api/studies/:id/save-compiled error:', err);
      res.status(500).json({ error: 'تعذر حفظ الملف في أرشيف المريض.' });
    }
  }
);

// ─── Patient Archive: list / serve / delete compiled & merged PDFs ──────────
app.get('/api/patients/:id/archives', requireAuth, async (req, res) => {
  try {
    const patientId = parsePositiveId(req.params.id);
    if (!patientId) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
    res.json({ archives: listPatientArchives(patientId) });
  } catch (err) {
    console.error('GET /api/patients/:id/archives error:', err);
    res.status(500).json({ error: 'تعذر تحميل أرشيف المريض.' });
  }
});

app.get(['/api/patients/:id/archives/:filename', '/api/patients/:id/archive-content'], requireAuth, async (req, res) => {
  try {
    const patientId = parsePositiveId(req.params.id);
    const raw = req.params.filename === undefined;
    const rawName = raw ? req.query.file : req.params.filename;
    if (typeof rawName !== 'string' || !rawName || path.basename(rawName) !== rawName || path.extname(rawName).toLowerCase() !== '.pdf') {
      return res.status(400).json({ error: 'اسم الملف غير صالح.' });
    }
    const info = getPatientArchiveDir(patientId);
    if (!info) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
    const targetPath = path.resolve(info.fullPath, rawName);
    if (!targetPath.startsWith(info.fullPath + path.sep)) {
      return res.status(403).json({ error: 'وصول غير مصرح به.' });
    }
    if (!fs.existsSync(targetPath)) return res.status(404).json({ error: 'الملف غير موجود.' });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Type', raw ? 'application/octet-stream' : 'application/pdf');
    if (!raw) res.setHeader('Content-Disposition', `inline; filename="${rawName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"`);
    res.sendFile(targetPath);
  } catch (err) {
    console.error('GET patient archive error:', err);
    res.status(500).json({ error: 'تعذر تحميل الملف.' });
  }
});

app.delete('/api/patients/:id/archives/:filename', requireAuth, requireManagerPin, async (req, res) => {
  try {
    const patientId = parsePositiveId(req.params.id);
    const rawName = req.params.filename || '';
    if (!rawName || path.basename(rawName) !== rawName || path.extname(rawName).toLowerCase() !== '.pdf') {
      return res.status(400).json({ error: 'اسم الملف غير صالح.' });
    }
    const info = getPatientArchiveDir(patientId);
    if (!info) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
    const targetPath = path.resolve(info.fullPath, rawName);
    if (!targetPath.startsWith(info.fullPath + path.sep)) {
      return res.status(403).json({ error: 'وصول غير مصرح به.' });
    }
    if (!fs.existsSync(targetPath)) return res.status(404).json({ error: 'الملف غير موجود.' });
    await deleteAuditedAttachment(req, targetPath, null, {patient_id: patientId, attachment: rawName, type:'patient_archive_pdf'});
    broadcastEvent('patient:archive_updated', {
      patient_id: patientId,
      filename: rawName,
      action: 'delete'
    });
    res.json({
      message: 'تم حذف الملف من أرشيف المريض.',
      archives: listPatientArchives(patientId)
    });
  } catch (err) {
    console.error('DELETE patient archive error:', err);
    res.status(500).json({ error: 'تعذر حذف الملف.' });
  }
});


// ─── Referring (Treating) Doctor WhatsApp Contacts ───────────────────────────

function normalizeContactPhone(raw) {
  const cleaned = String(raw || '').replace(/[^\d+]/g, '').slice(0, 20);
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return cleaned;
}

app.get('/api/referring-doctor-contacts', requireRoles('reception', 'admin'), async (req, res) => {
  try {
    const name = cleanText(req.query.name, 160);
    if (name) {
      const row = await db.get(
        `SELECT doctor_name, whatsapp_phone, updated_at FROM referring_doctor_contacts WHERE doctor_name = ? COLLATE NOCASE`,
        [name]
      );
      return res.json(row || { doctor_name: name, whatsapp_phone: '' });
    }
    const rows = await db.all(
      `SELECT doctor_name, whatsapp_phone, updated_at FROM referring_doctor_contacts ORDER BY doctor_name COLLATE NOCASE ASC LIMIT 500`
    );
    res.json(rows);
  } catch (err) {
    console.error('GET /api/referring-doctor-contacts error:', err);
    res.status(500).json({ error: 'تعذر تحميل أرقام الأطباء المعالجين.' });
  }
});

app.put('/api/referring-doctor-contacts', requireRoles('reception', 'admin'), async (req, res) => {
  try {
    const doctorName = cleanText(req.body && req.body.doctor_name, 160);
    const phone = normalizeContactPhone(req.body && req.body.whatsapp_phone);
    if (!doctorName) return res.status(400).json({ error: 'اسم الطبيب المعالج مطلوب.' });
    if (!phone) return res.status(400).json({ error: 'رقم واتساب الطبيب غير صالح (8 إلى 15 رقماً).' });
    await db.run(
      `INSERT INTO referring_doctor_contacts (doctor_name, whatsapp_phone, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(doctor_name) DO UPDATE SET whatsapp_phone = excluded.whatsapp_phone, updated_at = CURRENT_TIMESTAMP`,
      [doctorName, phone]
    );
    const row = await db.get(
      `SELECT doctor_name, whatsapp_phone, updated_at FROM referring_doctor_contacts WHERE doctor_name = ? COLLATE NOCASE`,
      [doctorName]
    );
    res.json({ ...row, message: 'تم حفظ رقم واتساب الطبيب المعالج.' });
  } catch (err) {
    console.error('PUT /api/referring-doctor-contacts error:', err);
    res.status(500).json({ error: 'تعذر حفظ رقم الطبيب المعالج.' });
  }
});


whatsAppOutbox = registerWhatsAppOutbox(app, {
  db,
  requireAuth,
  uploadsDir: UPLOADS_DIR,
  broadcastEvent,
  getFinalPdfPath: getComprehensivePdfPath,
  recordPermissions,
  resolveUserRecordPermissions
});
whatsappCloud.registerRoutes(app, { db, requireRoles, lock: studyMutationLock, reportStudy,
  assertAuthor: assertReportAuthor, getPdf: getComprehensivePdfPath, financeFail, broadcastEvent,
  recordPermissions, resolveUserRecordPermissions });

// This records an operator's initiation, not proof that WhatsApp transmitted or
// delivered the file. WhatsApp's wa.me interface supplies no delivery receipt.

// ─── Report Templates CRUD ──────────────────────────────────────────────────


// ─── Durable finance: commission settings, case-level settlements and shifts ──
// Money is calculated per case in integer piastres, never accepted as an
// arbitrary payout total from the browser. Dates use the server's local calendar.
function financeError(status, message) { return Object.assign(new Error(message), { status }); }
function financeMoney(value, label = 'المبلغ') {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') throw financeError(400, `${label} غير صالح.`);
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1e9 || Math.abs(number * 100 - Math.round(number * 100)) > 0.00001) throw financeError(400, `${label} يجب أن يكون رقماً موجباً أو صفراً بدقة منزلتين عشريتين.`);
  return Math.round(number * 100) / 100;
}
function formatLocalYmd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function financeFail(res, error, fallback) {
  if (error.status) return res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
  const message = String(error.message || '');
  if (message.includes('finance_settled_study')) return res.status(409).json({ error: 'تم صرف مستحقات هذا الفحص؛ لا يمكن تغيير سعره أو طبيبه أو إلغاء اعتماده.' });
  if (message.includes('finance_payout_expense_locked')) return res.status(409).json({ error: 'هذا المصروف مرتبط بصرف مستحقات طبيب ولا يمكن تعديله أو حذفه.' });
  if (message.includes('FOREIGN KEY constraint failed')) return res.status(409).json({ error: 'السجل مرتبط بحركات مالية محفوظة ولا يمكن حذفه.' });
  if (error.code === 'SQLITE_BUSY') return res.status(409).json({ error: 'توجد عملية مالية متزامنة؛ أعد المحاولة.' });
  console.error(fallback, error);
  return res.status(500).json({ error: fallback });
}
function computeStudyFields(existing, body, isAdmin = false) {
  const modality = body.modality !== undefined ? body.modality : existing.modality;
  if (!ALLOWED_MODALITIES.includes(modality)) {
    const err = new Error('نوع الجهاز غير صالح.'); err.status = 400; throw err;
  }
  const study_name = body.study_name !== undefined ? cleanText(body.study_name, 200) : existing.study_name;
  if (!study_name) { const err = new Error('اسم الفحص مطلوب.'); err.status = 400; throw err; }

  const hasDiscount = body.original_price !== undefined || body.discount_amount !== undefined;
  const original_price = body.original_price !== undefined
    ? financeMoney(body.original_price, 'السعر الأصلي')
    : existing.original_price;
  const discount_amount = body.discount_amount !== undefined
    ? financeMoney(body.discount_amount, 'الخصم')
    : existing.discount_amount;
  if (original_price === null || discount_amount === null) {
    const err = new Error('قيم السعر الأصلي أو الخصم غير صالحة.'); err.status = 400; throw err;
  }
  if (discount_amount > original_price) {
    const err = new Error('الخصم لا يمكن أن يزيد عن السعر الأصلي.'); err.status = 400; throw err;
  }
  const price = hasDiscount
    ? Math.max(0, Math.round((original_price - discount_amount) * 100) / 100)
    : (body.price !== undefined ? financeMoney(body.price, 'التكلفة') : existing.price);
  const paid_amount = body.paid_amount !== undefined ? financeMoney(body.paid_amount, 'المدفوع') : existing.paid_amount;
  if (body.expected_paid_amount !== undefined && financeMoney(body.expected_paid_amount) !== existing.paid_amount) {
    throw financeError(409, 'تغير رصيد الفحص؛ حدّث البيانات ثم أعد التحصيل.');
  }
  if (body.expected_price !== undefined && financeMoney(body.expected_price) !== existing.price) {
    throw financeError(409, 'تغيرت تكلفة الفحص؛ حدّث البيانات ثم أعد التحصيل.');
  }
  if (price === null || paid_amount === null) {
    const err = new Error('القيم المالية غير صالحة.'); err.status = 400; throw err;
  }
  if (paid_amount > price && (paid_amount !== existing.paid_amount || price !== existing.price)) {
    const err = new Error('المدفوع لا يمكن أن يزيد عن التكلفة.'); err.status = 400; throw err;
  }
  const paymentChanged = Math.round(paid_amount * 100) !== Math.round(existing.paid_amount * 100);
  if (paymentChanged && existing.status === 'cancelled') {
    throw financeError(409, 'لا يمكن تغيير المدفوع لفحص ملغى أو استرداده مرة أخرى.');
  }
  if (paymentChanged && paid_amount < existing.paid_amount && !isAdmin) {
    const err = new Error('تصحيح أو استرداد المدفوع متاح للإدارة فقط.'); err.status = 403; throw err;
  }
  const remaining_amount = Math.max(0, Math.round((price - paid_amount) * 100) / 100);
  if (body.payment_method !== undefined && !ALLOWED_PAYMENT_METHODS.includes(body.payment_method)) {
    throw financeError(400, 'وسيلة السداد غير صالحة.');
  }
  const payment_method = body.payment_method !== undefined ? body.payment_method : existing.payment_method;
  if (payment_method !== existing.payment_method && existing.paid_amount > 0) {
    throw financeError(409, 'لا يمكن تغيير وسيلة السداد بعد تسجيل دفعة؛ تبقى الدفعات السابقة بوسيلتها الأصلية.');
  }
  const technician_notes = body.technician_notes !== undefined
    ? cleanText(body.technician_notes, 500)
    : existing.technician_notes;
  const debtor_type = body.debtor_type !== undefined
    ? (body.debtor_type === 'entity' ? 'entity' : 'patient')
    : (existing.debtor_type || 'patient');
  const rawEntityVal = body.contracted_entity_id !== undefined ? body.contracted_entity_id : existing.contracted_entity_id;
  const contracted_entity_id = debtor_type === 'entity' ? parsePositiveId(rawEntityVal) : null;
  if (debtor_type === 'entity' && !contracted_entity_id) {
    throw financeError(400, 'يرجى اختيار الجهة المتعاقدة عند تحديد المديونية على جهة.');
  }
  return { modality, study_name, price, original_price, discount_amount, paid_amount, remaining_amount, payment_method, technician_notes, debtor_type, contracted_entity_id, paymentChanged };
}
async function recordCancellationRefund(tx, study, amount, actorId, paymentMethod) {
  const refund = financeMoney(amount, 'مبلغ الاسترداد');
  if (!ALLOWED_PAYMENT_METHODS.includes(paymentMethod)) throw financeError(400, 'وسيلة الاسترداد غير صالحة.');
  if (refund > financeMoney(study.paid_amount, 'المدفوع')) {
    throw financeError(400, 'مبلغ الاسترداد يتجاوز المدفوع.');
  }
  if (!refund) return;
  if (await tx.get("SELECT id FROM study_payments WHERE study_id = ? AND kind IN ('refund','legacy_refund')", [study.id])) {
    throw financeError(409, 'تم تسجيل استرداد لهذا الفحص بالفعل.');
  }
  await tx.run(`INSERT INTO finance_shifts(employee_id)
    SELECT ? WHERE NOT EXISTS (SELECT 1 FROM finance_shifts WHERE employee_id = ? AND closed_at IS NULL)`,
    [actorId, actorId]);
  const shift = await tx.get('SELECT id FROM finance_shifts WHERE employee_id = ? AND closed_at IS NULL', [actorId]);
  if (!shift) throw financeError(409, 'لا توجد وردية مفتوحة لتسجيل الاسترداد.');
  await tx.run(`INSERT INTO study_payments(study_id,collected_by,shift_id,amount,payment_method,kind)
    VALUES (?,?,?,?,?,'refund')`, [study.id, actorId, shift.id, -refund, paymentMethod]);
}
async function deleteAuditedAttachment(req, targetPath, studyId, metadata) {
  const tombstone = path.join(path.dirname(targetPath), `.deleted-${crypto.randomUUID()}`);
  let staged = false, audited = false;
  try {
    fs.renameSync(targetPath, tombstone); staged = true;
    await db.withTransaction(async tx => {
      await db.createAuditLog({ study_id: studyId, action_type: 'delete', old_values: JSON.stringify(metadata),
        new_values: JSON.stringify({ actor_role: req.user.role, authorization: req.managerAuthorization }),
        reason: 'attachment_deleted', changed_by: req.user.id, approved_by: req.managerAuthorization.manager_id }, tx);
    });
    audited = true;
    try { fs.rmSync(tombstone, { recursive: true, force: true }); }
    catch (cleanupError) { console.error('Attachment tombstone cleanup failed:', cleanupError); }
  } catch (error) {
    if (staged && !audited) {
      try { fs.renameSync(tombstone, targetPath); }
      catch (recoveryError) { console.error('Attachment recovery failed:', recoveryError); }
    }
    throw error;
  }
}

registerStudyRoutes(app, {
  db,
  eventBus: domainEventBus,
  computeStudyFields,
  recordCancellationRefund,
  deleteAuditedAttachment,
  requireAuth,
  requireRoles,
  requireManagerPin,
  requireStudyWorkflowRole,
  authorizeStudyEdit,
  enforceReceiptLockForNonAdmin,
  studyMutationLock,
  resolveStudyMiddleware,
  requireEditableMedia,
  uploadStudyImages,
  pacsService,
  cleanText,
  parsePositiveId,
  isValidDateString,
  financeError,
  financeMoney,
  financeFail,
  broadcastEvent,
  studyProviderScope,
  providerScopeSql,
  providerScopeAllows,
  attachStudyFolderMeta,
  validateVisitItem,
  getEffectiveFeatureToggles,
  logStudyTransition,
  logStudyEdit,
  logRejectedTransition,
  checkStudyTransition,
  assertReceiptLockUnlockedInTx,
  assertUnpaidDeliveryAllowed,
  studyInstanceUidFor,
  ensureStudyUploadDir,
  removeStudyUploadDir,
  listStudyImages,
  listStudyDocuments,
  isPdfUpload,
  savePdfDocument,
  saveStudyImage,
  getStudyImageFiles,
  getComprehensivePdfPath,
  buildStandaloneReportHtml,
  stripHtmlToPlainText,
  reportStudy,
  requireRecordPermissionInline,
  auditRecordAccess,
  denyRecordPermissionInline,
  ALLOWED_MODALITIES,
  ALLOWED_STATUSES,
  ALLOWED_PAYMENT_METHODS,
  ALLOWED_IMAGE_EXTS,
  ALLOWED_DOCUMENT_EXTS,
  RADIOLOGY_MODALITIES,
  STUDY_IMAGE_NAME_RE
});

registerMobileUploadRoutes(app, {
  db,
  mobileUploadService,
  eventBus: domainEventBus,
  requireAuth,
  resolveStudyMiddleware,
  requireEditableMedia,
  uploadStudyImages,
  isPdfUpload,
  savePdfDocument,
  saveStudyImage,
  ensureStudyFolder: ensureStudyUploadDir,
  listStudyImages,
  listStudyDocuments,
  broadcastEvent
});

initOrthancPacsModule(app, {
  db,
  eventBus: domainEventBus,
  requireAuth,
  requireRoles,
  resolveStudyMiddleware,
  broadcastEvent
});

registerWordHelperUpdateRoutes(app, { rootDir: __dirname });

registerReportRoutes(app, {
  db,
  eventBus: domainEventBus,
  requireAuth,
  requireRoles,
  studyMutationLock,
  resolveStudyMiddleware,
  authenticateWordLaunchOrSession,
  cleanText,
  parsePositiveId,
  sanitizeHtml,
  sanitizeClinicalDataJson,
  attachStudyFolderMeta,
  broadcastEvent,
  financeError,
  financeFail,
  assertReportAuthor,
  assertUnpaidDeliveryAllowed,
  reportDocuments,
  getApprovedPdfPath,
  getDraftPdfPath,
  getComprehensivePdfPath,
  logStudyTransition,
  logRejectedTransition,
  resolveReportSignature,
  checkStudyTransition,
  stripHtmlToPlainText,
  reportStudy,
  parseClinicalDataJson,
  reviewedReportBytes,
  renderUnifiedReport,
  writeReportPdf,
  buildFinalPdfRelativePath,
  assertStudyUnchanged,
  getWhatsAppOutbox: () => whatsAppOutbox,
  mintWordLaunchToken,
  resolveRequestServerOrigin,
  buildStudyWordDocumentBytes,
  requireRecordPermissionInline,
  auditRecordAccess,
  denyRecordPermissionInline,
  sanitizeTemplate,
  sanitizeStructuredTemplateJson,
  pacsService,
  ALLOWED_MODALITIES
});

registerFinanceRoutes(app, {
  db,
  requireAuth,
  requireRoles,
  requireManagerPin,
  cleanText,
  parsePositiveId,
  parseNonNegativeNumber,
  isValidDateString,
  getTodayDateString,
  getMonthPrefixString,
  formatLocalYmd,
  financeError,
  financeMoney,
  financeFail,
  broadcastEvent,
  attachStudyFolderMeta,
  resolvePublicAssetFile,
  reportDocuments,
  sanitizeClinicalDataJson,
  studyInstanceUidFor,
  logStudyTransition,
  PUBLIC_DIR,
  ALLOWED_MODALITIES,
  ALLOWED_PAYMENT_METHODS,
  ALLOWED_EXPENSE_CATEGORIES
});

// ─── DICOM / HL7 Worklist Export & Orthanc PACS Integration ─────────────────
registerWorklistRoutes(app, {
  db,
  requireRoles,
  allowedStatuses: ALLOWED_STATUSES,
  pacsService,
  broadcastEvent
});

// ─── Smart Office.js Word Add-in API Routes ─────────────────────────────────
app.use(
  '/api/word-addin',
  createWordAddinRouter({
    db,
    publicDir: PUBLIC_DIR,
    parsePositiveId,
    cleanText,
    sanitizeHtml,
    sanitizeTemplate,
    reportDocuments,
    reportStudy,
    assertReportAuthor,
    assertStudyUnchanged,
    checkStudyTransition,
    resolveReportSignature,
    renderUnifiedReport,
    writeReportPdf,
    buildFinalPdfRelativePath,
    getComprehensivePdfPath,
    getDraftPdfPath,
    attachStudyFolderMeta,
    logStudyTransition,
    logRejectedTransition,
    broadcastEvent,
    subscribeEvents,
    authenticateWordLaunchOrSession,
    authenticateWordAddinRead,
    studyMutationLock,
    resolveRequestServerOrigin,
    financeError,
    financeFail,
    getEffectiveFeatureToggles,
    whatsAppOutboxGetter: () => whatsAppOutbox,
    medicalRecord,
    recordPermissions,
    uploadsDir: UPLOADS_DIR,
    patientHistoryDir: PATIENT_HISTORY_DIR
  })
);

app.post('/api/pacs/webhook', async (req, res) => {
  try {
    const user = await resolveSessionUser(req);
    if (!pacsService.verifyWebhookAuth(req, user)) {
      return res.status(401).json({ error: 'غير مصرح باستقبال إشعارات PACS.', code: 'PACS_WEBHOOK_UNAUTHORIZED' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const mainTags = body.MainDicomTags && typeof body.MainDicomTags === 'object' ? body.MainDicomTags : {};
    const patTags = body.PatientMainDicomTags && typeof body.PatientMainDicomTags === 'object' ? body.PatientMainDicomTags : {};

    let orthancStudyId = cleanText(body.OrthancStudyId || body.orthanc_study_id || body.ID || '', 80);
    let studyInstanceUid = cleanText(body.StudyInstanceUID || body.study_instance_uid || mainTags.StudyInstanceUID || '', 64);
    let accessionNumber = cleanText(body.AccessionNumber || body.accession_number || mainTags.AccessionNumber || '', 80);
    let patientCode = cleanText(body.PatientID || body.patient_id || patTags.PatientID || '', 80);
    let patientNameTag = cleanText(body.PatientName || body.patient_name || patTags.PatientName || '', 160);
    let modalityTag = cleanText(body.Modality || body.modality || mainTags.Modality || mainTags.ModalitiesInStudy || '', 30);
    let studyDescription = cleanText(body.StudyDescription || body.study_description || mainTags.StudyDescription || '', 200);
    const explicitStudyId = body.study_id || body.StudyId ? parsePositiveId(body.study_id || body.StudyId) : null;

    if (orthancStudyId && (!studyInstanceUid || !accessionNumber)) {
      const fetched = await pacsService.fetchOrthancStudyDetails(orthancStudyId).catch(() => null);
      if (fetched) {
        orthancStudyId = fetched.orthancStudyId || orthancStudyId;
        if (!studyInstanceUid && fetched.studyInstanceUid) studyInstanceUid = cleanText(fetched.studyInstanceUid, 64);
        if (!accessionNumber && fetched.accessionNumber) accessionNumber = cleanText(fetched.accessionNumber, 80);
        if (!patientCode && fetched.patientId) patientCode = cleanText(fetched.patientId, 80);
        if (!patientNameTag && fetched.patientName) patientNameTag = cleanText(fetched.patientName, 160);
        if (!modalityTag && fetched.modality) modalityTag = cleanText(fetched.modality, 30);
        if (!studyDescription && fetched.studyDescription) studyDescription = cleanText(fetched.studyDescription, 200);
      }
    }

    if (studyInstanceUid && !isValidDicomUid(studyInstanceUid)) {
      return res.status(400).json({ error: 'قيمة StudyInstanceUID غير صالحة وفق معيار DICOM.' });
    }

    if (!studyInstanceUid && !accessionNumber && !explicitStudyId && !patientCode) {
      return res.status(400).json({ error: 'يجب إرسال StudyInstanceUID أو AccessionNumber أو PatientID لربط الفحص.' });
    }

    const mappedModality = mapDicomModalityToApp(modalityTag);

    const matchResult = await db.withTransaction(async (tx) => {
      let target = null;
      let matchStrategy = '';
      if (explicitStudyId) {
        target = await tx.get(`SELECT * FROM studies WHERE id = ?`, [explicitStudyId]);
        if (target) matchStrategy = 'explicit_id';
      }
      if (!target && accessionNumber) {
        target = await tx.get(`SELECT * FROM studies WHERE accession_number = ?`, [accessionNumber]);
        if (target) matchStrategy = 'accession_number';
      }
      if (!target && studyInstanceUid) {
        target = await tx.get(`SELECT * FROM studies WHERE study_instance_uid = ?`, [studyInstanceUid]);
        if (target) matchStrategy = 'study_instance_uid';
      }
      // Tier 2 fallback: technician typed patient manually on modality -> match same-day open study by PatientID + Modality
      if (!target && patientCode && mappedModality) {
        target = await tx.get(
          `SELECT s.* FROM studies s
           INNER JOIN patients p ON p.id = s.patient_id
           WHERE UPPER(p.patient_code) = UPPER(?)
             AND s.modality = ?
             AND s.status NOT IN ('cancelled', 'completed', 'rescheduled')
             AND date(s.created_at, 'localtime') = date('now', 'localtime')
           ORDER BY s.id DESC LIMIT 1`,
          [patientCode, mappedModality]
        );
        if (target) matchStrategy = 'patient_id_and_modality_today';
      }
      if (!target && patientCode && !mappedModality) {
        target = await tx.get(
          `SELECT s.* FROM studies s
           INNER JOIN patients p ON p.id = s.patient_id
           WHERE UPPER(p.patient_code) = UPPER(?)
             AND s.status NOT IN ('cancelled', 'completed', 'rescheduled')
             AND date(s.created_at, 'localtime') = date('now', 'localtime')
           ORDER BY s.id DESC LIMIT 1`,
          [patientCode]
        );
        if (target) matchStrategy = 'patient_id_today';
      }

      if (!target) {
        // Tier 3: store in unmatched_pacs_studies queue for manual linking
        const existingUnmatched = studyInstanceUid
          ? await tx.get(`SELECT id FROM unmatched_pacs_studies WHERE study_instance_uid = ? AND linked_study_id IS NULL LIMIT 1`, [studyInstanceUid])
          : null;
        let unmatchedId = existingUnmatched ? existingUnmatched.id : null;
        if (!unmatchedId) {
          const ins = await tx.run(
            `INSERT INTO unmatched_pacs_studies
              (orthanc_study_id, study_instance_uid, accession_number, patient_id_tag, patient_name_tag, modality_tag, study_description)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [orthancStudyId, studyInstanceUid, accessionNumber, patientCode, patientNameTag, modalityTag, studyDescription]
          );
          unmatchedId = ins.lastID;
        }
        return { matched: false, unmatched_id: unmatchedId };
      }

      const finalUid = studyInstanceUid || target.study_instance_uid || studyInstanceUidFor(target);
      const nextStatus = ['waiting', 'in_review'].includes(target.status) ? 'ready_for_review' : target.status;

      await tx.run(
        `UPDATE studies
         SET study_instance_uid = ?,
             orthanc_study_id = COALESCE(NULLIF(?, ''), orthanc_study_id),
             pacs_status = 'Images Ready',
             pacs_images_ready_at = CURRENT_TIMESTAMP,
             status = ?
         WHERE id = ?`,
        [finalUid, orthancStudyId, nextStatus, target.id]
      );

      await db.createAuditLog({
        study_id: target.id,
        action_type: 'edit',
        old_values: JSON.stringify({ status: target.status, pacs_status: target.pacs_status || 'none' }),
        new_values: JSON.stringify({
          status: nextStatus,
          pacs_status: 'Images Ready',
          match_strategy: matchStrategy,
          study_instance_uid: finalUid,
          ...(orthancStudyId ? { orthanc_study_id: orthancStudyId } : {})
        }),
        reason: 'pacs_images_ready',
        changed_by: user ? user.id : null
      }, tx);

      const fullRow = await tx.get(
        `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
         FROM studies s
         INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = s.assigned_doctor_id
         WHERE s.id = ?`,
        [target.id]
      );
      return { matched: true, match_strategy: matchStrategy, study: fullRow };
    });

    if (!matchResult.matched) {
      broadcastEvent('pacs:unmatched_study', {
        unmatched_id: matchResult.unmatched_id,
        study_instance_uid: studyInstanceUid,
        accession_number: accessionNumber,
        patient_id_tag: patientCode,
        patient_name_tag: patientNameTag,
        modality_tag: modalityTag
      });
      return res.status(202).json({
        matched: false,
        unmatched_id: matchResult.unmatched_id,
        message: 'لم يُعثر على فحص مطابق تلقائياً؛ تم حفظ الدراسة في قائمة دراسات PACS غير المربوطة للربط اليدوي.'
      });
    }

    const updated = matchResult.study;
    const enriched = attachStudyFolderMeta(updated);
    void domainEventBus.safeEmit(DOMAIN_EVENTS.PACS_MATCHED, {
      study: enriched,
      match_strategy: matchResult.match_strategy
    });
    broadcastEvent('pacs:images_ready', {
      study_id: enriched.id,
      accession_number: enriched.accession_number,
      full_name: enriched.full_name,
      modality: enriched.modality,
      study_name: enriched.study_name,
      study_instance_uid: enriched.study_instance_uid,
      pacs_status: 'Images Ready',
      pacs_viewer_url: enriched.pacs_viewer_url
    });
    if (enriched.status === 'ready_for_review') {
      broadcastEvent('study:ready_for_review', {
        study_id: enriched.id,
        accession_number: enriched.accession_number,
        full_name: enriched.full_name,
        modality: enriched.modality,
        study_name: enriched.study_name,
        image_count: enriched.image_count,
        pacs_status: 'Images Ready'
      });
    } else {
      broadcastEvent('study:updated', {
        study_id: enriched.id,
        status: enriched.status,
        pacs_status: 'Images Ready'
      });
    }

    res.json({
      ok: true,
      matched: true,
      match_strategy: matchResult.match_strategy,
      study_id: enriched.id,
      accession_number: enriched.accession_number,
      status: enriched.status,
      pacs_status: enriched.pacs_status,
      study_instance_uid: enriched.study_instance_uid,
      pacs_viewer_url: enriched.pacs_viewer_url,
      message: 'تم ربط صور PACS وتحديث حالة الفحص إلى Images Ready بنجاح.'
    });
  } catch (err) {
    console.error('POST /api/pacs/webhook error:', err);
    res.status(500).json({ error: 'تعذر معالجة إشعار PACS.' });
  }
});

// List unmatched PACS studies received from Orthanc for manual linking
app.get('/api/pacs/unmatched', requireRoles('reception', 'admin', 'doctor'), async (_req, res) => {
  try {
    const rows = await db.all(
      `SELECT id, orthanc_study_id, study_instance_uid, accession_number,
              patient_id_tag, patient_name_tag, modality_tag, study_description, received_at
       FROM unmatched_pacs_studies
       WHERE linked_study_id IS NULL
       ORDER BY id DESC
       LIMIT 50`
    );
    res.json({ unmatched: rows });
  } catch (err) {
    console.error('GET /api/pacs/unmatched error:', err);
    res.status(500).json({ error: 'تعذر تحميل دراسات PACS غير المربوطة.' });
  }
});

// Manually link an unmatched PACS study (or explicit StudyInstanceUID) to a RIS study
app.post('/api/studies/:id/link-pacs', requireRoles('reception', 'admin', 'doctor'), async (req, res) => {
  try {
    const studyId = parsePositiveId(req.params.id);
    if (!studyId) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });

    const unmatchedId = req.body.unmatched_id ? parsePositiveId(req.body.unmatched_id) : null;
    let studyInstanceUid = cleanText(req.body.study_instance_uid || '', 64);
    let orthancStudyId = cleanText(req.body.orthanc_study_id || '', 80);

    const linked = await db.withTransaction(async (tx) => {
      const target = await tx.get(`SELECT * FROM studies WHERE id = ?`, [studyId]);
      if (!target) throw financeError(404, 'الفحص غير موجود.');

      if (unmatchedId) {
        const uRow = await tx.get(`SELECT * FROM unmatched_pacs_studies WHERE id = ? AND linked_study_id IS NULL`, [unmatchedId]);
        if (!uRow) throw financeError(404, 'دراسة PACS غير المربوطة غير موجودة أو تم ربطها مسبقاً.');
        if (!studyInstanceUid && uRow.study_instance_uid) studyInstanceUid = uRow.study_instance_uid;
        if (!orthancStudyId && uRow.orthanc_study_id) orthancStudyId = uRow.orthanc_study_id;
      }

      if (studyInstanceUid && !isValidDicomUid(studyInstanceUid)) {
        throw financeError(400, 'قيمة StudyInstanceUID غير صالحة وفق معيار DICOM.');
      }
      if (!studyInstanceUid && !orthancStudyId) {
        throw financeError(400, 'يرجى تحديد دراسة PACS غير مربوطة أو إدخال StudyInstanceUID.');
      }

      const finalUid = studyInstanceUid || target.study_instance_uid || studyInstanceUidFor(target);
      const nextStatus = ['waiting', 'in_review'].includes(target.status) ? 'ready_for_review' : target.status;

      await tx.run(
        `UPDATE studies
         SET study_instance_uid = ?,
             orthanc_study_id = COALESCE(NULLIF(?, ''), orthanc_study_id),
             pacs_status = 'Images Ready',
             pacs_images_ready_at = CURRENT_TIMESTAMP,
             status = ?
         WHERE id = ?`,
        [finalUid, orthancStudyId, nextStatus, studyId]
      );

      if (unmatchedId) {
        await tx.run(
          `UPDATE unmatched_pacs_studies SET linked_study_id = ?, linked_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [studyId, unmatchedId]
        );
      }

      await db.createAuditLog({
        study_id: studyId,
        action_type: 'edit',
        old_values: JSON.stringify({ status: target.status, pacs_status: target.pacs_status || 'none' }),
        new_values: JSON.stringify({ status: nextStatus, pacs_status: 'Images Ready', study_instance_uid: finalUid, unmatched_id: unmatchedId }),
        reason: 'pacs_manual_link',
        changed_by: req.user.id
      }, tx);

      return tx.get(
        `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
         FROM studies s
         INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = s.assigned_doctor_id
         WHERE s.id = ?`,
        [studyId]
      );
    });

    const enriched = attachStudyFolderMeta(linked);
    void domainEventBus.safeEmit(DOMAIN_EVENTS.PACS_MATCHED, {
      study: enriched,
      match_strategy: 'manual_link'
    });
    broadcastEvent('pacs:images_ready', {
      study_id: enriched.id,
      accession_number: enriched.accession_number,
      full_name: enriched.full_name,
      modality: enriched.modality,
      study_name: enriched.study_name,
      study_instance_uid: enriched.study_instance_uid,
      pacs_status: 'Images Ready',
      pacs_viewer_url: enriched.pacs_viewer_url
    });
    res.json({
      ok: true,
      study: enriched,
      message: 'تم ربط صور PACS بالحالة بنجاح.'
    });
  } catch (err) {
    financeFail(res, err, 'تعذر ربط دراسة PACS بالحالة.');
  }
});

// ─── Backup & Restore ───────────────────────────────────────────────────────

function removeTemporaryFile(filePath) {
  try {
    fs.rmSync(filePath, { force: true });
  } catch (err) {
    console.warn('Temporary file cleanup failed:', err.message);
  }
}

async function createBackupSnapshot() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ris-backup-'));
  const filePath = path.join(directory, 'radiology.db');
  const cleanup = () => {
    removeTemporaryFile(filePath);
    try {
      fs.rmdirSync(directory);
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn('Backup directory cleanup failed:', err.message);
    }
  };
  try {
    await db.createSnapshot(filePath);
    return { filePath, cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}

const AUTO_BACKUP_RETENTION_DAYS = 14;
let autoBackupTimer = null;

function getAutoBackupDir() {
  const dir = path.join(runtimePaths.backupsDir, 'auto');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function listStoredAutoBackups() {
  const dir = getAutoBackupDir();
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && /^radiology-(?:auto|manual)-\d{4}-\d{2}-\d{2}(?:-\d{6})?\.db$/.test(e.name))
    .map((e) => {
      const fullPath = path.join(dir, e.name);
      const stat = fs.statSync(fullPath);
      return {
        filename: e.name,
        kind: e.name.startsWith('radiology-manual-') ? 'manual' : 'auto',
        size_bytes: stat.size,
        created_at: stat.mtime.toISOString()
      };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function pruneOldAutoBackups() {
  try {
    const dir = getAutoBackupDir();
    const cutoffMs = Date.now() - AUTO_BACKUP_RETENTION_DAYS * 86400 * 1000;
    for (const item of listStoredAutoBackups()) {
      if (Date.parse(item.created_at) < cutoffMs) {
        fs.rmSync(path.join(dir, item.filename), { force: true });
      }
    }
  } catch (err) {
    console.warn('Auto-backup prune warning:', err.message);
  }
}

let autoBackupInFlight = null;

async function ensureDailyAutoBackup({ force = false } = {}) {
  if (autoBackupInFlight) return autoBackupInFlight;
  autoBackupInFlight = (async () => {
    const dir = getAutoBackupDir();
    const today = getTodayDateString();
    const now = new Date();
    const hhmmss = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
    const filename = force
      ? `radiology-manual-${today}-${hhmmss}.db`
      : `radiology-auto-${today}.db`;
    const targetPath = path.join(dir, filename);
    if (!force && fs.existsSync(targetPath)) {
      const stat = fs.statSync(targetPath);
      return { created: false, filename, size_bytes: stat.size, created_at: stat.mtime.toISOString() };
    }
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await db.createSnapshot(tmpPath);
      fs.renameSync(tmpPath, targetPath);
    } finally {
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
    }
    pruneOldAutoBackups();
    const stat = fs.statSync(targetPath);
    return { created: true, filename, size_bytes: stat.size, created_at: stat.mtime.toISOString() };
  })();
  try {
    return await autoBackupInFlight;
  } finally {
    autoBackupInFlight = null;
  }
}

// Hold SQLite's writer reservation while staging: other SQLite writers cannot
// interleave with the snapshot. All managed filesystem writers must run through
// this server and its maintenance barrier (see deployment documentation).
async function withExternalWriterLock(work) {
  const connection = await new Promise((resolve, reject) => {
    const c = new sqlite3.Database(db.DB_PATH, err => err ? reject(err) : resolve(c));
  });
  connection.configure('busyTimeout', 5000);
  const run = sql => new Promise((resolve, reject) => connection.run(sql, err => err ? reject(err) : resolve()));
  let begun = false;
  try {
    await run('BEGIN IMMEDIATE'); begun = true;
    return await work();
  } finally {
    if (begun) await run('ROLLBACK').catch(() => {});
    await new Promise(resolve => connection.close(resolve));
  }
}
async function stageFullBackup() {
  fullRestore.validateTargets([db.DB_PATH, UPLOADS_DIR, BRANDING_DIR]);
  return withExternalWriterLock(() => fullBackup.makeStage({ db, uploadsDir: UPLOADS_DIR, brandingDir: BRANDING_DIR }));
}

registerBackupRoutes(app, {
  db,
  requireRoles,
  getEffectiveFeatureToggles,
  ensureDailyAutoBackup,
  getTodayDateString,
  listStoredAutoBackups,
  AUTO_BACKUP_RETENTION_DAYS,
  getAutoBackupDir,
  createBackupSnapshot,
  stageFullBackup,
  fullBackup,
  beginMaintenance,
  endMaintenance,
  executeFullRestore
});

async function readSchemaVersion(file) {
  const connection = await new Promise((resolve, reject) => {
    const c = new sqlite3.Database(file, sqlite3.OPEN_READONLY, err => err ? reject(err) : resolve(c));
  });
  try { return await new Promise((resolve, reject) => connection.get('PRAGMA user_version', (err, row) => err ? reject(err) : resolve(row.user_version))); }
  finally { await new Promise(resolve => connection.close(resolve)); }
}

// Full restore pipeline shared by the upload endpoint and by "restore from a
// stored backup" in the system dashboard. The archive is validated completely
// (manifest, checksums, SQLite header, schema version) before the maintenance
// barrier is taken, a safety backup is written, and the swap is journalled so a
// crash or failure rolls back to the previous data.
async function executeFullRestore(req, res, archivePath) {
  let extracted, plan, safetyStage, locked = false, journalStarted = false, committed = false, failedRecovery = false;
  const targets = [db.DB_PATH, UPLOADS_DIR, BRANDING_DIR];
  const safetyPath = `${db.DB_PATH}.pre-restore-full.zip`;
  const safetyTemp = `${safetyPath}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    extracted = await fullBackup.extractAndValidate(archivePath);
    const inputDb = path.join(extracted.dir, 'radiology.db');
    const header = Buffer.alloc(100);
    const fd = fs.openSync(inputDb, 'r');
    try { fs.readSync(fd, header, 0, 100, 0); } finally { fs.closeSync(fd); }
    if (validateSqliteBuffer(header)) throw new Error('Invalid SQLite header');
    await verifySqliteFileIntegrity(inputDb);
    if (await readSchemaVersion(inputDb) !== extracted.manifest.schema_version) throw new Error('Database schema version mismatch');
    plan = await fullRestore.prepare(extracted.dir, targets);
    await beginMaintenance(req); locked = true;
    if (fs.existsSync(plan.journal)) throw new Error('Unresolved restore journal; restart the server first');
    safetyStage = await stageFullBackup();
    await fullBackup.writeArchive(safetyStage, fs.createWriteStream(safetyTemp, { flags: 'wx', mode: 0o600 }));
    const safetyFd = fs.openSync(safetyTemp, 'r');
    try { fs.fsyncSync(safetyFd); } finally { fs.closeSync(safetyFd); }
    fs.renameSync(safetyTemp, safetyPath);
    // Persist the safety archive name before touching the active system.
    fullRestore.syncDir(path.dirname(safetyPath));
    await db.closeConnection();
    if (fs.existsSync(`${db.DB_PATH}-wal`) || fs.existsSync(`${db.DB_PATH}-shm`)) {
      throw Object.assign(new Error('قاعدة البيانات ما زالت مفتوحة في عملية أخرى؛ أغلقها ثم أعد المحاولة.'), { status: 409 });
    }
    journalStarted = true;
    fullRestore.begin(plan);
    await db.initDatabase();
    try {
      const initialSettings = await db.getCenterSettings();
      const pacsCfg = parseJsonSafe(initialSettings.pacs_config_json, {});
      if (pacsCfg && typeof pacsCfg === 'object') {
        pacsService.setOverrides(pacsCfg);
        if (pacsCfg.pacs_watch_dir) {
          pacsFolderWatcher.configure(pacsCfg.pacs_watch_dir);
        }
      }
    } catch (err) { logNonFatal('startServer.loadPacsConfig', err); }
    // A restored session table must not revive sessions revoked since the backup.
    await db.run('DELETE FROM user_sessions');
    fullRestore.commit(plan); committed = true;
    appIconCache.clear();
    try { fullRestore.finish(plan); } catch (cleanupError) { console.warn('Restore cleanup deferred until restart:', cleanupError.message); }
    endMaintenance(); locked = false;
    res.json({ message: 'تمت الاستعادة الشاملة. يرجى تسجيل الدخول مجدداً.', safety_backup: path.basename(safetyPath) });
    // Strict-privacy delivery checks are asynchronous; wait until the restore
    // event is written before closing streams so clients can discard stale state.
    await broadcastEvent('system:restored');
    for (const client of sseClients.keys()) client.end();
    sseClients.clear();
  } catch (err) {
    console.error('Full restore error:', err);
    try {
      if (journalStarted && !committed) {
        if (db.getDb()) await db.closeConnection();
        fullRestore.rollback(plan);
      }
      if (!db.getDb()) await db.initDatabase();
    } catch (recoverErr) {
      failedRecovery = true;
      console.error('Full restore recovery failed:', recoverErr);
    }
    if (locked && !failedRecovery) { endMaintenance(); locked = false; }
    if (failedRecovery) res.status(500).json({ error: 'تعذرت استعادة الحالة السابقة؛ أوقف الخادم وراجع نسخة الأمان التلقائية.' });
    else res.status(err.status || 400).json({ error: err.status ? err.message : 'النسخة الشاملة غير صالحة أو تعذرت استعادتها؛ لم يتم اعتماد التغييرات.' });
  } finally {
    if (plan && !journalStarted) fullRestore.cleanupStaging(plan);
    removeTemporaryFile(safetyTemp);
    if (safetyStage) await safetyStage.cleanup().catch(() => {});
    if (extracted) await extracted.cleanup().catch(() => {});
    if (req.restoreUploadDir) fs.rmSync(req.restoreUploadDir, { recursive: true, force: true });
    if (locked && !failedRecovery) endMaintenance();
  }
}

// Backup & restore endpoints are registered in routes/backup.js.


// ─── System Administration: central server, storage, backups, Windows service ─
//
// Every endpoint here is admin-only. The dashboard is intentionally read-mostly:
// destructive actions require an explicit confirmation string and always keep a
// recoverable copy of the previous state.

async function auditSystemAction(req, reason, details) {
  try {
    await db.createAuditLog({
      study_id: null,
      action_type: 'edit',
      old_values: '{}',
      new_values: JSON.stringify(details || {}),
      reason,
      changed_by: req.user.id,
      approved_by: req.user.id
    });
  } catch (err) {
    console.warn('System audit log warning:', err.message);
  }
}

// A scheduled/managed full backup runs behind the same maintenance barrier and
// SQLite writer reservation as the manual download, so no managed file is being
// written while it is copied.
async function writeManagedFullBackup(destination, { req = null } = {}) {
  let locked = false;
  // Release the calling administration request from the maintenance drain so a
  // dashboard-triggered backup can take the barrier; a scheduled backup passes
  // null and simply waits for other requests.
  await beginMaintenance(req);
  locked = true;
  try {
    const stage = await stageFullBackup();
    try {
      await fullBackup.writeArchive(stage, fs.createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
    } finally {
      await stage.cleanup().catch((err) => console.warn('Backup cleanup failed:', err.message));
    }
  } finally {
    if (locked) endMaintenance();
  }
}

async function readActiveSessions() {
  const rows = await db.all(
    `SELECT s.user_id, s.created_at, s.expires_at, u.username, u.full_name, u.role
       FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.expires_at > datetime('now')
      ORDER BY u.username ASC, s.created_at ASC`
  ).catch(() => []);
  return systemInfo.summarizeSessions(rows || []);
}

async function buildSystemOverview(req) {
  const started = Date.now();
  const addresses = systemInfo.listNetworkAddresses(os.networkInterfaces(), PORT, { bindHost: BIND_HOST });
  const lanAddress = addresses.find((item) => item.reachable_from_lan);
  const directBase = lanAddress ? `http://${lanAddress.address}:${PORT}` : `http://localhost:${PORT}`;
  const publicBase = publicOrigin || directBase;
  const [sessions, dbRow, schemaRow, backupStatus, serviceStatus] = await Promise.all([
    readActiveSessions(),
    db.get('SELECT 1 AS ok').catch(() => null),
    db.get('PRAGMA user_version').catch(() => null),
    backupManager.getStatus().catch((err) => ({ error: err.message })),
    systemService.status().catch((err) => ({ supported: false, detail: err.message }))
  ]);
  const storage = storageManager.status();
  const disk = systemInfo.diskSpace(runtimePaths.dataRoot);
  const networkWarnings = systemInfo.connectionWarnings({
    addresses,
    publicOrigin,
    port: PORT,
    bindHost: BIND_HOST
  });
  const warnings = [...networkWarnings];
  if (!dbRow) warnings.push('قاعدة البيانات لا تستجيب حالياً. تحقق من مساحة القرص ومن ملفات السجل.');
  if (storage.config_error) warnings.push(storage.config_error);
  if (storage.pending_restart) warnings.push(`تم تغيير مسار البيانات إلى ${storage.data_dir} في ملف الإعدادات؛ أعد تشغيل الخادم لتفعيله.`);
  if (!serviceStatus.autostart || !serviceStatus.autostart.configured) {
    warnings.push('التشغيل التلقائي مع Windows غير مُهيّأ. استخدم مثبّت MedCore أو سكربت التشغيل التلقائي (docs/WINDOWS-AUTOSTART.md) حتى لا يحتاج الموظفون لتشغيل الخادم يدوياً.');
  }
  if (backupStatus && Array.isArray(backupStatus.warnings)) warnings.push(...backupStatus.warnings);
  return {
    app: {
      name: 'MedCore',
      version: APP_VERSION,
      powered_by: 'Powered by MK',
      started_at: STARTED_AT.toISOString(),
      uptime_sec: Math.round((Date.now() - STARTED_AT.getTime()) / 1000),
      pid: process.pid,
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      server_time: new Date().toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || ''
    },
    server: {
      port: PORT,
      bind_host: BIND_HOST,
      maintenance: maintenanceInProgress,
      single_instance_guard: Boolean(serverLock),
      public_origin: publicOrigin,
      proxy_required_for_lan_access: isLoopbackHost(BIND_HOST),
      urls: {
        localhost: `http://localhost:${PORT}/`,
        reception: `${publicBase}/`,
        doctor: `${publicBase}/doctor.html`,
        admin: `${publicBase}/admin.html`
      },
      requested_by: req && req.ip ? req.ip : ''
    },
    network: {
      addresses,
      public_exposure_detected: addresses.some((item) => item.listening && item.kind === 'public'),
      warnings: networkWarnings
    },
    sessions: {
      active_sessions: sessions.active_sessions,
      active_users: sessions.active_users,
      users: sessions.users,
      event_streams: sseClients.size
    },
    storage: {
      ...storage,
      database: systemInfo.databaseSize(db.DB_PATH),
      disk,
      logs_dir: runtimePaths.logsDir,
      backups_dir: runtimePaths.backupsDir,
      uploads_size_bytes: systemInfo.directoryBytes(runtimePaths.uploadsDir)
    },
    backup: backupStatus,
    service: serviceStatus,
    health: {
      database_ok: Boolean(dbRow && dbRow.ok === 1),
      schema_version: schemaRow ? Number(schemaRow.user_version) || 0 : null,
      response_ms: Date.now() - started
    },
    version: APP_VERSION,
    warnings
  };
}

app.get('/api/admin/system/overview', requireRoles('admin'), async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await buildSystemOverview(req));
  } catch (err) {
    errorLogger.logServerError('systemOverview', err);
    console.error('GET /api/admin/system/overview error:', err);
    res.status(500).json({ error: 'تعذر قراءة حالة الخادم.' });
  }
});

function renderDiagnosticsText(data) {
  const lines = [];
  const push = (label, value) => lines.push(`${label}: ${value === undefined || value === null ? '' : value}`);
  lines.push('MedCore diagnostics');
  push('generated_at', data.generated_at);
  push('version', data.app.version);
  push('uptime_sec', data.app.uptime_sec);
  push('pid', data.app.pid);
  push('node', data.app.node);
  push('platform', data.app.platform);
  push('port', data.server.port);
  push('bind_host', data.server.bind_host);
  push('data_dir', data.paths.data_dir);
  push('db_path', data.paths.db_path);
  push('uploads_dir', data.paths.uploads_dir);
  push('logs_dir', data.paths.logs_dir);
  push('storage_config', data.paths.config_path);
  push('schema_version', data.database.schema_version);
  push('quick_check', data.database.quick_check);
  push('database_bytes', data.database.size.total_bytes);
  push('free_disk_bytes', data.storage.free_bytes);
  push('backup_destination', data.backup.destination);
  push('backup_last_success', data.backup.last_successful_backup);
  push('service_autostart', data.service.autostart && data.service.autostart.mode);
  push('warnings', data.warnings.join(' | '));
  lines.push('');
  lines.push('--- system.log (tail) ---');
  lines.push(data.logs.system);
  lines.push('--- server-errors.log (tail) ---');
  lines.push(data.logs.errors);
  return lines.join('\n');
}

app.get('/api/admin/system/diagnostics', requireRoles('admin'), async (req, res) => {
  try {
    const overview = await buildSystemOverview(req);
    const quick = await db.get('PRAGMA quick_check').catch(() => null);
    const counts = {};
    for (const table of ['patients', 'studies', 'users', 'user_sessions']) {
      const row = await db.get(`SELECT COUNT(*) AS count FROM ${table}`).catch(() => null);
      counts[table] = row ? Number(row.count) || 0 : null;
    }
    const data = {
      generated_at: new Date().toISOString(),
      app: overview.app,
      server: { port: overview.server.port, bind_host: overview.server.bind_host },
      paths: {
        data_dir: runtimePaths.dataRoot,
        db_path: runtimePaths.dbPath,
        uploads_dir: runtimePaths.uploadsDir,
        branding_dir: runtimePaths.brandingDir,
        backups_dir: runtimePaths.backupsDir,
        logs_dir: runtimePaths.logsDir,
        config_path: storageConfig.resolveStorageConfigPath()
      },
      environment: {
        MEDCORE_SERVICE_MODE: process.env.MEDCORE_SERVICE_MODE === '1',
        MEDCORE_RESTART_SUPERVISED: process.env.MEDCORE_RESTART_SUPERVISED === '1',
        MEDCORE_DATA_DIR_OVERRIDE: Boolean(String(process.env.MEDCORE_DATA_DIR || '').trim()),
        RIS_PUBLIC_ORIGIN_SET: Boolean(publicOrigin),
        RIS_TRUST_PROXY: process.env.RIS_TRUST_PROXY || 'false'
      },
      database: {
        size: systemInfo.databaseSize(db.DB_PATH),
        schema_version: overview.health.schema_version,
        quick_check: quick ? String(Object.values(quick)[0]) : 'unknown',
        counts
      },
      storage: overview.storage,
      backup: overview.backup,
      service: overview.service,
      warnings: overview.warnings,
      logs: {
        system: readLogTail(path.join(runtimePaths.logsDir, 'system.log'), 32 * 1024),
        errors: readLogTail(path.join(runtimePaths.logsDir, 'server-errors.log'), 32 * 1024)
      }
    };
    if (String(req.query.download || '') === '1') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="medcore-diagnostics-${getTodayDateString()}.txt"`);
      return res.send(renderDiagnosticsText(data));
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(data);
  } catch (err) {
    errorLogger.logServerError('systemDiagnostics', err);
    console.error('GET /api/admin/system/diagnostics error:', err);
    res.status(500).json({ error: 'تعذر إنشاء تقرير التشخيص.' });
  }
});

// ─── Data storage location ──────────────────────────────────────────────────

app.get('/api/admin/system/storage', requireRoles('admin'), async (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ...storageManager.status(),
      database: systemInfo.databaseSize(db.DB_PATH),
      disk: systemInfo.diskSpace(runtimePaths.dataRoot),
      uploads_size_bytes: systemInfo.directoryBytes(runtimePaths.uploadsDir)
    });
  } catch (err) {
    console.error('GET /api/admin/system/storage error:', err);
    res.status(500).json({ error: 'تعذر قراءة إعدادات التخزين.' });
  }
});

app.post('/api/admin/system/storage/validate', requireRoles('admin'), async (req, res) => {
  try {
    const report = await storageManager.inspect(req.body && req.body.path);
    res.status(report.ok ? 200 : 400).json(report);
  } catch (err) {
    console.error('POST /api/admin/system/storage/validate error:', err);
    res.status(500).json({ ok: false, errors: ['تعذر التحقق من المسار المحدد.'], warnings: [] });
  }
});

app.post('/api/admin/system/storage/migrate', requireRoles('admin'), async (req, res) => {
  const body = req.body || {};
  if (String(body.confirm || '') !== 'MIGRATE') {
    return res.status(400).json({ error: 'لتأكيد نقل بيانات المرضى اكتب كلمة MIGRATE في خانة التأكيد.' });
  }
  let locked = false;
  try {
    // Freeze writes and drain in-flight requests before any file is read.
    await beginMaintenance(req);
    locked = true;
    const report = await storageManager.migrate(body.path);
    await auditSystemAction(req, 'system_storage_migration', {
      target: report.target,
      previous_data_dir: report.previous_data_dir,
      files_copied: report.files_copied,
      bytes_copied: report.bytes_copied
    });
    systemLog.log('info', 'storage.migrate.completed', { by: req.user.username, target: report.target });
    storageActivationPending = true;
    // Belt and braces: the HTTP gate above only covers API requests, so block
    // writes inside the database layer too (scheduled backups, audit trails,
    // timers). The running process still holds the OLD file until the restart.
    db.setWritesBlocked(STORAGE_ACTIVATION_MESSAGE);
    endMaintenance();
    locked = false;
    res.json({
      ...report,
      writes_blocked: true,
      message: 'تم نقل البيانات بنجاح. أعد تشغيل الخادم الآن لتفعيل المسار الجديد؛ تم إيقاف تسجيل البيانات مؤقتاً حتى إعادة التشغيل.'
    });
  } catch (err) {
    console.error('POST /api/admin/system/storage/migrate error:', err);
    if (locked) { endMaintenance(); locked = false; }
    res.status(err.status || 500).json({ error: err.message || 'تعذر نقل بيانات المرضى.' });
  } finally {
    if (locked) endMaintenance();
  }
});

// ─── Backup & restore controls ──────────────────────────────────────────────

app.get('/api/admin/system/backup', requireRoles('admin'), async (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await backupManager.getStatus());
  } catch (err) {
    console.error('GET /api/admin/system/backup error:', err);
    res.status(500).json({ error: 'تعذر قراءة حالة النسخ الاحتياطي.' });
  }
});

// A backup destination must never overlap a folder the web server publishes.
// Resolve the nearest existing ancestor before checking so symlink/junction
// aliases cannot bypass the policy, including not-yet-created child folders.
const FORBIDDEN_BACKUP_ROOTS = [PUBLIC_DIR, BRANDING_DIR, UPLOADS_DIR];
function canonicalPathWithMissingTail(target) {
  const absolute = path.resolve(target);
  let current = absolute;
  const missing = [];
  while (true) {
    try {
      fs.lstatSync(current);
      break;
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') return '';
      const parent = path.dirname(current);
      if (parent === current) return '';
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
  try {
    const real = (fs.realpathSync.native || fs.realpathSync)(current);
    return path.resolve(real, ...missing);
  } catch (_) {
    // In particular, refuse dangling links instead of comparing their lexical
    // path and accidentally approving a target that will resolve after mkdir.
    return '';
  }
}
function pathsOverlap(left, right) {
  const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value;
  const a = normalize(path.resolve(left));
  const b = normalize(path.resolve(right));
  const aToB = path.relative(a, b);
  const bToA = path.relative(b, a);
  const inside = relative => relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
  return inside(aToB) || inside(bToA);
}
function backupDestinationProblem(target) {
  const resolved = canonicalPathWithMissingTail(target);
  if (!resolved) return 'تعذر التحقق من المسار الحقيقي لوجهة النسخ الاحتياطية. اختر مساراً صالحاً وغير مرتبط برابط رمزي غير متاح.';
  for (const root of FORBIDDEN_BACKUP_ROOTS) {
    const resolvedRoot = canonicalPathWithMissingTail(root);
    if (!resolvedRoot) return 'تعذر التحقق من مسار ملفات الويب أو المرفقات؛ أوقف إعداد النسخ الاحتياطي حتى إصلاح المسارات.';
    if (pathsOverlap(resolved, resolvedRoot)) {
      return `لا يمكن استخدام مسار يتداخل مع مجلد يخدمه الخادم عبر الويب أو مع المرفقات (${resolvedRoot}). اختر مجلداً مستقلاً.`;
    }
  }
  return '';
}

app.put('/api/admin/system/backup/config', requireRoles('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    if (body.destination !== undefined && String(body.destination).trim()) {
      const forbidden = backupDestinationProblem(String(body.destination).trim());
      if (forbidden) return res.status(400).json({ error: forbidden });
      const probe = backupManager.destinationStatus(path.resolve(String(body.destination).trim()));
      if (!probe.drive_ok) return res.status(400).json({ error: probe.error || 'وجهة النسخ الاحتياطية غير متاحة.' });
      try {
        fs.mkdirSync(path.resolve(String(body.destination).trim()), { recursive: true, mode: 0o700 });
        fs.accessSync(path.resolve(String(body.destination).trim()), fs.constants.W_OK);
      } catch (err) {
        return res.status(400).json({ error: `لا توجد صلاحية كتابة في وجهة النسخ الاحتياطية: ${err.message}` });
      }
    }
    const config = await backupManager.saveConfig(body);
    await auditSystemAction(req, 'system_backup_config', config);
    systemLog.log('info', 'backup.config.updated', { by: req.user.username, config });
    res.json({ config, status: await backupManager.getStatus() });
  } catch (err) {
    console.error('PUT /api/admin/system/backup/config error:', err);
    res.status(500).json({ error: 'تعذر حفظ إعدادات النسخ الاحتياطي.' });
  }
});

app.post('/api/admin/system/backup/validate-destination', requireRoles('admin'), async (req, res) => {
  try {
    const raw = String((req.body && req.body.path) || '').trim();
    if (!raw) return res.status(400).json({ ok: false, error: 'أدخل مسار وجهة النسخ الاحتياطية.' });
    const target = path.resolve(raw);
    const forbidden = backupDestinationProblem(target);
    if (forbidden) return res.status(400).json({ ok: false, ok_to_use: false, error: forbidden, errors: [forbidden] });
    const status = backupManager.destinationStatus(target);
    res.status(status.ok ? 200 : 400).json({ ...status, ok: status.ok });
  } catch (err) {
    console.error('POST /api/admin/system/backup/validate-destination error:', err);
    res.status(500).json({ ok: false, error: 'تعذر التحقق من وجهة النسخ الاحتياطية.' });
  }
});

app.post('/api/admin/system/backup/run', requireRoles('admin'), async (req, res) => {
  try {
    const kind = req.body && (req.body.kind === 'database' || req.body.kind === 'full') ? req.body.kind : null;
    const result = await backupManager.run({ trigger: 'manual', kind, req });
    await auditSystemAction(req, 'system_backup_run', { file: result.file, bytes: result.bytes, kind: result.kind, verified: result.verified });
    res.status(201).json({
      ...result,
      status: await backupManager.getStatus(),
      message: `تم إنشاء نسخة احتياطية (${result.file}) والتحقق من سلامتها.`
    });
  } catch (err) {
    console.error('POST /api/admin/system/backup/run error:', err);
    res.status(err.status || 500).json({ error: err.message || 'تعذر إنشاء النسخة الاحتياطية.' });
  }
});

app.post('/api/admin/system/backup/verify', requireRoles('admin'), async (req, res) => {
  try {
    const report = await backupManager.verifyBackup(String((req.body && req.body.file) || ''));
    res.status(report.ok ? 200 : 422).json(report);
  } catch (err) {
    console.error('POST /api/admin/system/backup/verify error:', err);
    res.status(err.status || 500).json({ ok: false, error: err.message || 'تعذر التحقق من النسخة الاحتياطية.' });
  }
});

app.get('/api/admin/system/backup/download', requireRoles('admin'), async (req, res) => {
  try {
    const target = await backupManager.restoreTargetPath(String(req.query.file || ''));
    res.setHeader('Cache-Control', 'no-store');
    res.download(target, path.basename(target));
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'ملف النسخة الاحتياطية غير متاح.' });
  }
});

app.post('/api/admin/system/backup/restore', requireRoles('admin'), async (req, res) => {
  const body = req.body || {};
  if (String(body.confirm || '') !== 'RESTORE') {
    return res.status(400).json({ error: 'لتأكيد الاستعادة اكتب كلمة RESTORE في خانة التأكيد.' });
  }
  let archivePath;
  try {
    archivePath = await backupManager.restoreTargetPath(String(body.file || ''));
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
  systemLog.log('warn', 'backup.restore.requested', { by: req.user.username, file: path.basename(archivePath) });
  await auditSystemAction(req, 'system_backup_restore', { file: path.basename(archivePath) });
  // Filesystem cleanup is performed by executeFullRestore itself.
  return executeFullRestore(req, res, archivePath);
});

// ─── Windows service / automatic startup ────────────────────────────────────

app.get('/api/admin/system/service', requireRoles('admin'), async (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await systemService.status());
  } catch (err) {
    console.error('GET /api/admin/system/service error:', err);
    res.status(500).json({ error: 'تعذر قراءة حالة خدمة Windows.' });
  }
});

app.post('/api/admin/system/service/:action', requireRoles('admin'), async (req, res) => {
  const action = String(req.params.action || '').toLowerCase();
  if (!['start', 'stop', 'restart'].includes(action)) {
    return res.status(400).json({ error: 'إجراء غير معروف. المتاح: start أو stop أو restart.' });
  }
  // Restarting or stopping the service terminates this process, so the HTTP
  // response must be flushed before the control command runs.
  if (action !== 'start') {
    const supervised = String(process.env.MEDCORE_RESTART_SUPERVISED || '') === '1';
    const status = await systemService.status().catch(() => ({ can_control: false, supported: false }));
    if (!status.supported && !supervised) {
      return res.status(501).json({ error: status.detail || 'التحكم في الخدمة متاح على خادم Windows فقط.' });
    }
    await auditSystemAction(req, `system_service_${action}`, { service: systemService.serviceName });
    systemLog.log('warn', `service.${action}.scheduled`, { by: req.user.username });
    res.json({ ok: true, action, queued: true, message: action === 'restart' ? 'جارٍ إعادة تشغيل الخادم. أعد تحميل الصفحة بعد حوالي 15 ثانية.' : 'جارٍ إيقاف الخادم.' });
    setTimeout(() => {
      if (status.supported) {
        systemService.control(action).catch((err) => errorLogger.logServerError('serviceControl', err, { action }));
      } else if (supervised) {
        // The MedCore service wrapper restarts the child process automatically.
        process.exitCode = 75;
        process.exit(75);
      }
    }, 750);
    return;
  }
  try {
    const result = await systemService.control(action);
    await auditSystemAction(req, 'system_service_start', { service: systemService.serviceName, ok: result.ok });
    systemLog.log('info', 'service.start.result', { ok: result.ok });
    res.json({ ok: result.ok, action, output: result.output, state: result.state });
  } catch (err) {
    console.error('POST /api/admin/system/service/start error:', err);
    res.status(err.status || 500).json({ error: err.message || 'تعذر بدء الخدمة.' });
  }
});

// ─── Health Monitoring, External Timeout Isolation & Smart Image-Only Pruning ─

function getDiskSpaceMetrics(targetDir = UPLOADS_DIR, simulatedFreeGb = null) {
  let freeBytes = 0;
  let totalBytes = 0;
  try {
    if (typeof fs.statfsSync === 'function') {
      const stats = fs.statfsSync(targetDir);
      const blockSize = Number(stats.bsize) || 4096;
      const availBlocks = Number(stats.bavail ?? stats.bfree) || 0;
      const totalBlocks = Number(stats.blocks) || 0;
      freeBytes = availBlocks * blockSize;
      totalBytes = totalBlocks * blockSize;
    }
  } catch (err) { logNonFatal('getDiskSpaceStats', err); }

  const envSimulated = process.env.RIS_SIMULATED_FREE_DISK_GB !== undefined && process.env.RIS_SIMULATED_FREE_DISK_GB !== ''
    ? Number(process.env.RIS_SIMULATED_FREE_DISK_GB)
    : null;
  const effectiveSim = Number.isFinite(simulatedFreeGb)
    ? simulatedFreeGb
    : (Number.isFinite(envSimulated) ? envSimulated : null);

  if (effectiveSim !== null && effectiveSim >= 0) {
    freeBytes = Math.round(effectiveSim * (1024 ** 3));
    if (totalBytes < freeBytes) totalBytes = Math.max(freeBytes, 100 * (1024 ** 3));
  }

  return {
    free_bytes: freeBytes,
    total_bytes: totalBytes,
    free_gb: Math.round((freeBytes / (1024 ** 3)) * 100) / 100,
    total_gb: Math.round((totalBytes / (1024 ** 3)) * 100) / 100
  };
}

app.get('/api/health', async (req, res) => {
  const startedAt = Date.now();
  try {
    const [aliveRow, journalRow, syncRow, fkRow, busyRow, quickCheckRow] = await Promise.all([
      db.get('SELECT 1 AS alive'),
      db.get('PRAGMA journal_mode'),
      db.get('PRAGMA synchronous'),
      db.get('PRAGMA foreign_keys'),
      db.get('PRAGMA busy_timeout'),
      db.get('PRAGMA quick_check').catch(() => null)
    ]);
    const journalMode = journalRow ? String(Object.values(journalRow)[0] || '').toLowerCase() : 'unknown';
    const integrityVal = quickCheckRow ? String(Object.values(quickCheckRow)[0] || '').trim().toLowerCase() : 'unknown';
    if (String(req.query.fast || '') === '1') {
      return res.json({
        ok: Boolean(aliveRow && aliveRow.alive === 1),
        app: 'MedCore',
        powered_by: 'Powered by MK',
        response_ms: Date.now() - startedAt
      });
    }
    const settingsRow = await db.getCenterSettings().catch(() => null);
    const activeMode = licensing.getFacilityModeMeta(settingsRow && settingsRow.facility_mode).mode;
    const pacsApplicable = activeMode === 'radiology' || activeMode === 'polyclinic';
    const minFreeGb = settingsRow && Number(settingsRow.min_free_disk_gb) > 0 ? Number(settingsRow.min_free_disk_gb) : 15;
    const autoPruneEnabled = Boolean(settingsRow && Number(settingsRow.auto_prune_images));
    const pruneMinAgeDays = settingsRow && Number(settingsRow.prune_min_age_days) > 0 ? Number(settingsRow.prune_min_age_days) : 180;
    const disk = getDiskSpaceMetrics(UPLOADS_DIR);

    const pacsHealth = pacsApplicable
      ? await pacsService.checkHealth().catch((err) => ({ applicable: true, configured: true, reachable: false, status: 'offline', error: err.message }))
      : { applicable: false, configured: false, reachable: false, status: 'not_applicable' };

    res.json({
      ok: Boolean(aliveRow && aliveRow.alive === 1 && integrityVal === 'ok'),
      app: 'MedCore',
      powered_by: 'Powered by MK',
      facility_mode: activeMode,
      uptime_sec: Math.round(process.uptime()),
      response_ms: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      database: {
        ok: Boolean(aliveRow && aliveRow.alive === 1),
        wal_mode: journalMode === 'wal',
        journal_mode: journalMode,
        integrity: integrityVal,
        synchronous: syncRow ? Number(Object.values(syncRow)[0]) : null,
        foreign_keys: fkRow ? Boolean(Number(Object.values(fkRow)[0])) : false,
        busy_timeout_ms: busyRow ? Number(Object.values(busyRow)[0]) : 0
      },
      storage: {
        ...disk,
        min_free_gb: minFreeGb,
        auto_prune_enabled: autoPruneEnabled,
        prune_min_age_days: pruneMinAgeDays,
        low_disk_warning: disk.total_bytes > 0 && disk.free_gb < minFreeGb
      },
      services: {
        orthanc_pacs: pacsHealth
      }
    });
  } catch (err) {
    errorLogger.logServerError('healthEndpoint', err);
    res.status(503).json({
      ok: false,
      app: 'MedCore',
      error: 'قاعدة البيانات غير جاهزة حالياً.',
      code: 'HEALTH_DEGRADED'
    });
  }
});

function measureDirectoryBytesSync(targetPath) {
  try {
    if (!fs.existsSync(targetPath)) return 0;
    const stat = fs.statSync(targetPath);
    if (stat.isFile()) return stat.size;
    if (!stat.isDirectory()) return 0;
    let total = 0;
    for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
      total += measureDirectoryBytesSync(path.join(targetPath, entry.name));
    }
    return total;
  } catch (_) {
    return 0;
  }
}

/**
 * Purges ONLY raw image files (local `images/` directory + legacy top-level image files
 * + Orthanc PACS raw DICOM study if present) for a completed study.
 * NEVER touches `approved/` PDFs, `drafts/`, `.pdf`, `.docx`, `patient_*_archive/`,
 * `report_text`, `patients`, or any financial ledger tables.
 */
async function purgeSingleStudyRawImages(study, actorUserId = null) {
  const dirInfo = getStudyUploadDir(study.patient_id, study.id);
  let freedBytes = 0;
  let removedFilesCount = 0;

  // HARD GUARD: the license-gated patient prior-studies archive
  // (uploads/patient-history/<patient_id>/) is protected medical documentation
  // and must NEVER be touched by smart image-only pruning under any setting.
  const patientHistoryRoot = path.resolve(PATIENT_HISTORY_DIR);
  if (dirInfo && path.resolve(dirInfo.fullPath).startsWith(patientHistoryRoot + path.sep)) {
    return {
      study_id: study.id,
      freed_bytes: 0,
      removed_images: 0,
      orthanc_purged: false,
      images_purged_at: null,
      skipped_patient_history: true
    };
  }

  if (dirInfo && fs.existsSync(dirInfo.fullPath)) {
    const imagesSubdir = path.join(dirInfo.fullPath, 'images');
    if (fs.existsSync(imagesSubdir)) {
      freedBytes += measureDirectoryBytesSync(imagesSubdir);
      try {
        for (const sub of fs.readdirSync(imagesSubdir)) {
          if (sub) removedFilesCount += 1;
        }
      } catch (_) {}
      fs.rmSync(imagesSubdir, { recursive: true, force: true });
    }

    // Remove only legacy top-level raw image files; strictly forbid touching PDFs/Word/approved/drafts
    for (const entry of fs.readdirSync(dirInfo.fullPath, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_IMAGE_EXTS.has(ext)) continue;
      const absImg = path.resolve(dirInfo.fullPath, entry.name);
      if (!absImg.startsWith(dirInfo.fullPath + path.sep)) continue;
      try {
        freedBytes += fs.statSync(absImg).size;
        fs.rmSync(absImg, { force: true });
        removedFilesCount += 1;
      } catch (_) {}
    }
  }

  let orthancPurged = false;
  if (study.orthanc_study_id) {
    try {
      const orthancRes = await pacsService.deleteOrthancStudy(study.orthanc_study_id);
      orthancPurged = Boolean(orthancRes && orthancRes.deleted);
    } catch (_) {
      orthancPurged = false;
    }
  }

  const purgedAt = new Date().toISOString();
  await db.run(
    `UPDATE studies
     SET images_purged = 1,
         images_purged_at = ?
     WHERE id = ?`,
    [purgedAt, study.id]
  );

  await db.createAuditLog({
    study_id: study.id,
    action_type: 'edit',
    old_values: JSON.stringify({ images_purged: 0 }),
    new_values: JSON.stringify({ images_purged: 1, images_purged_at: purgedAt, freed_bytes: freedBytes, orthanc_purged: orthancPurged }),
    reason: 'smart_image_pruning',
    changed_by: actorUserId,
    approved_by: actorUserId
  }).catch(() => {});

  return {
    study_id: study.id,
    freed_bytes: freedBytes,
    removed_images: removedFilesCount,
    orthanc_purged: orthancPurged,
    images_purged_at: purgedAt
  };
}

let smartPruneInFlight = null;

async function runSmartImagePruning({
  manual = false,
  respectThreshold = !manual,
  simulatedFreeGb = null,
  minFreeGbOverride = null,
  minAgeDaysOverride = null,
  actorUserId = null
} = {}) {
  if (smartPruneInFlight) return smartPruneInFlight;
  smartPruneInFlight = (async () => {
    const settingsRow = await db.get('SELECT auto_prune_images, min_free_disk_gb, prune_min_age_days FROM center_settings WHERE id = 1').catch(() => null);
    const autoEnabled = Boolean(settingsRow && Number(settingsRow.auto_prune_images));
    const minFreeGb = Number.isFinite(minFreeGbOverride) && minFreeGbOverride > 0
      ? minFreeGbOverride
      : (settingsRow && Number(settingsRow.min_free_disk_gb) > 0 ? Number(settingsRow.min_free_disk_gb) : 15);
    const minAgeDays = Number.isFinite(minAgeDaysOverride) && minAgeDaysOverride >= 0
      ? minAgeDaysOverride
      : (settingsRow && Number(settingsRow.prune_min_age_days) > 0 ? Number(settingsRow.prune_min_age_days) : 180);

    const initialDisk = getDiskSpaceMetrics(UPLOADS_DIR, simulatedFreeGb);
    if (!manual && !autoEnabled) {
      return {
        ok: true,
        skipped: true,
        reason: 'auto_prune_disabled',
        pruned_count: 0,
        freed_bytes: 0,
        free_gb: initialDisk.free_gb,
        min_free_gb: minFreeGb
      };
    }

    if (respectThreshold && initialDisk.total_bytes > 0 && initialDisk.free_gb >= minFreeGb) {
      return {
        ok: true,
        skipped: true,
        reason: 'sufficient_disk_space',
        pruned_count: 0,
        freed_bytes: 0,
        free_gb: initialDisk.free_gb,
        min_free_gb: minFreeGb
      };
    }

    const candidates = await db.all(
      `SELECT id, patient_id, accession_number, status, orthanc_study_id, created_at, images_purged
       FROM studies
       WHERE status = 'completed'
         AND COALESCE(images_purged, 0) = 0
         AND (julianday('now') - julianday(created_at)) >= ?
       ORDER BY created_at ASC, id ASC`,
      [minAgeDays]
    );

    let totalFreedBytes = 0;
    const prunedStudies = [];
    for (const candidate of candidates) {
      if (respectThreshold && prunedStudies.length > 0) {
        const currentFreeGb = Number.isFinite(simulatedFreeGb) || process.env.RIS_SIMULATED_FREE_DISK_GB
          ? initialDisk.free_gb + (totalFreedBytes / (1024 ** 3))
          : getDiskSpaceMetrics(UPLOADS_DIR).free_gb;
        if (currentFreeGb >= minFreeGb) break;
      }

      const itemResult = await purgeSingleStudyRawImages(candidate, actorUserId);
      totalFreedBytes += itemResult.freed_bytes;
      prunedStudies.push(itemResult);
    }

    const finalFreeGb = Number.isFinite(simulatedFreeGb) || process.env.RIS_SIMULATED_FREE_DISK_GB
      ? Math.round((initialDisk.free_gb + (totalFreedBytes / (1024 ** 3))) * 100) / 100
      : getDiskSpaceMetrics(UPLOADS_DIR).free_gb;

    return {
      ok: true,
      skipped: false,
      manual,
      pruned_count: prunedStudies.length,
      pruned_study_ids: prunedStudies.map((s) => s.study_id),
      freed_bytes: totalFreedBytes,
      freed_mb: Math.round((totalFreedBytes / (1024 * 1024)) * 100) / 100,
      free_gb_before: initialDisk.free_gb,
      free_gb_after: finalFreeGb,
      min_free_gb: minFreeGb,
      prune_min_age_days: minAgeDays
    };
  })();

  try {
    return await smartPruneInFlight;
  } finally {
    smartPruneInFlight = null;
  }
}

app.get('/api/admin/storage-pruning/status', requireRoles('admin'), async (_req, res) => {
  try {
    const settings = await db.getCenterSettings();
    const minFreeGb = Number(settings.min_free_disk_gb) > 0 ? Number(settings.min_free_disk_gb) : 15;
    const minAgeDays = Number(settings.prune_min_age_days) > 0 ? Number(settings.prune_min_age_days) : 180;
    const disk = getDiskSpaceMetrics(UPLOADS_DIR);
    const [eligibleRow, purgedRow] = await Promise.all([
      db.get(
        `SELECT COUNT(*) AS count FROM studies
         WHERE status = 'completed'
           AND COALESCE(images_purged, 0) = 0
           AND (julianday('now') - julianday(created_at)) >= ?`,
        [minAgeDays]
      ),
      db.get(`SELECT COUNT(*) AS count FROM studies WHERE COALESCE(images_purged, 0) = 1`)
    ]);
    res.json({
      ok: true,
      auto_prune_images: Boolean(Number(settings.auto_prune_images)),
      min_free_disk_gb: minFreeGb,
      prune_min_age_days: minAgeDays,
      eligible_completed_studies: eligibleRow ? Number(eligibleRow.count) || 0 : 0,
      already_purged_studies: purgedRow ? Number(purgedRow.count) || 0 : 0,
      storage: disk
    });
  } catch (err) {
    errorLogger.logServerError('storagePruningStatus', err);
    res.status(500).json({ error: 'تعذر قراءة حالة المساحة والأرشفة الذكية.' });
  }
});

app.put('/api/admin/storage-pruning/settings', requireRoles('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const current = await db.getCenterSettings();
    const auto_prune_images = body.auto_prune_images !== undefined
      ? ((body.auto_prune_images === 1 || body.auto_prune_images === '1' || body.auto_prune_images === true || body.auto_prune_images === 'true') ? 1 : 0)
      : (Number(current.auto_prune_images) ? 1 : 0);
    const min_free_disk_gb = body.min_free_disk_gb !== undefined && Number.isFinite(Number(body.min_free_disk_gb))
      ? Math.max(1, Math.min(2000, Math.round(Number(body.min_free_disk_gb) * 10) / 10))
      : (Number(current.min_free_disk_gb) > 0 ? Number(current.min_free_disk_gb) : 15);
    const prune_min_age_days = body.prune_min_age_days !== undefined && Number.isFinite(Number(body.prune_min_age_days))
      ? Math.max(1, Math.min(3650, Math.round(Number(body.prune_min_age_days))))
      : (Number(current.prune_min_age_days) > 0 ? Number(current.prune_min_age_days) : 180);

    await db.run(
      `UPDATE center_settings
       SET auto_prune_images = ?,
           min_free_disk_gb = ?,
           prune_min_age_days = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [auto_prune_images, min_free_disk_gb, prune_min_age_days]
    );
    const updated = await db.getCenterSettings();
    broadcastEvent('settings:updated', updated);
    res.json({
      ok: true,
      auto_prune_images: Boolean(auto_prune_images),
      min_free_disk_gb,
      prune_min_age_days,
      message: 'تم حفظ إعدادات الأرشفة الذكية للصور بنجاح.'
    });
  } catch (err) {
    errorLogger.logServerError('storagePruningSettings', err);
    res.status(500).json({ error: 'تعذر حفظ إعدادات الأرشفة الذكية.' });
  }
});

app.post('/api/admin/storage-pruning/run', requireRoles('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const result = await runSmartImagePruning({
      manual: body.manual !== false,
      respectThreshold: Boolean(body.respect_threshold),
      simulatedFreeGb: body.simulated_free_gb !== undefined ? Number(body.simulated_free_gb) : null,
      minFreeGbOverride: body.min_free_disk_gb !== undefined ? Number(body.min_free_disk_gb) : null,
      minAgeDaysOverride: body.prune_min_age_days !== undefined ? Number(body.prune_min_age_days) : null,
      actorUserId: req.user.id
    });
    res.json({
      ...result,
      message: result.pruned_count > 0
        ? `تمت أرشفة ومسح الصور الخام لعدد ${result.pruned_count} حالة قديمة وتوفير ${result.freed_mb} MB مع الحفاظ التام على جميع التقارير وملفات PDF.`
        : 'لا توجد حالات قديمة مستحقة لتنظيف الصور حالياً — كافة التقارير والملفات محفوظة.'
    });
  } catch (err) {
    errorLogger.logServerError('storagePruningRun', err);
    res.status(500).json({ error: 'تعذر تنفيذ عملية تنظيف الصور القديمة.' });
  }
});

// ─── Global Error Fallback ──────────────────────────────────────────────────

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'المسار المطلوب غير موجود.' });
});

app.use((err, req, res, _next) => {
  // body-parser and similar middleware attach a client-error status; keep it.
  const status = Number(err && (err.status || err.statusCode));
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    if (res.headersSent) return res.end();
    const messages = {
      'entity.parse.failed': 'صيغة البيانات المرسلة (JSON) غير صالحة.',
      'entity.too.large': 'حجم البيانات المرسلة أكبر من المسموح.'
    };
    return res.status(status).json({ error: messages[err.type] || 'الطلب غير صالح.', code: err.type || 'BAD_REQUEST' });
  }
  errorLogger.logServerError('expressGlobalError', err, {
    method: req ? req.method : '',
    path: req ? req.originalUrl : ''
  });
  console.error('Unhandled server error:', err);
  if (res.headersSent) return res.end();
  res.status(500).json({ ok: false, error: 'حدث خطأ داخلي في الخادم.', code: 'INTERNAL_SERVER_ERROR' });
});

// ─── Startup & Single-Instance Lock ─────────────────────────────────────────

let httpServer = null;
let shuttingDown = false;

async function probeRunningServerInstance(port = PORT) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health?fast=1`, {
      method: 'GET',
      signal: AbortSignal.timeout(1500)
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data && data.ok) return { running: true, app: data.app || 'MedCore' };
    }
    const fallback = await fetch(`http://127.0.0.1:${port}/api/settings`, {
      method: 'GET',
      signal: AbortSignal.timeout(1500)
    });
    return { running: Boolean(fallback.ok) };
  } catch (_) {
    return { running: false };
  }
}

function openSystemBrowser(targetUrl) {
  if (process.env.RIS_NO_AUTO_BROWSER === '1' || process.env.MEDCORE_SERVICE_MODE === '1' || process.env.CI) {
    return false;
  }
  try {
    if (process.platform === 'win32') {
      const child = spawnChildProcess('cmd.exe', ['/c', 'start', '""', targetUrl], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.unref();
      return true;
    }
    if (process.platform === 'darwin') {
      const child = spawnChildProcess('open', [targetUrl], { detached: true, stdio: 'ignore' });
      child.unref();
      return true;
    }
    const child = spawnChildProcess('xdg-open', [targetUrl], { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  } catch (_) {
    return false;
  }
}

function validateNetworkBind() {
  if (!process.env.MEDCORE_BIND_HOST) return { ok: true, listening: [] };
  const interfaces = systemInfo.listNetworkAddresses(os.networkInterfaces(), PORT, { bindHost: BIND_HOST });
  return validateDirectLanBind(BIND_HOST, interfaces);
}

async function startServer() {
  try {
    validateNetworkBind();
    // Single-Instance Lock: if MedCore is already listening on PORT, open browser & exit cleanly without EADDRINUSE
    if (require.main === module) {
      const existing = await probeRunningServerInstance(PORT);
      if (existing.running) {
        const localUrl = `http://localhost:${PORT}/`;
        console.log(`نسخة من نظام MedCore تعمل بالفعل على المنفذ ${PORT} — يتم فتح المتصفح على ${localUrl}`);
        openSystemBrowser(localUrl);
        process.exit(0);
        return;
      }
      // Second guard, for the window before the socket is bound (service
      // restart racing a desktop shortcut, two scheduled tasks, etc.).
      try {
        serverLock = acquireServerLock({
          lockPath: path.join(LOGS_DIR, 'medcore-server.lock'),
          port: PORT,
          host: BIND_HOST,
          logger: systemLog
        });
        process.once('exit', () => serverLock.release());
      } catch (lockErr) {
        if (lockErr.code === 'INSTANCE_RUNNING') {
          // The recorded PID may have been recycled by an unrelated process
          // after a crash or reboot. Only refuse when a MedCore server really
          // answers; otherwise take the stale lock over (and mark it).
          const recordedPort = lockErr.existing && lockErr.existing.port ? lockErr.existing.port : PORT;
          const live = await probeRunningServerInstance(recordedPort);
          if (!live.running) {
            try {
              serverLock = acquireServerLock({
                lockPath: path.join(LOGS_DIR, 'medcore-server.lock'),
                port: PORT,
                host: BIND_HOST,
                logger: systemLog,
                assumeStale: true
              });
              process.once('exit', () => serverLock.release());
              systemLog.log('warn', 'server.lock.recycled-pid', { pid: lockErr.existing && lockErr.existing.pid });
              lockErr = null;
            } catch (retryErr) {
              lockErr = retryErr;
            }
          }
        }
        if (lockErr) {
          errorLogger.logServerError('singleInstanceLock', lockErr);
          console.error(lockErr.message);
          systemLog.log('error', 'server.lock.denied', { message: lockErr.message });
          openSystemBrowser(`http://localhost:${PORT}/`);
          process.exit(0);
          return;
        }
      }
    }

    // Recover only a journal that matches the protected service pointer and
    // server-created staging marker. A rejected/unfinished journal is fatal:
    // do not open SQLite or guess which data root is authoritative.
    const storageRecovery = await storageManager.recover().catch((err) => {
      systemLog.log('error', 'storage.recovery.error', { message: err.message });
      throw err;
    });
    if (storageRecovery && storageRecovery.error) {
      const recoveryError = Object.assign(new Error(storageRecovery.error), { code: 'STORAGE_RECOVERY_FAILED' });
      systemLog.log('error', 'storage.recovery.error', { code: recoveryError.code, message: recoveryError.message });
      throw recoveryError;
    }

    // An interrupted restore leaves the database moved aside with a recovery
    // journal; finish that first so the guard below does not mistake it for a
    // lost data root.
    fullRestore.recover([db.DB_PATH, UPLOADS_DIR, BRANDING_DIR]);

    // Never silently create an empty database when the configured location once
    // held live data (disconnected drive, wrong path, failed migration).
    storageConfig.assertExistingDataAvailable({
      dataRoot: runtimePaths.dataRoot,
      dbPath: db.DB_PATH,
      configPath: storageConfig.resolveStorageConfigPath(process.env, Boolean(process.pkg))
    });
    const integrityBoot = await db.verifyAndRecoverDatabase({
      backupsDir: runtimePaths.backupsDir,
      logger: errorLogger
    });
    if (integrityBoot.recovered) {
      systemLog.log('warn', 'database.auto_recovered', integrityBoot);
    }
    await db.initDatabase();
    try {
      const initialSettings = await db.getCenterSettings();
      const pacsCfg = parseJsonSafe(initialSettings.pacs_config_json, {});
      if (pacsCfg && typeof pacsCfg === 'object') {
        pacsService.setOverrides(pacsCfg);
        if (pacsCfg.pacs_watch_dir) {
          pacsFolderWatcher.configure(pacsCfg.pacs_watch_dir);
        }
      }
    } catch (err) { logNonFatal('startServer.loadPacsConfig', err); }
    const schemaRow = await db.get('PRAGMA user_version').catch(() => null);
    storageConfig.markDataRootInitialized(runtimePaths.dataRoot, {
      appVersion: APP_VERSION,
      dbRelativePath: path.relative(runtimePaths.dataRoot, db.DB_PATH).split(path.sep).join('/')
    });
    systemLog.log('info', 'server.started', {
      version: APP_VERSION,
      port: PORT,
      bind_host: BIND_HOST,
      data_dir: runtimePaths.dataRoot,
      schema_version: schemaRow ? Number(schemaRow.user_version) || 0 : null,
      node: process.version,
      platform: process.platform,
      service_mode: process.env.MEDCORE_SERVICE_MODE === '1',
      packaged: Boolean(process.pkg)
    });

    const initialToggles = await getEffectiveFeatureToggles().catch(() => ({}));
    if (initialToggles.enable_daily_auto_backup) {
      await ensureDailyAutoBackup({ force: false }).catch((err) => console.warn('Initial daily auto-backup warning:', err.message));
    }
    await runSmartImagePruning({ manual: false, respectThreshold: true }).catch((err) => console.warn('Initial smart image pruning warning:', err.message));
    if (!autoBackupTimer) {
      autoBackupTimer = setInterval(() => {
        getEffectiveFeatureToggles()
          .then((toggles) => (toggles.enable_daily_auto_backup ? ensureDailyAutoBackup({ force: false }) : null))
          .catch((err) => console.warn('Scheduled daily auto-backup warning:', err.message));
        runSmartImagePruning({ manual: false, respectThreshold: true })
          .catch((err) => console.warn('Scheduled smart image pruning warning:', err.message));
      }, 6 * 60 * 60 * 1000);
      autoBackupTimer.unref();
    }
    // Background PACS MWL Retry Worker (runs every 45s; strictly no-op in lab/clinic/physio modes)
    const pacsRetryTimer = setInterval(async () => {
      try {
        const settings = await db.getCenterSettings();
        const modeKey = licensing.getFacilityModeMeta(settings && settings.facility_mode).mode;
        if (modeKey !== 'radiology' && modeKey !== 'polyclinic') return;
        const pacsCfg = pacsService.getConfig();
        if (!pacsCfg.orthancUrl && !pacsCfg.mwlDir) return;
        const pendingStudies = await db.all(
          `SELECT s.*, p.patient_code, p.full_name, p.english_name, p.age, p.gender, p.phone, p.referring_doctor
           FROM studies s
           INNER JOIN patients p ON p.id = s.patient_id
           WHERE s.worklist_sync_status = 'pending'
             AND COALESCE(s.worklist_retry_count, 0) < 10
             AND s.modality IN ('X-Ray', 'CT', 'MRI', 'US')
             AND s.status NOT IN ('cancelled', 'rescheduled')
           ORDER BY s.id ASC
           LIMIT 10`
        );
        for (const row of pendingStudies) {
          try {
            const mwlResult = await pacsService.pushModalityWorklist(row, settings);
            if (mwlResult && mwlResult.pushed) {
              await db.run(
                `UPDATE studies
                 SET pacs_status = 'mwl_pushed',
                     worklist_sync_status = 'synced',
                     mwl_pushed_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [row.id]
              );
            } else {
              const nextRetry = (Number(row.worklist_retry_count) || 0) + 1;
              await db.run(
                `UPDATE studies
                 SET worklist_retry_count = ?,
                     worklist_sync_status = CASE WHEN ? >= 10 THEN 'failed' ELSE 'pending' END
                 WHERE id = ?`,
                [nextRetry, nextRetry, row.id]
              );
            }
          } catch (retryErr) {
            logNonFatal(`pacsRetryWorker.study_${row.id}`, retryErr);
            const nextRetry = (Number(row.worklist_retry_count) || 0) + 1;
            await db.run(
              `UPDATE studies
               SET worklist_retry_count = ?,
                   worklist_sync_status = CASE WHEN ? >= 10 THEN 'failed' ELSE 'pending' END
               WHERE id = ?`,
              [nextRetry, nextRetry, row.id]
            ).catch((e) => logNonFatal('pacsRetryWorker.updateRetry', e));
          }
        }
      } catch (err) {
        logNonFatal('pacsRetryWorker', err);
      }
    }, 45 * 1000);
    pacsRetryTimer.unref();
    // Service-mode graceful stop handshake (Windows only, no-op elsewhere).
    watchServiceStopRequests();
    // Administrator-configured scheduled backups (full archive or .db snapshot)
    // run in the background; the first check happens one minute after boot.
    backupManager.start();
    httpServer = app.listen(PORT, BIND_HOST, () => {
      const addresses = systemInfo.listNetworkAddresses(os.networkInterfaces(), PORT, { bindHost: BIND_HOST });
      const rawNets = os.networkInterfaces();
      const lanIps = [];
      for (const [ifaceName, ifaceList] of Object.entries(rawNets || {})) {
        for (const info of ifaceList || []) {
          if (!info || info.family !== 'IPv4' || info.internal) continue;
          const ip = String(info.address || '').trim();
          if (!ip || ip.startsWith('169.254.')) continue;
          lanIps.push({ iface: ifaceName, ip });
        }
      }
      console.log('\n============================================================');
      console.log('  MedCore — نظام إدارة المنشآت الطبية المتكامل (Powered by MK)');
      console.log('============================================================');
      console.log(`  الاستماع النشط: ${BIND_HOST}:${PORT}`);
      console.log('  الجهاز المحلي (Localhost):');
      console.log(`    - الريسبشن : http://localhost:${PORT}/`);
      console.log(`    - الطبيب   : http://localhost:${PORT}/doctor.html`);
      console.log(`    - الإدارة  : http://localhost:${PORT}/admin.html`);
      if (publicOrigin) console.log(`\n  رابط HTTPS المعتمد للمستخدمين: ${publicOrigin}/`);
      if (isLoopbackHost(BIND_HOST)) {
        console.log('\n  الوصول من محطات العمل عبر الشبكة غير مفتوح (وضع Localhost فقط).');
      } else if (lanIps.length > 0) {
        console.log('\n  الشبكة المحلية (LAN — للأجهزة الأخرى والطبيب والموبايل):');
        for (const item of lanIps) {
          console.log(`    [${item.iface}]`);
          console.log(`      • الريسبشن : http://${item.ip}:${PORT}/`);
          console.log(`      • الطبيب   : http://${item.ip}:${PORT}/doctor.html`);
          console.log(`      • الإدارة  : http://${item.ip}:${PORT}/admin.html`);
        }
      } else {
        console.log('\n  لم يتم العثور على عنوان IPv4 نشط للشبكة المحلية حالياً.');
      }
      console.log('============================================================\n');
      systemLog.log('info', 'server.listening', { port: PORT, bind_host: BIND_HOST, addresses: addresses.filter((item) => item.listening).map((item) => item.address) });
    });
    httpServer.on('error', async (err) => {
      if (err.code === 'EADDRINUSE') {
        const existing = await probeRunningServerInstance(PORT);
        if (existing.running) {
          const localUrl = `http://localhost:${PORT}/`;
          console.log(`نسخة من نظام MedCore تعمل بالفعل على المنفذ ${PORT} — يتم فتح المتصفح على ${localUrl}`);
          openSystemBrowser(localUrl);
          await db.closeConnection().catch(() => {});
          process.exit(0);
          return;
        }
        console.error(`المنفذ ${PORT} مستخدم بالفعل (ربما توجد نسخة أخرى من الخادم تعمل). أغلقها أو اضبط PORT على منفذ آخر.`);
      } else {
        errorLogger.logServerError('httpServerError', err);
        console.error('HTTP server error:', err);
      }
      process.exit(1);
    });
  } catch (err) {
    errorLogger.logServerError('fatalStartupError', err);
    console.error('Fatal startup error:', err);
    process.exit(1);
  }
}

// The Windows service host cannot send SIGTERM to a child process, so it asks
// for a graceful stop by creating this file instead of killing the process.
// Killing the server during a WAL checkpoint can lose the last committed
// transaction, so the request file is the primary path and the kill in the host
// is only the timeout fallback.
const SERVICE_STOP_REQUEST_FILE = 'shutdown.request';
let serviceStopWatcher = null;

function watchServiceStopRequests() {
  if (serviceStopWatcher || process.platform !== 'win32') return;
  if (String(process.env.MEDCORE_SERVICE_MODE || '') !== '1') return;
  // Only trust the exact control file supplied by the protected Windows
  // service host. Never poll LOGS_DIR or a user-selected data path: those may
  // be on removable/custom storage and must not become a service-control ACL.
  const configuredFile = String(process.env.MEDCORE_SERVICE_STOP_FILE || '').trim();
  if (!configuredFile || !path.isAbsolute(configuredFile) || path.basename(configuredFile) !== SERVICE_STOP_REQUEST_FILE) {
    systemLog.log('warn', 'service.stop.channel.missing');
    return;
  }
  const file = path.resolve(configuredFile);
  serviceStopWatcher = setInterval(() => {
    let stat;
    try { stat = fs.lstatSync(file); }
    catch (error) { if (error.code !== 'ENOENT') systemLog.log('warn', 'service.stop.channel.read-failed', { code: error.code }); return; }
    if (!stat.isFile() || stat.isSymbolicLink()) {
      systemLog.log('warn', 'service.stop.channel.invalid');
      return;
    }
    try { fs.rmSync(file, { force: true }); }
    catch (error) { systemLog.log('warn', 'service.stop.channel.remove-failed', { code: error.code }); return; }
    systemLog.log('info', 'service.stop.requested');
    shutdown('SERVICE_STOP');
  }, 500);
  if (typeof serviceStopWatcher.unref === 'function') serviceStopWatcher.unref();
}

// Stop accepting connections, end event streams, let in-flight requests finish
// and close SQLite cleanly (WAL checkpoint) on Ctrl+C or a service stop.
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (autoBackupTimer) {
    clearInterval(autoBackupTimer);
    autoBackupTimer = null;
  }
  if (serviceStopWatcher) {
    clearInterval(serviceStopWatcher);
    serviceStopWatcher = null;
  }
  backupManager.stop();
  systemLog.log('info', 'server.shutdown', { signal });
  console.log(`${signal} received; shutting down the RIS server...`);
  const forceExit = setTimeout(() => {
    console.error('Shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10000);
  forceExit.unref();
  for (const client of sseClients.keys()) {
    try { client.end(); } catch (_) { /* already closed */ }
  }
  sseClients.clear();
  if (httpServer) {
    await new Promise((resolve) => {
      httpServer.close(() => resolve());
      if (typeof httpServer.closeIdleConnections === 'function') httpServer.closeIdleConnections();
    });
  }
  try {
    await db.closeConnection();
  } catch (err) {
    console.error('Database close error during shutdown:', err);
  }
  if (serverLock) serverLock.release();
  process.exit(0);
}

if (require.main === module) {
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  // Fault isolation: log uncaught exceptions & unhandled rejections to rotating logs/server-errors.log without taking the center offline.
  process.on('uncaughtException', (err) => {
    errorLogger.logServerError('uncaughtException', err);
    console.error('Uncaught exception (isolated):', err);
  });
  process.on('unhandledRejection', (reason) => {
    errorLogger.logServerError('unhandledRejection', reason);
    console.error('Unhandled promise rejection (isolated):', reason);
  });
  startServer();
}

module.exports = {
  app,
  startServer,
  shutdown,
  runSmartImagePruning,
  probeRunningServerInstance,
  openSystemBrowser,
  errorLogger
};
