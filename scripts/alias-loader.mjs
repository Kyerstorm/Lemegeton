import { resolve as resolvePath, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const runtimeRoot = resolvePath(process.cwd(), "dist");
const runtimePrefix = `${runtimeRoot}${sep}`;

export async function resolve(specifier, context, nextResolve) {
  if (!specifier.startsWith("@/")) {
    return nextResolve(specifier, context);
  }

  const parentPath = context.parentURL?.startsWith("file:")
    ? fileURLToPath(context.parentURL)
    : "";
  const aliasRoot = parentPath.startsWith(runtimePrefix)
    ? runtimeRoot
    : process.cwd();
  const target = resolvePath(aliasRoot, specifier.slice(2));

  return nextResolve(pathToFileURL(target).href, context);
}
