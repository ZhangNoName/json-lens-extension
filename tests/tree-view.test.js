import assert from "node:assert/strict";
import test from "node:test";
import { collectCollapsibleIds, parseJsonDocument } from "../scripts/json-core.js";
import {
  findMatches,
  indexTree,
  planViewport,
  revealAncestors,
  timestampHint,
  visibleNodes
} from "../scripts/tree-view.js";

function index(source) {
  const result = parseJsonDocument(source);
  assert.equal(result.ok, true);
  return indexTree(result.tree);
}

test("search uses literal case-insensitive keys and primitive values, one hit per row", () => {
  const tree = index('{"a.b":"A.B","b":["aXb","A.B","a.b."],"other":true,"note":null}');
  assert.deepEqual(findMatches(tree, "A.b"), [1, 4, 5]);
  assert.deepEqual(findMatches(tree, "TRUE"), [6]);
  assert.deepEqual(findMatches(tree, "null"), [7]);
  assert.deepEqual(findMatches(tree, "[1]"), [4]);
  assert.deepEqual(findMatches(tree, "items"), []);
  assert.deepEqual(findMatches(tree, ""), []);
});

test("search uses exact number tokens, decoded Unicode text and special keys", () => {
  const tree = index(String.raw`{"id":9007199254740993,"\u8ba2\u5355":"\u952e","[0]":1e500}`);
  assert.deepEqual(findMatches(tree, "9007199254740993"), [1]);
  assert.deepEqual(findMatches(tree, "9007199254740992"), []);
  assert.deepEqual(findMatches(tree, "1e500"), [3]);
  assert.deepEqual(findMatches(tree, "订单"), [2]);
  assert.deepEqual(findMatches(tree, "键"), [2]);
  assert.deepEqual(findMatches(tree, "[0]"), [3]);
});

test("search reveals only the active branch without changing stored folds", () => {
  const tree = index('{"a.b":{"n":10},"a":{"b":[{"n":20},{}]},"next":"end"}');
  const collapsed = new Set(collectCollapsibleIds(tree.nodes[0]));
  const saved = [...collapsed];
  const visibleIds = (revealed) => visibleNodes(tree, collapsed, revealed).map((node) => node.id);
  const [first, second] = findMatches(tree, "n");
  assert.deepEqual(visibleIds(new Set()), ["root"]);
  assert.deepEqual(visibleIds(revealAncestors(tree, first, collapsed)), [
    "root", 'root["a.b"]', 'root["a.b"].n', "root.a", "root.next"
  ]);
  assert.deepEqual(visibleIds(revealAncestors(tree, second, collapsed)), [
    "root", 'root["a.b"]', "root.a", "root.a.b", "root.a.b[0]", "root.a.b[0].n", "root.a.b[1]", "root.next"
  ]);
  assert.deepEqual(visibleIds(new Set()), ["root"]);
  assert.deepEqual([...collapsed], saved);
  assert.equal(visibleNodes(tree, new Set(), new Set()), tree.nodes);
});

test("the virtual viewport stays bounded and reaches the last row for huge documents", () => {
  const count = 50001;
  assert.deepEqual(planViewport(0, 0, 480), { start: 0, end: 0, offset: 0 });
  assert.deepEqual(planViewport(3, 0, 480), { start: 0, end: 3, offset: 0 });
  assert.deepEqual(planViewport(count, 0, 480), { start: 0, end: 21, offset: 0 });
  const middle = planViewport(count, 32000, 480);
  assert.equal(middle.start, 994);
  assert.equal(middle.end - middle.start, 27);
  assert.equal(middle.offset, middle.start * 32);
  for (const size of [count, 1000000]) {
    const bottom = planViewport(size, Number.MAX_SAFE_INTEGER, 480);
    assert.equal(bottom.end, size);
    assert.equal(bottom.end - bottom.start, 21);
    assert.equal(bottom.offset + 32 * 21, Math.min(size * 32, 16_000_000));
  }
});

test("Unix time hints accept epoch seconds and milliseconds without changing data", () => {
  const { nodes } = index('[1700000000,"1700000000000","2020-09-23",9007199254740993,1.7e9]');
  assert.ok(timestampHint(nodes[1]));
  assert.equal(timestampHint(nodes[1]), timestampHint(nodes[2]));
  assert.equal(timestampHint(nodes[3]), "");
  assert.equal(timestampHint(nodes[4]), "");
  assert.equal(timestampHint(nodes[5]), "");
  assert.equal(nodes[2].value, "1700000000000");
});
