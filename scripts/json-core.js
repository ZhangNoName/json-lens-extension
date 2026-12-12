const COMPOSITE_TYPES = new Set(["object", "array"]);
const NO_CHILDREN = Object.freeze([]);
const MAX_NESTING = 512;

// Keep the plain JS data adapter for callers that need it. Use the token tree
// for display and output, since JS Numbers and object keys lose information.
export function parseJsonInput(input) {
  const result = parseJsonDocument(input);
  return result.ok ? { ...result, data: JSON.parse(input) } : result;
}

export function parseJsonDocument(source, indent = 2) {
  const result = parseJsonTree(source);
  if (!result.ok) return result;
  return {
    ...result,
    formatted: stringifyNodeValue(result.tree, false, indent),
    compact: stringifyNodeValue(result.tree, true)
  };
}

// Read directly into ordered children. Only string tokens need native decoding.
// The depth bound also keeps the result safe to clone across a Worker boundary.
export function parseJsonTree(input) {
  const source = String(input);
  const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  let position = 0;

  function fail(message, at = position, detail = {}) {
    const error = new SyntaxError(message);
    error.position = at;
    error.detail = detail;
    throw error;
  }

  function skipSpaces() {
    while (position < source.length) {
      const char = source[position];
      if (char !== " " && char !== "\t" && char !== "\n" && char !== "\r") break;
      position++;
    }
  }

  function readString() {
    const start = position++;
    let escaped = false;
    while (position < source.length) {
      const char = source[position++];
      if (char === '"') {
        if (!escaped) return source.slice(start + 1, position - 1);
        try {
          return JSON.parse(source.slice(start, position));
        } catch (error) {
          const offset = error.message.match(/position\s+(\d+)/i);
          fail("Invalid string escape", start + Number(offset?.[1] ?? 0));
        }
      }
      if (char < " ") fail("Unescaped control character in string", position - 1);
      if (char === "\\") {
        escaped = true;
        if (position < source.length) position++;
      }
    }
    fail("Unterminated string");
  }

  function readChildren(node) {
    if (node.depth >= MAX_NESTING) {
      fail("Nesting exceeds the supported limit of " + MAX_NESTING + " levels", position,
        { errorKey: "depthLimit", values: { limit: MAX_NESTING } });
    }
    const isObject = node.type === "object";
    const keys = isObject ? new Set() : null;
    const close = isObject ? "}" : "]";
    node.children = [];
    position++;
    skipSpaces();
    if (source[position] !== close) {
      while (true) {
        let key = node.children.length;
        let keyRaw;
        if (isObject) {
          if (source[position] !== '"') fail("Expected a quoted property name");
          const start = position;
          key = readString();
          if (keys.has(key)) {
            const display = JSON.stringify(key.slice(0, 80));
            fail("Duplicate key " + display, start, { errorKey: "duplicateKey", values: { key: display } });
          }
          keys.add(key);
          if (position - start !== key.length + 2) keyRaw = source.slice(start, position);
          skipSpaces();
          if (source[position] !== ":") fail("Expected ':' after property name");
          position++;
          skipSpaces();
        }
        const child = readValue(key, childPath(node.id, key), node.depth + 1);
        if (keyRaw) child.keyRaw = keyRaw;
        node.children.push(child);
        skipSpaces();
        if (source[position] === close) break;
        if (source[position] !== ",") fail("Expected ',' or '" + close + "'");
        position++;
        skipSpaces();
      }
    }
    position++;
  }

  function readValue(key, id, depth) {
    const start = position;
    const char = source[position];
    const node = { id, key, depth, type: null, value: null, raw: null, children: NO_CHILDREN };
    if (char === "{" || char === "[") {
      node.type = char === "{" ? "object" : "array";
      readChildren(node);
    } else if (char === '"') {
      node.type = "string";
      node.value = readString();
      if (position - start !== node.value.length + 2) node.raw = source.slice(start, position);
    } else if (source.startsWith("null", position)) {
      node.type = "null";
      position += 4;
    } else if (source.startsWith("true", position) || source.startsWith("false", position)) {
      node.type = "boolean";
      node.value = char === "t";
      position += node.value ? 4 : 5;
    } else {
      number.lastIndex = position;
      if (!number.test(source)) fail("Expected a JSON value");
      position = number.lastIndex;
      node.type = "number";
      node.raw = source.slice(start, position);
      node.value = Number(node.raw);
    }
    return node;
  }

  try {
    skipSpaces();
    const tree = readValue(null, "root", 0);
    skipSpaces();
    if (position !== source.length) fail("Unexpected text after JSON value");
    return { ok: true, tree };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return describeError(source, error);
  }
}

function childPath(parent, key) {
  if (typeof key === "number") return parent + "[" + key + "]";
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return parent + "." + key;
  return parent + "[" + JSON.stringify(key) + "]";
}

export function getJsonPath(node) {
  return "$" + node.id.slice("root".length);
}

export function buildJsonTree(value, key = null, path = "root", depth = 0) {
  const type = getJsonType(value);
  const node = {
    id: path,
    key,
    type,
    value,
    depth,
    children: []
  };

  if (type === "object") {
    node.children = Object.entries(value).map(([childKey, childValue]) =>
      buildJsonTree(childValue, childKey, childPath(path, childKey), depth + 1)
    );
  }

  if (type === "array") {
    node.children = value.map((childValue, index) =>
      buildJsonTree(childValue, index, childPath(path, index), depth + 1)
    );
  }

  return node;
}

export function getVisibleRows(tree, collapsedIds = new Set()) {
  const rows = [];

  function walk(node) {
    const isCollapsible = COMPOSITE_TYPES.has(node.type);
    const isCollapsed = isCollapsible && collapsedIds.has(node.id);

    rows.push({
      id: node.id,
      key: node.key,
      type: node.type,
      depth: node.depth,
      value: node.value,
      node,
      isCollapsible,
      isCollapsed,
      summary: createSummary(node),
      lineNumber: rows.length + 1
    });

    if (!isCollapsed) {
      node.children.forEach(walk);
    }
  }

  walk(tree);
  return rows;
}

export function collectCollapsibleIds(tree) {
  const ids = [];

  function walk(node) {
    if (COMPOSITE_TYPES.has(node.type)) {
      ids.push(node.id);
    }

    node.children.forEach(walk);
  }

  walk(tree);
  return ids;
}

export function stringifyNodeValue(node, compact = false, indent = 2) {
  if (!COMPOSITE_TYPES.has(node.type)) return createSummary(node);
  const step = compact ? "" : " ".repeat(indent);
  const chunks = [];
  const parts = [];

  function write(current, padding) {
    if (!COMPOSITE_TYPES.has(current.type)) {
      parts.push(createSummary(current));
      return;
    }
    const isObject = current.type === "object";
    const nextPadding = padding + step;
    parts.push(isObject ? "{" : "[");
    for (let index = 0; index < current.children.length; index++) {
      const child = current.children[index];
      if (index) parts.push(",");
      if (!compact) parts.push("\n", nextPadding);
      if (isObject) {
        parts.push(child.keyRaw ?? JSON.stringify(child.key), compact ? ":" : ": ");
      }
      write(child, nextPadding);
      // Bound the temporary array even for a single array of millions of values.
      if (parts.length >= 8192) {
        chunks.push(parts.join(""));
        parts.length = 0;
      }
    }
    if (!compact && current.children.length) parts.push("\n", padding);
    parts.push(isObject ? "}" : "]");
  }

  write(node, "");
  chunks.push(parts.join(""));
  return chunks.join("");
}

export function createDownloadName(sourceName) {
  const rawName = sourceName || "formatted-json";
  const withoutExtension = rawName.replace(/\.[^.\\/]+$/, "");
  let cleanName = withoutExtension
    .replace(/[\x00-\x1f<>:"/\\|?*\s]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  // Windows reserves device names even if they are followed by an extension.
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(cleanName)) cleanName = "_" + cleanName;

  return `${cleanName || "formatted-json"}-formatted.json`.replace(
    /^formatted-json-formatted\.json$/,
    "formatted-json.json"
  );
}

export function createSummary(node) {
  if (node.type === "object") {
    const count = node.children.length;
    return count === 1 ? "{ 1 key }" : `{ ${count} keys }`;
  }

  if (node.type === "array") {
    const count = node.children.length;
    return count === 1 ? "[ 1 item ]" : `[ ${count} items ]`;
  }

  return node.raw ?? JSON.stringify(node.value);
}

function getJsonType(value) {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  return typeof value;
}

function describeError(source, error) {
  const { position } = error;
  let line = 1;
  let lineStart = 0;
  const breaks = /\r\n?|\n/g;
  while (breaks.test(source) && breaks.lastIndex <= position) {
    line++;
    lineStart = breaks.lastIndex;
  }
  // A malformed one-line response can be megabytes long. Bound the excerpt.
  const before = source.slice(Math.max(0, position - 160), position).split(/\r\n?|\n/);
  const after = source.slice(position, position + 160).split(/\r\n?|\n/);
  const excerpt = [];
  if (before.length > 1) excerpt.push((line - 1) + ": " + before.at(-2));
  excerpt.push(line + ": " + before.at(-1) + after[0]);
  if (after.length > 1) excerpt.push((line + 1) + ": " + after[1]);
  return {
    ok: false,
    message: "Invalid JSON: " + error.message,
    ...error.detail,
    position,
    line,
    column: position - lineStart + 1,
    excerpt: excerpt.join("\n")
  };
}
