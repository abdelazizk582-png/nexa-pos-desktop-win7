// الجسر بين صفحة Nexa POS وتطبيق ويندوز — بيكشف دوال محددة بس (مفيش وصول مباشر لـ Node)
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('nexaDesktop', {
  isDesktop: true,
  printHtml: (html, kind, opts) => ipcRenderer.invoke('nexa:print-html', html, kind, opts),
  getBackupFolder: () => ipcRenderer.invoke('nexa:get-backup-folder'),
  pickBackupFolder: () => ipcRenderer.invoke('nexa:pick-backup-folder'),
  writeBackup: (name, json) => ipcRenderer.invoke('nexa:write-backup', name, json),
});
