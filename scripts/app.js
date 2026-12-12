import { collectCollapsibleIds, createDownloadName, getJsonPath, stringifyNodeValue } from "./json-core.js";
import { createSourceLineNumbers, getSourceSizeLabel, shouldAutoFormatSource } from "./large-file.js";
import { computeSyncedScrollTop } from "./scroll-sync.js";
import { fetchLatestRelease, getCurrentExtensionVersion, isNewerVersion } from "./update-check.js";
import {
  addDocument, applyFormatResult, canExport, createWorkspace, formatDocument, getActiveDocument,
  hydrateWorkspace, markDocumentSaved, removeDocument, replaceDocument, selectDocument,
  updateDocumentSource, updateDocumentTitle
} from "./workspace-core.js";
import { clearStoredDocuments, deleteStoredDocument, loadStoredDocuments, saveStoredDocument } from "./storage.js";
import { createFormatQueue } from "./format-queue.js";
import { createTreeView } from "./tree-view.js";
import { openDiff } from "./diff-view.js";
import { bindSettings, settings, t } from "./settings.js";
import { readJsonPage } from "./page-detection.js";

const ui = Object.fromEntries(Array.from(document.querySelectorAll("[id]"), el => [el.id, el]));
const queue = createFormatQueue();
const positions = new Map();
const undo = new Map();
const saving = new Set();
let workspace = createWorkspace();
let syncing = false;
let renaming = null;
let searchTimer;
let sourceFrame;
const active = () => getActiveDocument(workspace);
const findDocument = id => workspace.documents.find(doc => doc.id === id);
const replace = doc => { workspace = replaceDocument(workspace, doc); };

const tree = createTreeView({
  container: ui.treeView,
  t,
  onStats({ visible, lines, matches, current }) {
    ui.resultMeta.textContent = lines ? t("visibleRows", { visible, lines }) : t("resultEmptyMeta");
    ui.matchCount.textContent = ui.searchInput.value ? current + " / " + matches : "";
    ui.nextMatch.disabled = ui.prevMatch.disabled = !matches;
  },
  onToggle(id) {
    const doc = active();
    const collapsedIds = new Set(doc.collapsedIds);
    if (!collapsedIds.delete(id)) collapsedIds.add(id);
    replace({ ...doc, collapsedIds });
    tree.render(active());
  },
  onCopy(node) {
    if (!canExport(active())) return;
    const text = node.id === "root" ? active().formatted : stringifyNodeValue(node, false, settings.indent);
    copyText(text, "copiedNode");
  },
  onCopyPath(node) {
    if (canExport(active())) copyText(getJsonPath(node), "copiedPath");
  }
});

function status(key, values) {
  ui.statusText.textContent = t(key, values);
  ui.statusText.title = ui.statusText.textContent;
}

function showDocumentStatus() {
  const doc = active();
  if (queue.pending(doc.id)) status("formatting");
  else if (doc.isValid === false) status(doc.tree ? "formatError" : "invalidSource");
  else if (canExport(doc)) status("jsonFormatted");
  else if (doc.source && !shouldAutoFormatSource(doc.source)) {
    status("largeAutoFormatPaused", { size: getSourceSizeLabel(doc.source) });
  } else status(doc.source ? "editing" : "ready");
}

function renderControls() {
  const doc = active();
  const stale = Boolean(doc.tree) && !canExport(doc);
  ui.staleWarning.hidden = !stale;
  ui.treeView.dataset.stale = String(stale);
  ui.copyAllButton.disabled = ui.downloadButton.disabled = !canExport(doc);
  ui.expandAllButton.disabled = ui.collapseAllButton.disabled = !doc.tree;
  ui.saveButton.disabled = saving.has(doc.id);
  ui.deleteButton.disabled = !doc.savedAt || saving.has(doc.id);
  ui.undoButton.hidden = !undo.has(doc.id);
  ui.copySourceButton.disabled = ui.clearButton.disabled = !doc.source;
  for (const button of document.querySelectorAll("[data-transform]")) button.disabled = !doc.source;
  ui.sourcePane.hidden = !settings.sourceVisible;
  ui.workspace.classList.toggle("source-hidden", !settings.sourceVisible);
  ui.sourceEditor.classList.toggle("invalid", doc.isValid === false);
  ui.errorPanel.hidden = !doc.parseError;
  if (doc.parseError) {
    const { message, line, column, excerpt, errorKey, values } = doc.parseError;
    const detail = errorKey ? t(errorKey, values) : message;
    ui.errorMessage.textContent = detail + (line ? " · " + t("lineColumn", { line, column }) : "");
    ui.errorExcerpt.textContent = excerpt || "";
  } else {
    ui.errorMessage.textContent = ui.errorExcerpt.textContent = "";
  }
}

function updateSourceInfo({ source, sourceName }) {
  const name = sourceName === "clipboard" ? t("clipboardMeta") : sourceName;
  ui.fileMeta.textContent = source ? [name, getSourceSizeLabel(source)].filter(Boolean).join(" · ") : t("sourceHint");
  ui.fileMeta.title = ui.fileMeta.textContent;
}

function renderSource(fromInput = false) {
  cancelAnimationFrame(sourceFrame);
  const doc = active();
  if (!fromInput) ui.sourceInput.value = doc.source;
  // Wrap compact payloads without misaligning line numbers on multiline text.
  const wrap = doc.source.length < 128 * 1024 && !/[\r\n]/.test(doc.source) ? "soft" : "off";
  if (ui.sourceInput.wrap !== wrap) ui.sourceInput.wrap = wrap;
  ui.sourceLineNumbers.textContent = createSourceLineNumbers(ui.sourceInput.value);
  updateSourceInfo(doc);
}

function showActive(rebuildTabs = true) {
  const doc = active();
  localStorage.setItem("jsonLensActiveId", doc.id);
  if (rebuildTabs) renderTabs();
  else updateTabSelection();
  renderControls();
  renderSource();
  tree.render(doc);
  const pos = positions.get(doc.id);
  if (pos) {
    ui.sourceInput.setSelectionRange(pos.start, pos.end);
    ui.sourceInput.scrollTop = ui.sourceLineNumbers.scrollTop = pos.top;
    ui.sourceInput.scrollLeft = pos.left;
  }
  if (doc.source && !queue.pending(doc.id) &&
      ((doc.savedAt && !doc.dirty && doc.checkedRevision < 0) || (canExport(doc) && doc.indent !== settings.indent))) {
    startJob();
  }
  showDocumentStatus();
}

function rememberSource() {
  const input = ui.sourceInput;
  positions.set(active().id, {
    top: input.scrollTop, left: input.scrollLeft, start: input.selectionStart, end: input.selectionEnd
  });
}

function startJob(action = "format", delay = 0, focusError = false) {
  const { id, revision, source } = active();
  const { indent } = settings;
  queue.schedule(id, { action, source, indent }, delay, response => {
    let current = findDocument(id);
    if (!current || current.revision !== revision) return;
    const isActive = workspace.activeId === id;
    if (response.failed || !response.result) {
      if (isActive) status(response.transformError || "workerFailed");
      return;
    }
    const changed = response.transformed !== undefined && response.transformed !== current.source;
    if (changed) {
      undo.set(id, { source: current.source, dirty: current.dirty, savedAt: current.savedAt, title: current.title });
      current = updateDocumentSource(current, response.transformed);
      positions.delete(id);
    }
    const checked = applyFormatResult(current, current.revision, response.result, indent);
    replace(checked);
    updateTabState(checked);
    if (!isActive) return;
    if (changed) renderSource();
    renderControls();
    tree.render(checked);
    if (checked.isValid && checked.indent !== settings.indent) {
      startJob();
      return;
    }
    if (response.transformError) status(response.transformError);
    else if (changed) status("transformed");
    else if (checked.isValid && !shouldAutoFormatSource(checked.source)) status("largeJsonFormatted");
    else showDocumentStatus();
    if (focusError && checked.parseError && settings.sourceVisible) {
      const offset = checked.source.slice(0, checked.parseError.position).replaceAll("\r\n", "\n").length;
      ui.sourceInput.focus();
      ui.sourceInput.setSelectionRange(offset, offset);
    }
  });
  status(delay ? "autoFormatting" : "formatting");
}

function editSource(source, { fromInput = false, sourceName = active().sourceName, dirty = true } = {}) {
  const doc = active();
  queue.cancel(doc.id);
  undo.delete(doc.id);
  let edited = updateDocumentSource(doc, source, sourceName);
  if (!source) edited = formatDocument(edited, settings.indent);
  replace({ ...edited, dirty });
  if (fromInput) {
    // Rebuild the gutter at most once per frame during bursts of input.
    cancelAnimationFrame(sourceFrame);
    sourceFrame = requestAnimationFrame(() => renderSource(true));
  } else {
    renderSource();
  }
  renderControls();
  updateTabState(active());
  if (!source) tree.render(active());
  if (source && shouldAutoFormatSource(source)) startJob("format", fromInput ? 300 : 0);
  else showDocumentStatus();
}

function updateTabState(doc) {
  const tab = [...ui.documentTabs.children].find(el => el.dataset.documentId === doc.id);
  if (!tab) return;
  tab.title = doc.title + (doc.dirty ? " · " + t("unsaved") : "");
  tab.classList.toggle("dirty", doc.dirty);
  tab.classList.toggle("invalid", doc.isValid === false);
}

function updateTabSelection() {
  for (const tab of ui.documentTabs.querySelectorAll(".document-tab")) {
    const selected = tab.dataset.documentId === workspace.activeId;
    tab.classList.toggle("active", selected);
    tab.querySelector(".document-tab-select")?.setAttribute("aria-pressed", String(selected));
    if (selected) tab.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

function renderTabs() {
  if (renaming) return;
  ui.documentTabs.replaceChildren();
  const add = document.createElement("button");
  add.className = "document-tab-add";
  add.textContent = "+";
  add.setAttribute("aria-label", add.title = t("newTab"));
  add.onclick = () => newDocument();
  ui.documentTabs.append(add);

  for (const doc of workspace.documents) {
    const { id } = doc;
    const tab = document.createElement("div");
    tab.className = "document-tab";
    tab.dataset.documentId = id;
    const label = document.createElement("button");
    label.className = "document-tab-select document-tab-title";
    label.textContent = doc.title;
    label.onclick = () => {
      if (id === workspace.activeId) return;
      rememberSource();
      workspace = selectDocument(workspace, id);
      showActive(false);
    };
    label.ondblclick = () => renameTab(tab, id);
    const close = document.createElement("button");
    close.className = "document-tab-close";
    close.setAttribute("aria-label", close.title = t("closeDocument"));
    close.textContent = "×";
    close.onclick = () => closeDocument(id);
    tab.append(label, close);
    ui.documentTabs.append(tab);
    updateTabState(doc);
  }
  updateTabSelection();
}

function renameTab(tab, id) {
  const [label, close] = tab.children;
  const input = document.createElement("input");
  input.className = "document-tab-input";
  input.setAttribute("aria-label", t("renamePrompt"));
  input.value = findDocument(id).title;
  renaming = id;
  function finish(commit) {
    if (renaming !== id) return;
    renaming = null;
    if (commit) replace(updateDocumentTitle(findDocument(id), input.value));
    label.textContent = findDocument(id).title;
    tab.replaceChildren(label, close);
    updateTabState(findDocument(id));
  }
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      finish(event.key === "Enter");
    }
  };
  input.onblur = () => finish(true);
  tab.replaceChildren(input);
  input.focus();
  input.select();
}

function newDocument(options) {
  rememberSource();
  workspace = addDocument(workspace, options);
  if (!options && !settings.sourceVisible) ui.toggleSourceButton.click();
  showActive();
  if (settings.sourceVisible) ui.sourceInput.focus();
}

function closeDocument(id) {
  const doc = findDocument(id);
  if (doc.dirty && !confirm(t("discardConfirm", { name: doc.title }))) return;
  if (active().id !== id) rememberSource();
  queue.cancel(id);
  tree.forget(id);
  undo.delete(id);
  positions.delete(id);
  workspace = removeDocument(workspace, id);
  showActive();
}

async function saveActiveDocument() {
  const saved = markDocumentSaved(active());
  if (saving.has(saved.id)) return;
  saving.add(saved.id);
  renderControls();
  try {
    await saveStoredDocument(saved);
    const current = findDocument(saved.id);
    if (!current) return;
    const merged = markDocumentSaved(current, saved);
    replace(merged);
    updateTabState(merged);
    if (active().id === saved.id) status(merged.dirty ? "unsaved" : "saved");
  } catch {
    status("saveFailed");
  } finally {
    saving.delete(saved.id);
    renderControls();
  }
}

async function deleteSaved() {
  const doc = active();
  if (!doc.savedAt || !confirm(t("deleteConfirm", { name: doc.title }))) return;
  ui.settings.hidePopover();
  saving.add(doc.id);
  renderControls();
  try {
    await deleteStoredDocument(doc.id);
    const current = findDocument(doc.id);
    if (current) {
      replace({ ...current, savedAt: null, dirty: true });
      updateTabState(findDocument(doc.id));
    }
    status("deleted");
  } catch {
    status("deleteFailed");
  } finally {
    saving.delete(doc.id);
    renderControls();
  }
}

async function clearCache() {
  if (!confirm(t("clearCacheConfirm"))) return;
  ui.settings.hidePopover();
  document.body.inert = true;
  try {
    await clearStoredDocuments();
    queue.clear();
    positions.clear();
    undo.clear();
    tree.reset();
    ui.searchInput.value = "";
    workspace = createWorkspace();
    showActive();
    status("cacheCleared");
  } catch {
    status("clearCacheFailed");
  } finally {
    document.body.inert = false;
  }
}

function importSource(source, sourceName, title = "") {
  const doc = active();
  if (doc.source || doc.dirty || doc.savedAt) newDocument({ title });
  else if (title) {
    replace(updateDocumentTitle(doc, title));
    renderTabs();
  }
  editSource(source, { sourceName });
}

async function readClipboard() {
  try {
    const text = await navigator.clipboard.readText();
    importSource(text, "clipboard");
  } catch {
    status("clipboardUnavailable");
  }
}

async function readFiles(files) {
  for (const file of files) {
    if (!/\.(json|txt)$/i.test(file.name) && !["application/json", "text/plain"].includes(file.type)) {
      status("unsupportedFile");
      continue;
    }
    try {
      const text = await file.text();
      importSource(text, file.name, file.name.replace(/\.[^.]+$/, ""));
    } catch {
      status("fileReadFailed");
    }
  }
}

function bindFileDrop() {
  function isFile(event) {
    return event.dataTransfer?.types.includes("Files");
  }
  window.addEventListener("dragover", event => {
    if (!isFile(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    ui.dropOverlay.hidden = false;
  });
  window.addEventListener("dragleave", event => {
    if (!event.relatedTarget) ui.dropOverlay.hidden = true;
  });
  window.addEventListener("drop", event => {
    ui.dropOverlay.hidden = true;
    if (!isFile(event)) return;
    event.preventDefault();
    readFiles([...event.dataTransfer.files]);
  });
}

async function copyText(text, successKey) {
  try {
    await navigator.clipboard.writeText(text);
    status(successKey);
  } catch {
    status("copyBlocked");
  }
}

function download() {
  const doc = active();
  if (!canExport(doc)) return;
  const url = URL.createObjectURL(new Blob([doc.formatted], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = createDownloadName(doc.title + ".json");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  status("downloadPrepared");
}

function syncScroll(source, target) {
  if (syncing || !settings.syncScroll || !settings.sourceVisible) return;
  syncing = true;
  target.scrollTop = computeSyncedScrollTop({
    sourceScrollTop: source.scrollTop,
    sourceScrollHeight: source.scrollHeight,
    sourceClientHeight: source.clientHeight,
    targetScrollHeight: target.scrollHeight,
    targetClientHeight: target.clientHeight
  });
  requestAnimationFrame(() => { syncing = false; });
}

function search() {
  clearTimeout(searchTimer);
  searchTimer = null;
  tree.search(ui.searchInput.value);
}

function toggleAll(collapse) {
  const doc = active();
  if (!doc.tree) return;
  if (ui.searchInput.value || searchTimer) {
    ui.searchInput.value = "";
    search();
  }
  const collapsedIds = new Set(collapse ? collectCollapsibleIds(doc.tree) : []);
  replace({ ...doc, collapsedIds });
  tree.render(active());
  status(collapse ? "allCollapsed" : "allExpanded");
}

function bindSearch() {
  ui.searchInput.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(search, 120);
  };
  ui.searchInput.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      ui.searchInput.value = "";
      search();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (searchTimer) search();
      else tree.next(event.shiftKey ? -1 : 1);
    }
  };
  ui.prevMatch.onclick = () => tree.next(-1);
  ui.nextMatch.onclick = () => tree.next(1);
  ui.collapseAllButton.onclick = () => toggleAll(true);
  ui.expandAllButton.onclick = () => toggleAll(false);
}

function bindEvents() {
  bindFileDrop();
  bindSearch();
  ui.sourceInput.oninput = () => editSource(ui.sourceInput.value, { fromInput: true });
  ui.sourceInput.onscroll = () => {
    ui.sourceLineNumbers.scrollTop = ui.sourceInput.scrollTop;
    syncScroll(ui.sourceInput, ui.treeView);
  };
  ui.treeView.addEventListener("scroll", () => syncScroll(ui.treeView, ui.sourceInput));
  ui.readClipboardButton.onclick = readClipboard;
  ui.chooseFileButton.onclick = () => ui.fileInput.click();
  ui.fileInput.onchange = () => {
    const files = [...ui.fileInput.files];
    ui.fileInput.value = "";
    readFiles(files);
  };
  ui.saveButton.onclick = saveActiveDocument;
  ui.deleteButton.onclick = deleteSaved;
  ui.clearCacheButton.onclick = clearCache;
  ui.formatButton.onclick = () => startJob("format", 0, true);
  ui.copySourceButton.onclick = () => copyText(active().source, "sourceCopied");
  ui.copyAllButton.onclick = () => {
    if (canExport(active())) copyText(active().formatted, "copiedAll");
  };
  ui.downloadButton.onclick = download;
  ui.compareButton.onclick = () => openDiff({ ...workspace, t });
  ui.clearButton.onclick = () => {
    const doc = active();
    if (!doc.dirty || confirm(t("clearConfirm", { name: doc.title }))) {
      editSource("", { sourceName: "", dirty: Boolean(doc.savedAt) });
      status("workspaceCleared");
    }
  };
  for (const button of document.querySelectorAll("[data-transform]")) {
    button.onclick = () => startJob(button.dataset.transform);
  }
  ui.undoButton.onclick = () => {
    const doc = active();
    const prev = undo.get(doc.id);
    if (prev) editSource(prev.source, {
      dirty: prev.dirty || prev.savedAt !== doc.savedAt || prev.title !== doc.title
    });
  };
  document.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.isComposing || document.querySelector("dialog[open]")) return;
    switch (event.key.toLowerCase()) {
      case "f":
        event.preventDefault();
        ui.searchInput.focus();
        ui.searchInput.select();
        break;
      case "s":
        event.preventDefault();
        saveActiveDocument();
        break;
      case "enter":
        event.preventDefault();
        startJob("format", 0, true);
        break;
    }
  });
  window.addEventListener("beforeunload", event => {
    if (workspace.documents.some(doc => doc.dirty)) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
}

function settingChanged(name) {
  if (name === "indent" && canExport(active())) startJob();
  if (name === "syncScroll") status(settings.syncScroll ? "scrollSyncEnabled" : "scrollSyncDisabled");
  if (name === "language") {
    renderTabs();
    updateSourceInfo(active());
    tree.render(active());
    showDocumentStatus();
  }
  renderControls();
}

async function checkForUpdatesAfterOpen() {
  if (!globalThis.chrome?.runtime?.id) return;
  try {
    const latestRelease = await fetchLatestRelease();
    const current = getCurrentExtensionVersion();
    if (!isNewerVersion(current, latestRelease.version)) return;
    const latest = latestRelease.version;
    if (window.confirm(t("updatePrompt", { current, latest }))) {
      window.open(latestRelease.url, "_blank", "noopener");
      status("updatePageOpened");
    }
  } catch {
    // Local formatting remains available offline.
  }
}

async function init() {
  document.body.inert = true;
  bindSettings(ui, settingChanged, status);
  const [stored, page] = await Promise.allSettled([loadStoredDocuments(), readJsonPage()]);
  const records = stored.status === "fulfilled" ? stored.value : [];
  workspace = hydrateWorkspace(records, localStorage.getItem("jsonLensActiveId"), { deferActive: true });
  bindEvents();
  if (page.value) {
    const { source, sourceName } = page.value;
    if (!records.length) showActive();
    importSource(source, sourceName, sourceName.replace(/\.json$/i, ""));
  } else {
    showActive();
  }
  if (stored.status === "rejected") status("loadFailed");
  if (page.status === "rejected") status("pageReadFailed");
  document.body.inert = false;
  checkForUpdatesAfterOpen();
}

init();
