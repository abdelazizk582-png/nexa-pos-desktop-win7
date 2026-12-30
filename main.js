// Nexa POS — تطبيق ويندوز (غلاف Electron حوالين الموقع الشغال)
// - بيفتح https://makhzan-app-2ea4e.web.app فأي نشر جديد بيوصل للتطبيق لوحده (من غير إعادة تسليم).
// - الأوفلاين بيشتغل بنفس الـ Service Worker بتاع الموقع بعد أول فتح أونلاين.
// - الطباعة الصامتة: الريسيت بتروح مباشرة للطابعة المختارة من قائمة «الطباعة».
// - نسخ احتياطي تلقائي في مجلد على الهارد.
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const APP_URL = 'https://makhzan-app-2ea4e.web.app/index.html';
const APP_ORIGIN = new URL(APP_URL).origin;

if (!app.requestSingleInstanceLock()) { app.quit(); }
app.setAppUserModelId('com.nexa.pos');

const cfgFile = () => path.join(app.getPath('userData'), 'desktop-config.json');
function readCfg() { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (e) { return {}; } }
function writeCfg(c) { try { fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); } catch (e) { console.error(e); } }
function setCfg(patch) { writeCfg(Object.assign(readCfg(), patch)); }

let win = null;
const logFile = () => path.join(app.getPath('userData'), 'print-log.txt');
function log(m) { try { fs.appendFileSync(logFile(), new Date().toISOString() + ' ' + m + '\n'); } catch (e) {} }

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600,
    backgroundColor: '#0e1a32', title: 'Nexa POS', show: false, autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL(APP_URL);
  // أول تشغيل من غير إنترنت (قبل ما التطبيق يتحفظ): صفحة فيها زرار إعادة المحاولة
  win.webContents.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) win.loadFile(path.join(__dirname, 'offline.html'));
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(APP_ORIGIN)) return { action: 'allow' };
    shell.openExternal(url); return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(APP_ORIGIN) && !url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); }
  });
  win.on('closed', () => { win = null; });
}

// ---------- أمان: الجسر ده مسموح لصفحات تطبيقنا بس ----------
const trusted = (e) => { try { return !!e.senderFrame && e.senderFrame.url.startsWith(APP_ORIGIN); } catch (x) { return false; } };

// ---------- الطباعة الصامتة ----------
ipcMain.handle('nexa:print-html', async (e, html, kind, popts) => {
  if (!trusted(e)) return { ok: false, error: 'untrusted' };
  if (typeof html !== 'string' || html.length === 0 || html.length > 8 * 1024 * 1024) return { ok: false, error: 'bad-input' };
  const cfg = readCfg();
  const tmp = path.join(os.tmpdir(), 'nexa-print-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.html');
  let w = null;
  try {
    fs.writeFileSync(tmp, html, 'utf8');
    w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
    await new Promise((res, rej) => {
      w.webContents.once('did-finish-load', res);
      w.webContents.once('did-fail-load', (_ev, _c, d) => rej(new Error(d || 'load failed')));
      w.loadFile(tmp);
    });
    await new Promise(r => setTimeout(r, 300));          // وقت لفك صورة اللوجو
    // اختيار الطابعة: المحفوظة (لو لسه موجودة) ← أي طابعة اسمها XP/Xprinter ← الافتراضية
    let printers = [];
    try { printers = await w.webContents.getPrintersAsync(); } catch (x) {}
    const isLabel = kind === 'label', isReceipt = kind === 'receipt';
    let dev = isLabel ? (cfg.labelPrinter || '') : isReceipt ? (cfg.printer || '') : (cfg.docPrinter || '');
    if (dev && !printers.some(p => p.name === dev)) dev = '';
    if (!dev && isReceipt) { const g = printers.find(p => /xp-?80|pos-?80/i.test(p.name)); if (g) dev = g.name; }
    if (!dev && isLabel) { const g = printers.find(p => /xp-?(200|365|235)b?|365b|label|barcode|tsc|zebra|gprinter|gp-/i.test(p.name)); if (g) dev = g.name; }
    log('print kind=' + (kind || 'doc') + ' -> device="' + dev + '" | printers=' + printers.map(p => p.name).join(' | '));
    const opts = {
      silent: cfg.silentPrint !== false, printBackground: true, margins: { marginType: 'none' },
      deviceName: dev, dpi: { horizontal: 203, vertical: 203 },
      pageSize: { width: 80000, height: 297000 },        // بالميكرون: عرض 80مم (الدرايفر بيقص على المحتوى)
    };
    if (isLabel) {                                        // مقاس الملصق الحقيقي من إعدادات التطبيق
      const wm = Number(popts && popts.widthMm), hm = Number(popts && popts.heightMm);
      if (wm >= 20 && wm <= 120 && hm >= 10 && hm <= 200) opts.pageSize = { width: Math.round(wm * 1000), height: Math.round(hm * 1000) };
    } else if (!isReceipt) { delete opts.pageSize; delete opts.dpi; }
    let result = await new Promise(resolve => w.webContents.print(opts, (success, reason) => resolve({ ok: !!success, error: reason || '' })));
    if (!result.ok && opts.silent) {                      // لو الصامتة فشلت نفتح نافذة الطباعة العادية
      log('silent failed: ' + result.error + ' -> dialog');
      opts.silent = false;
      result = await new Promise(resolve => w.webContents.print(opts, (success, reason) => resolve({ ok: !!success, error: reason || '' })));
    }
    return result;
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  } finally {
    try { if (w) w.destroy(); } catch (x) {}
    await fs.promises.unlink(tmp).catch(() => {});
  }
});

// ---------- النسخ الاحتياطي على الهارد ----------
ipcMain.handle('nexa:get-backup-folder', (e) => (trusted(e) ? (readCfg().backupFolder || '') : ''));
ipcMain.handle('nexa:pick-backup-folder', async (e) => {
  if (!trusted(e)) return '';
  const r = await dialog.showOpenDialog(win, { title: 'اختر مجلد النسخ الاحتياطي', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return '';
  setCfg({ backupFolder: r.filePaths[0] });
  return r.filePaths[0];
});
ipcMain.handle('nexa:write-backup', async (e, name, json) => {
  if (!trusted(e)) return false;
  const dir = readCfg().backupFolder;
  if (!dir || typeof json !== 'string' || !/^nexa-[A-Za-z0-9._-]+\.json$/.test(String(name))) return false;
  try { await fs.promises.writeFile(path.join(dir, name), json, 'utf8'); return true; } catch (err) { console.error(err); return false; }
});

// ---------- القائمة (بتظهر بضغطة Alt) ----------
async function buildMenu() {
  let printers = [];
  try { if (win) printers = await win.webContents.getPrintersAsync(); } catch (e) {}
  const cfg = readCfg();
  const template = [
    { label: 'الطباعة', submenu: [
      { label: 'طباعة صامتة (من غير نافذة)', type: 'checkbox', checked: cfg.silentPrint !== false, click: mi => setCfg({ silentPrint: mi.checked }) },
      { type: 'separator' },
      { label: 'طابعة الفواتير (الريسيت)', submenu: [
        { label: 'تلقائي / الافتراضية للنظام', type: 'radio', checked: !cfg.printer, click: () => setCfg({ printer: '' }) },
        ...printers.map(p => ({ label: p.displayName || p.name, type: 'radio', checked: cfg.printer === p.name, click: () => setCfg({ printer: p.name }) })),
      ] },
      { label: 'طابعة الباركود (الملصقات)', submenu: [
        { label: 'تلقائي / الافتراضية للنظام', type: 'radio', checked: !cfg.labelPrinter, click: () => setCfg({ labelPrinter: '' }) },
        ...printers.map(p => ({ label: p.displayName || p.name, type: 'radio', checked: cfg.labelPrinter === p.name, click: () => setCfg({ labelPrinter: p.name }) })),
      ] },
      { label: 'طابعة التقارير والشهادات (A4)', submenu: [
        { label: 'الافتراضية للنظام', type: 'radio', checked: !cfg.docPrinter, click: () => setCfg({ docPrinter: '' }) },
        ...printers.map(p => ({ label: p.displayName || p.name, type: 'radio', checked: cfg.docPrinter === p.name, click: () => setCfg({ docPrinter: p.name }) })),
      ] },
      { type: 'separator' },
      { label: 'فتح سجل الطباعة', click: () => shell.openPath(logFile()) },
      { label: 'تحديث قائمة الطابعات', click: () => buildMenu() },
    ] },
    { label: 'التطبيق', submenu: [
      { label: 'إعادة تحميل', accelerator: 'F5', click: () => win && win.webContents.reload() },
      { label: 'ملء الشاشة', accelerator: 'F11', click: () => win && win.setFullScreen(!win.isFullScreen()) },
      { label: 'فتح مجلد بيانات التطبيق', click: () => shell.openPath(app.getPath('userData')) },
      { role: 'toggleDevTools', label: 'أدوات المطوّر' },
      { type: 'separator' },
      { role: 'quit', label: 'خروج' },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.whenReady().then(() => {
  // الكاميرا (مسح الباركود) والإشعارات لموقعنا بس
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    const okPerm = ['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen'].includes(permission);
    cb(okPerm && String((details && details.requestingUrl) || '').startsWith(APP_ORIGIN));
  });
  createWindow();
  buildMenu();
});
