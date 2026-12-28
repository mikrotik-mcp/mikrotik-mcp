import { peerHost } from "./_container-tls";

export function dependencyProbe(kind: "dns" | "https", host: string) {
  const check =
    kind === "dns"
      ? "socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)"
      : `conn=http.client.HTTPSConnection(host,timeout=3,context=ssl.create_default_context())
 conn.request("HEAD","/")
 status=conn.getresponse().status`;
  return `timeout 4 python3 -I -B -S -c '
import http.client,socket,ssl,sys,time
host=sys.argv[1]
start=time.monotonic()
status=0
try:
 ${check}
 result="ok"
except socket.gaierror: result="dns"
except ssl.SSLError: result="tls"
except TimeoutError: result="timeout"
except (OSError,http.client.HTTPException): result="connection"
print(result,int((time.monotonic()-start)*1000),status)
' '${peerHost.parse(host)}' 2>/dev/null || echo unavailable`;
}

export function dependencyReport(kind: "dns" | "https", output: string) {
  const match = /^(ok|dns|tls|timeout|connection) (\d{1,4}) (0|[1-5]\d\d)$/.exec(output.trim());
  if (!match || Number(match[2]) > 5000)
    return "Error: Dependency diagnostic unavailable. Check Python 3, timeout and the time limit.";
  const [, result, elapsed, status] = match;
  const elapsed_ms = Number(elapsed);
  if (result !== "ok") {
    const failure =
      result === "dns"
        ? "DNS resolution"
        : result === "tls"
          ? "TLS verification or handshake"
          : result;
    return `Error: ${failure} failed after ${elapsed_ms} ms.`;
  }
  if ((kind === "dns") !== (status === "0")) return "Error: Invalid dependency result.";
  return JSON.stringify({ dns: "ok", elapsed_ms, http_status: Number(status) || null });
}
