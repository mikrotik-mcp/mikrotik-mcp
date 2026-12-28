import { z } from "zod";

export const diagnosticPath = z
  .string()
  .max(256)
  .regex(/^\/(?:app|opt|srv|usr\/local)(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)+$/)
  .describe(
    "Approved regular file under /app, /opt, /srv or /usr/local. No hidden paths, symlinks or traversal. At most 8 MiB.",
  );

const limit = 8 * 1024 * 1024;
export function fileProbe(path: string) {
  // Walk relative to pinned directories. O_NOFOLLOW on the last component alone is insufficient.
  return `timeout 4 python3 -I -B -S -c '
import hashlib,os,stat,sys
def check():
 parts=sys.argv[1].split("/")[1:]
 flags=os.O_RDONLY|os.O_NOFOLLOW
 parent=os.open("/",flags|os.O_DIRECTORY)
 for part in parts[:-1]:
  child=os.open(part,flags|os.O_DIRECTORY,dir_fd=parent)
  os.close(parent)
  parent=child
 if not stat.S_ISREG(os.stat(parts[-1],dir_fd=parent,follow_symlinks=False).st_mode): return "restricted"
 fd=os.open(parts[-1],flags|os.O_NONBLOCK,dir_fd=parent)
 before=os.fstat(fd)
 if not stat.S_ISREG(before.st_mode): return "restricted"
 if before.st_size>${limit}: return "oversized"
 with os.fdopen(fd,"rb") as f:
  data=f.read(${limit}+1)
  after=os.fstat(fd)
 if len(data)!=before.st_size or after.st_size!=len(data) or before.st_ctime_ns!=after.st_ctime_ns or before.st_mtime_ns!=after.st_mtime_ns: return "changed"
 return "%d %d %04o %d %s"%(before.st_uid,before.st_gid,stat.S_IMODE(before.st_mode),len(data),hashlib.sha256(data).hexdigest())
try: print(check())
except FileNotFoundError: print("missing")
except OSError: print("inaccessible")
' '${diagnosticPath.parse(path)}' 2>/dev/null || echo unavailable`;
}

export function fileReport(output: string) {
  const raw = output.trim();
  if (["missing", "inaccessible", "oversized", "restricted", "changed"].includes(raw))
    return `Error: Container file ${raw}.`;
  const match = /^(\d{1,10}) (\d{1,10}) ([0-7]{4}) (\d{1,7}) ([0-9a-f]{64})$/.exec(raw);
  if (!match || Number(match[4]) > limit)
    return "Error: File diagnostic unavailable. Check Python 3, timeout and the time limit.";
  const [, uid, gid, mode, size, sha256] = match;
  return JSON.stringify({
    uid: Number(uid),
    gid: Number(gid),
    mode: Number.parseInt(mode, 8),
    mode_octal: mode,
    size_bytes: Number(size),
    sha256,
  });
}
