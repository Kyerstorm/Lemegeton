import madge from "madge";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const projects = [
  {
    name: "bot",
    paths: ["bot.ts", "helpers", "src"],
    tsConfig: path.join(root, "tsconfig.json"),
  },
  {
    name: "dashboard",
    paths: ["web/frontend/src"],
    tsConfig: path.join(root, "web/frontend/tsconfig.json"),
  },
];

let cycleCount = 0;

for (const project of projects) {
  const sources = project.paths.map((source) => path.join(root, source));
  const graph = await madge(sources, {
    baseDir: root,
    fileExtensions: ["js", "jsx", "ts", "tsx"],
    tsConfig: project.tsConfig,
    includeNpm: false,
  });
  const cycles = graph.circular();
  cycleCount += cycles.length;

  process.stdout.write(
    project.name + ": " + Object.keys(graph.obj()).length + " modules; " + cycles.length + " circular dependencies.\n",
  );

  for (const cycle of cycles) {
    process.stderr.write("  " + cycle.join(" -> ") + " -> " + cycle[0] + "\n");
  }
}

if (cycleCount > 0) {
  process.stderr.write("Circular imports must be removed before the quality gate can pass.\n");
  process.exitCode = 1;
}
