'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, screen, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {
  MAX_MOVES,
  UserError,
  cleanFolderInput,
  executeMoves,
  friendlyFsError,
  isInside,
  scanFolder,
  undoMoves
} = require('./src/core/planner');

let mainWindow = null;
let lastScanRoot = null;
let lastUndoBatch = null;
let actionInProgress = false;

function ok(data) {
  return { ok: true, data };
}

function fail(error) {
  if (error instanceof UserError) return { ok: false, error: error.message };
  console.error(error);
  return { ok: false, error: friendlyFsError(error, 'Something went wrong. Try again.') };
}

function handle(channel, handler) {
  ipcMain.handle(channel, async (_event, payload) => {
    try {
      return ok(await handler(payload || {}));
    } catch (error) {
      return fail(error);
    }
  });
}

function samePath(a, b) {
  if (!a || !b) return false;
  const left = path.resolve(a);
  const right = path.resolve(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function registerHandlers() {
  handle('folder:choose', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a folder to tidy',
      buttonLabel: 'Use this folder',
      properties: ['openDirectory'],
      defaultPath: lastScanRoot || app.getPath('documents')
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  handle('sorter:scan', async (payload) => {
    if (actionInProgress) throw new UserError('Wait for the current move to finish.');
    const folderPath = cleanFolderInput(payload.folderPath);
    const threshold = Number(payload.threshold);
    const recursive = payload.recursive !== false;
    const plan = scanFolder(folderPath, { threshold, recursive });
    lastScanRoot = plan.root;
    return plan;
  });

  handle('sorter:move', async (payload) => {
    if (actionInProgress) throw new UserError('A move is already in progress.');
    if (!lastScanRoot) throw new UserError('Choose and scan a folder first.');
    const rootInput = cleanFolderInput(payload.root);
    if (!samePath(rootInput, lastScanRoot)) {
      throw new UserError('This plan is out of date. Scan the folder again before moving files.');
    }
    if (!Array.isArray(payload.moves) || payload.moves.length === 0) {
      throw new UserError('Tick at least one file to move.');
    }
    if (payload.moves.length > MAX_MOVES) throw new UserError('Too many files in one move.');

    const moves = payload.moves.map((move) => ({
      source: String(move && move.source ? move.source : ''),
      destinationDir: String(move && move.destinationDir ? move.destinationDir : '')
    }));

    actionInProgress = true;
    try {
      const result = executeMoves(lastScanRoot, moves);
      if (result.moved.length > 0) {
        lastUndoBatch = { root: result.root, moves: result.moved };
      }
      return result;
    } finally {
      actionInProgress = false;
    }
  });

  handle('sorter:undo', async () => {
    if (actionInProgress) throw new UserError('Wait for the current move to finish.');
    if (!lastUndoBatch) return { restored: [], failed: [] };

    actionInProgress = true;
    try {
      const result = undoMoves(lastUndoBatch);
      lastUndoBatch = null;
      return result;
    } finally {
      actionInProgress = false;
    }
  });

  handle('sorter:open-folder', async (payload) => {
    if (!lastScanRoot) throw new UserError('Choose a folder first.');
    const cleaned = cleanFolderInput(payload.folderPath);
    let real;
    try {
      real = fs.realpathSync(path.resolve(cleaned));
    } catch {
      throw new UserError('That folder is no longer available.');
    }
    const root = fs.realpathSync(lastScanRoot);
    if (!samePath(real, root) && !isInside(root, real)) {
      throw new UserError('That folder is outside the folder File Sorter is working in.');
    }
    const message = await shell.openPath(real);
    if (message) throw new UserError('Windows could not open the folder.');
    return true;
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.max(980, Math.min(1220, workArea.width - 36));
  const height = Math.max(680, Math.min(840, workArea.height - 28));
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 980,
    minHeight: 660,
    show: false,
    backgroundColor: '#F4F0E7',
    title: 'File Sorter',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('FileSorter.App');
    Menu.setApplicationMenu(null);
    registerHandlers();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
