export const LARGE_SOURCE_AUTO_FORMAT_LIMIT = 1024 * 1024;

const encoder = new TextEncoder();

export function shouldAutoFormatSource(source, limit = LARGE_SOURCE_AUTO_FORMAT_LIMIT) {
  const text = String(source || "");
  if (text.length > limit) return false;
  return text.length * 3 <= limit || encoder.encode(text).byteLength <= limit;
}

export function getSourceSizeLabel(source) {
  const bytes = encoder.encode(String(source || "")).byteLength;

  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function createSourceLineNumbers(source) {
  const text = String(source || "");

  if (!shouldAutoFormatSource(text)) {
    return "1\n...";
  }

  let lineCount = 1;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
    if (++lineCount > 10000) return "1\n...";
  }
  return Array.from({ length: lineCount }, (_, index) => index + 1).join("\n");
}
