import { compareSources } from "./json-tools.js";

self.onmessage = ({ data }) => {
  self.postMessage(compareSources(data.left, data.right));
};
