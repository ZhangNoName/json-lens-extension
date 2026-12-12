import assert from "node:assert/strict";
import test from "node:test";
import { createFormatQueue } from "../scripts/format-queue.js";

function setup(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const workers = [];
  const results = [];
  const queue = createFormatQueue(() => {
    const worker = {
      postMessage(request) { this.request = request; },
      terminate() { this.terminated = true; }
    };
    workers.push(worker);
    return worker;
  });
  function schedule(id, source, delay = 1) {
    queue.schedule(id, { source }, delay, response => results.push([id, response]));
  }
  return { queue, schedule, workers, results };
}

test("documents debounce independently and can complete in reverse order", t => {
  const { queue, schedule, workers, results } = setup(t);
  schedule("a", "0", 10);
  schedule("b", "2", 20);
  schedule("a", "1", 5);
  t.mock.timers.tick(5);
  assert.equal(workers.length, 1);
  assert.equal(queue.pending("b"), true);
  t.mock.timers.tick(15);
  assert.deepEqual(workers.map(worker => worker.request.source), ["1", "2"]);
  workers[1].onmessage({ data: "second" });
  assert.equal(queue.pending("a"), true);
  assert.equal(queue.pending("b"), false);
  workers[0].onmessage({ data: "first" });
  assert.deepEqual(results, [["b", "second"], ["a", "first"]]);
  assert.ok(workers.every(worker => worker.terminated));
});

test("replacing or clearing a job rejects late replies and releases timers and workers", t => {
  const { queue, schedule, workers, results } = setup(t);
  schedule("a", "1");
  t.mock.timers.tick(1);
  schedule("a", "2");
  assert.equal(workers[0].terminated, true);
  workers[0].onmessage({ data: "obsolete" });
  t.mock.timers.tick(1);
  schedule("b", "3");
  queue.clear();
  t.mock.timers.tick(1);
  assert.equal(workers.length, 2);
  assert.equal(workers[1].terminated, true);
  workers[1].onerror();
  assert.deepEqual(results, []);
  assert.equal(queue.pending("a"), false);
  assert.equal(queue.pending("b"), false);
});

test("worker errors complete once and leave the document ready for another job", t => {
  const { queue, schedule, workers, results } = setup(t);
  for (const event of ["onerror", "onmessageerror"]) {
    schedule("a", "{}");
    t.mock.timers.tick(1);
    const worker = workers.at(-1);
    worker[event]();
    worker.onmessage({ data: "late" });
    assert.equal(worker.terminated, true);
    assert.equal(queue.pending("a"), false);
  }
  assert.deepEqual(results, [["a", { failed: true }], ["a", { failed: true }]]);
});

test("failure to construct a worker clears the pending job", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const queue = createFormatQueue(() => { throw new Error("Worker unavailable"); });
  let result;
  queue.schedule("a", {}, 1, response => { result = response; });
  t.mock.timers.tick(1);
  assert.deepEqual(result, { failed: true });
  assert.equal(queue.pending("a"), false);
});
