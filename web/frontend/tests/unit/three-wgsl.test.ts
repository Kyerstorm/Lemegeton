import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const wgslLoader = require("../../src/Components/Three/wgsl-loader.cjs") as (
  this: { cacheable?: (enabled: boolean) => void },
  source: string | Buffer,
) => string;

const shaderPath = fileURLToPath(
  new URL("../../src/Components/Three/monochrome.wgsl", import.meta.url),
);

describe("first-party WGSL loader", () => {
  it("emits a JavaScript module containing the original WGSL source", async () => {
    const source = await readFile(shaderPath, "utf8");
    const emitted = wgslLoader.call({ cacheable: () => undefined }, source);

    expect(emitted).toBe(`export default ${JSON.stringify(source)};`);
    expect(emitted).not.toContain("@vgpu/");
  });

  it("accepts the raw buffer form used by JavaScript loaders", async () => {
    const source = await readFile(shaderPath);
    const emitted = wgslLoader.call({ cacheable: () => undefined }, source);

    expect(emitted).toContain("fn monochromeColor");
  });
});
