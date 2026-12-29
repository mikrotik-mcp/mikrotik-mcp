import { createHash } from "node:crypto";
import { utils } from "ssh2";

// Only examine single OpenSSH public lines. Never send private material to the parser.
export function inspectPublicKey(line: string) {
  if (line.length > 16384 || /[\r\n\0]/.test(line)) return;
  const match =
    /^(ssh-(?:rsa|ed25519)|ecdsa-sha2-nistp(?:256|384|521))[ \t]+([A-Za-z0-9+/]+={0,2})(?:[ \t]+(.+))?$/.exec(
      line,
    );
  if (!match) return;
  try {
    const key = utils.parseKey(`${match[1]} ${match[2]}`);
    if (key instanceof Error || key.isPrivateKey() || key.type !== match[1]) return;
    const blob = key.getPublicSSH();
    if (blob.toString("base64").replace(/=+$/, "") !== match[2]!.replace(/=+$/, "")) return;
    const digest = createHash("sha256").update(blob).digest("base64").replace(/=+$/, "");
    return { type: key.type, fingerprint: `SHA256:${digest}`, label: match[3]?.trim() };
  } catch {
    // Reject malformed wire data without echoing parser exceptions.
  }
}
