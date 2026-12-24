import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "recheck";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoots = ["bot.ts", "helpers", "src", "web/frontend/src", "web/frontend/app"];
const sourceExtensions = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx"]);
const ignoredDirectories = new Set([".git", ".next", "build", "coverage", "dist", "node_modules", "target", "tests"]);
const concurrency = 4;
const checkTimeoutMs = 2_000;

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
        result.push(entryPath);
      }
    }
  }

  const info = await stat(absolutePath);
  if (info.isFile()) {
    if (sourceExtensions.has(path.extname(absolutePath))) result.push(absolutePath);
  } else if (info.isDirectory()) {
    await visit(absolutePath);
  }

  return result;
}

function staticString(node) {
  if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return undefined;
}

function collectPatterns(sourceFile, filePath) {
  const found = [];
  function add(source, flags, node) {
    if (source === undefined || flags === undefined) return;
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    found.push({ source, flags, location: filePath + ":" + line });
  }

  function visit(node) {
    if (ts.isRegularExpressionLiteral(node)) {
      const literal = node.getText(sourceFile);
      const closingSlash = literal.lastIndexOf("/");
      if (literal.startsWith("/") && closingSlash > 0) {
        add(literal.slice(1, closingSlash), literal.slice(closingSlash + 1), node);
      }
    }

    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === "RegExp") {
        const [pattern, flagsNode] = node.arguments ?? [];
        const source = pattern ? staticString(pattern) : undefined;
        const flags = flagsNode ? staticString(flagsNode) : "";
        add(source, flags, node);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return found;
}

async function main() {
  const fileGroups = await Promise.all(sourceRoots.map(collectSourceFiles));
  const files = [...new Set(fileGroups.flat())].sort();
  const patternsByKey = new Map();

  for (const filePath of files) {
    const text = await readFile(filePath, "utf8");
    const extension = path.extname(filePath).toLowerCase();
    const scriptKind = extension === ".tsx" ? ts.ScriptKind.TSX
      : extension === ".jsx" ? ts.ScriptKind.JSX
      : extension === ".js" || extension === ".mjs" || extension === ".cjs" ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
    const sourceFile = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, scriptKind);

    for (const pattern of collectPatterns(sourceFile, path.relative(root, filePath))) {
      const key = JSON.stringify([pattern.source, pattern.flags]);
      const current = patternsByKey.get(key);
      if (current) current.locations.push(pattern.location);
      else patternsByKey.set(key, { ...pattern, locations: [pattern.location] });
    }
  }

  const patterns = [...patternsByKey.values()];
  let nextIndex = 0;
  let vulnerable = 0;
  let inconclusive = 0;

  async function worker() {
    while (nextIndex < patterns.length) {
      const pattern = patterns[nextIndex++];
      let diagnostics;
      try {
        diagnostics = await check(pattern.source, pattern.flags, {
          timeout: checkTimeoutMs,
          attackTimeout: 500,
          incubationTimeout: 200,
          seedingTimeout: 150,
        });
      } catch (error) {
        inconclusive += 1;
        process.stderr.write(
          "INCONCLUSIVE " + pattern.locations.join(", ") + ": " +
          (error instanceof Error ? error.message : String(error)) + "\n",
        );
        continue;
      }

      if (diagnostics.status === "vulnerable") {
        vulnerable += 1;
        process.stderr.write("VULNERABLE " + pattern.locations.join(", ") + "\n");
      } else if (diagnostics.status === "unknown") {
        inconclusive += 1;
        process.stderr.write("INCONCLUSIVE " + pattern.locations.join(", ") + "\n");
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, patterns.length) }, worker));
  process.stdout.write(
    "Scanned " + files.length + " source files and " + patterns.length +
    " unique static regular expressions; " + vulnerable + " vulnerable, " +
    inconclusive + " inconclusive.\n",
  );

  if (vulnerable > 0) {
    process.stderr.write("Resolve vulnerable regular expressions before the quality gate can pass.\n");
    process.exitCode = 1;
  }
}

await main();
