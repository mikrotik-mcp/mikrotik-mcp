# Credentials

Ask for the device name and the authentication method. Keep passwords, private keys, tokens and resolved secret values in the operator's environment. Never ask the operator to paste them into chat or dump their environment.

## Plugin setup

The plugin manifest lists `MIKROTIK_CONFIG_FILE` for the device file and `MIKROTIK_DASHBOARD__PORT` for the preferred local port. It sets `BUN_OPTIONS` to `--no-env-file` to avoid loading a project's `.env`. Client environment inheritance varies. Configure devices locally in the dashboard or point the client at a protected JSON file.

## Server inputs

These are supported inputs when supplied to the server. The plugin does not require the operator to export all of them.

| Purpose          | Inputs and behavior                                                                                                                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Device inventory | `MIKROTIK_CONFIG_FILE` selects a file, taking precedence over inline `MIKROTIK_DEVICES`. Either can contain credentials.                                                                                                         |
| SSH              | `MIKROTIK_PASSWORD` supplies a password. Inline `MIKROTIK_PRIVATE_KEY` takes precedence over the path in `MIKROTIK_KEY_FILENAME`. Use `MIKROTIK_KEY_PASSPHRASE` for an encrypted key.                                            |
| SSH agent        | With `sshAgent` enabled, the server uses the socket named by `SSH_AUTH_SOCK` for signing.                                                                                                                                        |
| Jump host        | `MIKROTIK_JUMP_PASSWORD`, `MIKROTIK_JUMP_KEY_FILENAME` and `MIKROTIK_JUMP_KEY_PASSPHRASE` authenticate the intermediate connection.                                                                                              |
| KeePass          | `MIKROTIK_KEEPASS_FILE` selects the database and `MIKROTIK_KEEPASS_GROUP` selects the group. `MIKROTIK_KEEPASS_PASSWORD_FROM` supplies the unlock reference. Its default reads `MIKROTIK_KEEPASS_PASSWORD` from the environment. |
| Dashboard        | `MIKROTIK_DASHBOARD__TOKEN` authenticates dashboard access when configured. Share only the loopback address.                                                                                                                     |
| Object storage   | S3 uploads can use `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_SESSION_TOKEN` or the fallbacks `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`. Scope access to the intended bucket and prefix.            |

## Secret references

Prefer `passwordFrom` and `keyPassphraseFrom` over literal device credentials. References take precedence over their corresponding literal fields. The server resolves them when opening a connection. A pooled connection may still be using its original authentication.

| Reference example                   | Source                                                           |
| ----------------------------------- | ---------------------------------------------------------------- |
| `env:ROUTER_PASSWORD`               | A named variable visible to the server process                   |
| `file:/run/secrets/router-password` | A protected text file, with one trailing newline removed         |
| `keyring:mikrotik-mcp/edge`         | The OS keyring via `security` on macOS or `secret-tool` on Linux |

The vault's `secretRef` and optional Telemt and voucher `tokenFrom` fields accept the same reference forms. If a lookup fails, check the reference, file permissions or helper availability locally. Report the failing source without revealing its contents.
