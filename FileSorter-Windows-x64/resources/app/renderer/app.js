'use strict';

(() => {
  const api = window.fileSorter || null;

  const STRENGTH = {
    0.9: { label: 'Strict', hint: 'Existing folders need near-identical names. Other files get a new folder.' },
    0.8: { label: 'Balanced', hint: 'Existing folders can have extra words, dates or small typos.' },
    0.7: { label: 'Loose', hint: 'A wider net for existing folders. Review the plan closely before moving.' }
  };

  const ICONS = {
    check: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4.6 10.4 3.4 3.4 7.4-7.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    warning: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.2 17 15a1 1 0 0 1-.9 1.5H3.9A1 1 0 0 1 3 15L10 3.2Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8v3.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="10" cy="13.8" r=".95" fill="currentColor"/></svg>',
    alert: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m7.4 7.4 5.2 5.2m0-5.2-5.2 5.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    folderSmall: '<svg class="select-icon select-folder" viewBox="0 0 20 20" aria-hidden="true"><path d="M2.6 6.5a2 2 0 0 1 2-2h3.5c.5 0 1 .2 1.4.6l1.1 1.2h4.8a2 2 0 0 1 2 2v5.8a2 2 0 0 1-2 2H4.6a2 2 0 0 1-2-2Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    chevron: '<svg class="select-icon select-chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 7.8 4.5 4.5 4.5-4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    arrow: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11m0 0-4.2-4.2M15 10l-4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  const TONE_BY_EXTENSION = {
    pdf: 'pdf',
    png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image', svg: 'image', heic: 'image', tif: 'image', tiff: 'image',
    doc: 'doc', docx: 'doc', txt: 'doc', rtf: 'doc', md: 'doc', odt: 'doc', pages: 'doc',
    xls: 'sheet', xlsx: 'sheet', csv: 'sheet', ods: 'sheet', numbers: 'sheet',
    ppt: 'slides', pptx: 'slides', odp: 'slides', key: 'slides',
    zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive', gz: 'archive',
    mp3: 'media', wav: 'media', flac: 'media', m4a: 'media', mp4: 'media', mov: 'media', avi: 'media', mkv: 'media', webm: 'media',
    js: 'code', ts: 'code', json: 'code', html: 'code', css: 'code', py: 'code', xml: 'code', yml: 'code', yaml: 'code'
  };

  const state = {
    threshold: 0.8,
    recursive: true,
    scanning: false,
    busy: false,
    scan: null,
    rows: [],
    folders: [],
    folderMap: new Map(),
    selected: new Set(),
    filter: 'all',
    notice: null,
    undoAvailable: false,
    resultRoot: null
  };

  let scanSeq = 0;
  let toastTimer = null;
  let toastHideTimer = null;
  let rowRefs = new Map();
  const el = {};

  const byId = (id) => document.getElementById(id);

  function cacheElements() {
    [
      'folderInput', 'pathInputWrap', 'browseBtn', 'strengthControl', 'strengthHint', 'recursiveToggle',
      'emptyChooseBtn', 'noFilesChooseBtn', 'noFilesText', 'showAllBtn',
      'helpBtn', 'helpDialog', 'helpCloseBtn', 'helpDoneBtn',
      'stats', 'statReady', 'statReview', 'statUnmatched',
      'planSub', 'filterTabs', 'rescanBtn', 'emptyIdle', 'emptyNoFiles', 'emptyFilter',
      'tableWrap', 'tableHead', 'selectAllCheck', 'rows', 'scanOverlay', 'scanLabel',
      'planFoot', 'selectionSummary', 'footNote', 'moveBtn', 'moveBtnLabel',
      'noticeBar', 'noticeIcon', 'noticeText', 'noticeUndoBtn', 'noticeCloseBtn',
      'toast', 'toastIcon', 'toastText',
      'resultDialog', 'resultIcon', 'resultTitle', 'resultText', 'resultDetails', 'resultUndoBtn', 'resultViewBtn', 'resultDoneBtn'
    ].forEach((id) => { el[id] = byId(id); });
  }

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = bytes / 1024;
    let index = 0;
    while (value >= 1024 && index < units.length - 1) {
      value /= 1024;
      index += 1;
    }
    return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
  }

  function folderLabel(relPath) {
    return String(relPath || '').split('/').join(' / ');
  }

  function percentText(score) {
    return `${Math.round((Number(score) || 0) * 100)}%`;
  }

  function fileTone(ext) {
    return TONE_BY_EXTENSION[ext] || 'generic';
  }

  function fileTileLabel(ext) {
    return ext ? ext.toUpperCase().slice(0, 4) : 'FILE';
  }

  function groupOf(row) {
    return row.isManual ? 'ready' : row.autoStatus;
  }

  function getCounts() {
    const counts = { ready: 0, review: 0, unmatched: 0 };
    for (const row of state.rows) counts[groupOf(row)] += 1;
    return counts;
  }

  function visibleRows() {
    if (state.filter === 'all') return state.rows;
    return state.rows.filter((row) => groupOf(row) === state.filter);
  }

  function findRow(id) {
    return state.rows.find((row) => row.id === id) || null;
  }

  function makeUniqueName(name, taken) {
    if (!taken.has(name.toLowerCase())) return name;
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 ? name.slice(dot) : '';
    const stem = ext ? name.slice(0, -ext.length) : name;
    let index = 2;
    let candidate;
    do {
      candidate = `${stem} (${index})${ext}`;
      index += 1;
    } while (taken.has(candidate.toLowerCase()));
    return candidate;
  }

  function recomputeConflicts() {
    const takenByFolder = new Map();
    for (const folder of state.folders) {
      takenByFolder.set(folder.path, new Set((folder.occupied || []).map((name) => name.toLowerCase())));
    }

    for (const row of state.rows) {
      row.finalName = null;
      row.conflict = false;
    }

    for (const row of state.rows) {
      if (!row.destinationPath || !state.selected.has(row.id)) continue;
      let taken = takenByFolder.get(row.destinationPath);
      if (!taken) {
        taken = new Set();
        takenByFolder.set(row.destinationPath, taken);
      }
      const finalName = makeUniqueName(row.name, taken);
      taken.add(finalName.toLowerCase());
      row.finalName = finalName;
      row.conflict = finalName !== row.name;
    }
  }

  /* Toast and notice */

  function showToast(message, type = 'info') {
    window.clearTimeout(toastTimer);
    window.clearTimeout(toastHideTimer);
    el.toast.hidden = false;
    el.toast.className = `toast toast-${type}`;
    el.toastIcon.innerHTML = type === 'error' ? ICONS.alert : type === 'warning' ? ICONS.warning : ICONS.check;
    el.toastText.textContent = message;
    void el.toast.offsetWidth;
    el.toast.classList.add('is-visible');
    const duration = type === 'error' ? 6500 : type === 'warning' ? 5200 : 3800;
    toastTimer = window.setTimeout(() => {
      el.toast.classList.remove('is-visible');
      toastHideTimer = window.setTimeout(() => { el.toast.hidden = true; }, 230);
    }, duration);
  }

  function renderNotice() {
    const notice = state.notice;
    if (!notice) {
      el.noticeBar.hidden = true;
      return;
    }
    el.noticeBar.hidden = false;
    el.noticeBar.className = `notice-bar notice-${notice.tone || 'success'}`;
    el.noticeIcon.innerHTML = notice.tone === 'success' ? ICONS.check : ICONS.warning;
    el.noticeText.textContent = notice.text;
    el.noticeUndoBtn.hidden = !(notice.canUndo && state.undoAvailable);
    el.noticeUndoBtn.disabled = state.busy || state.scanning;
  }

  /* Setup controls */

  function renderSetupControls() {
    const locked = state.scanning || state.busy;
    const copy = STRENGTH[state.threshold];

    el.strengthControl.querySelectorAll('.segment').forEach((button) => {
      const active = Number(button.dataset.threshold) === state.threshold;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-checked', active ? 'true' : 'false');
      button.disabled = locked;
    });
    el.strengthHint.textContent = copy.hint;
    el.recursiveToggle.checked = state.recursive;
    el.recursiveToggle.disabled = locked;
    el.folderInput.readOnly = locked;
    el.browseBtn.disabled = locked;
    el.emptyChooseBtn.disabled = locked;
    el.noFilesChooseBtn.disabled = locked;
    el.rescanBtn.disabled = locked;
  }

  function setThreshold(value) {
    if (!STRENGTH[value] || state.scanning || state.busy || state.threshold === value) return;
    state.threshold = value;
    renderSetupControls();
    if (state.scan) scanFolder(state.scan.root);
  }

  function markInvalid(invalid) {
    el.pathInputWrap.classList.toggle('is-invalid', invalid);
    el.folderInput.setAttribute('aria-invalid', invalid ? 'true' : 'false');
  }

  /* Scanning */

  function applyPlan(plan) {
    state.scan = plan;
    state.folders = (plan.destinations || []).map((folder) => ({
      ...folder,
      occupied: Array.isArray(folder.occupied) ? folder.occupied : []
    }));
    state.folderMap = new Map(state.folders.map((folder) => [folder.path, folder]));
    state.rows = (plan.files || []).map((file) => ({
      id: file.id,
      name: file.name,
      path: file.path,
      size: file.size,
      ext: file.ext || '',
      autoStatus: file.status,
      suggestedPath: file.suggestedPath || null,
      destinationPath: file.suggestedPath || null,
      runnerUpPath: file.runnerUpPath || null,
      score: typeof file.score === 'number' ? file.score : 0,
      createsFolder: Boolean(file.createsFolder),
      isManual: false,
      finalName: null,
      conflict: false
    }));
    state.selected = new Set(
      state.rows.filter((row) => row.autoStatus === 'ready' && row.destinationPath).map((row) => row.id)
    );
    state.filter = 'all';
    recomputeConflicts();
  }

  async function scanFolder(pathArg) {
    const raw = String(pathArg ?? el.folderInput.value).trim();
    if (!raw) {
      markInvalid(true);
      showToast('Choose a folder first.', 'error');
      el.folderInput.focus();
      return false;
    }
    if (!api) {
      showToast('Folder access is available in the File Sorter desktop app.', 'error');
      return false;
    }

    const seq = ++scanSeq;
    state.scanning = true;
    markInvalid(false);
    renderAll();

    try {
      const plan = await api.scanFolder({
        folderPath: raw,
        threshold: state.threshold,
        recursive: state.recursive
      });
      if (seq !== scanSeq) return false;
      applyPlan(plan);
      el.folderInput.value = plan.root;
      if (plan.warnings && plan.warnings.length) {
        showToast(plan.warnings[0], 'warning');
      }
      return true;
    } catch (error) {
      if (seq !== scanSeq) return false;
      state.scan = null;
      state.rows = [];
      state.folders = [];
      state.folderMap = new Map();
      state.selected.clear();
      state.filter = 'all';
      rowRefs.clear();
      el.folderInput.value = raw;
      markInvalid(true);
      showToast(error && error.message ? error.message : 'Could not scan that folder.', 'error');
      return false;
    } finally {
      if (seq === scanSeq) {
        state.scanning = false;
        renderAll();
      }
    }
  }

  async function chooseFolder() {
    if (state.scanning || state.busy) return;
    if (!api) {
      showToast('Folder access is available in the File Sorter desktop app.', 'error');
      return;
    }
    try {
      const chosen = await api.chooseFolder();
      if (!chosen) return;
      el.folderInput.value = chosen;
      await scanFolder(chosen);
    } catch (error) {
      showToast(error && error.message ? error.message : 'Could not open the folder picker.', 'error');
    }
  }

  /* Rendering */

  function renderAll() {
    renderSetupControls();
    renderStats();
    renderNotice();
    renderPlan();
  }

  function renderStats() {
    const counts = getCounts();
    el.statReady.textContent = String(counts.ready);
    el.statReview.textContent = String(counts.review);
    el.statUnmatched.textContent = String(counts.unmatched);
    el.stats.classList.toggle('is-idle', !state.scan);
  }

  function renderPlan() {
    const hasScan = Boolean(state.scan);
    const counts = getCounts();

    if (!hasScan) {
      el.planSub.textContent = 'Choose a folder to see the plan.';
      el.planSub.title = '';
    } else {
      const existingCount = state.folders.filter((folder) => !folder.isNew).length;
      const newCount = state.folders.length - existingCount;
      const parts = [];
      if (existingCount > 0) parts.push(`${existingCount} existing folder${existingCount === 1 ? '' : 's'}`);
      if (newCount > 0) parts.push(`${newCount} new folder${newCount === 1 ? '' : 's'}`);
      el.planSub.textContent = `“${state.scan.name}” · ${parts.join(' · ') || 'no loose files'}`;
      el.planSub.title = state.scan.root;
    }

    el.rescanBtn.hidden = !hasScan;
    el.rescanBtn.disabled = state.scanning || state.busy;

    const showTabs = hasScan && state.rows.length > 0;
    el.filterTabs.hidden = !showTabs;
    const tabCounts = { all: state.rows.length, ready: counts.ready, review: counts.review, unmatched: counts.unmatched };
    el.filterTabs.querySelectorAll('.tab').forEach((tab) => {
      const key = tab.dataset.filter;
      const active = key === state.filter;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      const count = tab.querySelector('.tab-count');
      if (count) count.textContent = String(tabCounts[key] || 0);
    });

    let mode = 'idle';
    const visible = visibleRows();
    if (hasScan) {
      if (state.rows.length === 0) mode = 'noFiles';
      else if (visible.length === 0) mode = 'noFilter';
      else mode = 'table';
    }

    el.emptyIdle.hidden = mode !== 'idle';
    el.emptyNoFiles.hidden = mode !== 'noFiles';
    el.emptyFilter.hidden = mode !== 'noFilter';
    el.tableWrap.hidden = mode !== 'table';

    if (mode === 'noFiles') {
      el.noFilesText.textContent = `There are no loose files at the top level of “${state.scan.name}”. Files already inside folders are left alone.`;
    }

    if (mode === 'table') buildTable();
    else {
      el.rows.replaceChildren();
      rowRefs.clear();
    }

    el.planFoot.hidden = !(mode === 'table' || mode === 'noFilter');
    el.scanOverlay.hidden = !state.scanning;
    el.scanLabel.textContent = state.scan ? 'Refreshing folder…' : 'Reading folder…';

    updateHeaderCheckbox();
    updateFooter();
  }

  function buildTable() {
    const fragment = document.createDocumentFragment();
    rowRefs.clear();
    el.rows.replaceChildren();

    for (const row of visibleRows()) {
      const built = createRowElement(row);
      fragment.appendChild(built.element);
      rowRefs.set(row.id, built.refs);
    }
    el.rows.appendChild(fragment);
  }

  function createRowElement(row) {
    const group = groupOf(row);
    const rowEl = document.createElement('div');
    rowEl.className = `row${state.selected.has(row.id) ? ' is-selected' : ''}${row.conflict ? ' has-conflict' : ''}`;
    rowEl.dataset.id = row.id;
    rowEl.dataset.group = group;
    rowEl.setAttribute('role', 'row');

    // Include checkbox
    const checkCell = document.createElement('div');
    checkCell.className = 'cell-check';
    checkCell.setAttribute('role', 'cell');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'row-check';
    checkbox.checked = state.selected.has(row.id);
    checkbox.disabled = !row.destinationPath;
    checkbox.setAttribute('aria-label', `Include ${row.name} in the move`);
    checkCell.appendChild(checkbox);

    // File
    const fileCell = document.createElement('div');
    fileCell.className = 'file-cell';
    fileCell.setAttribute('role', 'cell');
    const tile = document.createElement('span');
    tile.className = `file-tile tone-${fileTone(row.ext)}`;
    tile.setAttribute('aria-hidden', 'true');
    tile.textContent = fileTileLabel(row.ext);
    const fileText = document.createElement('div');
    fileText.className = 'file-text';
    const fileName = document.createElement('span');
    fileName.className = 'file-name';
    fileName.textContent = row.name;
    fileName.title = row.name;
    const fileMeta = document.createElement('span');
    fileMeta.className = 'file-meta';
    fileMeta.textContent = formatSize(row.size);
    fileText.append(fileName, fileMeta);
    fileCell.append(tile, fileText);

    // Arrow
    const arrowCell = document.createElement('div');
    arrowCell.className = 'row-arrow';
    arrowCell.setAttribute('role', 'cell');
    arrowCell.setAttribute('aria-hidden', 'true');
    arrowCell.innerHTML = ICONS.arrow;

    // Destination
    const destCell = document.createElement('div');
    destCell.className = 'dest-cell';
    destCell.setAttribute('role', 'cell');
    const selectWrap = document.createElement('div');
    selectWrap.className = `select-wrap${row.destinationPath ? '' : ' is-empty'}`;
    selectWrap.innerHTML = `${ICONS.folderSmall}${ICONS.chevron}`;

    const select = document.createElement('select');
    select.className = 'dest-select';
    select.setAttribute('aria-label', `Destination folder for ${row.name}`);
    if (!row.destinationPath) {
      select.add(new Option('Choose a folder…', ''));
    }
    for (const folder of state.folders) {
      const prefix = folder.path === row.suggestedPath ? 'Suggested · ' : '';
      const label = folder.isNew
        ? `${prefix}New folder · ${folder.name}`
        : `${prefix}${folderLabel(folder.relPath)}`;
      select.add(new Option(label, folder.path));
    }
    select.value = row.destinationPath || '';
    select.title = row.destinationPath
      ? (state.folderMap.get(row.destinationPath)?.path || '')
      : 'No folder selected';
    selectWrap.appendChild(select);
    destCell.appendChild(selectWrap);

    const hint = document.createElement('div');
    hint.className = 'conflict-hint';
    hint.hidden = !row.conflict;
    if (row.conflict && row.finalName) hint.textContent = conflictText(row.finalName);
    destCell.appendChild(hint);

    // Status
    const statusCell = document.createElement('div');
    statusCell.className = 'status-cell';
    statusCell.setAttribute('role', 'cell');
    const badge = document.createElement('span');
    const destinationName = row.destinationPath
      ? folderLabel(state.folderMap.get(row.destinationPath)?.relPath || '')
      : '';

    if (group === 'ready') {
      const destinationFolder = row.destinationPath ? state.folderMap.get(row.destinationPath) : null;
      if (row.isManual) {
        badge.className = 'badge badge-manual';
        badge.textContent = 'Chosen';
        badge.title = 'You chose this destination folder.';
      } else if (destinationFolder && destinationFolder.isNew) {
        badge.className = 'badge badge-new';
        badge.textContent = 'New folder';
        badge.title = `No existing folder has a close name. File Sorter will make a folder called “${destinationFolder.name}” and move this file into it.`;
      } else {
        badge.className = 'badge badge-ready';
        badge.textContent = `Ready · ${percentText(row.score)}`;
        badge.title = destinationName
          ? `“${destinationName}” is a strong match for this file name.`
          : 'This folder is a strong match for this file name.';
      }
    } else if (group === 'review') {
      badge.className = 'badge badge-review';
      badge.textContent = `Check · ${percentText(row.score)}`;
      const otherName = row.runnerUpPath
        ? folderLabel(state.folderMap.get(row.runnerUpPath)?.relPath || '')
        : 'another folder';
      badge.title = `Close call between “${destinationName}” and “${otherName}”. Choose the folder you want, or leave this file unticked.`;
    } else {
      badge.className = 'badge badge-unmatched';
      badge.textContent = 'No folder name';
      badge.title = 'This file name cannot be used as a folder name. Choose a folder from the list if you want to move this file.';
    }
    statusCell.appendChild(badge);

    rowEl.append(checkCell, fileCell, arrowCell, destCell, statusCell);
    return { element: rowEl, refs: { element: rowEl, checkbox, select, hint } };
  }

  function conflictText(finalName) {
    return `Name in use. Will save as “${finalName}”.`;
  }

  function refreshConflictHints() {
    for (const row of state.rows) {
      const refs = rowRefs.get(row.id);
      if (!refs) continue;
      refs.element.classList.toggle('has-conflict', row.conflict);
      refs.hint.hidden = !(row.conflict && row.finalName);
      refs.hint.textContent = row.conflict && row.finalName ? conflictText(row.finalName) : '';
    }
  }

  function updateHeaderCheckbox() {
    const targets = visibleRows().filter((row) => row.destinationPath);
    const chosen = targets.filter((row) => state.selected.has(row.id)).length;
    el.selectAllCheck.disabled = targets.length === 0;
    el.selectAllCheck.checked = targets.length > 0 && chosen === targets.length;
    el.selectAllCheck.indeterminate = chosen > 0 && chosen < targets.length;
    el.selectAllCheck.setAttribute('aria-label', targets.length
      ? `Select all visible files with a destination (${chosen} of ${targets.length} selected)`
      : 'No selectable files in this view');
  }

  function updateFooter() {
    const total = state.rows.length;
    const chosen = state.rows.filter((row) => state.selected.has(row.id) && row.destinationPath).length;

    el.selectionSummary.textContent = `${chosen} of ${total} file${total === 1 ? '' : 's'} selected`;
    el.footNote.textContent = chosen === 0
      ? 'Tick files above to include them in the move.'
      : 'Nothing moves until you click Move. You can undo right after.';

    if (state.busy) el.moveBtnLabel.textContent = 'Moving…';
    else if (chosen === 0) el.moveBtnLabel.textContent = 'Move files';
    else el.moveBtnLabel.textContent = `Move ${chosen} file${chosen === 1 ? '' : 's'}`;

    el.moveBtn.disabled = chosen === 0 || state.busy || state.scanning;
  }

  /* Selection and destination changes */

  function syncRowSelection(row) {
    const refs = rowRefs.get(row.id);
    const selected = state.selected.has(row.id);
    if (refs) {
      refs.checkbox.checked = selected;
      refs.element.classList.toggle('is-selected', selected);
    }
  }

  function handleRowCheck(row, checked) {
    if (!row.destinationPath) return;
    if (checked) state.selected.add(row.id);
    else state.selected.delete(row.id);
    syncRowSelection(row);
    recomputeConflicts();
    refreshConflictHints();
    updateHeaderCheckbox();
    updateFooter();
  }

  function handleDestinationChange(row, value) {
    const previousGroup = groupOf(row);
    if (value) state.selected.add(row.id);
    else state.selected.delete(row.id);

    row.destinationPath = value || null;
    row.isManual = Boolean(value) && value !== row.suggestedPath;
    const nextGroup = groupOf(row);

    if (previousGroup !== nextGroup && nextGroup === 'ready' && state.filter === previousGroup) {
      state.filter = 'ready';
    }

    recomputeConflicts();
    renderAll();

    const refs = rowRefs.get(row.id);
    if (refs) {
      refs.select.focus();
    } else {
      const activeTab = el.filterTabs.querySelector(`.tab[data-filter="${state.filter}"]`);
      if (activeTab) activeTab.focus();
    }
  }

  function toggleVisibleSelection() {
    const targets = visibleRows().filter((row) => row.destinationPath);
    if (!targets.length) {
      updateHeaderCheckbox();
      return;
    }
    const allSelected = targets.every((row) => state.selected.has(row.id));
    for (const row of targets) {
      if (allSelected) state.selected.delete(row.id);
      else state.selected.add(row.id);
      syncRowSelection(row);
    }
    recomputeConflicts();
    refreshConflictHints();
    updateHeaderCheckbox();
    updateFooter();
  }

  function setFilter(filter) {
    if (!['all', 'ready', 'review', 'unmatched'].includes(filter) || state.filter === filter) return;
    state.filter = filter;
    renderPlan();
  }

  /* Moving files */

  function resultNotice(result) {
    const folders = new Set(result.moved.map((move) => move.destinationDir)).size;
    const created = result.moved.filter((move) => move.createdDir).length;
    let text = `Moved ${result.moved.length} file${result.moved.length === 1 ? '' : 's'} into ${folders} folder${folders === 1 ? '' : 's'}.`;
    if (created) text += ` Made ${created} new folder${created === 1 ? '' : 's'}.`;
    if (result.failed.length) {
      text += ` ${result.failed.length} file${result.failed.length === 1 ? '' : 's'} could not be moved.`;
    }
    return { tone: result.failed.length ? 'warning' : 'success', text, canUndo: true };
  }

  async function moveSelected() {
    if (state.busy || state.scanning || !state.scan || !api) return;
    const selectedRows = state.rows.filter((row) => state.selected.has(row.id) && row.destinationPath);
    if (!selectedRows.length) return;

    const root = state.scan.root;
    state.resultRoot = root;
    state.busy = true;
    renderAll();

    let result;
    try {
      result = await api.moveFiles({
        root,
        moves: selectedRows.map((row) => ({ source: row.path, destinationDir: row.destinationPath }))
      });
    } catch (error) {
      state.busy = false;
      renderAll();
      showToast(error && error.message ? error.message : 'Could not move the files.', 'error');
      return;
    }

    if (result.moved.length > 0) {
      state.undoAvailable = true;
      state.notice = resultNotice(result);
    }

    await scanFolder(root);
    state.busy = false;
    renderAll();
    showResultDialog(result);
  }

  function appendResultDetail(parts) {
    const item = document.createElement('li');
    for (const part of parts) {
      const node = document.createElement(part.bold ? 'strong' : 'span');
      node.textContent = part.text;
      item.appendChild(node);
    }
    return item;
  }

  function showResultDialog(result) {
    const { moved, failed } = result;
    const total = moved.length + failed.length;
    const renamed = moved.filter((move) => move.renamed);
    const createdCount = moved.filter((move) => move.createdDir).length;
    const folderCount = new Set(moved.map((move) => move.destinationDir)).size;
    const tone = failed.length ? (moved.length ? 'warning' : 'error') : 'success';

    el.resultIcon.className = `result-icon tone-${tone}`;
    el.resultIcon.innerHTML = tone === 'success' ? ICONS.check : ICONS.warning;

    if (moved.length > 0 && failed.length === 0) {
      el.resultTitle.textContent = 'All sorted.';
      let text = `Moved ${moved.length} file${moved.length === 1 ? '' : 's'} into ${folderCount} folder${folderCount === 1 ? '' : 's'}.`;
      if (createdCount) {
        text += ` Made ${createdCount} new folder${createdCount === 1 ? '' : 's'} from file names.`;
      }
      if (renamed.length) {
        text += ` ${renamed.length} file name${renamed.length === 1 ? ' was' : 's were'} already in use, so ${renamed.length === 1 ? 'it was' : 'they were'} saved with a number.`;
      }
      el.resultText.textContent = text;
    } else if (moved.length > 0) {
      el.resultTitle.textContent = `Moved ${moved.length} of ${total} files.`;
      el.resultText.textContent = `${failed.length} file${failed.length === 1 ? '' : 's'} stayed in the first folder. You can undo the successful moves or fix the problem and scan again.`;
    } else {
      el.resultTitle.textContent = 'Nothing was moved.';
      el.resultText.textContent = `None of the ${total} file${total === 1 ? '' : 's'} could be moved. The details below show what went wrong.`;
    }

    const details = [];
    for (const move of renamed.slice(0, 4)) {
      details.push(appendResultDetail([{ text: move.fromName, bold: true }, { text: ` saved as ${move.toName}` }]));
    }
    if (renamed.length > 4) {
      details.push(appendResultDetail([{ text: `${renamed.length - 4} more renamed file${renamed.length - 4 === 1 ? '' : 's'}.` }]));
    }
    for (const failure of failed.slice(0, 5)) {
      details.push(appendResultDetail([{ text: failure.name || 'File', bold: true }, { text: ` — ${failure.error}` }]));
    }
    if (failed.length > 5) {
      details.push(appendResultDetail([{ text: `${failed.length - 5} more file${failed.length - 5 === 1 ? '' : 's'} could not be moved.` }]));
    }

    el.resultDetails.replaceChildren(...details);
    el.resultDetails.hidden = details.length === 0;

    el.resultUndoBtn.hidden = !(moved.length > 0 && state.undoAvailable);
    el.resultUndoBtn.disabled = state.busy;
    el.resultViewBtn.disabled = moved.length === 0 || state.busy;
    el.resultDoneBtn.disabled = false;

    if (el.resultDialog.open) el.resultDialog.close();
    el.resultDialog.showModal();
    el.resultDoneBtn.focus();
  }

  async function viewFolder(folderPath) {
    if (!api || !folderPath) return;
    try {
      await api.openFolder(folderPath);
    } catch (error) {
      showToast(error && error.message ? error.message : 'Windows could not open the folder.', 'error');
    }
  }

  async function undoLastMove() {
    if (state.busy || state.scanning || !api) return;
    if (el.resultDialog.open) el.resultDialog.close();

    state.busy = true;
    renderAll();

    let result;
    try {
      result = await api.undoLastMove();
    } catch (error) {
      state.busy = false;
      renderAll();
      showToast(error && error.message ? error.message : 'Could not undo the move.', 'error');
      return;
    }

    state.undoAvailable = false;
    const restored = result.restored.length;
    const failed = result.failed.length;

    if (restored > 0 && failed === 0) {
      state.notice = null;
      showToast(`Put ${restored} file${restored === 1 ? '' : 's'} back where ${restored === 1 ? 'it' : 'they'} came from.`, 'success');
    } else if (restored > 0) {
      state.notice = {
        tone: 'warning',
        text: `Put ${restored} file${restored === 1 ? '' : 's'} back. ${failed} could not be restored.`,
        canUndo: false
      };
      showToast(`${failed} file${failed === 1 ? '' : 's'} could not be put back: ${result.failed[0].error}`, 'error');
    } else if (failed > 0) {
      state.notice = null;
      showToast(`Nothing could be put back. ${result.failed[0].error}`, 'error');
    } else {
      state.notice = null;
      showToast('There was nothing to undo.', 'info');
    }

    const rootToScan = state.scan ? state.scan.root : (state.resultRoot || null);
    if (rootToScan) await scanFolder(rootToScan);

    state.busy = false;
    renderAll();
  }

  /* Help and events */

  function openHelp() {
    if (el.helpDialog.open) return;
    el.helpDialog.showModal();
    el.helpDoneBtn.focus();
  }

  function bindEvents() {
    el.browseBtn.addEventListener('click', chooseFolder);
    el.emptyChooseBtn.addEventListener('click', chooseFolder);
    el.noFilesChooseBtn.addEventListener('click', chooseFolder);

    el.folderInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        scanFolder(el.folderInput.value);
      } else if (event.key === 'Escape' && state.scan) {
        el.folderInput.value = state.scan.root;
        markInvalid(false);
      }
    });
    el.folderInput.addEventListener('input', () => markInvalid(false));

    el.strengthControl.addEventListener('click', (event) => {
      const button = event.target.closest('.segment');
      if (!button || button.disabled) return;
      setThreshold(Number(button.dataset.threshold));
    });

    el.recursiveToggle.addEventListener('change', () => {
      if (state.scanning || state.busy) {
        el.recursiveToggle.checked = state.recursive;
        return;
      }
      state.recursive = el.recursiveToggle.checked;
      renderSetupControls();
      if (state.scan) scanFolder(state.scan.root);
    });

    el.rescanBtn.addEventListener('click', () => scanFolder(state.scan ? state.scan.root : el.folderInput.value));

    el.filterTabs.addEventListener('click', (event) => {
      const tab = event.target.closest('.tab');
      if (tab) setFilter(tab.dataset.filter);
    });
    el.showAllBtn.addEventListener('click', () => setFilter('all'));

    el.selectAllCheck.addEventListener('change', toggleVisibleSelection);

    el.rows.addEventListener('change', (event) => {
      const target = event.target;
      const rowEl = target.closest('.row');
      if (!rowEl) return;
      const row = findRow(rowEl.dataset.id);
      if (!row) return;
      if (target.classList.contains('row-check')) {
        handleRowCheck(row, target.checked);
      } else if (target.classList.contains('dest-select')) {
        handleDestinationChange(row, target.value);
      }
    });

    el.moveBtn.addEventListener('click', moveSelected);

    el.noticeUndoBtn.addEventListener('click', undoLastMove);
    el.noticeCloseBtn.addEventListener('click', () => {
      state.notice = null;
      renderNotice();
    });

    el.helpBtn.addEventListener('click', openHelp);
    el.helpCloseBtn.addEventListener('click', () => el.helpDialog.close());
    el.helpDoneBtn.addEventListener('click', () => el.helpDialog.close());
    el.helpDialog.addEventListener('click', (event) => {
      if (event.target === el.helpDialog) el.helpDialog.close();
    });

    el.resultDoneBtn.addEventListener('click', () => el.resultDialog.close());
    el.resultViewBtn.addEventListener('click', async () => {
      const folderPath = state.resultRoot || (el.folderInput.value.trim() || null);
      el.resultDialog.close();
      if (folderPath) await viewFolder(folderPath);
    });
    el.resultUndoBtn.addEventListener('click', undoLastMove);
    el.resultDialog.addEventListener('click', (event) => {
      if (event.target === el.resultDialog) el.resultDialog.close();
    });

    window.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') {
        if (el.helpDialog.open || el.resultDialog.open) return;
        event.preventDefault();
        chooseFolder();
      }
    });
  }

  function init() {
    cacheElements();
    bindEvents();
    renderAll();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
