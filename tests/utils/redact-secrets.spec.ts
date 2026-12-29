import { describe, expect, test } from "vite-plus/test";
import { redactSecrets } from "../../src/utils/redact-secrets";

describe("redactSecrets", () => {
  test("masks HKDF in commands, inputs and detail output", () => {
    expect(
      redactSecrets('hkdf-secret=abcdef hkdf_secret="aabb"\nhkdf-secret: 1234\nhkdf-hash: sha512'),
    ).toBe('hkdf-secret="***" hkdf_secret="***"\nhkdf-secret: ***\nhkdf-hash: sha512');
  });
  test("hides SOCKSify credentials in property and detail output", () => {
    expect(
      redactSecrets(
        'socks5-password="test pass" socks5-user=private\nsocks5-password: test pass\nsocks5-user: private',
      ),
    ).toBe('socks5-password="***" socks5-user="***"\nsocks5-password: ***\nsocks5-user: ***');
  });
  test("hides IPsec, RIP and NTP key values but preserves key metadata", () => {
    expect(
      redactSecrets(
        'key=0123 key-val="lab secret" key="secret" key-val=abc key-id=2 public-key=abc',
      ),
    ).toBe('key="***" key-val="***" key="***" key-val="***" key-id=2 public-key=abc');
  });

  test("masks bare, escaped and shorthand Wi-Fi secrets without losing auth evidence", () => {
    const input =
      'security.authentication-types=wpa2-psk,wpa3-psk .passphrase="a\\"b\\\\c\nline" eap-password=bare wpa2-pre-shared-key="secret" nv2-preshared-key=hidden private-passphrase=example private-pre-shared-key=client';
    expect(redactSecrets(input)).toBe(
      'security.authentication-types=wpa2-psk,wpa3-psk .passphrase="***" eap-password="***" wpa2-pre-shared-key="***" nv2-preshared-key="***" private-passphrase="***" private-pre-shared-key="***"',
    );
  });

  test("masks bare passwords and legacy static encryption keys", () => {
    expect(
      redactSecrets(
        'password=bare mac-auth-password=bare shared-secret=bare static-key-0=abcdef key0="abcd"',
      ),
    ).toBe(
      'password="***" mac-auth-password="***" shared-secret="***" static-key-0="***" key0="***"',
    );
  });
  test("masks password values", () => {
    expect(redactSecrets('name="bob" password="hunter2"')).toBe('name="bob" password="***"');
  });

  test("masks secret and shared-secret values", () => {
    expect(redactSecrets('secret="abc"')).toBe('secret="***"');
    expect(redactSecrets('shared-secret="abc"')).toBe('shared-secret="***"');
  });

  test("does not half-mask shared-secret via the inner 'secret' key", () => {
    // The whole key must be matched, not the trailing 'secret'.
    expect(redactSecrets('shared-secret="abc"')).toBe('shared-secret="***"');
    expect(redactSecrets('shared-secret="abc"')).not.toContain("shared-***");
  });

  test("masks multiple occurrences and multiple keys at once", () => {
    const input = 'password="a" comment="x" shared-secret="b" secret="c"';
    expect(redactSecrets(input)).toBe(
      'password="***" comment="x" shared-secret="***" secret="***"',
    );
  });

  test("leaves non-sensitive keys untouched", () => {
    const input = 'name="wg0" address="10.0.0.1" comment="my password is safe"';
    expect(redactSecrets(input)).toBe(input);
  });

  test("does not match a key that is a suffix of a longer non-sensitive key", () => {
    // e.g. a hypothetical "user-password" should still be masked only as the
    // whole 'password' if preceded by a non-word/dash char; here the dash guards it.
    expect(redactSecrets('my-password="x"')).toBe('my-password="x"');
  });

  test("returns empty/clean text unchanged", () => {
    expect(redactSecrets("")).toBe("");
    expect(redactSecrets("no secrets here")).toBe("no secrets here");
  });
});

test("redacts WireGuard key assignments and detail output", () => {
  expect(
    redactSecrets(
      'private-key=lab public-key=abc preshared-key="secret"\n  private-key: lab\npreshared-key: second',
    ),
  ).toBe(
    'private-key="***" public-key=abc preshared-key="***"\n  private-key: ***\npreshared-key: ***',
  );
});

test("tag credentials are private in traces, audits and memory", async () => {
  const { auditArguments, redactAuditText } = await import("../../src/observability/event");
  const { assertMemorySafe } = await import("../../src/memory/knowledge");
  const mtik_key = "aB".repeat(16);
  expect(JSON.stringify(auditArguments("edit_routeros_item", { mtik_key }, false))).not.toContain(
    mtik_key,
  );
  for (const line of [`mtik-key=${mtik_key}`, `mtik-key: ${mtik_key}`, `mtik_key="${mtik_key}"`]) {
    expect(redactSecrets(line)).not.toContain(mtik_key);
    expect(redactAuditText(line)).not.toContain(mtik_key);
    expect(() => assertMemorySafe(line)).toThrow("credential vault");
  }
  expect(redactAuditText(JSON.stringify({ mtik_key }))).not.toContain(mtik_key);
});
