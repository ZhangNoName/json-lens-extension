// Every pending job belongs to a document, including its debounce period.
// Terminating a superseded worker also releases its partially built tree.
export function createFormatQueue(makeWorker = () =>
  new Worker(new URL("./format-worker.js", import.meta.url), { type: "module" })) {
  const jobs = new Map();

  function cancel(id) {
    const job = jobs.get(id);
    if (!job) return;
    clearTimeout(job.timer);
    job.worker?.terminate();
    jobs.delete(id);
  }

  function schedule(id, request, delay, complete) {
    cancel(id);
    const job = {};
    jobs.set(id, job);
    function finish(response) {
      if (jobs.get(id) !== job) return;
      cancel(id);
      complete(response);
    }
    job.timer = setTimeout(() => {
      try {
        job.worker = makeWorker();
        job.worker.onmessage = ({ data }) => finish(data);
        job.worker.onerror = job.worker.onmessageerror = () => finish({ failed: true });
        job.worker.postMessage(request);
      } catch {
        finish({ failed: true });
      }
    }, delay);
  }

  return {
    cancel,
    schedule,
    pending: (id) => jobs.has(id),
    clear: () => [...jobs.keys()].forEach(cancel)
  };
}
