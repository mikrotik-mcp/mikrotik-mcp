import {
  isAppDefinitionCommand,
  isAppMountCommand,
  isAppSecretCommand,
} from "./container-redaction";

/**
 * Mask sensitive values in RouterOS print output before returning it to the
 * model. RouterOS prints secrets inline as quoted or bare `key=value`, so we replace the
 * value of every known-sensitive key with `***`.
 *
 * This consolidates what used to be several near-identical per-module helpers
 * (`redactPassword`, `redact`). Masking a key that isn't present is a no-op, so
 * one function safely covers every caller (PPP/PPTP/L2TP/SSTP/OpenVPN secrets,
 * RADIUS shared-secrets, User-Manager passwords, local user passwords, …).
 *
 * A negative lookbehind for `[\w-]` ensures we match a *whole* attribute key:
 * `secret="x"` inside `shared-secret="x"` is not matched separately, so
 * `shared-secret` is handled by its own alternative rather than being
 * half-masked.
 */
const eventFields = [
  "script",
  "lease-script",
  "binding-script",
  "on-master",
  "on-backup",
  "on-fail",
  "on-up",
  "on-down",
  "up-script",
  "down-script",
  "test-script",
  "on-alert",
  "on-event",
  "on-message",
  "on-login",
  "on-logout",
];
export function isEventScriptField(key: string) {
  return eventFields.includes(key.replaceAll("_", "-").toLowerCase());
}

const SENSITIVE_KEYS = [
  "http-path",
  "http_path",
  "write",
  "data-hex",
  "data-str",
  "data-bytes",
  "yaml",
  "environment",
  "password",
  "old-password",
  "new-password",
  "confirm-new-password",
  "loid",
  "loid-password",
  "ploam-password",
  "registration-id",
  "local-id",
  "serial-number",
  "socks5-password",
  "radius-password",
  "ovpn-password",
  "web-private-password",
  "paypal-password",
  "paypal-signature",
  "socks5-user",
  "mac-auth-password",
  "otp-secret",
  "activation-code",
  "confirmation-code",
  "matching-id",
  "network-password",
  "network-key",
  "plc-actual-network-key",
  "secret-download-key",
  "pin",
  "sim-pin",
  "modem-init",
  "init-string",
  "shared-secret",
  "ipsec-secret",
  "peer-cookie",
  "send-cookie",
  "ppk-secret",
  "mtik-key",
  "mtik_key",
  "hkdf-secret",
  "hkdf_secret",
  "private-key",
  "preshared-key",
  "connection-request-password",
  "cak",
  "ckn",
  "tcp-md5-key",
  ...eventFields,
  "will-message",
  "secret",
  "secrets",
  "auth-key",
  "enc-key",
  "passphrase",
  "private-passphrase",
  "pem",
  "key",
  "key-val",
  "key-passphrase",
  "challenge-passphrase",
  "export-passphrase",
  "dpp-uri",
  "dpp_uri",
  "challenge-password",
  "eab-key-b64",
  "eab-hmac-key",
  "eab-kid",
  "wpa-pre-shared-key",
  "wpa2-pre-shared-key",
  "private-pre-shared-key",
  "management-protection-key",
  "nv2-preshared-key",
  "nv2-sync-secret",
  "authentication-password",
  "encryption-password",
  "encryption-key",
  "self-encryption-password",
  "nvme-tcp-password",
  "nvme-tcp-server-password",
  "smb-password",
  "smb-server-password",
  "sshfs-password",
  "rsync-password",
  "mschapv2-password",
  "static-key-0",
  "static-key-1",
  "static-key-2",
  "static-key-3",
  "eap-password",
  "ft-rrb-key",
  "key0",
  "key1",
  "key2",
  "key3",
] as const;

const REDACT_RE = new RegExp(
  `(?<![\\w-])(${SENSITIVE_KEYS.join("|")})=(?:"(?:\\\\[\\s\\S]|[^"\\\\])*"|[^\\s"]+)`,
  "g",
);

export function redactSecrets(text: string): string {
  if (/\/(?:system ssh(?:-exec)?|tool romon ssh) /.test(text) && text.includes(" command="))
    return "/system ssh [remote request omitted]";
  if (text.includes("wg-import") && text.includes("config-string="))
    return "/interface wireguard wg-import [profile omitted]";
  if (/\[Interface\]/i.test(text) && /(?:PrivateKey|PresharedKey)\s*=/i.test(text))
    return "[WireGuard profile omitted]";
  if (text.includes("/tool bandwidth-test ") && text.includes(" user="))
    return "/tool bandwidth-test [authenticated request omitted]";
  if (
    text.includes("/interface ethernet ") &&
    / (?:loid(?:-password)?|ploam-password|registration-id|serial-number)=/.test(text)
  )
    return "/interface ethernet [PON registration omitted]";
  if (text.includes("/iot bluetooth decode-ad "))
    return "/iot bluetooth decode-ad [sample omitted]";
  if (text.includes("/disk set ") && text.includes("self-encryption-password="))
    return "/disk set [self-encryption request omitted]";
  if (text.includes("/snmp send-trap ")) return "/snmp send-trap [notification omitted]";
  if (
    text.includes("/system script ") &&
    (text.includes(" source=") || text.includes("value-name=source]]="))
  )
    return "/system script [source omitted]";
  // eventScriptsMatch compares against a literal after get, without a field=value assignment.
  if (
    text.includes("[:tostr [") &&
    eventFields.some((key) => text.includes(`value-name=${key}]]=`))
  )
    return "[event script check omitted]";
  if (
    text.includes("/system script environment ") &&
    (text.includes(" value=") || text.includes("value-name=value]="))
  )
    return "/system script environment [value omitted]";
  if (text.includes("/system gps get init-string") && text.includes("[:tostr $seq]"))
    return "/system gps [initialization check omitted]";
  if (text.includes("/cmr alert ") && text.includes("action.http-"))
    return "/cmr alert [webhook omitted]";
  if (isAppSecretCommand(text)) return "/app [secrets omitted]";
  if (isAppMountCommand(text)) return "/app [mount paths omitted]";
  if (isAppDefinitionCommand(text)) return "/app [arguments omitted]";
  if (text.includes("contents=") && /\/file (?:add|set|reset) /.test(text))
    return "/file [content write omitted]";
  if (
    text.includes(":local incoming [/file find where") &&
    text.includes("/file set numbers=$incoming")
  )
    return "/file [fetch destination omitted]";
  if (text.includes(":local dohResult [/tool fetch ")) return "/tool fetch [DoH request omitted]";
  if (
    text.includes("/tool fetch ") &&
    / (?:url|http-data|http-header-field|src-path|http-auth-scheme)=/.test(text)
  )
    return "/tool fetch [request omitted]";
  // ZeroTier uses the ordinary field name "identity" for both public hints and key pairs.
  return text
    .replace(/[a-f0-9]{10}:0:[a-f0-9]{128}:[a-f0-9]{128}/gi, "***")
    .replace(REDACT_RE, '$1="***"')
    .replace(
      /^([ \t]*(?:secret|key|cak|ckn|challenge-password|activation-code|confirmation-code|matching-id|nv2-preshared-key|nv2-sync-secret|management-protection-key|mschapv2-password|private-pre-shared-key|wpa2?-pre-shared-key|network-password|network-key|plc-actual-network-key|secret-download-key|sim-pin|pin|password|loid|loid-password|ploam-password|registration-id|local-id|serial-number|radius-password|web-private-password|paypal-password|paypal-signature|socks5-password|socks5-user|authentication-password|encryption-password|self-encryption-password|encryption-key|connection-request-password|ipsec-secret|peer-cookie|send-cookie|ppk-secret|mtik[-_]key|hkdf[-_]secret|private-key|preshared-key):)[ \t]*[^\r\n]*/gm,
      "$1 ***",
    );
}
