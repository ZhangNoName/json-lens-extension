import { createSummary } from "./json-core.js";

const ROW_HEIGHT = 32;
const OVERSCAN = 6;
// A Chromium scroll surface cannot grow indefinitely. Scale the scrollbar on
// very large arrays while keeping the rows themselves at their normal height.
const MAX_SURFACE_HEIGHT = 16_000_000;

function surfaceHeight(count) {
  return Math.min(count * ROW_HEIGHT, MAX_SURFACE_HEIGHT);
}

function scrollScale(count, height) {
  const range = surfaceHeight(count) - height;
  return range > 0 ? (count * ROW_HEIGHT - height) / range : 1;
}

export function planViewport(count, scrollTop, height) {
  const top = Math.min(Math.max(0, scrollTop), Math.max(0, surfaceHeight(count) - height));
  const logicalTop = top * scrollScale(count, height);
  const start = Math.max(0, Math.floor(logicalTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(count, Math.ceil((logicalTop + height) / ROW_HEIGHT) + OVERSCAN);
  return { start, end, offset: Math.round(top - logicalTop + start * ROW_HEIGHT) };
}

// Preorder indices allow collapsed subtrees to be skipped in one step. Rows,
// lookup and search share the same node references, including after folding.
export function indexTree(root) {
  const nodes = [root];
  const stack = [{ node: root, next: 0 }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    const child = frame.node.children[frame.next++];
    if (!child) {
      stack.pop();
      continue;
    }
    nodes.push(child);
    if (child.children.length) stack.push({ node: child, next: 0 });
  }

  const parent = new Uint32Array(nodes.length);
  const after = new Uint32Array(nodes.length);
  const path = [];
  for (let i = 0; i < nodes.length; i++) {
    const depth = nodes[i].depth;
    while (path.length > depth) after[path.pop()] = i;
    if (depth) parent[i] = path[depth - 1];
    path.push(i);
  }
  while (path.length) after[path.pop()] = nodes.length;
  return { nodes, parent, after };
}

function keyText(node) {
  if (node.id === "root") return "root";
  return typeof node.key === "number" ? `[${node.key}]` : JSON.stringify(node.key);
}

function isContainer(node) {
  return node.type === "object" || node.type === "array";
}

function includes(text, query) {
  return text.toLowerCase().includes(query);
}

function matchesKey(node, term) {
  if (typeof node.key === "string") return includes(node.key, term);
  return typeof node.key === "number" && term.startsWith("[") && includes(keyText(node), term);
}

function matchesValue(node, term) {
  return !isContainer(node) && includes(node.type === "string" ? node.value : createSummary(node), term);
}

export function findMatches(index, query) {
  const term = query.toLowerCase();
  const matches = [];
  if (!term) return matches;
  index.nodes.forEach((node, position) => {
    if (matchesKey(node, term) || matchesValue(node, term)) matches.push(position);
  });
  return matches;
}

export function revealAncestors(index, position, collapsedIds) {
  const revealed = new Set();
  while (position > 0) {
    position = index.parent[position];
    const id = index.nodes[position].id;
    if (collapsedIds.has(id)) revealed.add(id);
  }
  return revealed;
}

export function visibleNodes(index, collapsedIds, revealed) {
  if (!collapsedIds.size || (collapsedIds.size === revealed.size && [...revealed].every(id => collapsedIds.has(id)))) {
    return index.nodes;
  }
  const rows = [];
  for (let i = 0; i < index.nodes.length;) {
    const node = index.nodes[i];
    rows.push(node);
    i = node.children.length && collapsedIds.has(node.id) && !revealed.has(node.id)
      ? index.after[i] : i + 1;
  }
  return rows;
}

function addText(element, text, term) {
  // Keep large single-value JSON usable, including a hit near the end of a
  // multi-megabyte string. Copy actions always read from the original node.
  const first = term ? text.toLowerCase().indexOf(term) : -1;
  const start = Math.max(0, first - 12);
  const preview = (start ? "…" : "") + text.slice(start, start + 512) +
    (text.length > start + 512 ? "…" : "");
  element.title = text.length <= 2048 ? text : preview;
  if (first < 0) {
    element.textContent = preview;
    return;
  }
  const lower = preview.toLowerCase();
  if (term.length > 512) {
    const mark = element.ownerDocument.createElement("mark");
    mark.textContent = preview;
    element.append(mark);
    return;
  }
  let cursor = 0;
  for (let count = 0; count < 32; count++) {
    const hit = lower.indexOf(term, cursor);
    if (hit < 0) break;
    const mark = element.ownerDocument.createElement("mark");
    mark.textContent = preview.slice(hit, hit + term.length);
    element.append(preview.slice(cursor, hit), mark);
    cursor = hit + term.length;
  }
  element.append(preview.slice(cursor));
}

let dateFormatter;
export function timestampHint(node) {
  if (node.type !== "number" && node.type !== "string") return "";
  const value = node.type === "number" ? createSummary(node) : node.value;
  if (!/^[1-9]\d{9}(?:\d{3})?$/.test(value)) return "";
  const time = new Date(Number(value) * (value.length === 10 ? 1000 : 1));
  dateFormatter ??= new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long" });
  return dateFormatter.format(time);
}

function countLines(text) {
  let count = 1;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) count++;
  return count;
}

export function createTreeView({ container, onToggle, onCopy, onCopyPath, t, onStats }) {
  const dom = container.ownerDocument;
  const scrollPositions = new Map();
  const indices = new WeakMap();
  const surface = dom.createElement("div");
  const viewport = dom.createElement("div");
  surface.className = "tree-surface";
  surface.style.setProperty("--tree-row-height", `${ROW_HEIGHT}px`);
  viewport.className = "tree-window";
  surface.append(viewport);

  let active = null;
  let index = null;
  let rows = [];
  let lines = 0;
  let term = "";
  let matches = [];
  let current = 0;
  let revealed = new Set();
  let start = 0;
  let end = 0;
  let pendingFrame = 0;

  function isClosed(node) {
    return active.collapsedIds.has(node.id) && !revealed.has(node.id);
  }

  function copyButton(action, label, icon) {
    const button = dom.createElement("button");
    button.type = "button";
    button.className = "row-copy";
    button.dataset.action = action;
    button.title = label;
    button.setAttribute("aria-label", label);
    const svg = dom.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = dom.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", icon);
    svg.append(path);
    button.append(svg);
    return button;
  }

  function makeRow(position) {
    const row = rows[position];
    const collapsible = isContainer(row);
    const rowElement = dom.createElement("div");
    rowElement.className = `tree-row type-${row.type}`;
    rowElement.dataset.nodeId = row.id;
    rowElement.dataset.row = String(position);
    rowElement.dataset.collapsible = String(collapsible);
    if (matches.length && row === index.nodes[matches[current]]) {
      rowElement.classList.add("current-match");
      rowElement.setAttribute("aria-current", "true");
    }
    if (collapsible) {
      rowElement.tabIndex = 0;
      rowElement.setAttribute("role", "button");
      rowElement.setAttribute("aria-expanded", String(!isClosed(row)));
      rowElement.title = isClosed(row) ? t("expandNode") : t("collapseNode");
    }
    const rowToggle = dom.createElement("div");
    rowToggle.className = "row-toggle";
    rowToggle.textContent = collapsible ? (isClosed(row) ? "+" : "-") : "";
    rowToggle.setAttribute("aria-hidden", "true");
    const line = dom.createElement("div");
    line.className = "row-line";
    line.textContent = String(position + 1);

    const key = dom.createElement("div");
    key.className = "key";
    key.style.setProperty("--indent", `${row.depth * (active.indent || 2)}ch`);
    addText(key, keyText(row), term && matchesKey(row, term) ? term : "");
    const separator = dom.createElement("div");
    separator.className = "separator";
    separator.textContent = row.id === "root" ? "" : ":";

    const value = dom.createElement("div");
    value.className = "value";
    let text;
    if (collapsible) {
      const count = row.children.length;
      const label = t(row.type + (count === 1 ? "One" : "Count"), { count });
      text = row.type === "object" ? "{ " + label + " }" : "[ " + label + " ]";
    } else {
      text = createSummary(row);
    }
    const valueTerm = term && matchesValue(row, term) ? term : "";
    if (row.type === "string" && valueTerm && !includes(text, valueTerm)) {
      text = JSON.stringify(row.value);
    }
    addText(value, text, valueTerm);
    const date = timestampHint(row);
    if (date) {
      const hint = t("timestampHint", { date });
      value.title += `\n${hint}`;
      value.classList.add("has-timestamp");
    }

    const actions = dom.createElement("div");
    actions.className = "row-actions";
    actions.append(
      copyButton("copy-path", t("copyPath"), "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"),
      copyButton("copy", t("copyNode"), "M9 9h12v12H9zM5 15H3V3h12v2")
    );
    rowElement.append(rowToggle, line, key, separator, value, actions);
    return rowElement;
  }

  function paint(force = false) {
    if (!rows.length) return;
    const plan = planViewport(rows.length, container.scrollTop, container.clientHeight);
    viewport.style.top = `${plan.offset}px`;
    if (force || plan.start >= end || plan.end <= start) {
      viewport.replaceChildren();
      start = end = plan.start;
    }
    // Keep overlapping rows and their keyboard focus when the viewport moves.
    while (start < plan.start) {
      viewport.firstChild.remove();
      start++;
    }
    while (end > plan.end) {
      viewport.lastChild.remove();
      end--;
    }
    while (start > plan.start) viewport.prepend(makeRow(--start));
    while (end < plan.end) viewport.append(makeRow(end++));
  }

  function updateRows({ jump = false, scrollTop = container.scrollTop } = {}) {
    if (!active?.tree) {
      rows = [];
    } else if (isClosed(active.tree)) {
      rows = [active.tree];
    } else {
      rows = visibleNodes(getIndex(), active.collapsedIds, revealed);
    }
    surface.style.height = `${surfaceHeight(rows.length)}px`;
    surface.style.setProperty("--line-digits", String(rows.length).length);
    if (jump && matches.length) {
      const target = matches[current];
      const row = rows === index.nodes ? target : rows.indexOf(index.nodes[target]);
      const height = container.clientHeight;
      scrollTop = Math.max(0, ((row + 0.5) * ROW_HEIGHT - height / 2) / scrollScale(rows.length, height));
    }
    container.scrollTop = scrollTop;
    paint(true);
    onStats({ visible: rows.length, lines, matches: matches.length, current: matches.length ? current + 1 : 0 });
  }

  function getIndex() {
    if (!index) {
      index = indices.get(active.tree) ?? indexTree(active.tree);
      indices.set(active.tree, index);
    }
    return index;
  }

  function updateMatches() {
    matches = term && active?.tree ? findMatches(getIndex(), term) : [];
    current = 0;
    revealed = matches.length ? revealAncestors(index, matches[current], active.collapsedIds) : new Set();
  }

  function render(document) {
    const switched = active?.id !== document.id;
    const changed = switched || active?.tree !== document.tree;
    if (switched && active?.tree && !term) scrollPositions.set(active.id, container.scrollTop);
    const restore = switched || !active?.tree;
    active = document;
    if (changed) {
      index = null;
      lines = document.tree ? countLines(document.formatted) : 0;
      updateMatches();
    } else {
      for (const id of revealed) {
        if (!document.collapsedIds.has(id)) revealed.delete(id);
      }
    }
    if (document.tree) {
      if (surface.parentNode !== container) container.replaceChildren(surface);
    } else {
      const empty = dom.createElement("div");
      empty.className = "empty-state";
      empty.textContent = t("resultEmpty");
      container.replaceChildren(empty);
      viewport.replaceChildren();
    }
    updateRows({ jump: changed && Boolean(term), scrollTop: restore ? scrollPositions.get(active.id) ?? 0 : container.scrollTop });
  }

  function search(query) {
    if (!term && active?.tree) scrollPositions.set(active.id, container.scrollTop);
    term = query.toLowerCase();
    updateMatches();
    updateRows({ jump: !!term, scrollTop: term ? container.scrollTop : scrollPositions.get(active?.id) ?? 0 });
  }

  function next(direction = 1) {
    if (!matches.length) return;
    current = (current + direction + matches.length) % matches.length;
    revealed = revealAncestors(index, matches[current], active.collapsedIds);
    updateRows({ jump: true });
  }

  function toggle(row) {
    const position = Number(row.dataset.row);
    const node = rows[position];
    const focused = row === dom.activeElement;
    if (revealed.delete(node.id)) updateRows();
    else onToggle(node.id);
    if (focused) viewport.querySelector(`[data-row="${position}"]`)?.focus({ preventScroll: true });
  }

  container.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (button) {
      if (container.dataset.stale === "true") return;
      const node = rows[Number(button.closest(".tree-row").dataset.row)];
      if (button.dataset.action === "copy-path") onCopyPath(node);
      else onCopy(node);
      return;
    }
    const row = event.target.closest(".tree-row[data-collapsible='true']");
    if (row) toggle(row);
  });
  container.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (event.target.closest("button")) return;
    const row = event.target.closest(".tree-row[data-collapsible='true']");
    if (!row) return;
    event.preventDefault();
    toggle(row);
  });
  container.addEventListener("contextmenu", (event) => {
    const row = event.target.closest(".tree-row");
    if (!row || container.dataset.stale === "true") return;
    event.preventDefault();
    onCopy(rows[Number(row.dataset.row)]);
  });

  function schedulePaint() {
    if (pendingFrame) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      paint();
    });
  }

  container.addEventListener("scroll", schedulePaint, { passive: true });
  new ResizeObserver(schedulePaint).observe(container);

  function forget(id) {
    scrollPositions.delete(id);
    if (active?.id === id) active = null;
  }

  function reset() {
    scrollPositions.clear();
    active = index = null;
    term = "";
    lines = 0;
    updateMatches();
    viewport.replaceChildren();
    container.replaceChildren();
    updateRows();
  }

  return { render, search, next, refresh: () => paint(true), forget, reset };
}
