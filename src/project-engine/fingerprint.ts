import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { inventoryProject } from "../inventory.js";
const hash = (s: Buffer) => createHash("sha256").update(s).digest("hex");

// Fingerprint the same inventory scopes used by the navigator, plus ignore rules.
// Checking contents detects edits even when file timestamps are preserved.
export async function fingerprint(root: string) {
  const scopes = await Promise.all(
    ["analyzer", "brief"].map((profile) =>
      inventoryProject(root, {
        profile: profile as "analyzer" | "brief",
        maxFiles: 20001,
      }),
    ),
  );
  if (scopes.some((s) => s.limited || s.files.length > 20000))
    throw Error("Freshness inventory exceeds 20000 files");
  const files = new Set(scopes.flatMap((s) => s.files));
  const directories = new Set([""]);
  for (const file of files) {
    let dir = path.posix.dirname(file);
    while (dir !== ".") {
      directories.add(dir);
      dir = path.posix.dirname(dir);
    }
  }
  for (const dir of directories) files.add(path.posix.join(dir, ".gitignore"));
  const result = new Map<string, string>();
  let bytes = 0;
  for (const file of [...files].sort()) {
    try {
      const filename = path.join(root, file),
        stat = await fs.lstat(filename);
      if (!stat.isFile() || stat.isSymbolicLink())
        throw Error("Non-regular freshness input");
      bytes += stat.size;
      if (bytes > 64 * 1024 * 1024)
        throw Error("Freshness inputs exceed 64 MiB");
      result.set(file, hash(await fs.readFile(filename)));
    } catch (error: any) {
      if (error.code === "ENOENT") result.set(file, "missing");
      else throw error;
    }
  }
  return result;
}
export const differences = (a: Map<string, string>, b: Map<string, string>) =>
  [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
