import { promises as fs, constants } from "node:fs";
import path from "node:path";

/** Capture exact bounded bytes. Reject symlinks, non-files and unstable reads. */
export async function captureFile(
  root: string,
  file: string,
  maxBytes: number,
) {
  const full = path.resolve(root, file);
  if (!full.startsWith(root + path.sep)) throw Error("Path outside project");
  for (let attempt = 0; attempt < 3; attempt++) {
    if ((await fs.realpath(full)) !== full)
      throw Error("Symlink boundary changed");
    const handle = await fs.open(
      full,
      constants.O_RDONLY |
        (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0),
    );
    try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile()) throw Error("Not a regular file");
      if (before.size > BigInt(maxBytes))
        throw Error(`File exceeds ${maxBytes} byte capture limit`);
      const buffer = Buffer.alloc(Number(before.size) + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(
          buffer,
          length,
          buffer.length - length,
          length,
        );
        if (!bytesRead) break;
        length += bytesRead;
      }
      const after = await handle.stat({ bigint: true });
      const current = await fs.lstat(full, { bigint: true });
      if (
        before.size === BigInt(length) &&
        before.size === after.size &&
        before.mtimeNs === after.mtimeNs &&
        before.ctimeNs === after.ctimeNs &&
        current.isFile() &&
        current.dev === after.dev &&
        current.ino === after.ino &&
        current.mtimeNs === after.mtimeNs &&
        current.ctimeNs === after.ctimeNs &&
        (await fs.realpath(full)) === full
      )
        return {
          bytes: buffer.subarray(0, length),
          identity: `${after.dev}:${after.ino}:${after.birthtimeNs}`,
          observedAt: new Date().toISOString(),
        };
    } finally {
      await handle.close();
    }
  }
  throw Error("File changed while being captured");
}
