import assert from "node:assert/strict";
import test from "node:test";

import { parseJsonTree } from "../scripts/json-core.js";
import { compareSources, compareTrees, DIFF_BYTE_LIMIT, transformSource } from "../scripts/json-tools.js";

test("compact preserves numeric tokens, whitespace in strings, escapes and member order", () => {
  const source = ' { "9" : [ 9007199254740993, 1.00e+400, -0 ],\n"2" : "  \\u003c  \\n" } ';
  assert.deepEqual(transformSource(source, "compact"), {
    ok: true,
    source: '{"9":[9007199254740993,1.00e+400,-0],"2":"  \\u003c  \\n"}'
  });
});

test("escape and unescape round-trip exact JSON text with and without outer quotes", () => {
  for (const source of [
    ' \r\n{\n\t"key": "路径 C:\\\\tmp\\n\\\"x\\\"", "id": 9007199254740993\n}\n',
    '"a \\\\ string"',
    "1.234000000000000000001"
  ]) {
    const encoded = transformSource(source, "escape");
    assert.deepEqual(encoded, { ok: true, source: JSON.stringify(source) });
    assert.deepEqual(transformSource(encoded.source, "unescape"), { ok: true, source });
    assert.deepEqual(transformSource(encoded.source.slice(1, -1), "unescape"), { ok: true, source });
  }
  assert.deepEqual(transformSource('{\n  \\"ok\\": true\n}', "unescape"), {
    ok: true,
    source: '{\n  "ok": true\n}'
  });
});

test("invalid inputs never produce replacement source text", () => {
  for (const action of ["compact", "escape"]) {
    assert.deepEqual(transformSource('{"a":1,"a":2}', action), { ok: false, errorKey: "invalidJson" });
  }
  for (const text of ['"plain text"', '{"a":1}', '"\\q"', '{\\"a\\":', ""]) {
    assert.deepEqual(transformSource(text, "unescape"), { ok: false, errorKey: "unescapeInvalid" });
  }
});

test("document comparison reports exact paths and distinguishes null from missing", () => {
  const left = '{"a.b":9007199254740993,"a":{"b":[false,null]},"gone":null}';
  const right = '{"a":{"b":[true,null,{"extra":1}]},"a.b":9007199254740992}';
  assert.deepEqual(compareSources(left, right), {
    ok: true,
    differences: [
      { kind: "changed", path: '$["a.b"]', left: "9007199254740993", right: "9007199254740992" },
      { kind: "changed", path: "$.a.b[0]", left: "false", right: "true" },
      { kind: "added", path: "$.a.b[2]", left: null, right: '{"extra":1}' },
      { kind: "removed", path: "$.gone", left: "null", right: null }
    ],
    limited: false
  });
});

test("comparison ignores object order and string escape spelling, but keeps numeric spelling", () => {
  const left = parseJsonTree('{"a":"\\u003c","b":true}').tree;
  const right = parseJsonTree('{"b":true,"a":"<"}').tree;
  assert.deepEqual(compareTrees(left, right), []);
  assert.deepEqual(compareSources("-0", "0").differences, [
    { kind: "changed", path: "$", left: "-0", right: "0" }
  ]);
  assert.deepEqual(compareSources("{}", "[]").differences, [
    { kind: "changed", path: "$", left: "{}", right: "[]" }
  ]);
});

test("comparison validates both current sources and checks the combined UTF-8 byte limit", () => {
  assert.deepEqual(compareSources("", "{}"), { ok: false, errorKey: "diffInvalid", side: "diffLeft" });
  assert.deepEqual(compareSources("{}", '["bad"'), { ok: false, errorKey: "diffInvalid", side: "diffRight" });
  const source = JSON.stringify("中".repeat(Math.ceil(DIFF_BYTE_LIMIT / 6)));
  assert.deepEqual(compareSources(source, source), { ok: false, errorKey: "diffTooLarge" });
});

test("comparison limits displayed rows only when additional differences exist", () => {
  for (const length of [200, 201]) {
    const result = compareSources("[]", JSON.stringify(Array(length).fill(1)));
    assert.equal(result.differences.length, 200);
    assert.equal(result.limited, length === 201);
    assert.equal(result.differences.at(-1).path, "$[199]");
  }
});
