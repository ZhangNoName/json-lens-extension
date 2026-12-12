import { getJsonPath, parseJsonTree, stringifyNodeValue } from "./json-core.js";

export function transformSource(source, action) {
  if (action === "unescape") {
    const error = { ok: false, errorKey: "unescapeInvalid" };
    const text = source.trim();

    try {
      // Decode exactly one layer. Never parse a numeric token as a JS number here.
      const literal = text.startsWith('"')
        ? text
        : '"' + source.replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t") + '"';
      const decoded = JSON.parse(literal);
      if (typeof decoded !== "string" || !parseJsonTree(decoded).ok) return error;
      return { ok: true, source: decoded };
    } catch {
      return error;
    }
  }

  const result = parseJsonTree(source);
  if (!result.ok) return { ok: false, errorKey: "invalidJson" };
  if (action === "compact") return { ok: true, source: stringifyNodeValue(result.tree, true) };
  if (action === "escape") return { ok: true, source: JSON.stringify(source) };
  throw new RangeError("Unknown JSON transformation");
}

// Object member order is irrelevant. Array positions and numeric literals are significant.
export function compareTrees(leftTree, rightTree, limit = Infinity) {
  const differences = [];

  function visit(left, right) {
    if (left?.type === right?.type) {
      if (left.type === "object") {
        const remaining = new Map();
        for (const child of right.children) remaining.set(child.key, child);
        for (const child of left.children) {
          visit(child, remaining.get(child.key));
          if (differences.length >= limit) return;
          remaining.delete(child.key);
        }
        for (const child of remaining.values()) {
          visit(undefined, child);
          if (differences.length >= limit) return;
        }
        return;
      }

      if (left.type === "array") {
        const length = Math.max(left.children.length, right.children.length);
        for (let index = 0; index < length; index += 1) {
          visit(left.children[index], right.children[index]);
          if (differences.length >= limit) return;
        }
        return;
      }

      if (left.type === "number") {
        if (stringifyNodeValue(left, true) === stringifyNodeValue(right, true)) return;
      } else if (left.value === right.value) {
        return;
      }
    }

    differences.push({
      kind: !left ? "added" : !right ? "removed" : "changed",
      path: getJsonPath(left ?? right),
      left: left ? stringifyNodeValue(left, true) : null,
      right: right ? stringifyNodeValue(right, true) : null
    });
  }

  if (limit > 0) visit(leftTree, rightTree);
  return differences;
}

export const DIFF_BYTE_LIMIT = 5 * 1024 * 1024;
const DIFF_ROW_LIMIT = 200;

export function compareSources(leftSource, rightSource) {
  const encoder = new TextEncoder();
  if (leftSource.length + rightSource.length > DIFF_BYTE_LIMIT ||
      encoder.encode(leftSource).byteLength + encoder.encode(rightSource).byteLength > DIFF_BYTE_LIMIT) {
    return { ok: false, errorKey: "diffTooLarge" };
  }

  const left = parseJsonTree(leftSource);
  if (!left.ok) return { ok: false, errorKey: "diffInvalid", side: "diffLeft" };
  const right = parseJsonTree(rightSource);
  if (!right.ok) return { ok: false, errorKey: "diffInvalid", side: "diffRight" };

  const differences = compareTrees(left.tree, right.tree, DIFF_ROW_LIMIT + 1);
  return {
    ok: true,
    differences: differences.slice(0, DIFF_ROW_LIMIT),
    limited: differences.length > DIFF_ROW_LIMIT
  };
}
