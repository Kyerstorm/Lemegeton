import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceExtensions = new Set([".js", ".jsx", ".ts", ".tsx"]);
const ignoredDirectories = new Set([".git", ".next", "build", "coverage", "dist", "node_modules", "target"]);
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

async function collectSourceFiles(relativePath) {
  const absolutePath = path.join(root, relativePath);
  const result = [];

  async function visit(currentPath) {
    const entries = await readdir(currentPath, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(currentPath, entry.name);
      if (entry.isDirectory()) {
        if (!ignoredDirectories.has(entry.name)) await visit(entryPath);
        continue;
      }
      if (entry.isFile() && sourceExtensions.has(path.extname(entry.name))) {
        result.push(path.resolve(entryPath));
      }
    }
  }

  const info = await import("node:fs/promises").then(({ stat }) => stat(absolutePath));
  if (info.isFile()) {
    if (sourceExtensions.has(path.extname(absolutePath))) result.push(path.resolve(absolutePath));
  } else if (info.isDirectory()) {
    await visit(absolutePath);
  }

  return result;
}

function readCompilerOptions(configPath) {
  const loaded = ts.readConfigFile(configPath, ts.sys.readFile);
  if (loaded.error) {
    throw new Error(ts.flattenDiagnosticMessageText(loaded.error.messageText, "\n"));
  }

  const parsed = ts.parseJsonConfigFileContent(
    loaded.config,
    ts.sys,
    path.dirname(configPath),
    {},
    configPath,
  );
  if (parsed.errors.length > 0) {
    throw new Error(parsed.errors
      .map(error => ts.flattenDiagnosticMessageText(error.messageText, "\n"))
      .join("\n"));
  }
  return parsed.options;
}

function moduleSpecifiers(sourceFile) {
  const found = new Set();

  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      found.add(node.moduleSpecifier.text);
    }

    if (ts.isCallExpression(node) && node.arguments.length === 1) {
      const [argument] = node.arguments;
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      if ((isDynamicImport || isRequire) && argument && ts.isStringLiteralLike(argument)) {
        found.add(argument.text);
      }
    }

    if (ts.isImportTypeNode(node)
      && ts.isLiteralTypeNode(node.argument)
      && ts.isStringLiteralLike(node.argument.literal)) {
      found.add(node.argument.literal.text);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return found;
}

function scriptKind(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".tsx") return ts.ScriptKind.TSX;
  if (extension === ".jsx") return ts.ScriptKind.JSX;
  if (extension === ".js") return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

async function buildGraph(project, files) {
  const fileSet = new Set(files);
  const options = readCompilerOptions(project.tsConfig);
  const resolutionCache = ts.createModuleResolutionCache(root, value => value, options);
  const graph = new Map();

  for (const filePath of files) {
    const source = await readFile(filePath, "utf8");
    const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, scriptKind(filePath));
    const dependencies = new Set();

    for (const specifier of moduleSpecifiers(sourceFile)) {
      const resolved = ts.resolveModuleName(
        specifier,
        filePath,
        options,
        ts.sys,
        resolutionCache,
      ).resolvedModule?.resolvedFileName;
      if (!resolved) continue;

      const dependencyPath = path.resolve(resolved);
      if (fileSet.has(dependencyPath)) dependencies.add(dependencyPath);
    }

    graph.set(filePath, dependencies);
  }

  return graph;
}

function circularDependencies(graph) {
  const visited = new Set();
  const active = new Map();
  const stack = [];
  const cycles = new Map();

  function visit(filePath) {
    visited.add(filePath);
    active.set(filePath, stack.length);
    stack.push(filePath);

    for (const dependency of graph.get(filePath) || []) {
      if (active.has(dependency)) {
        const cycle = [...stack.slice(active.get(dependency)), dependency];
        const key = [...new Set(cycle.slice(0, -1))].sort().join("\n");
        if (!cycles.has(key)) cycles.set(key, cycle);
      } else if (!visited.has(dependency)) {
        visit(dependency);
      }
    }

    stack.pop();
    active.delete(filePath);
  }

  for (const filePath of graph.keys()) {
    if (!visited.has(filePath)) visit(filePath);
  }

  return [...cycles.values()];
}

let cycleCount = 0;

for (const project of projects) {
  const fileGroups = await Promise.all(project.paths.map(collectSourceFiles));
  const files = [...new Set(fileGroups.flat())].sort();
  const graph = await buildGraph(project, files);
  const cycles = circularDependencies(graph);
  cycleCount += cycles.length;

  process.stdout.write(
    project.name + ": " + graph.size + " modules; " + cycles.length + " circular dependencies.\n",
  );

  for (const cycle of cycles) {
    process.stderr.write(
      "  " + cycle.map(filePath => path.relative(root, filePath)).join(" -> ") + "\n",
    );
  }
}

if (cycleCount > 0) {
  process.stderr.write("Circular imports must be removed before the quality gate can pass.\n");
  process.exitCode = 1;
}
