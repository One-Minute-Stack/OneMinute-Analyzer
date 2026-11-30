import { promises as fs } from "node:fs";
import path from "node:path";
import ignore from "ignore";

export const analyzerSkipped = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "coverage",
  ".turbo",
  ".cache",
  "vendor",
]);
export const briefSkipped = new Set([
  "node_modules",
  "vendor",
  "dist",
  "build",
  "target",
  "coverage",
  "__pycache__",
  "venv",
  "Pods",
  "obj",
  "output",
]);
export const briefExcludedFile =
  /(?:^\.env|\.(?:lock|png|jpe?g|svg|gif|webp|ico|pdf|zip|gz|woff2?|otf|mp4|map|log|pem|key|p12)$|^(?:package-lock\.json|credentials.*|secrets.*)$)/i;
export const relativePath = (value: string) => value.split(path.sep).join("/");
export const under = (file: string, base: string) =>
  !base || file === base || file.startsWith(base + "/");
export const trackingExcluded = (name: string) =>
  name.startsWith(".") ||
  analyzerSkipped.has(name) ||
  briefSkipped.has(name) ||
  briefExcludedFile.test(name);

export interface Inventory {
  files: string[];
  excluded: string[];
  unavailable: string[];
  warnings: string[];
  limited: boolean;
}

/** One walker, with compatibility profiles for the existing analysis consumers.
 * Nested matchers deliberately retain the existing any-matcher exclusion semantics.
 */
export async function inventoryProject(
  root: string,
  options: {
    profile: "analyzer" | "brief" | "tracking";
    maxFiles?: number;
    maxIgnoreBytes?: number;
    /** Observe ignore inputs already read by this walk; no extra filesystem pass. */
    onIgnoreFile?: (file: string, content: string | null) => void;
    exclude?: string[];
    /** Narrow traversal while retaining ancestor ignore rules. */
    paths?: string[];
  },
): Promise<Inventory> {
  const result: Inventory = {
    files: [],
    excluded: [],
    unavailable: [],
    warnings: [],
    limited: false,
  };
  const rules: { base: string; matcher: ReturnType<typeof ignore> }[] = [];
  const tracking = options.profile === "tracking";
  async function walk(dir: string): Promise<void> {
    const base = relativePath(path.relative(root, dir));
    try {
      const filename = path.join(dir, ".gitignore");
      if (options.profile !== "analyzer") {
        const stat = await fs.lstat(filename);
        if (!stat.isFile() || stat.size > (options.maxIgnoreBytes ?? 2_000_000))
          throw Object.assign(new Error("Invalid ignore file"), {
            code: "IGNORE_INVALID",
          });
      }
      const content = await fs.readFile(filename, "utf8");
      options.onIgnoreFile?.(base ? `${base}/.gitignore` : ".gitignore", content);
      rules.push({ base, matcher: ignore().add(content) });
    } catch (error: any) {
      if (error.code === "ENOENT")
        options.onIgnoreFile?.(base ? `${base}/.gitignore` : ".gitignore", null);
      if (tracking && error.code !== "ENOENT") {
        result.unavailable.push(base);
        result.warnings.push(
          `Cannot load ignore rules: ${base || "."} (${error.code})`,
        );
        return;
      }
    }
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error: any) {
      if (!tracking) throw error;
      result.unavailable.push(base);
      result.warnings.push(`Cannot enumerate: ${base || "."} (${error.code})`);
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (result.files.length >= (options.maxFiles ?? Infinity)) {
        result.limited = true;
        return;
      }
      const file = base ? `${base}/${entry.name}` : entry.name;
      if (
        options.paths &&
        !options.paths.some((p) => under(file, p) || under(p, file))
      )
        continue;
      const skipped =
        options.profile === "analyzer" ? analyzerSkipped : briefSkipped;
      if (
        entry.isSymbolicLink() ||
        entry.name.startsWith(".") ||
        skipped.has(entry.name) ||
        (options.profile !== "analyzer" &&
          briefExcludedFile.test(entry.name)) ||
        (tracking && analyzerSkipped.has(entry.name)) ||
        options.exclude?.some((p) => under(file, p)) ||
        rules.some(
          (r) =>
            under(file, r.base) &&
            r.matcher.ignores(
              file.slice(r.base ? r.base.length + 1 : 0) +
                (entry.isDirectory() ? "/" : ""),
            ),
        )
      ) {
        result.excluded.push(file);
        continue;
      }
      if (entry.isDirectory()) await walk(path.join(root, file));
      else if (entry.isFile() || options.profile === "analyzer")
        result.files.push(file);
      else result.excluded.push(file);
    }
  }
  await walk(root);
  return result;
}
