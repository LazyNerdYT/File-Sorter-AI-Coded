'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { findBestFolder } = require('./matcher');

const RESERVED_FOLDER_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

const SKIP_FILES = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);
const SKIP_FOLDERS = new Set(['$recycle.bin', 'system volume information']);
const MAX_MOVES = 10000;

class UserError extends Error {}

function cleanFolderInput(input) {
  let value = String(input || '').trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function friendlyFsError(error, fallback) {
  const code = error && error.code;
  if (code === 'EACCES' || code === 'EPERM') {
    return 'Permission denied. Close the file if it is open, or choose another folder.';
  }
  if (code === 'EBUSY') return 'The file is open in another program. Close it and try again.';
  if (code === 'ENOENT') return 'The file or folder no longer exists. Scan again to refresh the list.';
  if (code === 'ENOSPC') return 'The disk is full. Free some space and try again.';
  return fallback || (error && error.message) || 'Something went wrong.';
}

function isHiddenName(name) {
  return name.startsWith('.');
}

/**
 * Folder name for a file: the file name without its extension.
 * Characters that Windows does not allow in folder names are replaced.
 */
function folderNameForFile(fileName) {
  const name = String(fileName);
  const dot = name.lastIndexOf('.');
  let stem = dot > 0 ? name.slice(0, dot) : name;
  stem = stem
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/u, '')
    .trim();
  if (!stem || stem === '.' || stem === '..') return null;
  if (RESERVED_FOLDER_NAME.test(stem)) stem = `${stem}_`;
  return stem;
}

function makeUniqueFolderName(name, taken) {
  if (!taken.has(name.toLowerCase())) return name;
  let index = 2;
  let candidate;
  do {
    candidate = `${name} (${index})`;
    index += 1;
  } while (taken.has(candidate.toLowerCase()));
  return candidate;
}

function toRelPath(root, fullPath) {
  return path.relative(root, fullPath).split(path.sep).join('/');
}

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function readFolderNames(folderPath) {
  try {
    return fs.readdirSync(folderPath).map((name) => name.toLowerCase());
  } catch {
    return [];
  }
}

function walkFolders(root, warnings) {
  const folders = [];

  function walk(currentPath, depth) {
    let entries;
    try {
      entries = fs.readdirSync(currentPath, { withFileTypes: true });
    } catch (error) {
      warnings.push(`Could not read "${currentPath}": ${friendlyFsError(error)}`);
      return;
    }

    const children = entries
      .filter((entry) => {
        if (!entry.isDirectory() || entry.isSymbolicLink()) return false;
        if (isHiddenName(entry.name)) return false;
        return !SKIP_FOLDERS.has(entry.name.toLowerCase());
      })
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));

    for (const entry of children) {
      const fullPath = path.join(currentPath, entry.name);
      const relPath = toRelPath(root, fullPath);
      folders.push({
        path: fullPath,
        relPath,
        name: entry.name,
        depth,
        occupied: readFolderNames(fullPath)
      });
      walk(fullPath, depth + 1);
    }
  }

  walk(root, 1);
  return folders;
}

function readLooseFiles(root, warnings) {
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    throw new UserError(friendlyFsError(error, 'Could not read this folder.'));
  }

  const files = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    if (isHiddenName(entry.name) || SKIP_FILES.has(lower)) continue;

    const fullPath = path.join(root, entry.name);
    let size = 0;
    try {
      size = fs.lstatSync(fullPath).size;
    } catch (error) {
      warnings.push(`Could not inspect "${entry.name}": ${friendlyFsError(error)}`);
    }
    files.push({ id: toRelPath(root, fullPath), name: entry.name, path: fullPath, size });
  }

  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  return files;
}

/**
 * Inspect a folder and return a move plan. Nothing is changed on disk.
 */
function scanFolder(folderInput, options = {}) {
  const cleaned = cleanFolderInput(folderInput);
  if (!cleaned) throw new UserError('Choose a folder first.');

  let root;
  try {
    root = fs.realpathSync(path.resolve(cleaned));
  } catch {
    throw new UserError('That folder was not found. Check the path and try again.');
  }

  let stats;
  try {
    stats = fs.statSync(root);
  } catch (error) {
    throw new UserError(friendlyFsError(error, 'Could not open that folder.'));
  }
  if (!stats.isDirectory()) throw new UserError('That path is a file, not a folder.');

  const threshold = Number(options.threshold);
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
    throw new UserError('Match strength is not valid.');
  }
  const recursive = options.recursive !== false;
  const warnings = [];

  let existingFolders = walkFolders(root, warnings);
  if (!recursive) existingFolders = existingFolders.filter((folder) => folder.depth === 1);

  const looseFiles = readLooseFiles(root, warnings);
  const destinations = [...existingFolders];
  const rootTaken = new Set(readFolderNames(root));
  const plannedFolders = new Map();
  const counts = { ready: 0, review: 0, unmatched: 0 };

  const files = looseFiles.map((file) => {
    // First look for an existing folder with the same or a very close name.
    const match = findBestFolder(file.name, existingFolders, threshold);
    let status = match.status;
    let score = match.score;
    let target = match.best ? match.best.folder : null;
    let createsFolder = false;

    // No close folder exists: use a folder with the file's own name (no extension).
    if (status === 'unmatched') {
      const baseName = folderNameForFile(file.name);
      if (baseName) {
        const key = baseName.toLowerCase();
        let planned = plannedFolders.get(key);
        if (!planned) {
          const folderName = makeUniqueFolderName(baseName, rootTaken);
          rootTaken.add(folderName.toLowerCase());
          planned = {
            path: path.join(root, folderName),
            relPath: folderName,
            name: folderName,
            depth: 1,
            occupied: [],
            isNew: true
          };
          plannedFolders.set(key, planned);
          destinations.push(planned);
        }
        target = planned;
        status = 'ready';
        score = 1;
        createsFolder = true;
      }
    }

    counts[status] += 1;

    const dot = file.name.lastIndexOf('.');
    const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : '';

    const hasSuggestion = status !== 'unmatched' && Boolean(target);
    return {
      ...file,
      ext,
      suggestedPath: hasSuggestion ? target.path : null,
      suggestedRelPath: hasSuggestion ? target.relPath : null,
      suggestedName: hasSuggestion ? target.name : null,
      runnerUpPath: match.runnerUp ? match.runnerUp.folder.path : null,
      runnerUpRelPath: match.runnerUp ? match.runnerUp.folder.relPath : null,
      bestGuessPath: match.best ? match.best.folder.path : null,
      score,
      status,
      createsFolder
    };
  });

  return {
    root,
    name: path.basename(root),
    options: { threshold, recursive },
    destinations: destinations.map((folder) => ({
      path: folder.path,
      relPath: folder.relPath,
      name: folder.name,
      depth: folder.depth,
      occupied: folder.occupied,
      isNew: Boolean(folder.isNew)
    })),
    files,
    counts,
    warnings
  };
}

function makeUniqueName(name, taken) {
  if (!taken.has(name.toLowerCase())) return name;
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  let index = 2;
  let candidate;
  do {
    candidate = `${stem} (${index})${ext}`;
    index += 1;
  } while (taken.has(candidate.toLowerCase()));
  return candidate;
}

function validateRoot(rootInput) {
  const cleaned = cleanFolderInput(rootInput);
  if (!cleaned) throw new UserError('No folder is selected.');
  let root;
  try {
    root = fs.realpathSync(path.resolve(cleaned));
    if (!fs.statSync(root).isDirectory()) throw new Error('not a directory');
  } catch {
    throw new UserError('The selected folder is no longer available. Scan again.');
  }
  return root;
}

/**
 * Move files into destination folders below one root folder.
 * Every path is checked again, so a stale or manipulated move list is refused.
 */
function executeMoves(rootInput, moveList) {
  const root = validateRoot(rootInput);
  if (!Array.isArray(moveList)) throw new UserError('The move list is not valid.');
  if (moveList.length > MAX_MOVES) throw new UserError('Too many files in one move.');

  let rootReal;
  try {
    rootReal = fs.realpathSync(root);
  } catch {
    throw new UserError('The selected folder is no longer available. Scan again.');
  }

  const moved = [];
  const failed = [];
  const seenSources = new Set();
  const takenByFolder = new Map();

  for (const move of moveList) {
    const sourceInput = move && move.source;
    const destinationInput = move && move.destinationDir;
    const sourceName = path.basename(String(sourceInput || ''));
    const record = { source: String(sourceInput || ''), name: sourceName, destinationDir: String(destinationInput || '') };

    try {
      const source = path.resolve(String(sourceInput || ''));
      const destinationDir = path.resolve(String(destinationInput || ''));

      if (path.dirname(source) !== root) {
        throw new UserError('Only loose files in the selected folder can be moved.');
      }
      if (seenSources.has(source)) {
        throw new UserError('This file is already in the move list.');
      }
      if (!isInside(root, destinationDir)) {
        throw new UserError('The destination is outside the selected folder.');
      }

      let destinationReal;
      let createdDir = false;
      try {
        destinationReal = fs.realpathSync(destinationDir);
      } catch (realError) {
        if (!realError || realError.code !== 'ENOENT') {
          throw new UserError('The destination folder is not valid.');
        }
        // New folders for single files sit directly inside the selected folder.
        if (path.dirname(destinationDir) !== root) {
          throw new UserError('The destination folder no longer exists. Scan again.');
        }
        try {
          fs.mkdirSync(destinationDir);
          createdDir = true;
          destinationReal = fs.realpathSync(destinationDir);
        } catch (mkdirError) {
          if (mkdirError && mkdirError.code === 'EEXIST') {
            try {
              destinationReal = fs.realpathSync(destinationDir);
            } catch {
              throw new UserError('The destination folder is not valid.');
            }
          } else {
            throw new UserError(friendlyFsError(mkdirError, 'Could not make the new folder.'));
          }
        }
      }
      if (!isInside(rootReal, destinationReal) || !fs.statSync(destinationReal).isDirectory()) {
        if (createdDir) {
          try {
            fs.rmdirSync(destinationReal);
          } catch {
            // Ignore cleanup errors.
          }
        }
        throw new UserError('The destination folder is not valid.');
      }

      let sourceStats;
      try {
        sourceStats = fs.lstatSync(source);
      } catch {
        throw new UserError('The file no longer exists. Scan again to refresh the list.');
      }
      if (!sourceStats.isFile()) throw new UserError('The source is not a file.');

      try {
        if (!takenByFolder.has(destinationDir)) {
          takenByFolder.set(destinationDir, new Set(readFolderNames(destinationDir)));
        }
        const taken = takenByFolder.get(destinationDir);
        const finalName = makeUniqueName(sourceName, taken);
        const target = path.join(destinationDir, finalName);
        let nameToUse = finalName;
        if (fs.existsSync(target)) {
          // Another process may have created the name. Refresh and try once more.
          for (const name of readFolderNames(destinationDir)) taken.add(name);
          nameToUse = makeUniqueName(sourceName, taken);
          if (fs.existsSync(path.join(destinationDir, nameToUse))) {
            throw new UserError('A file with that name already exists in the destination.');
          }
        }

        moveOne(source, destinationDir, nameToUse, sourceName, taken, record, moved, createdDir);
        seenSources.add(source);
      } catch (moveError) {
        if (createdDir) {
          try {
            fs.rmdirSync(destinationDir);
          } catch {
            // Keep the folder if it is not empty.
          }
        }
        throw moveError;
      }
    } catch (error) {
      failed.push({ ...record, error: error instanceof UserError ? error.message : friendlyFsError(error, 'Could not move this file.') });
    }
  }

  return { root, moved, failed };
}

function moveOne(source, destinationDir, finalName, sourceName, taken, record, moved, createdDir) {
  const target = path.join(destinationDir, finalName);
  try {
    fs.renameSync(source, target);
  } catch (error) {
    if (error && error.code === 'EXDEV') {
      try {
        fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
        fs.unlinkSync(source);
      } catch (copyError) {
        try {
          if (fs.existsSync(target)) fs.unlinkSync(target);
        } catch {
          // Ignore cleanup errors.
        }
        throw copyError;
      }
    } else {
      throw error;
    }
  }

  taken.add(finalName.toLowerCase());
  moved.push({
    source,
    fromName: sourceName,
    destinationDir,
    toPath: target,
    toName: finalName,
    renamed: finalName !== sourceName,
    createdDir: Boolean(createdDir),
    ...record,
    name: sourceName
  });
}

/**
 * Put the files from one completed move batch back where they came from.
 */
function undoMoves(batch) {
  if (!batch || !Array.isArray(batch.moves) || !batch.root) {
    return { restored: [], failed: [] };
  }

  const root = validateRoot(batch.root);
  const restored = [];
  const failed = [];
  const moves = [...batch.moves].reverse();

  for (const move of moves) {
    const record = { name: move.fromName || path.basename(move.source || ''), source: move.toPath, destinationDir: path.dirname(move.source || '') };
    try {
      const original = path.resolve(move.source);
      const current = path.resolve(move.toPath);
      if (path.dirname(original) !== root) {
        throw new UserError('The original location is outside the selected folder.');
      }
      if (!isInside(root, path.dirname(current))) {
        throw new UserError('The moved file is outside the selected folder.');
      }
      let exists = false;
      try {
        exists = fs.lstatSync(current).isFile();
      } catch {
        exists = false;
      }
      if (!exists) throw new UserError('The moved file is no longer in its new folder.');

      let originalExists = true;
      try {
        fs.lstatSync(original);
      } catch {
        originalExists = false;
      }
      if (originalExists) throw new UserError('A file with the original name is back in the first folder.');

      try {
        fs.renameSync(current, original);
      } catch (error) {
        if (error && error.code === 'EXDEV') {
          fs.copyFileSync(current, original, fs.constants.COPYFILE_EXCL);
          fs.unlinkSync(current);
        } else {
          throw error;
        }
      }

      if (move.createdDir) {
        // Remove a folder that File Sorter made for this file, if it is empty now.
        try {
          fs.rmdirSync(path.dirname(current));
        } catch {
          // The folder still holds other files, or it is already gone.
        }
      }

      restored.push({ from: current, to: original, name: record.name });
    } catch (error) {
      failed.push({ ...record, error: error instanceof UserError ? error.message : friendlyFsError(error, 'Could not put this file back.') });
    }
  }

  return { restored, failed };
}

module.exports = {
  MAX_MOVES,
  SKIP_FILES,
  SKIP_FOLDERS,
  UserError,
  cleanFolderInput,
  executeMoves,
  folderNameForFile,
  friendlyFsError,
  isInside,
  makeUniqueFolderName,
  makeUniqueName,
  scanFolder,
  undoMoves
};
