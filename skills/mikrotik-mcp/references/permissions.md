# Permission map

Choose the narrowest access that can answer the request. The client controls which tools are available. The MCP server applies its policy and RouterOS enforces the device account's privileges.

| Operation                | Access required                                     | Boundary                                                                                                     |
| ------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Start the plugin         | Local process, filesystem, loopback                 | The client runs Bun, which may fetch the server package. The server loads settings and starts the dashboard. |
| Review a supplied export | Read the supplied text or selected input file       | Use a sanitized copy. An offline simulation needs no router login.                                           |
| List configured devices  | Read local inventory                                | Use device names to disambiguate targets. Listing devices does not open an SSH session.                      |
| Inspect a live router    | Network and device credentials                      | Use a scoped account. A query can disclose addresses, peer names, logs and topology to the client.           |
| Save dashboard settings  | Local file write                                    | Confirm the selected configuration path. A shared file can affect other clients.                             |
| Change RouterOS          | Network, write privileges and any required approval | Confirm the intended change. A successful command can still disconnect management traffic.                   |
| Save or upload a backup  | Local write or configured object storage            | Confirm the destination and who can read the artifact. A backup may contain credentials.                     |

Shell access for the client launcher and credential helpers is separate from running a command on the router. A request to diagnose a device does not authorize local shell commands, broader filesystem access or a configuration change.
