import { DIFF_BYTE_LIMIT } from "./json-tools.js";

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function differenceRow({ kind, path, left, right }, t) {
  const kindKey = { added: "diffAdded", removed: "diffRemoved", changed: "diffChanged" }[kind];
  const row = element("li", "diff-row");
  const heading = element("div", "diff-heading");
  heading.append(element("span", "diff-kind " + kind, t(kindKey)), element("code", "diff-path", path));
  const values = element("div", "diff-values");
  for (const [label, value] of [["diffLeft", left], ["diffRight", right]]) {
    const side = element("div", "diff-side");
    const content = element("pre", "diff-value", value ?? t("diffMissing"));
    if (value === null) content.classList.add("missing");
    side.append(element("span", "diff-label", t(label)), content);
    values.append(side);
  }
  row.append(heading, values);
  return row;
}

export function openDiff({ documents, activeId, t }) {
  const dialog = element("dialog", "diff-dialog");
  dialog.setAttribute("aria-label", t("diffTitle"));
  const header = element("header", "diff-header");
  const close = element("button", "diff-close", t("diffClose"));
  close.type = "button";
  close.addEventListener("click", () => dialog.close());
  header.append(element("h2", "diff-title", t("diffTitle")), close);
  const selectors = element("div", "diff-selectors");
  const status = element("p", "diff-status");
  status.setAttribute("role", "status");
  const list = element("ol", "diff-list");
  dialog.append(header, selectors, status, list);

  let worker = null;
  function stopWorker() {
    worker?.terminate();
    worker = null;
  }

  dialog.addEventListener("close", () => {
    stopWorker();
    dialog.remove();
  });
  document.body.append(dialog);
  if (documents.length < 2) {
    selectors.hidden = true;
    status.textContent = t("diffNeedTwo");
    dialog.showModal();
    return;
  }

  function picker(labelKey, index) {
    const label = element("label", "diff-picker");
    const select = element("select", "diff-select");
    documents.forEach((item, i) => select.add(new Option((i + 1) + ". " + item.title, item.id)));
    select.selectedIndex = index;
    label.append(element("span", "diff-label", t(labelKey)), select);
    selectors.append(label);
    return select;
  }

  let leftIndex = Math.max(0, documents.findIndex((item) => item.id === activeId));
  let rightIndex = leftIndex === 0 ? 1 : 0;
  const left = picker("diffLeft", leftIndex);
  const right = picker("diffRight", rightIndex);
  selectors.addEventListener("change", (event) => {
    // With just two tabs, selecting the other document swaps the columns.
    if (left.selectedIndex === right.selectedIndex) {
      if (event.target === left) right.selectedIndex = leftIndex;
      else left.selectedIndex = rightIndex;
    }
    leftIndex = left.selectedIndex;
    rightIndex = right.selectedIndex;
    compare();
  });

  function showResult(result) {
    if (!result.ok) {
      status.textContent = t(result.errorKey, result.side ? { side: t(result.side) } : {});
      return;
    }
    const count = result.differences.length;
    status.textContent = count ? t(result.limited ? "diffLimited" : "diffCount", { count }) : t("diffSame");
    list.replaceChildren(...result.differences.map((difference) => differenceRow(difference, t)));
  }

  function compare() {
    stopWorker();
    list.replaceChildren();
    const sources = { left: documents[leftIndex].source, right: documents[rightIndex].source };
    if (sources.left.length + sources.right.length > DIFF_BYTE_LIMIT) {
      status.textContent = t("diffTooLarge");
      return;
    }
    status.textContent = t("diffWorking");
    try {
      const current = new Worker(new URL("./diff-worker.js", import.meta.url), { type: "module" });
      worker = current;
      function finish(result) {
        if (worker !== current || !dialog.open) return;
        stopWorker();
        showResult(result);
      }
      current.onmessage = ({ data }) => finish(data);
      current.onerror = current.onmessageerror = () => finish({ ok: false, errorKey: "diffFailed" });
      current.postMessage(sources);
    } catch {
      stopWorker();
      status.textContent = t("diffFailed");
    }
  }

  dialog.showModal();
  compare();
}
