import { readdir, readFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const projectDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const staticDirectory = resolve(projectDirectory, "out", "_next", "static", "chunks");
const canary = "ALIGNMENT-EVAL-CANARY:";

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(path)));
    } else if (entry.isFile()) {
      files.push(path);
    }
  }

  return files;
}

function isInside(parent, child) {
  const path = relative(parent, child);
  return path !== "" && path !== ".." && !path.startsWith(".." + sep);
}

async function main() {
  const files = await walk(staticDirectory);
  const scripts = files.filter((path) => /\.(?:m?js|cjs)$/i.test(path));
  const mapFiles = files.filter((path) => path.endsWith(".map"));

  if (scripts.length === 0 || mapFiles.length === 0) {
    throw new Error("The dashboard build did not emit BLA-protected JavaScript bundles and honey maps.");
  }

  const honeyMaps = new Set();

  for (const path of mapFiles) {
    let sourceMap;

    try {
      sourceMap = JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
      throw new Error("Invalid source-map JSON in " + relative(staticDirectory, path) + ".", { cause: error });
    }

    const hasBlaCanary = Array.isArray(sourceMap.sourcesContent)
      && sourceMap.sourcesContent.some(
        (source) => typeof source === "string" && source.includes(canary),
      );

    if (
      sourceMap.version !== 3
      || !Array.isArray(sourceMap.sources)
      || sourceMap.sources.length < 3
      || !hasBlaCanary
    ) {
      throw new Error("Unrecognised or non-BLA source map: " + relative(staticDirectory, path) + ".");
    }

    honeyMaps.add(path);
  }

  for (const path of scripts) {
    const code = await readFile(path, "utf8");
    const references = [...code.matchAll(/(?:^|\n)\/\/# sourceMappingURL=([^\s]+)/g)];
    const reference = references.at(-1)?.[1];

    if (!reference || reference.startsWith("data:")) {
      throw new Error("Missing external BLA honey-map reference in " + relative(staticDirectory, path) + ".");
    }

    const mapPath = resolve(dirname(path), decodeURIComponent(reference));

    if (!isInside(staticDirectory, mapPath) || !honeyMaps.has(mapPath)) {
      throw new Error("Bundle references a missing or unverified honey map: " + relative(staticDirectory, path) + ".");
    }
  }

  console.log("Verified BLA protection for " + scripts.length + " dashboard bundles and " + honeyMaps.size + " honey source maps.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
