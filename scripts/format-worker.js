import { prepareFormat } from "./workspace-core.js";
import { transformSource } from "./json-tools.js";

function sendResult(response) {
  try {
    self.postMessage(response);
  } catch (error) {
    if (!(error instanceof RangeError) || !response.result.tree) throw error;
    // Some Chromium workers have a smaller structured-clone stack than the
    // parser. Send descendants first so cloning their parents only needs a
    // reference to each previously cloned child. The receiver uses result.tree.
    const subtrees = [];
    function visit(node) {
      for (const child of node.children) visit(child);
      if (node.depth % 64 === 0) subtrees.push(node);
    }
    visit(response.result.tree);
    self.postMessage({ subtrees, ...response });
  }
}

self.onmessage = ({ data: { source, action, indent } }) => {
  try {
    if (action !== "format") {
      const transformed = transformSource(source, action);
      if (!transformed.ok) {
        const result = prepareFormat(source, indent);
        sendResult({ result, transformError: transformed.errorKey });
        return;
      }
      source = transformed.source;
    }
    const result = prepareFormat(source, indent);
    sendResult({ result, transformed: action === "format" ? undefined : source });
  } catch {
    self.postMessage({ failed: true });
  }
};
