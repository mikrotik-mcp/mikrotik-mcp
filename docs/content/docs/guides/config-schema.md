---
title: "Configuration schema"
description: "Every configuration block, default and validation rule, generated from the runtime schema."
---

Use these definitions inside your `devices.json`. Defaults apply only when a value is omitted. Environment variables and CLI flags can override supported fields; see [Configuration](/docs/guides/configuration) and [CLI](/docs/guides/cli). Required properties are listed inside each object. Optional secrets are not example values.

## serviceProbes

```json
{
  "default": {
    "scheduled": {},
    "targets": {},
    "timeoutMs": 5000
  },
  "type": "object",
  "properties": {
    "scheduled": {
      "default": {},
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {
        "maxItems": 5,
        "type": "array",
        "items": {
          "type": "string",
          "format": "uuid",
          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$"
        }
      }
    },
    "targets": {
      "default": {},
      "type": "object",
      "propertyNames": {
        "type": "string",
        "pattern": "^[a-z\\d_-]{1,64}$"
      },
      "additionalProperties": {
        "type": "object",
        "properties": {
          "kind": {
            "type": "string",
            "enum": ["dns", "tcp", "tls", "https"]
          },
          "host": {
            "type": "string",
            "minLength": 1,
            "maxLength": 253,
            "pattern": "^[a-z\\d](?:[a-z\\d.-]*[a-z\\d])?$"
          },
          "port": {
            "default": 443,
            "type": "integer",
            "minimum": 1,
            "maximum": 65535
          },
          "path": {
            "default": "/health",
            "type": "string",
            "maxLength": 1024
          },
          "addresses": {
            "minItems": 1,
            "maxItems": 32,
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        },
        "required": ["kind", "host", "port", "path", "addresses"],
        "additionalProperties": false
      }
    },
    "timeoutMs": {
      "default": 5000,
      "type": "integer",
      "minimum": 100,
      "maximum": 10000
    }
  },
  "required": ["scheduled", "targets", "timeoutMs"],
  "additionalProperties": false
}
```

## devices

```json
{
  "default": {
    "default": {
      "host": "127.0.0.1",
      "username": "admin",
      "password": "",
      "port": 22,
      "timeoutMs": 10000,
      "tags": []
    }
  },
  "type": "object",
  "propertyNames": {
    "type": "string"
  },
  "additionalProperties": {
    "type": "object",
    "properties": {
      "host": {
        "default": "127.0.0.1",
        "type": "string"
      },
      "fallbackHosts": {
        "maxItems": 7,
        "type": "array",
        "items": {
          "anyOf": [
            {
              "type": "string",
              "format": "ipv4",
              "pattern": "^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$"
            },
            {
              "type": "string",
              "format": "ipv6",
              "pattern": "^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$"
            }
          ]
        }
      },
      "username": {
        "default": "admin",
        "type": "string"
      },
      "password": {
        "default": "",
        "type": "string"
      },
      "bandwidthAuth": {
        "type": "object",
        "properties": {
          "username": {
            "type": "string",
            "minLength": 1,
            "maxLength": 32
          },
          "password": {
            "type": "string",
            "minLength": 1,
            "maxLength": 32
          }
        },
        "required": ["username", "password"],
        "additionalProperties": false
      },
      "socks5": {
        "type": "object",
        "properties": {
          "containerName": {
            "type": "string",
            "minLength": 1
          },
          "accessDirectory": {
            "description": "Policy directory mounted read-only at /run/socks-access by this SOCKS5 container.",
            "type": "string",
            "maxLength": 512,
            "pattern": "^\\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*$"
          },
          "publicHost": {
            "anyOf": [
              {
                "type": "string",
                "format": "hostname",
                "pattern": "^(?=.{1,253}\\.?$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[-0-9a-zA-Z]{0,61}[0-9a-zA-Z])?)*\\.?$"
              },
              {
                "type": "string",
                "format": "ipv4",
                "pattern": "^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$"
              },
              {
                "type": "string",
                "format": "ipv6",
                "pattern": "^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$"
              }
            ]
          },
          "publicPort": {
            "type": "integer",
            "minimum": 1,
            "maximum": 65535
          }
        },
        "required": ["containerName", "publicHost", "publicPort"],
        "additionalProperties": false
      },
      "whatsapp": {
        "type": "object",
        "properties": {
          "containerName": {
            "type": "string",
            "minLength": 1
          },
          "publicHost": {
            "anyOf": [
              {
                "type": "string",
                "format": "hostname",
                "pattern": "^(?=.{1,253}\\.?$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[-0-9a-zA-Z]{0,61}[0-9a-zA-Z])?)*\\.?$"
              },
              {
                "type": "string",
                "format": "ipv4",
                "pattern": "^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$"
              },
              {
                "type": "string",
                "format": "ipv6",
                "pattern": "^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$"
              }
            ]
          },
          "chatPort": {
            "default": 443,
            "type": "integer",
            "minimum": 1,
            "maximum": 65535
          },
          "mediaPort": {
            "default": 587,
            "type": "integer",
            "minimum": 1,
            "maximum": 65535
          },
          "accessDirectory": {
            "description": "Dedicated router policy directory mounted read-only at /run/whatsapp-access. Only explicitly allowed User Manager accounts may log into the managed HTTPS portal.",
            "type": "string",
            "maxLength": 512,
            "pattern": "^\\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*$"
          },
          "portalPort": {
            "default": 8443,
            "description": "Public HTTPS access portal port when this device uses managed WhatsApp access.",
            "type": "integer",
            "minimum": 1,
            "maximum": 65535
          },
          "usageDirectory": {
            "description": "Dedicated router directory mounted read-write at /run/whatsapp-usage for private HAProxy snapshots.",
            "type": "string",
            "maxLength": 512,
            "pattern": "^\\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*$"
          }
        },
        "required": ["containerName", "publicHost", "chatPort", "mediaPort", "portalPort"],
        "additionalProperties": false
      },
      "mtproxy": {
        "type": "object",
        "properties": {
          "usageMetrics": {
            "description": "Collect per-user traffic and connections from the bearer-protected /metrics endpoint on the same private Telemt origin.",
            "type": "boolean"
          },
          "maxCredentialHours": {
            "description": "Maximum hours until expiry when issuing or renewing a personal MTProxy credential (default 24).",
            "type": "integer",
            "minimum": 1,
            "maximum": 8760
          },
          "apiUrl": {
            "type": "string",
            "format": "uri"
          },
          "tokenFrom": {
            "type": "string",
            "pattern": "^(?:env:[A-Za-z_][A-Za-z0-9_]*|file:.+|keyring:[A-Za-z0-9][A-Za-z0-9._@-]{0,63}\\/[A-Za-z0-9][A-Za-z0-9._@-]{0,63})$",
            "description": "Reference to a token matching the Telemt Authorization header after its Bearer prefix."
          },
          "caFile": {
            "description": "Trusted PEM CA for the private HTTPS management endpoint.",
            "type": "string",
            "minLength": 1
          }
        },
        "required": ["apiUrl", "tokenFrom"],
        "additionalProperties": false,
        "description": "Enable per-user MTProxy credentials and a dashboard check every 60 seconds that revokes credentials of disabled or deleted User Manager accounts. Issuance and renewal require an enabled account and a lifetime within the configured maximum."
      },
      "port": {
        "default": 22,
        "type": "integer",
        "exclusiveMinimum": 0,
        "maximum": 9007199254740991
      },
      "keyFilename": {
        "type": "string"
      },
      "privateKey": {
        "type": "string"
      },
      "keyPassphrase": {
        "type": "string"
      },
      "passwordFrom": {
        "type": "string",
        "pattern": "^(?:env:[A-Za-z_][A-Za-z0-9_]*|file:.+|keyring:[A-Za-z0-9][A-Za-z0-9._@-]{0,63}\\/[A-Za-z0-9][A-Za-z0-9._@-]{0,63})$"
      },
      "keyPassphraseFrom": {
        "type": "string",
        "pattern": "^(?:env:[A-Za-z_][A-Za-z0-9_]*|file:.+|keyring:[A-Za-z0-9][A-Za-z0-9._@-]{0,63}\\/[A-Za-z0-9][A-Za-z0-9._@-]{0,63})$"
      },
      "sshAgent": {
        "type": "boolean"
      },
      "hostKeySha256": {
        "type": "string",
        "pattern": "^(?:SHA256:)?[A-Za-z0-9+/]{43}=?$"
      },
      "timeoutMs": {
        "default": 10000,
        "type": "integer",
        "exclusiveMinimum": 0,
        "maximum": 9007199254740991
      },
      "jumpVia": {
        "type": "string"
      },
      "jumpHost": {
        "type": "object",
        "properties": {
          "host": {
            "type": "string"
          },
          "port": {
            "default": 22,
            "type": "integer",
            "exclusiveMinimum": 0,
            "maximum": 9007199254740991
          },
          "username": {
            "default": "admin",
            "type": "string"
          },
          "password": {
            "type": "string"
          },
          "keyFilename": {
            "type": "string"
          },
          "privateKey": {
            "type": "string"
          },
          "keyPassphrase": {
            "type": "string"
          },
          "timeoutMs": {
            "type": "integer",
            "exclusiveMinimum": 0,
            "maximum": 9007199254740991
          }
        },
        "required": ["host", "port", "username"],
        "additionalProperties": false
      },
      "mac": {
        "type": "string"
      },
      "sourceMac": {
        "type": "string"
      },
      "macHost": {
        "type": "string"
      },
      "macPort": {
        "type": "integer",
        "exclusiveMinimum": 0,
        "maximum": 9007199254740991
      },
      "api": {
        "type": "boolean"
      },
      "vaultEntry": {
        "type": "string",
        "minLength": 1
      },
      "apiPort": {
        "type": "integer",
        "exclusiveMinimum": 0,
        "maximum": 9007199254740991
      },
      "apiInsecureTls": {
        "type": "boolean"
      },
      "description": {
        "type": "string"
      },
      "tags": {
        "default": [],
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "disabled": {
        "type": "boolean"
      }
    },
    "required": ["host", "username", "password", "port", "timeoutMs", "tags"],
    "additionalProperties": false
  }
}
```

## defaultDevice

```json
{
  "default": "default",
  "type": "string"
}
```

## mcp

```json
{
  "default": {
    "transport": "stdio",
    "host": "0.0.0.0",
    "port": 8000,
    "allowedHosts": "",
    "allowedOrigins": "",
    "corsOrigins": "",
    "sessionIdleTimeout": 86400000,
    "toolPageSize": 0,
    "toolSurface": "auto",
    "semanticSearch": true,
    "coreTools": "",
    "appViews": false,
    "capabilityGating": "annotate"
  },
  "type": "object",
  "properties": {
    "transport": {
      "default": "stdio",
      "type": "string",
      "enum": ["stdio", "sse", "streamable-http"]
    },
    "host": {
      "default": "0.0.0.0",
      "type": "string"
    },
    "port": {
      "default": 8000,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "allowedHosts": {
      "default": "",
      "type": "string"
    },
    "allowedOrigins": {
      "default": "",
      "type": "string"
    },
    "corsOrigins": {
      "default": "",
      "type": "string"
    },
    "sessionIdleTimeout": {
      "default": 86400000,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "toolPageSize": {
      "default": 0,
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "toolSurface": {
      "default": "auto",
      "type": "string",
      "enum": ["auto", "full", "core"]
    },
    "semanticSearch": {
      "default": true,
      "type": "boolean"
    },
    "coreTools": {
      "default": "",
      "type": "string"
    },
    "appViews": {
      "default": false,
      "type": "boolean"
    },
    "capabilityGating": {
      "default": "annotate",
      "type": "string",
      "enum": ["off", "annotate", "filter"]
    },
    "auth": {
      "type": "object",
      "properties": {
        "enabled": {
          "default": false,
          "type": "boolean"
        },
        "issuer": {
          "type": "string"
        },
        "audience": {
          "type": "string"
        },
        "jwksUri": {
          "type": "string"
        },
        "hs256Secret": {
          "type": "string"
        },
        "authorizationServer": {
          "type": "string"
        },
        "resourceUrl": {
          "type": "string"
        },
        "roleClaim": {
          "default": "roles",
          "type": "string"
        },
        "defaultRole": {
          "default": "viewer",
          "type": "string",
          "enum": ["viewer", "vpn-operator", "firewall-admin", "operator", "admin"]
        },
        "rateLimitMax": {
          "default": 0,
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "rateLimitWindowMs": {
          "default": 60000,
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        }
      },
      "required": ["enabled", "roleClaim", "defaultRole", "rateLimitMax", "rateLimitWindowMs"],
      "additionalProperties": false
    }
  },
  "required": [
    "transport",
    "host",
    "port",
    "allowedHosts",
    "allowedOrigins",
    "corsOrigins",
    "sessionIdleTimeout",
    "toolPageSize",
    "toolSurface",
    "semanticSearch",
    "coreTools",
    "appViews",
    "capabilityGating"
  ],
  "additionalProperties": false
}
```

## s3

```json
{
  "type": "object",
  "properties": {
    "accessKeyId": {
      "type": "string"
    },
    "secretAccessKey": {
      "type": "string"
    },
    "sessionToken": {
      "type": "string"
    },
    "region": {
      "type": "string"
    },
    "endpoint": {
      "type": "string"
    },
    "bucket": {
      "type": "string"
    },
    "prefix": {
      "default": "",
      "type": "string"
    },
    "presignExpiresIn": {
      "default": 3600,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    }
  },
  "required": ["prefix", "presignExpiresIn"],
  "additionalProperties": false
}
```

## dashboard

```json
{
  "default": {
    "enabled": false,
    "host": "0.0.0.0",
    "port": 9090,
    "dbPath": "~/.mikrotik-mcp/events.db",
    "maxWorkers": 0,
    "maxEvents": 100000,
    "captureBody": true,
    "redactInput": false,
    "maxBodyBytes": 16384,
    "feedLimit": 200,
    "terminal": true,
    "files": true
  },
  "type": "object",
  "properties": {
    "enabled": {
      "default": false,
      "type": "boolean"
    },
    "host": {
      "default": "0.0.0.0",
      "type": "string"
    },
    "port": {
      "default": 9090,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "dbPath": {
      "default": "~/.mikrotik-mcp/events.db",
      "type": "string"
    },
    "maxWorkers": {
      "default": 0,
      "description": "Maximum concurrent Bun workers for processing and local models. 0 selects a CPU and memory based limit.",
      "type": "integer",
      "minimum": 0,
      "maximum": 64
    },
    "maxEvents": {
      "default": 100000,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "captureBody": {
      "default": true,
      "type": "boolean"
    },
    "redactInput": {
      "default": false,
      "type": "boolean"
    },
    "maxBodyBytes": {
      "default": 16384,
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "token": {
      "type": "string"
    },
    "feedLimit": {
      "default": 200,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 10000
    },
    "terminal": {
      "default": true,
      "type": "boolean"
    },
    "files": {
      "default": true,
      "type": "boolean"
    }
  },
  "required": [
    "enabled",
    "host",
    "port",
    "dbPath",
    "maxWorkers",
    "maxEvents",
    "captureBody",
    "redactInput",
    "maxBodyBytes",
    "feedLimit",
    "terminal",
    "files"
  ],
  "additionalProperties": false
}
```

## alerts

```json
{
  "type": "object",
  "properties": {
    "enabled": {
      "default": true,
      "type": "boolean"
    },
    "rules": {
      "default": [],
      "type": "array",
      "items": {}
    },
    "channels": {
      "default": {},
      "type": "object",
      "properties": {
        "slack": {
          "type": "object",
          "properties": {
            "url": {
              "type": "string",
              "format": "uri"
            }
          },
          "required": ["url"],
          "additionalProperties": false
        },
        "discord": {
          "type": "object",
          "properties": {
            "url": {
              "type": "string",
              "format": "uri"
            }
          },
          "required": ["url"],
          "additionalProperties": false
        },
        "ntfy": {
          "type": "object",
          "properties": {
            "url": {
              "type": "string",
              "format": "uri"
            },
            "token": {
              "type": "string"
            }
          },
          "required": ["url"],
          "additionalProperties": false
        },
        "telegram": {
          "type": "object",
          "properties": {
            "token": {
              "type": "string",
              "minLength": 1
            },
            "chatId": {
              "type": "string",
              "minLength": 1
            }
          },
          "required": ["token", "chatId"],
          "additionalProperties": false
        },
        "email": {
          "type": "object",
          "properties": {
            "host": {
              "type": "string",
              "minLength": 1
            },
            "port": {
              "type": "integer",
              "exclusiveMinimum": 0,
              "maximum": 9007199254740991
            },
            "secure": {
              "type": "boolean"
            },
            "username": {
              "type": "string"
            },
            "password": {
              "type": "string"
            },
            "from": {
              "type": "string",
              "minLength": 3
            },
            "to": {
              "type": "string",
              "minLength": 3
            }
          },
          "required": ["host", "from", "to"],
          "additionalProperties": false
        },
        "webhook": {
          "type": "object",
          "properties": {
            "url": {
              "type": "string",
              "format": "uri"
            },
            "method": {
              "type": "string"
            },
            "headers": {
              "type": "object",
              "propertyNames": {
                "type": "string"
              },
              "additionalProperties": {
                "type": "string"
              }
            }
          },
          "required": ["url"],
          "additionalProperties": false
        },
        "mcp": {
          "type": "object",
          "properties": {},
          "additionalProperties": false
        }
      },
      "additionalProperties": false
    },
    "maxHistory": {
      "default": 5000,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "digest": {
      "type": "object",
      "properties": {
        "enabled": {
          "default": false,
          "type": "boolean"
        },
        "hour": {
          "default": 8,
          "type": "integer",
          "minimum": 0,
          "maximum": 23
        },
        "channels": {
          "default": [],
          "type": "array",
          "items": {
            "type": "string",
            "enum": ["slack", "discord", "ntfy", "telegram", "email", "webhook", "mcp"]
          }
        }
      },
      "required": ["enabled", "hour", "channels"],
      "additionalProperties": false
    }
  },
  "required": ["enabled", "rules", "channels", "maxHistory"],
  "additionalProperties": false
}
```

## audit

```json
{
  "type": "object",
  "properties": {
    "syslog": {
      "type": "object",
      "properties": {
        "host": {
          "type": "string",
          "minLength": 1
        },
        "port": {
          "default": 514,
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        },
        "protocol": {
          "default": "udp",
          "type": "string",
          "enum": ["udp", "tcp"]
        },
        "facility": {
          "default": 13,
          "type": "integer",
          "minimum": 0,
          "maximum": 23
        },
        "appName": {
          "default": "mikrotik-mcp",
          "type": "string"
        },
        "includeInput": {
          "default": false,
          "type": "boolean"
        },
        "writesOnly": {
          "default": false,
          "type": "boolean"
        }
      },
      "required": ["host", "port", "protocol", "facility", "appName", "includeInput", "writesOnly"],
      "additionalProperties": false
    }
  },
  "additionalProperties": false
}
```

## approvals

```json
{
  "type": "object",
  "properties": {
    "persist": {
      "type": "boolean"
    },
    "fourEyes": {
      "type": "boolean"
    },
    "enabled": {
      "default": false,
      "type": "boolean"
    },
    "minRisk": {
      "default": "DESTRUCTIVE",
      "type": "string",
      "enum": ["WRITE", "DESTRUCTIVE", "DANGEROUS"]
    },
    "ttlMinutes": {
      "default": 30,
      "type": "integer",
      "minimum": 1,
      "maximum": 1440
    },
    "notify": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string",
        "enum": ["slack", "discord", "ntfy", "telegram", "email", "webhook", "mcp"]
      }
    }
  },
  "required": ["enabled", "minRisk", "ttlMinutes", "notify"],
  "additionalProperties": false
}
```

## atlas

```json
{
  "type": "object",
  "properties": {
    "library": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        {
          "type": "null"
        }
      ]
    },
    "vault": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "path": {
              "type": "string",
              "minLength": 1,
              "maxLength": 2048
            },
            "group": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "secretRef": {
              "type": "string",
              "maxLength": 2048,
              "pattern": "^(?:env:[A-Za-z_][A-Za-z0-9_]*|file:.+|keyring:[A-Za-z0-9][A-Za-z0-9._@-]{0,63}\\/[A-Za-z0-9][A-Za-z0-9._@-]{0,63})$"
            }
          },
          "required": ["path", "group", "secretRef"],
          "additionalProperties": false
        },
        {
          "type": "null"
        }
      ]
    },
    "rotation": {
      "anyOf": [
        {
          "type": "object",
          "propertyNames": {
            "type": "string",
            "minLength": 1
          },
          "additionalProperties": {
            "type": "object",
            "properties": {
              "username": {
                "type": "string",
                "pattern": "^[A-Za-z][\\w.-]{0,63}$"
              },
              "host": {
                "type": "string",
                "minLength": 1
              },
              "hostKeySha256": {
                "type": "string",
                "minLength": 1
              }
            },
            "required": ["username", "host", "hostKeySha256"],
            "additionalProperties": false
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "rotationDashboardPort": {
      "type": "integer",
      "minimum": 1,
      "maximum": 65535
    },
    "localApprovalKey": {
      "type": "boolean"
    }
  },
  "additionalProperties": false
}
```

## vouchers

```json
{
  "type": "object",
  "properties": {
    "issue": {
      "type": "object",
      "properties": {
        "token": {
          "type": "string",
          "minLength": 16
        },
        "tokenFrom": {
          "type": "string",
          "pattern": "^(?:env:[A-Za-z_][A-Za-z0-9_]*|file:.+|keyring:[A-Za-z0-9][A-Za-z0-9._@-]{0,63}\\/[A-Za-z0-9][A-Za-z0-9._@-]{0,63})$"
        },
        "device": {
          "type": "string"
        },
        "profile": {
          "type": "string"
        },
        "uptimeLimit": {
          "type": "string",
          "pattern": "^\\d+[wdhms](?:\\d+[wdhms])*$"
        },
        "batch": {
          "default": "sold",
          "type": "string",
          "pattern": "^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$"
        },
        "codePrefix": {
          "default": "g",
          "type": "string",
          "pattern": "^[A-Za-z0-9]{0,6}$"
        },
        "maxPerMinute": {
          "default": 30,
          "type": "integer",
          "minimum": 1,
          "maximum": 600
        }
      },
      "required": ["batch", "codePrefix", "maxPerMinute"],
      "additionalProperties": false
    }
  },
  "additionalProperties": false
}
```

## gitMirror

```json
{
  "type": "object",
  "properties": {
    "dir": {
      "type": "string",
      "minLength": 1
    },
    "commit": {
      "default": true,
      "type": "boolean"
    },
    "push": {
      "default": false,
      "type": "boolean"
    },
    "sortSections": {
      "default": false,
      "type": "boolean"
    },
    "author": {
      "type": "string"
    }
  },
  "required": ["dir", "commit", "push", "sortSections"],
  "additionalProperties": false
}
```

## veyr

```json
{
  "type": "object",
  "properties": {
    "enabled": {
      "default": false,
      "type": "boolean"
    },
    "queueSize": {
      "default": 1024,
      "type": "integer",
      "minimum": 1,
      "maximum": 8192
    },
    "historySize": {
      "default": 100000,
      "type": "integer",
      "minimum": 1,
      "maximum": 2000000
    },
    "watermarkMs": {
      "default": 3000,
      "type": "integer",
      "minimum": 0,
      "maximum": 60000
    },
    "evidenceTtlMs": {
      "default": 30000,
      "type": "integer",
      "minimum": 0,
      "maximum": 120000
    },
    "streamClients": {
      "default": 8,
      "type": "integer",
      "minimum": 0,
      "maximum": 64
    },
    "sensors": {
      "default": [],
      "maxItems": 32,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "device": {
            "type": "string",
            "minLength": 1
          },
          "domain": {
            "type": "string",
            "pattern": "^[A-Za-z0-9_-]{1,48}$"
          }
        },
        "required": ["device", "domain"],
        "additionalProperties": false
      }
    },
    "exporters": {
      "default": [],
      "maxItems": 128,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "device": {
            "type": "string",
            "minLength": 1
          },
          "address": {
            "anyOf": [
              {
                "type": "string",
                "format": "ipv4",
                "pattern": "^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$"
              },
              {
                "type": "string",
                "format": "ipv6",
                "pattern": "^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$"
              }
            ]
          },
          "version": {
            "anyOf": [
              {
                "type": "number",
                "const": 9
              },
              {
                "type": "number",
                "const": 10
              }
            ]
          },
          "domain": {
            "type": "integer",
            "minimum": 0,
            "maximum": 4294967295
          }
        },
        "required": ["device", "address", "version", "domain"],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "enabled",
    "queueSize",
    "historySize",
    "watermarkMs",
    "evidenceTtlMs",
    "streamClients",
    "sensors",
    "exporters"
  ],
  "additionalProperties": false
}
```

## flows

```json
{
  "default": {
    "enabled": false,
    "port": 2055,
    "db": "~/.mikrotik-mcp/flows.db",
    "retentionHours": 24,
    "rollupDays": 30,
    "maxRows": 2000000
  },
  "type": "object",
  "properties": {
    "enabled": {
      "default": false,
      "type": "boolean"
    },
    "port": {
      "default": 2055,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "db": {
      "default": "~/.mikrotik-mcp/flows.db",
      "type": "string"
    },
    "retentionHours": {
      "default": 24,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "rollupDays": {
      "default": 30,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "maxRows": {
      "default": 2000000,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    }
  },
  "required": ["enabled", "port", "db", "retentionHours", "rollupDays", "maxRows"],
  "additionalProperties": false
}
```

## policy

```json
{
  "default": {
    "paths": ["./mikrotik-policies/*.yaml"],
    "includeStarterPack": true
  },
  "type": "object",
  "properties": {
    "paths": {
      "default": ["./mikrotik-policies/*.yaml"],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "includeStarterPack": {
      "default": true,
      "type": "boolean"
    }
  },
  "required": ["paths", "includeStarterPack"],
  "additionalProperties": false
}
```

## schedules

```json
{
  "default": {
    "enabled": false,
    "jobs": [],
    "concurrency": 4,
    "timeoutMs": 600000,
    "jitterMs": 3000,
    "tickSeconds": 30,
    "retainDays": 90
  },
  "type": "object",
  "properties": {
    "enabled": {
      "default": false,
      "type": "boolean"
    },
    "jobs": {
      "default": [],
      "type": "array",
      "items": {}
    },
    "concurrency": {
      "default": 4,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 64
    },
    "timeoutMs": {
      "default": 600000,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "jitterMs": {
      "default": 3000,
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "tickSeconds": {
      "default": 30,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "retainDays": {
      "default": 90,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    }
  },
  "required": [
    "enabled",
    "jobs",
    "concurrency",
    "timeoutMs",
    "jitterMs",
    "tickSeconds",
    "retainDays"
  ],
  "additionalProperties": false
}
```

## attacks

```json
{
  "default": {
    "enabled": false,
    "mode": "detect",
    "pollSeconds": 120,
    "windowMinutes": 10,
    "concurrency": 4,
    "minConfidence": "high",
    "blockTimeout": "1h",
    "maxBlocksPerHour": 6,
    "neverBlock": [],
    "autoRespondTo": ["brute-force", "credential-spray"],
    "learningDays": 7,
    "readScanList": true,
    "retainDays": 90
  },
  "type": "object",
  "properties": {
    "enabled": {
      "default": false,
      "type": "boolean"
    },
    "mode": {
      "default": "detect",
      "type": "string",
      "enum": ["detect", "respond"]
    },
    "pollSeconds": {
      "default": 120,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "windowMinutes": {
      "default": 10,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "concurrency": {
      "default": 4,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 32
    },
    "minConfidence": {
      "default": "high",
      "type": "string",
      "enum": ["medium", "high", "confirmed"]
    },
    "blockTimeout": {
      "default": "1h",
      "type": "string"
    },
    "maxBlocksPerHour": {
      "default": 6,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "neverBlock": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "autoRespondTo": {
      "default": ["brute-force", "credential-spray"],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "learningDays": {
      "default": 7,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    },
    "readScanList": {
      "default": true,
      "type": "boolean"
    },
    "retainDays": {
      "default": 90,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    }
  },
  "required": [
    "enabled",
    "mode",
    "pollSeconds",
    "windowMinutes",
    "concurrency",
    "minConfidence",
    "blockTimeout",
    "maxBlocksPerHour",
    "neverBlock",
    "autoRespondTo",
    "learningDays",
    "readScanList",
    "retainDays"
  ],
  "additionalProperties": false
}
```

## ssh

```json
{
  "default": {
    "keepAlive": true,
    "keepAliveInterval": 10000,
    "idleTimeout": 30000
  },
  "type": "object",
  "properties": {
    "keepAlive": {
      "default": true,
      "type": "boolean"
    },
    "keepAliveInterval": {
      "default": 10000,
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "idleTimeout": {
      "default": 30000,
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 9007199254740991
    }
  },
  "required": ["keepAlive", "keepAliveInterval", "idleTimeout"],
  "additionalProperties": false
}
```

## readOnly

```json
{
  "default": false,
  "type": "boolean"
}
```

## verifyWrites

```json
{
  "default": true,
  "type": "boolean"
}
```

## access

```json
{
  "default": {
    "enabled": false,
    "devices": [],
    "denyDevices": [],
    "tools": [],
    "denyTools": []
  },
  "type": "object",
  "properties": {
    "enabled": {
      "default": false,
      "type": "boolean"
    },
    "maxRisk": {
      "type": "string",
      "enum": ["READ", "WRITE", "WRITE_IDEMPOTENT", "DESTRUCTIVE", "DANGEROUS"]
    },
    "devices": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "denyDevices": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "tools": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "denyTools": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "label": {
      "type": "string"
    }
  },
  "required": ["enabled", "devices", "denyDevices", "tools", "denyTools"],
  "additionalProperties": false
}
```

## tools

```json
{
  "default": {
    "enabledModules": [],
    "disabledModules": [],
    "enabledGroups": [],
    "disabledGroups": []
  },
  "type": "object",
  "properties": {
    "enabledModules": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "disabledModules": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "enabledGroups": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "disabledGroups": {
      "default": [],
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  },
  "required": ["enabledModules", "disabledModules", "enabledGroups", "disabledGroups"],
  "additionalProperties": false
}
```

## memory

```json
{
  "default": {
    "enabled": true,
    "dbPath": "~/.mikrotik-mcp/memory.db"
  },
  "type": "object",
  "properties": {
    "engine": {
      "type": "object",
      "properties": {
        "profile": {
          "default": "bge",
          "anyOf": [
            {
              "type": "string",
              "enum": ["mini", "mpnet", "bge", "english", "ollama", "openai"]
            },
            {
              "type": "string",
              "pattern": "^custom:[a-f0-9]{64}$"
            }
          ]
        },
        "toolProfile": {
          "default": "bge",
          "anyOf": [
            {
              "type": "string",
              "enum": ["mini", "mpnet", "bge", "english", "ollama", "openai"]
            },
            {
              "type": "string",
              "pattern": "^custom:[a-f0-9]{64}$"
            }
          ]
        },
        "allowCloudMemory": {
          "default": false,
          "type": "boolean"
        },
        "allowCloudTools": {
          "default": false,
          "type": "boolean"
        },
        "mode": {
          "default": "hybrid",
          "type": "string",
          "enum": ["lexical", "hybrid"]
        },
        "rerank": {
          "default": true,
          "type": "boolean"
        },
        "rerankLimit": {
          "default": 16,
          "type": "integer",
          "minimum": 2,
          "maximum": 16
        },
        "workerLimit": {
          "default": 4,
          "type": "integer",
          "minimum": 1,
          "maximum": 4
        },
        "ramMB": {
          "default": 0,
          "type": "integer",
          "minimum": 0,
          "maximum": 65536
        },
        "activityLimit": {
          "default": 10000,
          "type": "integer",
          "minimum": 100,
          "maximum": 100000
        },
        "candidates": {
          "default": 100,
          "type": "integer",
          "minimum": 5,
          "maximum": 100
        },
        "timeoutMs": {
          "default": 30000,
          "type": "integer",
          "minimum": 100,
          "maximum": 30000
        },
        "minimumSimilarity": {
          "default": 0.35,
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "duplicateThreshold": {
          "default": 0.85,
          "type": "number",
          "minimum": 0.5,
          "maximum": 1
        },
        "idleSeconds": {
          "default": 300,
          "type": "integer",
          "minimum": 30,
          "maximum": 3600
        },
        "batchSize": {
          "default": 8,
          "type": "integer",
          "minimum": 1,
          "maximum": 32
        },
        "diskMB": {
          "default": 3072,
          "type": "integer",
          "minimum": 100,
          "maximum": 32768
        },
        "downloads": {
          "default": true,
          "type": "boolean"
        },
        "autoRecord": {
          "default": true,
          "type": "boolean"
        },
        "autoArchive": {
          "default": false,
          "type": "boolean"
        },
        "retentionDays": {
          "default": 180,
          "type": "integer",
          "minimum": 7,
          "maximum": 3650
        },
        "lessons": {
          "default": true,
          "type": "boolean"
        },
        "images": {
          "default": false,
          "type": "boolean"
        },
        "graphDepth": {
          "default": 1,
          "type": "integer",
          "minimum": 0,
          "maximum": 2
        }
      },
      "required": [
        "profile",
        "toolProfile",
        "allowCloudMemory",
        "allowCloudTools",
        "mode",
        "rerank",
        "rerankLimit",
        "workerLimit",
        "ramMB",
        "activityLimit",
        "candidates",
        "timeoutMs",
        "minimumSimilarity",
        "duplicateThreshold",
        "idleSeconds",
        "batchSize",
        "diskMB",
        "downloads",
        "autoRecord",
        "autoArchive",
        "retentionDays",
        "lessons",
        "images",
        "graphDepth"
      ],
      "additionalProperties": false
    },
    "enabled": {
      "default": true,
      "type": "boolean"
    },
    "dbPath": {
      "default": "~/.mikrotik-mcp/memory.db",
      "type": "string"
    }
  },
  "required": ["enabled", "dbPath"],
  "additionalProperties": false
}
```

## feedback

```json
{
  "default": {
    "enabled": true,
    "dbPath": "~/.mikrotik-mcp/feedback.db"
  },
  "type": "object",
  "properties": {
    "enabled": {
      "default": true,
      "type": "boolean"
    },
    "dbPath": {
      "default": "~/.mikrotik-mcp/feedback.db",
      "type": "string"
    }
  },
  "required": ["enabled", "dbPath"],
  "additionalProperties": false
}
```

## backupDir

```json
{
  "type": "string"
}
```

## disableUpdateCheck

```json
{
  "default": false,
  "type": "boolean"
}
```

## logLevel

```json
{
  "default": "error",
  "type": "string",
  "enum": ["error", "warn", "info", "debug"]
}
```
