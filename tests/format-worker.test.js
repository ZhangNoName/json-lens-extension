import assert from "node:assert/strict";
import test from "node:test";

test("deep trees survive a worker with a smaller structured-clone stack", async t => {
  let reply;
  globalThis.self = {
    postMessage(message) {
      if (message.result?.tree && !message.subtrees) throw new RangeError("Maximum call stack size exceeded");
      reply = structuredClone(message);
    }
  };
  t.after(() => { delete globalThis.self; });
  await import("../scripts/format-worker.js");
  const nested = depth => "[".repeat(depth) + "9007199254740993" + "]".repeat(depth);
  self.onmessage({ data: { action: "format", source: nested(512), indent: 2 } });
  assert.equal(reply.result.ok, true);
  assert.equal(reply.subtrees.at(-1), reply.result.tree);
  let node = reply.result.tree;
  for (let depth = 0; depth < 512; depth++) node = node.children[0];
  assert.equal(node.raw, "9007199254740993");
  self.onmessage({ data: { action: "format", source: nested(513), indent: 2 } });
  assert.equal(reply.result.errorKey, "depthLimit");
  assert.equal(reply.result.position, 512);
});
