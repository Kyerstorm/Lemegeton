"use strict";

module.exports = function wgslLoader(source) {
  this.cacheable?.(true);
  const shader = Buffer.isBuffer(source) ? source.toString("utf8") : String(source ?? "");
  return `export default ${JSON.stringify(shader)};`;
};

module.exports.raw = true;
