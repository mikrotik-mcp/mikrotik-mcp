import { routerOSVersion } from "../core/routeros-v6";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { defineTool, WRITE } from "../core/registry";
import { Cmd, quoted, quoteValue } from "../core/routeros";

// Require a service directory below the storage root. A fixed filename keeps
// this credential operation separate from general-purpose router file writes.
const serviceDirectory = z
  .string()
  .max(220)
  .regex(
    /^(?:[\w-][\w.-]*\/)+[\w-][\w.-]*$/,
    "Use a relative storage path such as usb1/proxy-private",
  );

export const provisionUserManagerRouter = defineTool({
  name: "provision_user_manager_router_secret",
  title: "Provision a User Manager NAS with a Private Secret File",
  annotations: WRITE,
  description:
    "Register a UDP RADIUS client in User Manager and generate a 64-character shared secret on the router. " +
    "A local container can read the key from radius.secret in its existing private storage directory. " +
    "Keep this directory accessible only to the intended service. The secret never appears in tool input or output. " +
    "A retry verifies an already matching NAS and file. Existing mismatches and partial configurations are preserved.",
  inputSchema: {
    name: z.string().min(1).max(128).describe("Exact User Manager NAS name"),
    address: z.union([z.ipv4(), z.ipv6()]).describe("RADIUS client's source IP"),
    secret_directory: serviceDirectory.describe(
      "Existing private directory on the device, e.g. usb1/proxy-private",
    ),
    comment: z.string().optional(),
  },
  async handler(a, ctx) {
    const version = await routerOSVersion(ctx.device);
    const udpOnly = version?.major === 7 && version.minor <= 17;
    const addNas = new Cmd("/user-manager router add")
      .set("name", a.name)
      .set("address", a.address)
      .opt("protocol", udpOnly ? undefined : "udp")
      .set("disabled", "yes")
      .opt("comment", a.comment)
      .raw("shared-secret=$nasKey");
    // Keep creation, equality checks and compensation in one on-device scope.
    // If the connection drops, a retry can verify the pair without rotating it.
    const script = `
      :local provision do={
        :local nasName ${quoted(a.name)};
        :local nasAddress ${quoteValue(a.address)};
        :local secretDir ${quoted(a.secret_directory)};
        :local secretPath ($secretDir . "/radius.secret");
        :local fileIds [/file find where name=$secretPath];
        :local names [/user-manager router find where name=$nasName];
        :local addresses [/user-manager router find where address=$nasAddress];
        :if (([:len $fileIds] + [:len $names] + [:len $addresses]) > 0) do={
          :if (([:len $fileIds] = 1) && ([:len $names] = 1) && ([:len $addresses] = 1)) do={
            :if (([:tostr $names] = [:tostr $addresses]) && ([/file get $fileIds size] = 64)) do={
              :local storedKey [/file get $fileIds contents];
              :if (([:len $storedKey] = 64) && (!($storedKey ~ "[^a-zA-Z0-9]")) && ${udpOnly ? "true" : '([/user-manager router get $names protocol] = "udp")'} && ([/user-manager router get $names disabled] = false) && ($storedKey = [/user-manager router get $names shared-secret])) do={ :return "matched" };
            };
          };
          :return "conflict";
        };
        :if ([:len [/file find where name=$secretDir type=directory]] != 1) do={ :return "missing-directory" };
        :local nasKey [:rndstr from="abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" length=64];
        :if ([:len $nasKey] != 64) do={ :return "failed" };
        /file add name=$secretPath type=file contents=$nasKey;
        :local fileId [/file find where name=$secretPath];
        :local createdNas;
        :do {
          :if (([:len $fileId] != 1) || ([/file get $fileId contents] != $nasKey)) do={ :error "Secret file verification failed" };
          :set createdNas [${addNas.build()}];
          :if (([:len [/user-manager router find where address=$nasAddress]] != 1) || ([:len [/user-manager router find where name=$nasName]] != 1) || ([/user-manager router get $createdNas shared-secret] != $nasKey)) do={ :error "NAS verification failed" };
          /user-manager router enable $createdNas;
          :if ([/user-manager router get $createdNas disabled] != false) do={ :error "NAS enablement failed" };
        } on-error={
          :if ([:len [:tostr $createdNas]] > 0) do={
            :local ownedNas [/user-manager router find where .id=$createdNas name=$nasName address=$nasAddress disabled=yes];
            :if (([:len $ownedNas] != 1) || ([/user-manager router get $createdNas shared-secret] != $nasKey)) do={ :return "uncertain" };
            /user-manager router remove $createdNas;
          } else={
            :if ([:len [/user-manager router find where name=$nasName address=$nasAddress]] > 0) do={ :return "uncertain" };
          };
          :if (([:len $fileId] = 1) && ([/file get $fileId name] = $secretPath) && ([/file get $fileId contents] = $nasKey)) do={ /file remove $fileId };
          :return "failed";
        };
        :return "created";
      };
      :put [$provision]
    `
      .trim()
      .split(/\n\s*/)
      .join(" ");
    const result = await executeMikrotikCommand(script, ctx).catch(() => "");
    switch (result.trim()) {
      case "matched":
        return "Verified the existing enabled NAS and its matching secret file.";
      case "created":
        return "Created and verified the NAS and its matching secret file.";
      case "missing-directory":
        return {
          isError: true,
          text: "The private service directory does not exist on the device.",
        };
      case "conflict":
        return {
          isError: true,
          text: "The NAS name, source address or secret file is already in use by an incomplete, unreadable or different configuration.",
        };
      default:
        return {
          isError: true,
          text: "Could not confirm NAS and secret-file provisioning. Check the NAS and file metadata before retrying.",
        };
    }
  },
});
