/** RouterOS attribute text, including escaped quotes and unquoted values. */
export function redactContainerText(text: string): string {
  return (
    text
      // Terse output can omit quotes around a command and its entire result.
      .replace(
        /(^|\s)((?:default-)?(?:healthcheck-cmd|healthcheck-status))=(?!")[^\r\n]*/g,
        '$1$2="***"',
      )
      .replace(
        /^(\s*(?:env(?:-current)?|password|(?:default-)?(?:cmd|entrypoint|shell|healthcheck-cmd|healthcheck-status)|config-json):)[ \t]*[^\r\n]*/gm,
        "$1 ***",
      )
      .replace(
        /(^|\s)(env(?:-current)?|value|password|(?:default-)?(?:cmd|entrypoint|shell|healthcheck-cmd|healthcheck-status)|config-json)=("(?:\\.|[^"\\])*(?:"|$)|[^\s]*)/g,
        '$1$2="***"',
      )
      // RouterOS also prints environment arrays on more deeply indented lines.
      // Their values may be unquoted, and even the key names are user-defined.
      .replace(
        /^([ \t]*)(?=\S)([^\r\n]*?\benv(?:-current)?(?:="\*\*\*"|: \*\*\*))[^\r\n]*(?:\r?\n\1[ \t]+[^\r\n]+)+/gm,
        "$1$2",
      )
  );
}

export function isAppSecretCommand(text: string) {
  return text.includes("/app ") && (text.includes('$"secrets"') || text.includes(" secrets="));
}

export function isAppDefinitionCommand(text: string) {
  return (
    text.includes("/app ") &&
    (text.includes("yaml=") ||
      text.includes(" environment") ||
      text.includes(" configs]") ||
      text.includes("container-command-lines="))
  );
}

export function isAppMountCommand(text: string) {
  return (
    (text.includes("/app ") &&
      (text.includes('$"extra-mounts"') || text.includes("extra-mounts="))) ||
    text.includes("/file print count-only where type=directory and !shared and name=")
  );
}

/** Keep command bytes intact for transport; log only the container command path. */
export function containerCommandForLog(command: string): string {
  if (isAppSecretCommand(command)) return "/app [secrets omitted]";
  if (isAppMountCommand(command)) return "/app [mount paths omitted]";
  if (isAppDefinitionCommand(command)) return "/app [arguments omitted]";
  if (!/\/container(?:[\s/]|$)/.test(command)) return command;
  const prefix =
    command.match(/^\[[^\]\r\n]+\] Executing (?:MikroTik command|\(safe mode\)): /)?.[0] ?? "";
  return `${prefix}${command.match(/\/container(?:[ /](?:config|envs|mounts))?[ /](?:[a-z-]+)/)?.[0] ?? "/container"} [arguments omitted]`;
}

/** Tool-specific fields whose generic names would bypass normal key redaction. */
export function redactContainerInput(tool: string, args: unknown): unknown {
  if (
    (tool !== "prepare_routeros_app" && !/(?:^|_)container(?:_|$)/.test(tool)) ||
    !args ||
    typeof args !== "object"
  )
    return args;
  if (Array.isArray(args)) return args.map((item) => redactContainerInput(tool, item));
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => [
      key,
      [
        "env",
        "env-current",
        "extra_mounts",
        "secrets",
        "environment",
        "configs",
        "command",
        "healthcheck",
        "value",
        "cmd",
        "entrypoint",
        "password",
        "shell",
        "healthcheck_cmd",
        "healthcheck-cmd",
      ].includes(key) &&
      value != null &&
      value !== ""
        ? "«redacted»"
        : redactContainerInput(tool, value),
    ]),
  );
}
