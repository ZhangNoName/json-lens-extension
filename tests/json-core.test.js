import assert from "node:assert/strict";
import test from "node:test";

import {
  buildJsonTree,
  collectCollapsibleIds,
  createDownloadName,
  createSummary,
  getJsonPath,
  getVisibleRows,
  parseJsonDocument,
  parseJsonInput,
  parseJsonTree,
  stringifyNodeValue
} from "../scripts/json-core.js";

test("parseJsonInput formats valid JSON with two-space indentation", () => {
  const result = parseJsonInput('{"name":"Ada","items":[1,true,null]}');

  assert.equal(result.ok, true);
  assert.equal(result.formatted, '{\n  "name": "Ada",\n  "items": [\n    1,\n    true,\n    null\n  ]\n}');
  assert.deepEqual(result.data.items, [1, true, null]);
});

test("parseJsonInput reports line, column, and excerpt for invalid JSON", () => {
  const result = parseJsonInput('{\n  "name": "Ada",\n  bad\n}');

  assert.equal(result.ok, false);
  assert.equal(result.line, 3);
  assert.equal(result.column, 3);
  assert.match(result.message, /JSON/i);
  assert.match(result.excerpt, /bad/);
});

test("buildJsonTree creates stable object and array node paths", () => {
  const tree = buildJsonTree({ user: { name: "Ada" }, scores: [3, 5] });

  assert.equal(tree.id, "root");
  assert.equal(tree.type, "object");
  assert.equal(tree.children[0].id, "root.user");
  assert.equal(tree.children[0].children[0].id, "root.user.name");
  assert.equal(tree.children[1].children[0].id, "root.scores[0]");
});

test("getVisibleRows hides descendants of collapsed nodes", () => {
  const tree = buildJsonTree({ user: { name: "Ada" }, active: true });
  const rows = getVisibleRows(tree, new Set(["root.user"]));

  assert.deepEqual(
    rows.map((row) => row.id),
    ["root", "root.user", "root.active"]
  );
  assert.equal(rows[1].isCollapsed, true);
  assert.equal(rows[1].lineNumber, 2);
});

test("collectCollapsibleIds returns object and array ids", () => {
  const tree = buildJsonTree({ user: { name: "Ada" }, scores: [3] });

  assert.deepEqual(collectCollapsibleIds(tree), ["root", "root.user", "root.scores"]);
});

test("stringifyNodeValue returns formatted JSON for copied nodes", () => {
  const tree = buildJsonTree({ user: { name: "Ada" } });
  const userNode = tree.children[0];
  const nameNode = userNode.children[0];

  assert.equal(stringifyNodeValue(userNode), '{\n  "name": "Ada"\n}');
  assert.equal(stringifyNodeValue(nameNode), '"Ada"');
});

test("createDownloadName creates a clean json filename", () => {
  assert.equal(createDownloadName("payload.txt"), "payload-formatted.json");
  assert.equal(createDownloadName(""), "formatted-json.json");
  assert.equal(createDownloadName("bad/name?.json"), "bad-name-formatted.json");
  assert.equal(createDownloadName("用户订单.json"), "用户订单-formatted.json");
  assert.equal(createDownloadName("账单:12月*🧾.txt"), "账单-12月-🧾-formatted.json");
  assert.equal(createDownloadName("CON.demo.json"), "_CON.demo-formatted.json");
});

test("format, minify and copy keep original number tokens and numeric key order", () => {
  const numbers = ["9007199254740993", "-0", "3.141592653589793238", "1e400", "1.00E-09"];
  const array = "[" + numbers.join(",") + "]";
  const source = '{"10":' + array + ',"1":false}';
  const { tree, compact, formatted } = structuredClone(parseJsonDocument(source, 4));
  assert.equal(compact, source);
  assert.deepEqual(tree.children[0].children.map(createSummary), numbers);
  assert.equal(stringifyNodeValue(tree.children[0], true), array);
  assert.equal(stringifyNodeValue(tree.children[0].children[3]), "1e400");
  assert.equal(formatted, '{\n    "10": [\n        ' + numbers.join(",\n        ") + '\n    ],\n    "1": false\n}');
  assert.equal(parseJsonInput(source).formatted, stringifyNodeValue(tree));
  assert.equal(parseJsonDocument("  -0.00 ").formatted, "-0.00");
});

test("minifying preserves escapes, whitespace inside strings and empty containers", () => {
  const source = ' { "\\u0061" : [ "\\u003c \\/ \\n \\\\ \\"" , {} , [] ] } ';
  const parsed = parseJsonDocument(source);
  assert.equal(parsed.compact, '{"\\u0061":["\\u003c \\/ \\n \\\\ \\"",{},[]]}');
  assert.deepEqual(JSON.parse(parsed.formatted), JSON.parse(source));
  assert.equal(parsed.tree.children[0].key, "a");
  assert.equal(parsed.tree.children[0].children[0].value, '< / \n \\ "');
});

test("node ids and JSONPath distinguish special keys from nested properties and indexes", () => {
  const source = '{"a.b":1,"a":{"b":2},"a[0]":3,"items":[{"0":4}],"":{"\\"\\n":5}}';
  for (const tree of [parseJsonTree(source).tree, buildJsonTree(JSON.parse(source))]) {
    const rows = getVisibleRows(tree);
    const byId = new Map(rows.map(({ id, node }) => [id, node]));
    assert.equal(rows.length, byId.size);
    assert.equal(getJsonPath(tree), "$");
    assert.equal(stringifyNodeValue(byId.get('root["a.b"]')), "1");
    assert.equal(stringifyNodeValue(byId.get("root.a.b")), "2");
    assert.deepEqual(
      rows.filter((row) => row.type === "number").map((row) => getJsonPath(row.node)),
      ['$["a.b"]', "$.a.b", '$["a[0]"]', '$.items[0]["0"]', '$[""]["\\"\\n"]']
    );
  }
});

test("duplicate keys are reported at the second occurrence after escape decoding", () => {
  const source = '{\r\n  "a":1,\r\n  "\\u0061":2\r\n}';
  const error = parseJsonDocument(source);
  assert.equal(error.ok, false);
  assert.match(error.message, /duplicate key "a"/i);
  assert.equal(error.line, 3);
  assert.equal(error.column, 3);
  assert.equal(error.position, source.indexOf('"\\u0061"'));
  assert.equal(parseJsonTree('[{"a":1},{"a":2}]').ok, true);
});

test("invalid numbers, escapes, separators and non-JSON whitespace fail with locations", () => {
  for (const input of [
    "", " ", "+1", "01", "-.1", "1.", "1e-", "1e", "[] null", "NaN", "Infinity",
    '"\\u000g"', '"\\x"', '"a\nb"', '"abc', "[,]", "[0,]", "[1 2]", '{"x"1}', '{"x":1,}', "\u00a0{}"
  ]) {
    const error = parseJsonTree(input);
    assert.equal(error.ok, false, input);
    assert.ok(error.position >= 0 && error.position <= input.length, input);
  }
  const error = parseJsonTree("[" + "0,".repeat(10000) + "]");
  assert.equal(error.column, 20002);
  assert.ok(error.excerpt.length < 400);
});

test("deep nesting is bounded before overflowing the stack or cloning a worker result", () => {
  const nested = (size) => "[".repeat(size) + "true" + "]".repeat(size);
  assert.equal(structuredClone(parseJsonTree(nested(512))).ok, true);
  const error = parseJsonDocument(nested(10000));
  assert.equal(error.ok, false);
  assert.match(error.message, /512/);
  assert.equal(error.position, 512);
});

test("large arrays keep all separators and indentation across serializer chunks", () => {
  const data = { items: Array.from({ length: 12000 }, (_, index) => index) };
  const source = JSON.stringify(data);
  const result = parseJsonDocument(source);
  assert.equal(result.compact, source);
  assert.equal(result.formatted, JSON.stringify(data, null, 2));
});
