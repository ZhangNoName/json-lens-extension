import assert from "node:assert/strict";
import test from "node:test";
import { LARGE_SOURCE_AUTO_FORMAT_LIMIT } from "../scripts/large-file.js";
import {
  applyFormatResult, canExport, createDocument, formatDocument, hydrateWorkspace,
  markDocumentSaved, prepareFormat, updateDocumentSource, updateDocumentTitle
} from "../scripts/workspace-core.js";

test("edits and invalid JSON keep the previous tree but block stale exports", () => {
  const first = formatDocument(createDocument({ source: '{"v":1}' }));
  assert.equal(canExport(first), true);
  const editing = updateDocumentSource(first, '{"v":');
  const invalid = formatDocument(editing);
  for (const doc of [editing, invalid]) {
    assert.equal(doc.tree, first.tree);
    assert.equal(canExport(doc), false);
  }
  const fixed = formatDocument(updateDocumentSource(invalid, '{"v":2}'));
  assert.equal(canExport(fixed), true);
  assert.equal(fixed.tree.children[0].value, 2);
  assert.equal(canExport(formatDocument(updateDocumentSource(fixed, ""))), false);
});

test("a late format result cannot validate a newer edit", () => {
  const old = createDocument({ source: "1" });
  const current = updateDocumentSource(old, "2");
  const result = applyFormatResult(current, old.revision, prepareFormat(old.source));
  assert.equal(result, current);
  assert.equal(canExport(result), false);
});

test("a completed save preserves edits or a rename made while the write was pending", () => {
  const doc = updateDocumentSource(createDocument(), "1");
  const snapshot = markDocumentSaved(doc);
  assert.equal(markDocumentSaved(doc, snapshot).dirty, false);
  for (const edited of [updateDocumentSource(doc, "2"), updateDocumentTitle(doc, "New")]) {
    const merged = markDocumentSaved(edited, snapshot);
    assert.equal(merged.dirty, true);
    assert.equal(merged.source, edited.source);
    assert.equal(merged.title, edited.title);
    assert.equal(merged.savedAt, snapshot.savedAt);
  }
});

test("restoring a workspace defers background tabs and starts large documents folded", () => {
  const records = [
    { id: "a", source: '{"other":1}' },
    { id: "b", source: '{"large":[0]}'.padEnd(LARGE_SOURCE_AUTO_FORMAT_LIMIT + 1) }
  ];
  const deferred = hydrateWorkspace(records, "b", { deferActive: true });
  assert.equal(deferred.activeId, "b");
  assert.ok(deferred.documents.every(doc => doc.tree === null && !canExport(doc)));
  const [background, active] = hydrateWorkspace(records, "b").documents;
  assert.equal(background.tree, null);
  assert.equal(canExport(active), true);
  assert.deepEqual(active.collapsedIds, new Set(["root", "root.large"]));
});

test("changing indentation preserves user folds and keeps the source unchanged", () => {
  const doc = formatDocument(createDocument({ source: '{"a":[1],"b":[2]}' }));
  doc.collapsedIds.add("root.a");
  const updated = formatDocument(doc, 4);
  assert.match(updated.formatted, /\n    "a": \[\n        1/);
  assert.equal(updated.source, doc.source);
  assert.equal(updated.indent, 4);
  assert.deepEqual(updated.collapsedIds, new Set(["root.a"]));
  assert.equal(canExport(updated), true);
});
