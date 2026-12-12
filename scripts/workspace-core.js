import { collectCollapsibleIds, parseJsonTree, stringifyNodeValue } from "./json-core.js";
import { shouldAutoFormatSource } from "./large-file.js";

export function createWorkspace(documents = []) {
  const normalizedDocuments = documents.length > 0 ? documents : [createDocument()];

  return {
    documents: normalizedDocuments,
    activeId: normalizedDocuments[0].id
  };
}

export function hydrateWorkspace(records = [], preferredActiveId = null, { deferActive = false } = {}) {
  const documents = records.length > 0
    ? records.map((record, index) => createDocument({
      id: record.id,
      title: record.title || `Untitled ${index + 1}`,
      source: record.source || "",
      sourceName: record.sourceName || "",
      savedAt: record.savedAt || null,
      updatedAt: record.updatedAt || null
    }))
    : [createDocument()];

  const activeId = documents.some((document) => document.id === preferredActiveId)
    ? preferredActiveId
    : documents[0].id;

  const workspace = { documents, activeId };
  if (deferActive) return workspace;
  return replaceDocument(workspace, formatDocument(getActiveDocument(workspace)));
}

export function createDocument(options = {}) {
  const id = options.id || createDocumentId();
  const title = options.title || "Untitled 1";

  return {
    id,
    title,
    source: options.source || "",
    sourceName: options.sourceName || "",
    formatted: "",
    tree: null,
    parseError: null,
    isValid: null,
    revision: 0,
    checkedRevision: -1,
    dirty: false,
    collapsedIds: new Set(),
    savedAt: options.savedAt || null,
    updatedAt: options.updatedAt || new Date().toISOString()
  };
}

export function addDocument(workspace, options = {}) {
  const titles = new Set(workspace.documents.map(({ title }) => title));
  let number = workspace.documents.length + 1;
  while (titles.has(`Untitled ${number}`)) number++;
  const document = createDocument({
    title: options.title || `Untitled ${number}`,
    source: options.source || "",
    sourceName: options.sourceName || "",
    id: options.id
  });
  document.dirty = Boolean(options.source);

  return {
    documents: [...workspace.documents, document],
    activeId: document.id
  };
}

export function removeDocument(workspace, documentId) {
  if (workspace.documents.length <= 1) {
    return createWorkspace();
  }

  const index = workspace.documents.findIndex((document) => document.id === documentId);
  if (index === -1) return workspace;

  const documents = workspace.documents.filter((document) => document.id !== documentId);
  const fallbackIndex = Math.max(0, index - 1);
  const activeId = workspace.activeId === documentId
    ? documents[fallbackIndex].id
    : workspace.activeId;

  return { documents, activeId };
}

export function selectDocument(workspace, documentId) {
  if (!workspace.documents.some((document) => document.id === documentId)) {
    return workspace;
  }

  return { ...workspace, activeId: documentId };
}

export function replaceDocument(workspace, replacement) {
  return {
    ...workspace,
    documents: workspace.documents.map((document) =>
      document.id === replacement.id ? replacement : document
    )
  };
}

export function getActiveDocument(workspace) {
  return workspace.documents.find((document) => document.id === workspace.activeId) ?? workspace.documents[0];
}

export function updateDocumentSource(document, source, sourceName = document.sourceName) {
  if (source === document.source && sourceName === document.sourceName) return document;
  return {
    ...document,
    source,
    sourceName,
    revision: document.revision + 1,
    isValid: null,
    parseError: null,
    dirty: true,
    updatedAt: new Date().toISOString()
  };
}

export function updateDocumentTitle(document, title) {
  if (!title.trim() || title.trim() === document.title) return document;
  return {
    ...document,
    title: title.trim() || document.title,
    dirty: true,
    updatedAt: new Date().toISOString()
  };
}

export function markDocumentSaved(document, snapshot = document) {
  return {
    ...document,
    savedAt: snapshot === document ? new Date().toISOString() : snapshot.savedAt,
    dirty: document.revision !== snapshot.revision || document.title !== snapshot.title
  };
}

export function canExport(document) {
  return document.isValid === true && document.checkedRevision === document.revision;
}

export function prepareFormat(source, indent = 2) {
  if (!source.trim()) return { ok: true, tree: null, formatted: "", collapsedIds: new Set() };
  const result = parseJsonTree(source);
  if (!result.ok) return result;
  return {
    ok: true,
    formatted: stringifyNodeValue(result.tree, false, indent),
    tree: result.tree,
    collapsedIds: shouldAutoFormatSource(source) ? null : new Set(collectCollapsibleIds(result.tree))
  };
}

// A completed worker job can arrive after an edit or a tab switch.
export function applyFormatResult(document, revision, result, indent = 2) {
  if (document.revision !== revision) return document;
  const checked = { ...document, checkedRevision: revision, indent };
  if (!result.ok) {
    return {
      ...checked,
      parseError: result,
      isValid: false
    };
  }

  return {
    ...checked,
    formatted: result.formatted,
    tree: result.tree,
    parseError: null,
    isValid: result.tree ? true : null,
    collapsedIds: document.tree && result.tree && document.revision === document.checkedRevision
      ? document.collapsedIds
      : result.collapsedIds ?? document.collapsedIds
  };
}

export function formatDocument(document, indent = 2) {
  return applyFormatResult(document, document.revision, prepareFormat(document.source, indent), indent);
}

export function serializeDocuments(documents) {
  return documents.map((document) => ({
    id: document.id,
    title: document.title,
    source: document.source,
    sourceName: document.sourceName,
    savedAt: document.savedAt,
    updatedAt: document.updatedAt
  }));
}

let documentSequence = 0;

function createDocumentId() {
  documentSequence += 1;
  return `json-${Date.now().toString(36)}-${documentSequence}`;
}
