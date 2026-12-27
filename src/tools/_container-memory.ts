// The container shell expands only the fixed procfs glob. No caller input enters awk.
export const memoryProbe = `awk '
function scalar(path) {
  if ((getline v < path) <= 0) v="-";
  close(path);
  return v
}
function field(path,key) {
  for (j=0; j<128 && (getline < path)>0; j++)
    if ($1==key) { close(path); return $2 }
  close(path);
  return "-"
}
BEGIN {
  d="/sys/fs/cgroup/";
  current=scalar(d "memory.current");
  limit=scalar(d "memory.max");
  anon=field(d "memory.stat","anon");
  file=field(d "memory.stat","file");
  if (current=="-" && limit=="-" && anon=="-" && file=="-") {
    d=d "memory/";
    current=scalar(d "memory.usage_in_bytes");
    limit=scalar(d "memory.limit_in_bytes");
    anon=field(d "memory.stat","total_rss");
    file=field(d "memory.stat","total_cache")
  }
  print "memory",current,limit,anon,file;
  self=field("/proc/self/status","Pid:");
  count=0;
  for (i=1;i<ARGC;i++) {
    split(ARGV[i],part,"/");
    if (part[3]==self || part[3]!~/^[0-9]+$/) continue;
    if (++count>32) break;
    print "rss",part[3],field(ARGV[i],"VmRSS:")
  }
  print "end",(count>32?1:0);
  exit
}' /proc/[0-9]*/status 2>/dev/null`.replaceAll("\n", " ");

// Only return validated counters. Never echo a container's stdout or parser errors.
export function memoryReport(output: string): string {
  const invalid =
    "Error: Container memory diagnostic unavailable. Check sh, awk and procfs access.";
  const lines = output.trim().split(/\r?\n/);
  const counters = lines.shift()?.match(/^memory (\d+|-) (\d+|max|-) (\d+|-) (\d+|-)$/);
  const end = lines.pop()?.match(/^end ([01])$/);
  if (!counters || !end || lines.length > 32) return invalid;
  const bytes = (value: string, scale = 1) => {
    const n = Number(value) * scale;
    return Number.isSafeInteger(n) ? n : "unavailable";
  };
  const processes = [];
  for (const line of lines) {
    const row = line.match(/^rss ([1-9]\d{0,8}) (\d+|-)$/);
    if (!row) return invalid;
    processes.push({ pid: Number(row[1]), rss_bytes: bytes(row[2], 1024) });
  }
  const [, current, limit, anon, file] = counters;
  return JSON.stringify({
    cgroup: {
      current_bytes: bytes(current),
      limit_bytes: limit === "max" || limit === "9223372036854771712" ? "unlimited" : bytes(limit),
      anonymous_bytes: bytes(anon),
      file_bytes: bytes(file),
    },
    procfs: processes.length ? { processes, truncated: end[1] === "1" } : "unavailable",
  });
}
