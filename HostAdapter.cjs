// Platform adapter for the original Eduba host. The Electron package is not loaded.
const {EventEmitter} = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const {fileURLToPath} = require('node:url');
const util = require('node:util');
const compactPdf = (...args) => require('./runtime/compact-pdf.cjs').compactPdf(...args);

const {migrateLibrary} = require('./native-migration.cjs');
const root = process.env.EDUBA_NATIVE_VAULT;
if (!root || !path.isAbsolute(root)) throw Error('A native Library directory is required.');
process.env.FOLIO_TEST_DATA = root;
delete process.env.VITE_DEV_SERVER_URL;
console.log = (...args) => process.stderr.write(util.format(...args) + '\n');
const wire = value => process.stdout.write(JSON.stringify(value) + '\n');
let sequence = 0;
const outbound = new Map();
function ask(action, args) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    outbound.set(id, {resolve, reject});
    wire({request: id, action, args});
  });
}

const ipcMain = new EventEmitter();
const invocations = new Map();
ipcMain.handle = (channel, callback) => invocations.set(channel, callback);
// The reader WebView is nonpersistent. Keep numeric page breaks in the local
// vault, outside the synced books directory, and serialize writes across tabs.
const layoutDirectory = path.join(root, 'layout-cache');
function layoutFile(key) {
  const id = require('node:crypto').createHash('sha256').update(key).digest('hex');
  return path.join(layoutDirectory, id + '.json');
}
ipcMain.handle('read-layout', async (_, key) => {
  try {
    return JSON.parse(await fs.readFile(layoutFile(key), 'utf8'));
  } catch { return null; }
});
let layoutWrites = Promise.resolve();
ipcMain.handle('save-layout', (_, key, plan) => {
  const data = JSON.stringify(plan);
  if (data.length > 4000000) return false;
  layoutWrites = layoutWrites.then(async () => {
    await fs.mkdir(layoutDirectory, {recursive:true});
    const destination = layoutFile(key);
    await fs.writeFile(destination + '.tmp', data, {mode:0o600});
    await fs.rename(destination + '.tmp', destination);
    const names = (await fs.readdir(layoutDirectory)).filter(name => /^[a-f0-9]{64}\.json$/.test(name));
    if (names.length > 12) {
      const files = await Promise.all(names.map(async name => {
        const file = path.join(layoutDirectory,name);
        return {file,time:(await fs.stat(file)).mtimeMs};
      }));
      files.sort((a,b) => b.time-a.time);
      for (const entry of files.slice(12)) await fs.unlink(entry.file);
    }
    return true;
  }).catch(() => false);
  return layoutWrites;
});
const resources = new Map();
const protocol = {
  registerSchemesAsPrivileged() {},
  handle(scheme, callback) { resources.set(scheme, callback); }
};
const app = new EventEmitter();
let quitting = false;
Object.assign(app, {
  whenReady: async () => {
    const sources = JSON.parse(process.env.EDUBA_NATIVE_MIGRATION_SOURCES || "[]");
    if (sources.length) await migrateLibrary(root, sources);
  },
  requestSingleInstanceLock: () => true, // AppKit host takes an exclusive flock before launching us.
  isPackaged: true,
  getPath: key => key === 'downloads' ? path.join(os.homedir(), 'Downloads')
    : key === 'documents' ? path.join(os.homedir(), 'Documents') : root,
  setPath() {}, setName() {}, getFileIcon: async () => emptyImage,
  exit: status => process.exit(status),
  quit() {
    if (quitting) return;
    quitting = true;
    const event = {defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }};
    app.emit('before-quit', event);
    quitting = false;
    if (!event.defaultPrevented) process.stdout.write(JSON.stringify({quit: true}) + "\n", () => process.exit(0));
  }
});
const emptyImage = {isEmpty: () => true, resize() { return this; }};
const nativeImage = {
  createEmpty: () => emptyImage,
  createFromPath: file => ({file, isEmpty: () => false, resize() { return this; }}),
  createFromDataURL: data => ({data, isEmpty: () => false, resize() { return this; }})
};

const windowList = new Map();
let windowID = 0;
class BrowserWindow extends EventEmitter {
  constructor() {
    super();
    this.id = ++windowID;
    windowList.set(this.id, this);
    this.webContents = Object.assign(new EventEmitter(), {
      id: this.id,
      send: (channel, data) => wire({event: channel, data}),
      getZoomFactor: () => 1, setZoomLevel() {},
      isDestroyed: () => !windowList.has(this.id),
      startDrag: data => wire({drag: {files: data.files || [data.file], icon: data.icon?.file || data.icon?.data}})
    });
    this.webContents.executeJavaScript = async script => {
      if (script !== 'window.__edubaPrintReady' || !this.printPage) throw Error('Unexpected host script.');
    };
    this.webContents.printToPDF = async () => {
      const stage = await fs.mkdtemp(path.join(root,'native-print-'));
      const capture = async isolated => {
        const destination = path.join(stage,isolated ? 'isolated.pdf' : 'shared.pdf');
        await ask('print', {id:this.id, isolated, destination});
        return fs.readFile(destination);
      };
      try {
        try { return Buffer.from(await compactPdf(await capture(false), true)); }
        catch (error) {
          console.error('Shared PDF capture unavailable:', error.message);
          // Use independently tagged bands for unsupported Quartz output.
          const isolated = await capture(true);
          try { return Buffer.from(await compactPdf(isolated)); }
          catch (error) { console.error('PDF resource compaction failed:', error.message); return isolated; }
        }
      } finally {
        await fs.rm(stage,{recursive:true,force:true}).catch(error=>console.error('Print cleanup:',error.message));
      }
    };
  }
  static getAllWindows() { return [...windowList.values()].filter(window => !window.printPage); }
  static getFocusedWindow() { return this.getAllWindows()[0]; }
  static fromWebContents(contents) { return windowList.get(contents.id); }
  async loadFile(filename) {
    if (path.basename(filename) === 'print.html') {
      this.printPage = true;
    } else {
      wire({ready: true});
    }
  }
  destroy() { windowList.delete(this.id); }
  close() {
    const event = {defaultPrevented:false, preventDefault() { this.defaultPrevented = true; }};
    this.emit('close',event);
    if (!event.defaultPrevented) wire({windowVisibility:'hide'});
  }
  isDestroyed() { return !windowList.has(this.id); }
  isFocused() { return !!windowState.focused; }
  isVisible() { return !!windowState.visible; }
  isMinimized() { return !!windowState.minimized; }
  isFullScreen() { return !this.printPage && !!windowState.fullscreen; }
  show() { wire({windowVisibility:'show'}); }
  focus() { this.show(); }
  restore() { this.show(); }
  getBounds() { return windowState.bounds; }
  getContentBounds() { return this.getBounds(); }
}
const primary = {id: 1, workArea: {x: 0,y: 0,width: 1440,height: 900}, bounds: {y: 0}, size: {width:1440,height:900}};
const screen = {getPrimaryDisplay: () => primary, getAllDisplays: () => [primary],
  getDisplayMatching: () => primary, getCursorScreenPoint: () => ({x:-1,y:-1})};
let windowState = {bounds:{x:0,y:0,width:1100,height:800}};
let menuTemplate = [];
function menuDescription({label,role,type,checked,submenu,accelerator,visible,click}) {
  return {label,role,type,checked,accelerator,visible,click:!!click,submenu:submenu?.map(menuDescription)};
}
const Menu = {
  setApplicationMenu(template) {
    menuTemplate = template;
    wire({menu:template.map(menuDescription)});
  },
  buildFromTemplate: value => value
};
function menuAction([group, index]) {
  const item = menuTemplate[group]?.submenu?.[index];
  if (!item?.click) return;
  if (item.type === 'checkbox') item.checked = !item.checked;
  item.click(item, BrowserWindow.getFocusedWindow());
}
const options = args => args.at(-1);
const dialog = {
  showOpenDialog: (...args) => ask('open', options(args)),
  showSaveDialog: (...args) => ask('save', options(args)),
  showMessageBox: (...args) => ask('alert', options(args)),
  showErrorBox: (message, detail) => wire({startupError: {message, detail}})
};
const shell = {
  openExternal: url => ask('external', {url}),
  showItemInFolder: file => wire({reveal: file})
};
class ShareMenu {
  constructor({filePaths}) { this.files = filePaths; }
  popup() { wire({share: this.files}); }
}
const net = {
  async fetch(url) {
    const file = fileURLToPath(url);
    const mime = {jpg:'image/jpeg', png:'image/png', gif:'image/gif', webp:'image/webp', svg:'image/svg+xml', bmp:'image/bmp'};
    return new Response(await fs.readFile(file), {headers:{'Content-Type':mime[path.extname(file).slice(1)] || 'application/octet-stream'}});
  }
};

function sender(id) {
  const window = id == null ? BrowserWindow.getAllWindows()[0] : windowList.get(id);
  if (!window) throw Error('Native window is not ready.');
  return {sender: window.webContents};
}
async function importData(files) {
  const stage = await fs.mkdtemp(path.join(root, 'native-drop-'));
  try {
    const paths = [];
    for (const [index, entry] of files.entries()) {
      if (typeof entry.name !== 'string' || typeof entry.data !== 'string') throw Error('Invalid drop.');
      const leaf = path.basename(entry.name);
      if (!leaf || leaf === '.' || leaf === '..') throw Error('Invalid filename.');
      const directory = path.join(stage, String(index));
      await fs.mkdir(directory);
      const file = path.join(directory, leaf);
      await fs.writeFile(file, Buffer.from(entry.data, 'base64'));
      paths.push(file);
    }
    return await invocations.get('import-dropped')(sender(), paths);
  } finally { await fs.rm(stage, {recursive: true, force: true}); }
}
const input = readline.createInterface({input: process.stdin, crlfDelay: Infinity});
input.on('line', async line => {
  let message;
  try {
    message = JSON.parse(line);
    if (message.response != null) {
      const pending = outbound.get(message.response);
      outbound.delete(message.response);
      if (message.error) pending?.reject(Error(message.error));
      else pending?.resolve(message.value);
      return;
    }
    let value;
    if (message.action === 'invoke') {
      const handler = invocations.get(message.channel);
      if (!handler) throw Error('Unknown native operation.');
      value = await handler(sender(message.window), ...message.args);
      if (value instanceof ArrayBuffer) value = Buffer.from(value).toString('base64');
    } else if (message.action === 'emit') {
      ipcMain.emit(message.channel, sender(), ...message.args);
    } else if (message.action === 'resource') {
      const callback = resources.get(new URL(message.url).protocol.slice(0,-1));
      if (!callback) throw Error('Resource scheme unavailable.');
      const response = await callback(new Request(message.url));
      value = {status: response.status, headers: Object.fromEntries(response.headers),
               data: Buffer.from(await response.arrayBuffer()).toString('base64')};
    } else if (message.action === 'importData') {
      value = await importData(message.files);
    } else if (message.action === 'openFiles') {
      for (const file of message.files) app.emit('open-file', {preventDefault(){}}, file);
    } else if (message.action === 'menuAction') {
      menuAction(message.path);
    } else if (message.action === 'windowState') {
      windowState = message.state;
    } else if (message.action === 'focus') {
      BrowserWindow.getFocusedWindow()?.emit('focus');
    } else if (message.action === 'closeWindow') {
      BrowserWindow.getAllWindows()[0]?.close();
    } else if (message.action === 'quit') {
      app.quit();
    } else throw Error('Unknown adapter operation.');
    if (message.id != null) wire({reply: message.id, value: value ?? null});
  } catch (error) {
    if (message?.id != null) wire({reply: message.id, error: error.message});
    else console.error(error);
  }
});
input.on('close', () => { app.quit(); setTimeout(() => process.exit(1), 3000).unref(); });

module.exports = {app, BrowserWindow, dialog, ipcMain, Menu, screen, nativeImage, ShareMenu, shell, protocol, net};
