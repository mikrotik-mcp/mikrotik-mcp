import {
  upsMenu,
  netIdMenu,
  joinEuiMenu,
  loraChannels,
  loraRadios,
  prepareLoraWrite,
  upsRuntime,
  upsOffline,
  upsCommentError,
  upsPortError,
  validLoraRanges,
  iotRow,
  verifyIotRow,
} from "./_iot-settings";
import {
  poolPrefix,
  poolLists,
  poolLengthError,
  ipv6PoolReset,
  matchPoolFields,
} from "./ipv6-pool";
import {
  allocationCommand,
  allocationCondition,
  dhcpAllocationRules,
  prepareDhcpAllocation,
} from "./_dhcp-reset";
import {
  dhcpAssignment,
  dhcpOptionHint,
  dhcpSetHint,
  resolveDhcpAssignment,
  dhcpAssignmentCondition,
} from "./_dhcp-options";
import { relayInputError, verifyRelayReset, relayLinkError } from "./_dhcp-service";
import { listField, listResets, detectionMatches } from "./_interface-list";
import { multicastError, verifyMulticast, gmpMenu, mfcMenu, multicastResets } from "./_multicast";
import {
  prepareRoutingSettings,
  verifyRoutingSettings,
  routingResetWarning,
} from "./routing-settings";
import { checkNdProperties, ndResets, ndFields, verifyNdRow, verifyNdSettings } from "./ipv6-nd";
import { inactivitySettings, resetGroupPolicy } from "./users";
import { inactiveManagerPath, guardManagerDatabase, managerDirectory } from "./user-manager";
import { gpsInit, gpsCommands } from "./iot-telemetry";
import { serviceSessions } from "./ip-service";
import { schedulerReset } from "./scheduler";
import { trafficMonitorReset } from "./tool-traffic-monitor";
import { redactSecrets } from "../utils/redact-secrets";
import { prepareNetwatchReset } from "./network-tools";
import {
  protectedReset,
  resetWarnings,
  cmrSettings,
  cmrDigest,
  cmrIdentity,
  disabledCmr,
  systemDashboard,
  wifiControl,
  serviceDefaultsMatch,
  wifiResetWarning,
  wirelessCertificateError,
  serviceResetError,
  serviceMatches,
  exactServiceNames,
  readServiceState,
} from "./_service-reset";
import { cloudInterval } from "./ip-cloud";
import { trustScope } from "./certificate";
import { bandwidthSessions, bandwidthPort } from "./tool-bandwidth-server";
import { cacheSize, kibibytes, proxyFilters } from "./web-proxy";
import {
  logActionMenu,
  logActionError,
  logActionMismatch,
  logEmailNote,
  logResetState,
  loggingActionId,
  logNameError,
} from "./_logging-action";
import { flowMenu, flowSource, flowPath, flowAddress, verifyFlowTarget } from "./_flow-target";
import { macAccessCommand } from "./tool-mac-server";
import {
  filterLists,
  filterListWarning,
  prepareFilterList,
  verifyFilterList,
  filterRange,
  filterMismatch,
} from "./routing-filter";
import {
  firewallResetError,
  firewallSnapshot,
  guardedFirewallReset,
  firewallMatches,
} from "./_firewall-reset";
import { hostVlan, switchMatches, switchDropVerified } from "./_switch-update";
import { capsUnused, profileReset, sharedCapsProfile } from "./_profile-reset";
import {
  ospfInstanceError,
  legacyInstanceError,
  clearOspfInstance,
  legacyOspfRangeError,
  ospfField,
  verifyOspfRow,
  ospfResetWarnings,
} from "./routing-ospf";
import { bgpWarnings, verifyBgpRow } from "./_bgp-row";
import { policyWarnings, policyError, verifyPolicy } from "./_routing-policy";
import { ripSeconds, ripTimerFields, verifyRipRow, ripResetWarning } from "./routing-rip";
import { bgpTcpKey, bgpReferenceError, evpnError } from "./routing-bgp";
import { isPonChange, ponInputs, writePon } from "./_pon";
import {
  cmrActions,
  cmrConditionError,
  cmrUnsetHint,
  writeCmrActions,
  describeCmrAction,
  cmrResetWarnings,
  cmrRowReset,
} from "./_cmr-actions";
import {
  routerBootHelp,
  routerBootResetHelp,
  routerBootResetState,
  routerBootResetError,
  applyRouterBoot,
  routerBootMenu,
  confirmRouterBoot,
  writeRouterBoot,
  routerBootHint,
  routerBootChoices,
} from "./_routerboot";
import {
  appName,
  appImage,
  appEnvironment,
  appDefinition,
  writeAppDefinition,
  appService,
  appDefinitionError,
  matchAppList,
  appResourceError,
  appResources,
  matchEmptyAppLists,
  verifyAppLists,
} from "./_app-definition";
import { createHash } from "node:crypto";
import { fingerprintOf } from "../core/approvals";
import { hotspotOtpSecret } from "./hotspot-builder";
import { diskResetInputs, normalizeDiskReset, verifyRamdiskReset } from "./disk";
import { mediaPath, mediaClientError, tftpClients } from "./ip-storage-services";
import {
  hotspot,
  binding,
  garden,
  gardenIp,
  serverProfile,
  userProfile,
  hotspotUser,
  accessWarnings,
  dudeServiceNote,
  absentWireguardValue,
  matchRadiusAddress,
  ntpKey,
  romonPort,
  syncRule,
  serialRule,
  netinstallRule,
  packageSource,
  community,
  accessReset,
  mqttBroker,
  mqttSubscription,
  modbusRule,
  socksUser,
  socksAccess,
  socksify,
  reverseProxy,
  smbShare,
  smbUser,
  tftp,
  media,
  bindHotspotRow,
} from "./_access-reset";
import {
  containerReset,
  containerCredentials,
  normalizeContainerReset,
  containerWarning,
} from "./_container-reset";
import {
  containerBytes,
  containerLimit,
  preserveRestart,
  unsetContainerOverrides,
} from "./_container-safety";
import { directoryUrl } from "./cert-steward";
import { routerOSDurationNanos, exactRouterOSDurationSeconds } from "../core/routeros-time";
import {
  requiredOnCreate,
  rowAddFields,
  rowSetFields,
  appDefinitionFields,
  cmrActionFields,
  rowEditFields,
  rowCredentialUnsets,
  credentialClearTarget,
  dedicatedUnset,
  supportsRowEdit,
  editorFields,
  dedicatedAddFields,
  creationCredentials,
  editableCredentials,
  stagedCredentials,
  dedicatedEditFields,
  dedicatedSetFields,
  alternateEditors,
  editorInputName,
  resetFields,
  tunnelResetFields,
  ipsecResetFields,
  pppResetFields,
  accessPolicyResetFields,
  linkResetFields,
  chipMenu,
  chipRule,
  chipHost,
  switchResetFields,
  certificateResetFields,
  iotServerResetFields,
  iotRadioResetFields,
  managementResetFields,
  btrfsResetFields,
  legacySecurity,
  dudeResetFields,
  resetSettingsFields,
  firewallResetFields,
  wifiListResetFields,
  wifiResetFields,
  bgpResetFields,
  routingResetFields,
  managerResetFields,
  containerResetFields,
  resetCredentials,
  verifiedResetSettings,
  serviceResetFields,
  globalSetFields,
} from "../core/routeros-config-fields";
import type { BondMembers } from "./_interface-refs";
import {
  systemIdentity,
  systemSettingsMenu,
  systemSettingsMatch,
  systemTextState,
} from "./_system-settings";
import {
  serialConsole,
  irqMenu,
  logRule,
  deviceResets,
  deviceRow,
  deviceRowState,
  resetDeviceRow,
  verifyDeviceRow,
  cpuError,
} from "./_device-rows";
import { ntpSource, timeMenu, timeInputError, timeState, verifyTime } from "./_time-settings";
import { dnsTimers, dnsTtl, resolverError, staticDnsReset, verifyDns } from "./dns";
import { forwarderError } from "./_dns-forwarders";
import { exactIsisInstance } from "./routing-isis";
import {
  resolveInterfaceRefs,
  linkMemberError,
  routingInterfaces,
  resolveRoutingInterfaces,
} from "./_interface-refs";
import { readStaticRoute, staticRouteReset } from "./_static-route";
import { addressInterval, numeric } from "../core/address-interval";
import {
  dedicatedOperations,
  provisionMenus,
  nestedAddFields,
  monitorFields,
  diagnosticFileActions,
  trafficMonitorFields,
  tableQueryFields,
  runtimeInspectionFields,
  runtimeRowCommands,
  settingsGetFields,
  x86HealthFields,
  statusOnlyFlags,
  lookupColumns,
  diagnosticFields,
  summaryFields,
  cmrPairFields,
  throughputFields,
  fixedReadFields,
  wifiHistoryFields,
  radioScanFields,
  linkSampleFields,
  packageProgressFields,
} from "../core/routeros-menus";
import { clockDate, clockTime, clockZone, clockDateError, clockMatches } from "./_clock";
import {
  bridgeOption82Error,
  bridgeModeError,
  bridgeTimers,
  bridgeLimits,
  bridgeIdentity,
  bridgeRelayIds,
  bridgePeer,
  peerError,
  verifyBridgeSettings,
} from "./bridge";
import { getCapabilities } from "../core/capability-cache";
import {
  limitationFields,
  managerTime,
  profileFields,
  userFields,
  groupMethods,
  managerDays,
  packetTypes,
  normalizeGroupMethods,
} from "../core/user-manager-fields";
import { verifyIpsecReset, ipsecResetWarnings } from "./ipsec";
import { verifyTunnelDscp, tunnelMacError } from "./ipv6-tunnels";
import {
  eventScriptError,
  prepareRowScripts,
  dhcpPath,
  dhcpHooks,
  inspectArguments,
  inspectFieldNames,
  pppQuotaWrite,
} from "./_checked-write";
import {
  TunnelDscp,
  tunnelMtu,
  tunnelKeepalive,
  interfaceTimers,
  vxlanFdbSize,
  vxlanTtl,
  vxlanGroup,
  vxlanSource,
  vxlanUnderlayError,
  Arp,
  DontFragment,
  bridgePortFields,
  pppMtu,
  pptpMtu,
  pppoeMtu,
  ovpnMtu,
  pppMrru,
  pppKeepalive,
  sstpServerMtu,
  padoDelay,
  pppSessions,
} from "./_interface-options";
import ipaddr from "ipaddr.js";
import {
  tePathOnly,
  teHops,
  teRange,
  teField,
  teThresholds,
  verifyTe,
  ldpAddress,
  mappingLabel,
  isMplsRule,
  isMplsInterface,
  LdpFamilies,
  ldpTransports,
  mplsInterfaceRef,
  legacyMplsError,
  dynamicLabelRange,
  mplsRange,
  verifyMpls,
  nextHopError,
} from "./mpls";
import type { ToolContext } from "../core/context";
import { z } from "zod";
import { combinedWifiTime, wifiAccessTime, wifiDays } from "../core/wifi-access";
import {
  verifyBond,
  bondError,
  bondTimers,
  bondTargets,
  bondMtu,
  bondPriority,
  bondMlagId,
} from "./bonding";
import { vrrpInterval, vrrpTimingError } from "./vrrp";
import { wireguardKeepalive, wireguardMtu, clientMtu, preservePeerPort } from "./wireguard";
import { dot1xTimer } from "./dot1x-server";
import { lteFields, ltePin, legacyLte } from "./lte";
import { queueField, queueFieldError, queueReferences, verifyQueue } from "./_queue-settings";
import { graphAddress, graphCommentError, graphTargetError } from "./tool-graphing";
import { bgpOutputFile, bgpFileError, checkBgpOutput } from "./_bgp-output";
import {
  pairedFields,
  queueTypeIssue,
  verifyQueueType,
  normalizeQueueReset,
  queuePairValue,
  queuePair,
  queuePriority,
} from "./queue";
import {
  vlanId,
  bridgeHostMac,
  vlanForcedMac,
  vlanRanges,
  routeDistance,
  routerDateTime,
  eventScriptName,
  dhcpClientMacLimit,
  dhcpLeaseTime,
  dhcp6LeaseTime,
  dhcpDelay,
  dhcpBootpTime,
  dhcpRelayDelay,
  dhcpServers,
  wifiSsidValue,
  wifiDriverFields,
  dhcpv6Servers,
  confirmScripts,
  dataPath,
  reservedFile,
  bgpInputAffinity,
  bgpOutputAffinity,
  bgpRouteLimit,
  bgpAs,
  bgpConfederationAs,
  evpnVni,
  bgpRd,
  bgpTargets,
  vpnRedistribute,
  bgpAllowAs,
  bgpHoldTime,
  bgpKeepaliveTime,
  bgpFamilies,
  bgpRedistribute,
  isisFamilies,
  isisRedistribute,
  logCount,
  logActionName,
  logPort,
  keyId,
  ripTemplatePassword,
  ripSources,
  ospfNetwork,
  wholeUnitTimer,
  ospfNetworks,
  ospfDomainId,
  ospfRedistribute,
  scopedPeerAddress,
  ripRedistribute,
  mqttKeepAlive,
  mqttQos,
  mqttScriptLimit,
  ntpKeyReference,
  netinstallExtras,
  netinstallInterface,
  netinstallBoot,
  portNumber,
  tlsVersion,
  radiusFields,
  peerAddressWithVrf,
  zerotierHintFields,
  zerotierIdentitySecret,
  zerotierPort,
  zerotierPriorities,
  zerotierControllerFields,
  zerotierNetwork,
  wholeSecondTimer,
  wholeMillisecondTimer,
  peerAddress,
  mtuBytes,
  interfaceName,
  byteQuota,
  flowCache,
  flowTimeout,
  watchdogAddress,
  watchdogTimeout,
  watchdogDelay,
  accountingInterval,
  bfdAddresses,
  bfdInterval,
  hostOrNetwork,
  igmpInterval,
  igmpSubnets,
  igmpRobustness,
  pimGroup,
  pimGroupError,
  pimInstanceError,
  pimTimers,
  pimSources,
  pimSptInterval,
  ldpTimers,
  rpkiIntervals,
  rpkiSeconds,
  ospfLinkTimer,
  adapterMac,
  unicastMac,
  dnsPacketSize,
  dnsCacheSize,
  dohLimit,
  serialLatency,
  radioMtu,
  mplsMtu,
  dhcp6PoolLength,
  dhcpIaid,
  dhcpDuid,
  dhcpAgentId,
  dhcpAllocationTime,
  dhcpCustomId,
  dhcpNetworkMask,
  dhcpCodeFields,
  dhcpCodeNumber,
  dhcpAddressList,
  dhcpSubnet,
  scaledInteger,
  eoipv6Id,
} from "../core/schema";
import {
  routerOSVersion,
  x86Health,
  bridgePortCostHint,
  bridgePortCostError,
  isRouterOS6,
  isTeMenu,
  tePath as teCli,
  mappingDirection,
  pppQueueError,
  tlsVersionError,
  loggingVersionError,
  isRouterOS7172,
  ripAfi,
  ripRedistributionError,
  netwatchEarlyFields,
  bgpFamilyField,
  missingBgp7172,
  legacyBgpVpn,
  missingIoT7172,
  legacyBridgeInterval,
  isRouterOS6Or7172,
  missingAddressFields,
  isDhcpServiceMenu,
  dhcpRowTables,
  dhcpMenuError,
  modbusTimingFields,
  isRouterOS7253,
  isRouterOS725OrLater,
  legacyManagerGroups,
  isLinkMenu,
  mdbPortField,
  vxlanVrfField,
} from "../core/routeros-v6";
import {
  managementKey,
  stationPassword,
  wirelessGroupUpdate,
  legacyRadioReset,
  nv2Credentials,
  wifiVersionError,
  prepareWifiOverrides,
  capsModes,
  capsRateFields,
  nstremeRates,
  wifiChains,
  wifiDistance,
  wifiMacCaching,
  wifiInterimUpdate,
  wifiReselectInterval,
  wifiReselectTime,
  wifiTransitionTime,
  appendInterworkingAuth,
  wifiSignalGrace,
  wirelessRate,
  singleWifiClient,
  confirmWifiGroup,
  legacyAnyMac,
  wifiGroupError,
  mac as wifiClientMac,
  wifiSignalRange,
  wifiBeacon,
  provisioningBands,
  provisioningCapabilities,
  wifiCredentials,
  appendWifiCredentials,
} from "./_wifi-options";
import {
  alignDefaults,
  legacyInterworking,
  wirelessChannels,
  wirelessWds,
  nstremeDual,
  legacyWirelessRow,
  wirelessAlign,
  verifyLegacyWireless,
  wifiProfileResets,
  wifiRadioSettings,
  wifiProfileMenu,
  verifyWifiProfile,
  wifiRadioState,
  wifiReferenceError,
} from "./_wifi-profile";
import {
  simSlotPairs,
  configChoices,
  syncModes,
  snmpAuth,
  snmpEncryption,
} from "./_config-choices";
import {
  addressResets,
  addressResetError,
  addressResetMenu,
  verifyAddressReset,
} from "./_address-reset";
import { listEntryError, listResetCheck } from "./_address-list";
import {
  resolveNextPool,
  leaseAddress,
  resolveLeaseAddress,
  matcherCondition,
  matcherReferences,
  matcherReference,
  resolveSingleRowId,
  vrfNameError,
  readRowValues,
  readSettingsValues,
  namedReferenceCondition,
  nextPoolError,
  peerHintWrite,
  clearRowCredentials,
  interfaceCondition,
  referenceCondition,
  listCondition,
  interfaceNameError,
  vtepError,
  vplsError,
  routingReferenceError,
  ripKeyChainError,
} from "./_row-operation";
import { instanceAddressFilter } from "./operations/manage-zerotier-membership";
import { addSelectors, addVerifiedRow, executeRuleCreate, placement } from "./_create-rule";
import { parseKeyValues, scaledValue } from "../core/routeros-parse";
import { projectedRecords } from "./_projected-rows";
import { Cmd, quoted, looksLikeError, shellCommandHint, yesno } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { READ, DANGEROUS, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { FieldList } from "../core/routeros-config-fields";

const publicReadFields: Readonly<Record<string, string>> = {
  ...tableQueryFields,
  ...settingsGetFields,
};

function menuOf(map: Readonly<Record<string, FieldList | string>>) {
  return z.enum(Object.keys(map) as [string, ...string[]]);
}
const stableId = z.string().regex(/^\*[0-9A-Fa-f]+$/);
const resetPemHelp =
  "Error: RouterOS 7.26rc4 ignores pem on reset. Use create_certificate to import a public certificate.";
const certificatePemHelp =
  "Error: RouterOS 7.26rc4 accepts /certificate set pem without replacing the certificate. Use create_certificate for a new public certificate or import_certificate for a certificate and key.";
const databaseMenu = "/user-manager/database";
const dnsResets: Readonly<Record<string, { required: string[]; warning: string }>> = {
  "/ip/dns/static": {
    required: ["disabled"],
    warning:
      "Supply disabled explicitly. A bare reset enables the record. Omitted type data can persist. Repeat all desired record data, TTL and match settings.",
  },
  "/ip/dns/forwarders": {
    required: ["name", "disabled"],
    warning:
      "Repeat name, disabled and at least one resolver list. Omitted servers are cleared. For DoH specify verify-doh-cert=true.",
  },
  "/ip/dns": {
    required: [],
    warning:
      "Reset can clear servers, stop answering clients and disable DoH. Specify verify-doh-cert=true with use-doh-server. Check upstream routing before confirming.",
  },
};
const attachmentResets = {
  "/interface/bridge/host": {
    required: ["bridge", "interface", "mac-address", "disabled"],
    warning:
      "Repeat bridge, interface, mac-address and disabled. Reset clears an omitted VID and comment.",
  },
  "/interface/bridge/mdb": {
    required: ["bridge", "interface", "group", "disabled"],
    warning:
      "Repeat bridge, interface, group and disabled. Reset clears an omitted VID and comment.",
  },
  "/interface/bridge/vlan": {
    required: ["bridge", "vlan-ids", "disabled"],
    warning:
      "Repeat bridge, vlan-ids and disabled. Omitted tagged, untagged and mvrp-forbidden lists are cleared.",
  },
  "/interface/vlan": {
    required: ["disabled"],
    warning: "Specify disabled. Reset can remove the forced MAC, service tag and MVRP settings.",
  },
  "/interface/macvlan": {
    required: ["disabled"],
    warning: "Specify disabled. Reset restores bridge mode and can replace the MAC address.",
  },
  "/interface/veth": {
    required: ["disabled"],
    warning:
      "Specify disabled. Reset can retain addresses, gateways and the container MAC while replacing the router MAC.",
  },
};
const pppBindings = new Set([
  "/interface/pppoe-server",
  "/interface/l2tp-server",
  "/interface/ovpn-server",
  "/interface/pptp-server",
  "/interface/sstp-server",
]);
const relayReset = {
  required: ["name", "interface", "dhcp-server", "disabled"],
  warning:
    "Repeat name, interface, dhcp-server and disabled. Reset can erase the relay name. Check the VRF, Option 82 or DHCPv6 link address and options before forwarding.",
};
const graphRule = ["allow-address", "disabled", "store-on-disk"];
const graphWarning =
  "Specify allow-address, disabled and store-on-disk. Graphs require no login. For IPv6, reset disabled with loopback access then apply the prefix. Check both steps before enabling.";
const linkResets: Readonly<Record<string, { required: readonly string[]; warning: string }>> = {
  ...attachmentResets,
  ...addressResets,
  ...deviceResets,
  ...wifiProfileResets,
  [upsMenu]: {
    required: ["name", "port", "disabled"],
    warning:
      "Repeat name, port and disabled. Reset can detach the UPS and restore immediate alarms, zero offline time and never for minimum runtime. Verify the shutdown policy separately.",
  },
  [netIdMenu]: {
    required: ["name", "netids"],
    warning:
      "Repeat name and netids. Specify type where supported or a blacklist can become a whitelist. Omitted logging resets to false.",
  },
  [joinEuiMenu]: {
    required: ["name", "joineuis"],
    warning:
      "Repeat name and joineuis. Specify type where supported or a blacklist can become a whitelist. Omitted logging resets to false.",
  },
  [wirelessAlign]: {
    required: [],
    warning:
      "Reset restores active-mode=true unless overridden. Use active-mode=false to keep alignment passive. This does not start the monitor.",
  },
  [wirelessChannels]: {
    required: ["name", "list", "frequency", "width", "band", "disabled"],
    warning:
      "Repeat name, list, frequency, width, band and disabled. Omitted extensions and comments can be cleared.",
  },
  [wirelessWds]: {
    required: ["name", "disabled", "wds-address"],
    warning:
      "Repeat the current name, disabled and wds-address. Check the master interface, ARP and MTU before enabling.",
  },
  [nstremeDual]: {
    required: ["name", "disabled", "remote-mac"],
    warning:
      "Repeat the current name, disabled and remote-mac. Check both radios, bands, frequencies and rates before enabling.",
  },
  [legacyInterworking]: {
    required: ["name"],
    warning:
      "Supply a nonempty name. Reset can erase the name but retain realms, operator names, 3gpp-info and connection capabilities. Inspect the profile and its access points afterward.",
  },
  "/tool/graphing/interface": {
    required: [...graphRule, "interface"],
    warning: `${graphWarning} Repeat the current interface.`,
  },
  "/tool/graphing/queue": {
    required: [...graphRule, "simple-queue", "allow-target"],
    warning: `${graphWarning} Repeat the current simple-queue and specify allow-target. It defaults to yes.`,
  },
  "/tool/graphing/resource": { required: graphRule, warning: graphWarning },
  "/ip/packing": {
    required: ["interface", "disabled"],
    warning:
      "Specify interface and disabled. Omitted packing and unpacking default to simple and aggregated-size to 1500.",
  },
  "/ip/dhcp-relay": relayReset,
  "/ipv6/dhcp-relay": relayReset,
  ...Object.fromEntries(
    [...pppBindings].map((menu) => [
      menu,
      {
        required: ["disabled"],
        warning:
          "Specify disabled and keep the current name. Static PPP bindings can retain the user, service and comment when omitted.",
      },
    ]),
  ),
  "/system/identity": {
    required: [],
    warning:
      "Omitting name restores a device-dependent identity visible in discovery and login prompts.",
  },
  "/system/note": {
    required: [],
    warning:
      "Omitting note clears the banner. show-at-cli-login exposes it before authentication. Keep secrets out of the note.",
  },
  "/system/clock/manual": {
    required: [],
    warning:
      "Manual offsets apply with time-zone-name=manual. Supply full DST timestamps. The range does not repeat and omitted parts reset to the epoch date or midnight.",
  },
  "/system/ntp/client": {
    required: [],
    warning:
      "Reset retains the server list unless supplied. Replacing it removes omitted static rows and their settings. Reset defaults to disabled, unicast and main.",
  },
  "/system/ntp/server": {
    required: [],
    warning:
      "Reset disables the server and clears broadcast addresses and the authentication key reference unless specified.",
  },
  [ntpSource]: {
    required: [],
    warning:
      "Reset retains the address unless changed. Repeat auth-key and disabled to avoid enabling an unauthenticated source. Omitted polling limits return to 6 and 10.",
  },
  "/interface/vxlan/vteps": {
    required: ["interface", "remote-ip"],
    warning:
      "Repeat interface and remote-ip. Include disabled where available. IPv4 reset sets the destination again because RouterOS otherwise stores ::. Verify the destination after any interruption.",
  },
  "/interface/mesh": {
    required: ["disabled"],
    warning:
      "Specify disabled. Reset enables the mesh by default, restores automatic MAC selection and clears portal mode.",
  },
  "/interface/mesh/port": {
    required: ["mesh", "interface", "disabled"],
    warning: "Supply mesh, interface and disabled explicitly. Reset can detach or enable the port.",
  },
  "/interface/bonding": {
    required: ["disabled"],
    warning:
      "Specify disabled. Omitted slaves are retained, but mode defaults to balance-rr, primary to none and monitoring to mii. Review member order before confirming.",
  },
};
const queueResets: Readonly<Record<string, { required: string[]; warning: string }>> = {
  "/queue/type": {
    required: ["name"],
    warning:
      "Supply name and specify kind for algorithm parameters. Reset keeps the current kind when omitted and restores omitted parameters to defaults. All queues sharing the type are affected.",
  },
  "/queue/tree": {
    required: ["name", "parent", "disabled"],
    warning: "Supply name, parent and disabled. Reset restores omitted limits and burst settings.",
  },
  "/queue/simple": {
    required: ["name", "target", "disabled"],
    warning: "Supply name, target and disabled. Reset restores omitted limits and burst settings.",
  },
};
const databaseWarning =
  "Switching db-path can replace users, RADIUS and payment settings. Verify a separate .umb backup, stop User Manager and disable payments first. Supply db-path and backup_verified=true to apply. Review the selected database and both services immediately afterwards.";
const databaseBackup = z
  .literal(true)
  .optional()
  .describe(
    "For /user-manager/database writes only. Confirm a separate verified .umb backup and review the destination service settings.",
  );
const properties = z
  .record(
    z.string().regex(/^(?:[a-z0-9][a-z0-9.-]*|(?:basic-|supported-)?rates-a\/g)$/),
    z.union([z.string().max(4096), z.number(), z.boolean()]),
  )
  .optional()
  .describe(
    "RouterOS field names and scalar values. Omit to inspect available fields. Use booleans for switches.",
  );
const unsetFields = z
  .array(z.string().regex(/^[a-z0-9][a-z0-9.-]*$/))
  .min(1)
  .optional()
  .describe(
    "Exact CLI names from the preview's unset list. Clear an explicit value to inherit settings or restore the device default. Omit these keys from properties.",
  );
function fieldsOf(spec: FieldList, creating = false) {
  return {
    values: spec.values?.split(" ") ?? [],
    unset: creating ? [] : (spec.unset?.split(" ") ?? []),
    switches: [spec.switches, spec.bare].filter(Boolean).join(" ").split(" ").filter(Boolean),
  };
}
const lteSettings = "/interface/lte/settings";
const loraOptions = "/iot/lora/traffic/options";
const wiliotOptions = "/iot/wiliot/options";
const radioDefaults: Record<string, string | number | boolean> = {
  mode: "auto",
  "firmware-path": "firmware",
  "esim-channel": "auto",
  "link-recovery-timer": 120,
  "info-polling-interval": "",
  "pckt-limit": 128,
  "token-refresh-handicap": 3600,
  "crc-errors": false,
};

function radioSettingText(key: string, value: unknown) {
  if (
    value !== "" &&
    [
      "link-recovery-timer",
      "info-polling-interval",
      "pckt-limit",
      "token-refresh-handicap",
    ].includes(key)
  )
    return String(scaledValue(String(value)));
  return String(value);
}

/** Compare stored controls without starting a radio or assuming a registered modem. */
async function verifyRadioSettings(
  ctx: ToolContext,
  menu: typeof lteSettings | typeof loraOptions | typeof wiliotOptions,
  changes: Record<string, unknown>,
) {
  const path =
    menu === lteSettings
      ? "/interface lte settings"
      : menu === loraOptions
        ? "/iot lora traffic options"
        : "/iot wiliot options";
  const keys = Object.keys(changes);
  const row = await readSettingsValues(ctx, path, keys);
  if (
    !row ||
    !keys.every((k, i) => changes[k] !== undefined && row[i] === radioSettingText(k, changes[k]))
  )
    return "Error: Radio settings unconfirmed. Inspect the device before retrying.";
  return "Settings accepted. Saved radio settings verified. Check hardware operation separately.";
}
const lteWarning =
  "Use an independent management connection. SIM, antenna or mode changes can disconnect LTE. Select a slot supported by the board. Use sim-link only for a routable onboard eSIM. Check free space and modem log destinations before writing.";
const wirelessSniffer = "/interface/wireless/sniffer";
const wirelessSnooper = "/interface/wireless/snooper";
const radioSettingsHelp =
  "Use channel-time in exact 10ms steps. For sniffer use only-headers=true, multiple-channels=false and streaming-enabled=false. Clear file-name with an empty string when setting file-limit. Disable streaming in the same request to clear streaming-server (0.0.0.0) or set streaming-max-rate.";
const socksifyHint =
  "Use a unique name and local port. Copies require disabled=true and clear omitted SOCKS5 credentials. Changes to a running service apply after you disable and re-enable it.";
const keymat = "/system/keymat-provider";
const peripherals = "/iot/bluetooth/peripheral-devices";
const tagKeyHelp =
  "For a managed tag, supply mtik_key separately with just the current address and address-type in properties. These identify the existing row and are not changed.";
const macsec = "/interface/macsec";
const macsecHint =
  "Treat cak and ckn as secrets. A copy needs a new name, an unused Ethernet parent and disabled=true. Omitted key fields get fresh values.";
const macsecProfile = "/interface/macsec/profile";
const credentialClearHint =
  "To clear local WiFi, CAPsMAN, routing or tunnel credentials, use edit_routeros_item with only those names in unset. Append each name to confirm_target after the menu and ID in the same order, separated by spaces. Disable the row or detach all references to a shared CAPsMAN profile first. LDP keys require RouterOS 7.26+. Removing ipsec-secret can leave tunnel traffic unprotected. Check authentication and inherited settings before enabling.";
const accessGroupHint =
  "To match multiple clients, use confirm_group=true on a disabled rule without a client key. For Wi-Fi unset mac-address or supply both mac-address and mac-address-mask. Legacy wireless uses 00:00:00:00:00:00.";
const netinstallClearHint =
  "To unset mac-address on a disabled Netinstall rule, append the current MAC to confirm_target after the menu and ID. This removes the device restriction.";
function preview(menu: string, spec: FieldList, creating = false) {
  const inputs = (creating ? creationCredentials : editableCredentials)[menu];
  return JSON.stringify({
    menu,
    ...fieldsOf(spec, creating),
    ...(dhcpCodeFields[menu] && { code: dhcpCodeFields[menu].code.description }),
    ...(dhcpAssignment(menu, "options") && { options: dhcpOptionHint }),
    ...(menu === "/ip/dhcp-server/matcher" && {
      matcher:
        "Use exact or substring, text or 0x followed by whole bytes, and exact reference names or stable IDs.",
    }),
    ...(menu === "/routing/bgp/vpn" && {
      vpn: "Use exact VRF and instance names. Before RouterOS 7.20 omit instance and optionally supply import.router-id as IPv4 or an exact routing ID name.",
    }),
    ...(spec.values?.split(" ").includes("sim-slot") && { warning: lteWarning }),
    ...(menu === "/zerotier" &&
      creating && {
        zerotier:
          "Use a new name and disabled=true for copies and identity restores. Copies clear inherited identities and select an available port by default.",
      }),
    ...((menu === wirelessSniffer || menu === wirelessSnooper) && { radio: radioSettingsHelp }),
    ...(menu === socksify && { socksify: socksifyHint }),
    ...(menu === peripherals && { tag: tagKeyHelp }),
    ...(menu === keymat && {
      keymat:
        "Stage changes on disabled providers. Create with name, type, disabled=true and either a separate hkdf_secret (also on copies) or QKD endpoint, certificate and both IDs. Use a matching type for copy-from.",
    }),
    ...(menu === macsec && {
      macsec: macsecHint,
    }),
    ...(menu === databaseMenu && { warning: databaseWarning }),
    ...(menu === netinstallRule && !creating && { warning: netinstallClearHint }),
    ...((menu === "/interface/wifi/access-list" ||
      menu === "/interface/wireless/access-list" ||
      menu === "/caps-man/access-list") && { schedule: wifiAccessTime.description }),
    ...(!creating &&
      (menu === "/interface/wifi/access-list" || menu === "/interface/wireless/access-list") && {
        clientScope: accessGroupHint,
      }),
    ...(!creating && rowCredentialUnsets.has(menu) && { warning: credentialClearHint }),
    ...(menu === "/container" && {
      warning:
        "Clear overrides only on a stopped container. Review image defaults before starting. Clearing user can restore root, and clearing command or healthcheck overrides can change what runs.",
    }),
    ...(menu === "/user-manager/payment" &&
      creating && {
        warning:
          "CHR 7.17.2, 7.25.3 and 7.26rc4 reject manual payment creation. Read the transaction table with read_routeros_table.",
      }),
    credential_inputs: inputs ? Object.values(inputs) : undefined,
    ...(menu === "/cmr/alert" && {
      cmr_actions: cmrActionFields,
      warning: creating
        ? "Supply at least one alert condition. At most one event condition is allowed. Copies can inherit conditions."
        : cmrUnsetHint,
    }),
    app_definition: menu === "/app" && !creating ? appDefinitionFields : undefined,
    routerboot: menu === routerBootMenu ? routerBootHelp : undefined,
    required_on_create_7_26: creating ? requiredOnCreate[menu]?.split(" ") : undefined,
    note: "Field names only. Check the target RouterOS version for required combinations and valid values. No command executed.",
  });
}
const guardedRowLabels: Readonly<Record<string, string>> = {
  "/disk": "Disk",
  "/system/script": "Stored script",
  [legacySecurity]: "Legacy wireless profile",
  [chipMenu]: "Hardware switch",
  [chipHost]: "Static switch host",
  [chipRule]: "Switch rule",
  "/interface/lte": "LTE interface",
  "/interface/wireless": "Legacy wireless interface",
  ...Object.fromEntries(Object.keys(dudeResetFields).map((menu) => [menu, "The Dude"])),
  ...Object.fromEntries(Object.keys(btrfsResetFields).map((menu) => [menu, "Btrfs"])),
  ...Object.fromEntries(
    Object.keys(managementResetFields).map((menu) => [menu, "Management access"]),
  ),
  ...Object.fromEntries(
    Object.keys({ ...iotServerResetFields, ...iotRadioResetFields }).map((menu) => [
      menu,
      "IoT configuration",
    ]),
  ),
  ...Object.fromEntries(
    Object.keys(certificateResetFields).map((menu) => [menu, "Certificate configuration"]),
  ),
  ...Object.fromEntries(Object.keys(linkResetFields).map((menu) => [menu, "Network link"])),
  "/interface/ovpn-server/server": "OpenVPN",
  "/ppp/l2tp-secret": "L2TP",
  "/interface/l2tp-ether": "L2TP Ethernet",
  ...Object.fromEntries(Object.keys(tunnelResetFields).map((menu) => [menu, "Tunnel"])),
  ...Object.fromEntries(
    Object.keys(accessPolicyResetFields).map((menu) => [menu, "Access policy"]),
  ),
  ...Object.fromEntries(Object.keys(pppResetFields).map((menu) => [menu, "PPP"])),
  ...Object.fromEntries(Object.keys(ipsecResetFields).map((menu) => [menu, "IPsec"])),
  "/interface/xfrm": "XFRM interface",
  [romonPort]: "RoMON port",
  [keymat]: "Key material provider",
  [ntpKey]: "NTP key",
  [packageSource]: "Package source",
  [community]: "SNMP community",
  [syncRule]: "File sync rule",
  [serialRule]: "Serial service",
  [netinstallRule]: "Netinstall rule",
};
function cli(menu: string) {
  return `/${menu.slice(1).replaceAll("/", " ")}`;
}
/** Describe console suggestions for live rows without turning them into write inputs. */
async function runtimeRowHelp(
  a: { menu: string; operation: string; field?: string; live: boolean },
  ctx: ToolContext,
) {
  const match = runtimeRowCommands.find(
    ([menu, actions]) => menu === a.menu && actions.includes(a.operation),
  );
  if (!match) return "Error: Unsupported menu and operation.";
  const [menu, , warning] = match;
  const op = a.operation;
  const path = `${menu}/${op}`;
  const properties: Record<string, string> = {
    "/ip/pool/used": "address info owner pool",
    "/ip/socks/connections": "dst-address rx src-address tx type",
    "/system/script/job": "comment started type",
    "/tool/mac-server/sessions": "interface src-address uptime",
    "/routing/isis/interface": tableQueryFields["/routing/isis/interface"],
    "/routing/isis/neighbor": "instance interface level-type snpa srcid state",
    "/routing/isis/lsp": "age body checksum instance level lsp-id sequence",
  };
  const names = (properties[menu] ?? "comment").split(/[ ,]/).filter((k) => k !== "dynamic");
  let args = ["numbers", ...names];
  let values: string[] = [];
  if (op === "add")
    args = menu === "/ip/ipsec/active-peers" ? ["comment", "copy-from"] : ["copy-from"];
  if (op === "comment") args = ["numbers", "comment"];
  if (op === "edit" || op === "unset") {
    args = [op === "edit" ? "number" : "numbers", "value-name"];
    values = names;
    if (op === "unset") {
      if (menu === "/routing/isis/neighbor") values = ["state"];
      else if (menu === "/routing/isis/lsp") values = ["body"];
      else values = names.filter((k) => k !== "instance" && k !== "interface");
    }
  }
  if (a.field !== undefined && !args.includes(a.field) && !values.includes(a.field))
    return "Error: Field is outside this operation's allowlist.";
  const available = a.live
    ? await inspectArguments(path, ctx, true).catch(() => undefined)
    : undefined;
  const choices =
    values.length && available?.has("value-name")
      ? await inspectFieldNames(`${cli(menu)} ${op} value-name=`, ctx, new Set(values)).catch(
          () => undefined,
        )
      : undefined;
  const describe = (keys: string[], seen?: Set<string>) =>
    keys
      .filter((k) => a.field === undefined || a.field === k)
      .map((name) => ({ name, advertised: seen?.size ? seen.has(name) : undefined }));
  return JSON.stringify({
    path,
    executable: false,
    warning,
    fields: [],
    console: {
      arguments: describe(args, available),
      value_names: describe(values, choices),
      unverified:
        a.live && (!available?.size || (values.length > 0 && !choices?.size)) ? true : undefined,
    },
    inspection:
      ctx.tools && ctx.tools.shape("read_routeros_table") === undefined
        ? undefined
        : {
            tool: "read_routeros_table",
            arguments: { menu, fields: runtimeInspectionFields(menu) },
          },
  });
}
const fanTemp = z.int().min(-273).max(65);
const thermalFields = {
  "cpu-overtemp-check": z.literal(true),
  "cpu-overtemp-threshold": z.int().min(0).max(105),
  "cpu-overtemp-startup-delay": z.string().refine((value) => {
    const seconds = exactRouterOSDurationSeconds(value);
    return seconds !== null && seconds >= 30 && seconds <= 300;
  }, "Use a delay from 30s through 5m."),
  "fan-on-threshold": z.int(),
};

/** Confirm the saved boot policy independently of the current sensor state. */
async function applyHealthBootState(command: string, expected: unknown, ctx: ToolContext) {
  const unknown =
    "Error: Health monitoring change unconfirmed. Read state-after-reboot before retrying.";
  try {
    const reply = await executeMikrotikCommand(command, ctx);
    if (looksLikeError(reply)) return "Error: RouterOS rejected the health monitoring change.";
    const saved = (
      await executeMikrotikCommand(":put [/system health get value-name=state-after-reboot]", ctx)
    ).trim();
    if (!["disabled", "enabled"].includes(saved) || (expected !== undefined && saved !== expected))
      return unknown;
    return `Health monitoring change accepted. Verified state-after-reboot=${saved}. The current state can differ until reboot.`;
  } catch {
    return unknown;
  }
}

const healthMenu = "/system/health/settings";
function thermalMatches(
  saved: Record<string, unknown>,
  changes: NonNullable<z.infer<typeof properties>>,
) {
  return Object.entries(changes).every(([key, value]) => {
    const actual = saved?.[key];
    if (key === "cpu-overtemp-startup-delay" || key === "fan-control-interval")
      return (
        typeof actual === "string" &&
        exactRouterOSDurationSeconds(actual) === exactRouterOSDurationSeconds(String(value))
      );
    if (key === "cpu-overtemp-check") return actual === true || actual === "yes";
    return actual === value || (typeof value === "number" && actual === String(value));
  });
}

/** Check the board's LTE controls before a change that may interrupt the management link. */
async function writeLteSettings(
  menu: string,
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  ctx: ToolContext,
) {
  const keys = Object.keys(changes);
  const slot = changes["sim-slot"];
  if (slot !== undefined && changes["sim-link"] !== undefined)
    return "Error: Choose sim-slot or sim-link according to the board wiring.";
  const version = await routerOSVersion(ctx.device);
  if (menu !== lteSettings) {
    if (version?.major !== 6) return "Error: This SIM selector requires RouterOS 6.";
    const before = version.minor < 45 || (version.minor === 45 && version.patch < 1);
    const after = version.minor > 45 || (version.minor === 45 && version.patch > 1);
    if (
      (before && menu !== "/system/routerboard/sim") ||
      (after && menu !== "/system/routerboard/modem")
    )
      return "Error: Check the SIM menu for this RouterOS 6 release.";
    const current = parseKeyValues(await executeMikrotikCommand(`${cli(menu)} print`, ctx));
    const active = current["sim-slot"];
    if (!active) return "Error: Cannot verify a switchable SIM slot on this board.";
    if (!simSlotPairs.some((pair) => pair.includes(active) && pair.includes(String(slot))))
      return "Error: Select a member of the current board's SIM slot pair.";
  } else {
    if (version?.major === 6) return "Error: Use the RouterOS 6 SIM menu for this board.";
    if (changes.mode === "user" && version?.major === 7 && version.minor < 16)
      return "Error: LTE mode=user requires RouterOS 7.16 or later.";
    const available = await inspectArguments(`${menu}/set`, ctx, true);
    for (const key of keys)
      if (!available?.has(key))
        return `Error: Cannot verify support for ${key}. No LTE settings changed.`;
    if (slot !== undefined) {
      const slots = await inspectFieldNames(`${menu}/set sim-slot=`, ctx).catch(() => undefined);
      if (!slots?.has(String(slot)))
        return "Error: The requested SIM slot was not advertised by this board.";
    }
  }
  const unknown =
    "Error: LTE change unconfirmed. Reconnect independently and verify saved settings before retrying.";
  try {
    if ((await executeMikrotikCommand(cmd.build(), ctx)).trim()) return unknown;
    const saved = parseKeyValues(await executeMikrotikCommand(`${cli(menu)} print`, ctx));
    if (keys.some((key) => saved[key] !== radioSettingText(key, changes[key]))) return unknown;
    return "Settings accepted. LTE settings verified. Check modem registration separately.";
  } catch {
    return unknown;
  }
}

async function writeThermalSettings(
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  ctx: ToolContext,
) {
  const available = await inspectArguments(`${healthMenu}/set`, ctx, true);
  for (const key of Object.keys(changes)) {
    if (!available?.has(key))
      return `Error: Cannot verify support for ${key} on this device. No settings changed.`;
  }
  return applyThermal(cmd.build(), changes, ctx);
}

async function applyThermal(
  command: string,
  changes: NonNullable<z.infer<typeof properties>>,
  ctx: ToolContext,
) {
  try {
    if ((await executeMikrotikCommand(command, ctx)).trim())
      return "Error: RouterOS rejected the thermal settings.";
    const read = new Cmd("/system health settings print as-value").jsonResult(true);
    const saved = JSON.parse(await executeMikrotikCommand(read, ctx));
    if (thermalMatches(saved, changes))
      return "Settings accepted. Thermal settings verified. Monitor sensor readings on the device.";
  } catch {
    // A disconnected session does not tell us whether the new thresholds took effect.
  }
  return "Error: Thermal settings unconfirmed. Read /system health settings before retrying.";
}
// Generic rows also accept decimal strings for numeric properties.
const numericField = (schema: z.ZodType) =>
  z.preprocess((v) => (typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : v), schema);
const integer = (min: number, max: number) => numericField(z.int().min(min).max(max));
// These completion lists are presets. CHR accepts other numbers and silently clamps oversized NAS codes.
const cliInteger = (min: number, max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && /^0x[0-9a-fA-F]+$/.test(v) ? Number(v) : v),
    integer(min, max),
  );
const isisTemplate = "/routing/isis/interface-template";
const isisInstance = "/routing/isis/instance";
const isisNumber = numericField(z.uint32()).describe(
  "Use an integer from 0 to 4294967295. Check protocol limits before enabling the circuit.",
);
function isisNumbers(menu: string, match: RegExp) {
  return Object.fromEntries(
    fieldsOf(resetFields[menu]!)
      .values.filter((k) => match.test(k))
      .map((k) => [k, isisNumber]),
  );
}
const pollSeconds = wholeUnitTimer("s");
const ospfTimer = z
  .preprocess((v) => (typeof v === "number" ? String(v) : v), ospfLinkTimer)
  .describe(ospfLinkTimer.description!);
const byteField = integer(0, 255).describe("Use an integer from 0 to 255.");
const uint32Field = numericField(z.uint32()).describe("Use an integer from 0 to 4294967295.");
const ospfLinkFields = {
  cost: integer(1, 65535).describe("Use an interface cost from 1 to 65535."),
  priority: byteField,
  "auth-id": byteField,
  "instance-id": byteField,
  "hello-interval": ospfTimer,
  "dead-interval": ospfTimer,
  "retransmit-interval": ospfTimer,
  "transmit-delay": ospfTimer,
};
const macsecParent = z
  .string()
  .trim()
  .min(1)
  .describe(
    "Exact name of an unused Ethernet port outside a bridge. Copies require a different parent, a new name and disabled=true.",
  );
const macsecFields = {
  interface: macsecParent,
  profile: z
    .string()
    .trim()
    .min(1)
    .describe("Exact MACsec profile name. Check the selected suite on both peers."),
  mtu: integer(64, 65536).describe(
    "64..65536 bytes. Allow 32 bytes of parent L2MTU for MACsec overhead.",
  ),
  cak: z
    .string()
    .regex(/^(?:[0-9a-fA-F]{32}){1,2}$/)
    .describe(
      "Static secret, 32 hex characters or 64 on supported devices. Omit on create or copy to generate a new CAK.",
    ),
  ckn: z
    .string()
    .regex(/^(?:[0-9a-fA-F]{2}){1,32}$/)
    .describe(
      "1 to 32 bytes as hex pairs. Use 64 hex characters for the documented CKN. Omit on create or copy to generate a new CKN.",
    ),
};
const macsecCiphers = z
  .string()
  .refine((value) =>
    value
      .split(",")
      .every((c) =>
        ["aes-gcm-128", "aes-gcm-256", "aes-gcm-xpn-128", "aes-gcm-xpn-256"].includes(c),
      ),
  )
  .describe(
    "Ordered comma-separated list of aes-gcm-128, aes-gcm-256, aes-gcm-xpn-128 or aes-gcm-xpn-256. Verify support on both peers.",
  );
const selectRule = "/routing/filter/select-rule";
const filterRule = "/routing/filter/rule";
const firewallHelper = "/ip/firewall/service-port";
const hotspotHelper = "/ip/hotspot/service-port";
const layer7 = "/ip/firewall/layer7-protocol";
const mappingMenus = new Set(["/ip/nat-pmp/interfaces", "/ip/upnp/interfaces"]);
const kidControl = "/ip/kid-control",
  kidDevice = "/ip/kid-control/device";
const proxyRules = ["/ip/proxy/access", "/ip/proxy/cache", "/ip/proxy/direct"];
const hotspotRows = [hotspot, binding, garden, gardenIp];
const fileRows = [smbShare, tftp, media];
const policyRows = new Set([
  modbusRule,
  kidControl,
  kidDevice,
  socksAccess,
  reverseProxy,
  ...proxyRules,
  ...hotspotRows,
  ...fileRows,
]);
const vteps = "/interface/vxlan/vteps";
const verifiedIpRows = new Set([
  "/ip/packing",
  "/tool/graphing/interface",
  "/tool/graphing/queue",
  "/tool/graphing/resource",
  gmpMenu,
  mfcMenu,
  ...filterLists,
  "/interface/list",
  "/interface/list/member",
  "/ipv6/nd",
  "/ipv6/nd/prefix",
  "/ipv6/nd/proxy",
  vteps,
  socksUser,
  flowMenu,
  firewallHelper,
  hotspotHelper,
  layer7,
  ...mappingMenus,
  ...policyRows,
]);

function helperPorts(minimum: 0 | 1) {
  return scalarText(
    z
      .string()
      .refine((value) => {
        if (value === "") return true;
        const ports = value.split(",");
        return (
          ports.length <= 8 &&
          ports.every((p) => /^\d+$/.test(p) && Number(p) >= minimum && Number(p) <= 65535)
        );
      })
      .describe(
        `Use up to eight comma-separated ports (${minimum}..65535), or an empty string to clear the list.`,
      ),
  );
}
const mappingFields = {
  interface: z.string().trim().min(1).describe("Use a nonempty interface name."),
  "forced-ip": z.ipv4().describe("Use an IPv4 address. Use unset to clear the override on edit."),
};
const filterReset = z.object({
  chain: z.string().min(1),
  rule: z.string(),
  comment: z.string().optional(),
  disabled: z.boolean(),
});
const dnsAdlist = "/ip/dns/adlist";
const sourceFields = {
  url: z.string().url().max(1024).optional(),
  file: z
    .string()
    .min(1)
    .max(255)
    .refine(
      (value: string) =>
        !/[\\:\p{Cc}]/u.test(value) &&
        value.split("/").every((p: string) => !!p && p.trim() === p && p !== "." && p !== ".."),
      "Use a relative path from /file print.",
    )
    .optional()
    .describe("Existing RouterOS DNS blocklist file. Use the exact name from /file print."),
  comment: z.string().max(512).optional().describe("Adlist comment. An empty string clears it."),
};
const adlistReset = z.object({
  ...sourceFields,
  disabled: z.literal(true),
  "ssl-verify": z.literal(true).optional(),
});

function listURL(a: { file?: string; url?: string }) {
  if ((a.file === undefined) === (a.url === undefined))
    return "Error: Supply exactly one URL or router file.";
  const url = a.url === undefined ? undefined : new URL(a.url);
  if (url && (url.protocol !== "https:" || url.username || url.password || url.search || url.hash))
    return "Error: Use an HTTPS URL without credentials, query or fragment.";
  return url;
}

async function checkListSource(ctx: ToolContext, check: Cmd, file?: string, id?: string) {
  if (file !== undefined) {
    const staged = new Cmd("/file print count-only where")
      .set("name", file)
      .raw("and type!=directory and type!=disk");
    if ((await executeMikrotikCommand(staged.build(), ctx)).trim() !== "1")
      return "Error: Expected one existing adlist file.";
  }
  const duplicate = id
    ? new Cmd(check.build()).raw(`and .id!=${quoted(id)}`).build()
    : check.build();
  if ((await executeMikrotikCommand(duplicate, ctx)).trim() !== "0")
    return "Error: Duplicate or inaccessible list source.";
}

function adlistGuard(url: boolean) {
  return url ? "and !file" : 'and (!url or url="")';
}

function guardAdlist(cmd: Cmd, selected: string, url: boolean) {
  // RouterOS can retain a previous file alongside a new URL. Guard the row in the same request.
  const match = new Cmd("/ip dns adlist find where")
    .set(".id", selected)
    .raw("and disabled=yes")
    .raw(adlistGuard(url));
  return new Cmd(`:if ([:len [${match.build()}]]=1) do={`)
    .raw(cmd.build())
    .raw('; :put "changed" } else={ :put "skipped" }');
}

const routeNumbers =
  "bgp-input-local-as bgp-input-remote-as bgp-local-pref bgp-med bgp-out-med bgp-output-local-as bgp-output-remote-as bgp-path-len bgp-path-peer-prepend bgp-path-prepend bgp-weight distance dst-len ospf-ext-metric ospf-ext-tag ospf-metric ospf-tag rip-ext-metric rip-ext-tag rip-metric rip-tag scope target-scope".split(
    " ",
  );
const routePrefixes =
  "bgp-input-local-addr bgp-input-remote-addr bgp-output-local-addr bgp-output-remote-addr dst gw ospf-fwd pref-src".split(
    " ",
  );
const routeComparisons = [
  "largest-none-best",
  "largest-none-worst",
  "smallest-none-best",
  "smallest-none-worst",
];
function routeExpression(fields: string[], group: boolean) {
  const example = fields === routeNumbers ? "distance" : "dst";
  return z
    .string()
    .refine((value) => {
      const i = value.indexOf(">");
      // RouterOS allows '>' in the target chain and an empty chain after the delimiter.
      return (
        i > 0 &&
        fields.includes(value.slice(0, i)) &&
        (group || routeComparisons.includes(value.slice(i + 1)))
      );
    })
    .describe(
      `Use one do-* action. Example ${example}>${group ? "my-chain" : "smallest-none-best"}. Properties: ${fields.join(", ")}.${group ? "" : ` Comparisons: ${routeComparisons.join(", ")}`}`,
    );
}
// Generic properties may supply bare seconds and numeric SSIDs as numbers.
function scalarText(schema: z.ZodType) {
  return z
    .preprocess((v) => (typeof v === "number" ? String(v) : v), schema)
    .describe(schema.description!);
}
const wifiTiming = {
  ssid: scalarText(wifiSsidValue),
  "beacon-interval": scalarText(wifiBeacon),
};
const accessSignal = {
  "signal-range": scalarText(wifiSignalRange),
  "allow-signal-out-of-range": scalarText(wifiSignalGrace),
};
const ipsecMode = "/ip/ipsec/mode-config";
const ipsecGroup = "/ip/ipsec/policy/group";
const ipsecSettings = "/ip/ipsec/settings";
const ipsecName = z.string().trim().min(1).describe("Use a nonempty name.");

async function ipsecModeError(
  ctx: ToolContext,
  changes: NonNullable<z.infer<typeof properties>>,
  row?: string,
) {
  const client = ["use-responder-dns", "connection-mark", "src-address-list"].some(
    (k) => k in changes,
  );
  const server = [
    "system-dns",
    "static-dns",
    "address",
    "address-pool",
    "address-prefix-length",
    "address6",
    "address6-pool",
    "split-dns",
    "split-include",
  ].some((k) => k in changes);
  if (!client && !server) return;
  if (client && server) return "Error: Do not combine initiator and responder settings.";
  const inherited = row ?? changes["copy-from"];
  const responder = changes.responder ?? (inherited ? undefined : true);
  if (responder !== undefined && responder !== server)
    return "Error: Use responder=true for address and DNS assignments or responder=false for initiator settings.";
  const manualDns = !!changes["static-dns"] && changes["system-dns"] !== false;
  if (manualDns && (!inherited || changes["system-dns"] === true))
    return "Error: Set system-dns=false to use static-dns.";
  if (typeof inherited === "string" && (responder === undefined || manualDns)) {
    const check = new Cmd("/ip ipsec mode-config print count-only where")
      .set(".id", inherited)
      .raw("and")
      .bool("responder", server);
    if (manualDns) check.raw("and system-dns=no");
    if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
      return "Error: Check the mode-config role and system-dns setting before applying these fields.";
  }
}

async function verifyIpsecRow(
  ctx: ToolContext,
  path: string,
  id: string,
  changes: NonNullable<z.infer<typeof properties>>,
  unset: string[] = [],
) {
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if (unset.includes("interface")) check.raw("and !interface");
  for (const [key, value] of Object.entries(changes)) {
    if (key === "copy-from") continue;
    if (
      value === "" ||
      (key === "address" && value === "0.0.0.0") ||
      (key === "address6" && (value === "::/0" || value === "::/128")) ||
      ((key === "address-pool" || key === "address6-pool") && value === "none")
    )
      check.raw("and").switch(key, false);
    else matchSettings(check, { [key]: value });
  }
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: IPsec settings unconfirmed. Read the row before retrying.";
}

function ipsecMatches(
  settings: Record<string, string>,
  key: string,
  value: string | number | boolean,
) {
  const actual = settings[key];
  if (actual === undefined) return false;
  if (key === "interim-update")
    return routerOSDurationNanos(actual) === routerOSDurationNanos(String(value));
  if (key === "ddos-cookie-threshold") return actual === String(Number(value));
  return typeof value === "boolean" && actual === yesno(value);
}

const openflow = "/openflow",
  openflowPort = "/openflow/port";
const controllerPort = scaledInteger(1, 65535);
const controllerAddress = z.union([z.ipv4(), z.ipv6()]);
const datapathNumber = scaledInteger(0, 65535);
const datapathMac =
  /^(?:[\da-f]{12}|[\da-f]{1,2}(?::[\da-f]{1,2}){5}|[\da-f]{1,2}(?:-[\da-f]{1,2}){5}|[\da-f]{4}(?:\.[\da-f]{4}){2})$/i;
function allowedPrefixes(family: 4 | 6) {
  const entry = hostOrNetwork(family);
  return z
    .string()
    .refine((v) => !v || v.split(",").every((item) => entry.safeParse(item).success))
    .describe(
      `Comma-separated IPv${family} hosts or network prefixes with zero host bits. Empty allows all.`,
    );
}
const serviceName = z.string().trim().min(1).describe("Use an exact nonempty name.");
const accessList = { "allowed-interface-list": serviceName };
const aaaFields = { "interim-update": scalarText(accountingInterval) };
const listenPort = numericField(portNumber()).describe("Use a port from 1 to 65535.");
const serviceCount = integer(1, 4294967295).describe("Use an integer from 1 to 4294967295.");
const serviceAddress = z.union([z.ipv4(), z.ipv6()]).describe("Use a single IPv4 or IPv6 address.");
const serviceHost = z
  .union([z.ipv4(), z.ipv6()])
  .refine(
    (value) =>
      !["unspecified", "broadcast", "multicast", "ipv4Mapped"].includes(
        ipaddr.parse(value).range(),
      ),
    "Use one unicast host address.",
  );

const snmpList = z.string().refine((value) => {
  const entries = value.split(",");
  return new Set(entries).size === entries.length;
});
const memoryLimit = scalarText(
  z
    .string()
    .refine((v) => containerBytes(v) !== undefined)
    .describe(
      "Use unlimited, zero or a binary size of at least 1MiB. Fractional sizes must resolve to whole bytes.",
    ),
);
/** A blank day blocks access. Unlimited-rate windows never grant access by themselves. */
const kidWindow = z
  .string()
  .refine(
    (value) =>
      value === "" ||
      value.split(",").every((range) => {
        const parts = range.split("-");
        if (parts.length !== 2) return false;
        const [start, end] = parts.map((part) => {
          if (part.includes(":") && !/^\d{1,2}:[0-5]\d(?::00)?$/.test(part)) return null;
          return routerOSDurationNanos(part);
        });
        const minute = 60000000000n;
        return (
          start != null &&
          end != null &&
          start < end &&
          end <= 1440n * minute &&
          start % minute === 0n &&
          end % minute === 0n
        );
      }),
  )
  .describe(
    "Use ordered endpoints in whole minutes within one day, e.g. 07:30-09:00,15h-18h. Empty clears that day's windows. Split overnight ranges at midnight.",
  );
const kidRate = scalarText(
  z
    .string()
    .refine((value) => {
      if (value === "") return true;
      const parts = value.split(/ +/);
      return (
        parts.length <= 6 &&
        parts.every((part, index) => {
          if (index === 4) return /^[0-8]$/.test(part);
          const pair = part.split("/");
          return (
            pair.length <= 2 &&
            pair.some(Boolean) &&
            pair.every((v) => !v || (index === 3 ? /^\d+$/ : /^\d+[kKmM]?$/).test(v))
          );
        })
      );
    })
    .describe(
      "Use whole rates such as 3M or 2M/1M, optionally followed by burst rate, threshold, seconds, priority and minimum rate. Empty clears the limit.",
    ),
);
const kidName = z
  .string()
  .refine((v) => !!v.trim())
  .describe("Use a nonempty exact name.");
const hotspotTimeout = scalarText(wholeSecondTimer("none"));
const hotspotPeriod = scalarText(wholeSecondTimer("0s"));
const hotspotMac = z.mac().refine(unicastMac).describe("Use a nonzero unicast MAC address.");
const hotspotRange = z
  .string()
  .refine((v) => !!addressInterval(v.replace(/^!/, ""), 4))
  .describe("Use an IPv4 address, subnet or range, optionally inverted with !.");
/** Match the exact per-direction string RouterOS stores without allowing truncation or wraparound. */
function socksRateText(value: string) {
  const pair = value.split("/");
  if (pair.length > 2 || value === "/") return;
  const rates: string[] = [];
  for (const item of pair) {
    const part = /^(\d+)([km]?)$/i.exec(item || "0");
    if (!part) return;
    const suffix = part[2].toLowerCase();
    const bits = Number(part[1]) * (suffix === "m" ? 1000000 : suffix === "k" ? 1000 : 1);
    if (bits > 4294967288 || bits % 8 !== 0) return;
    rates.push(
      bits === 0
        ? "0"
        : bits % 1000000 === 0
          ? `${bits / 1000000}M`
          : bits % 1000 === 0
            ? `${bits / 1000}k`
            : String(bits),
    );
  }
  return rates.every((x) => x === "0") ? "" : `${rates[0]}/${rates[1] ?? rates[0]}`;
}
const socksRate = z
  .string()
  .refine((value) => socksRateText(value) !== undefined)
  .describe(
    "Use a single rate or a pair like 64k/2M. Each must be an exact multiple of 8 bits/s up to 4294967288. Zero clears the limit.",
  );
const socksSource = z
  .string()
  .refine((value) => {
    const ip = value.replace(/^!/, "");
    return !!addressInterval(ip, 4) || (!/[-%]/.test(ip) && !!addressInterval(ip, 6));
  })
  .describe(
    "Use an IPv4 address, subnet or range, or an IPv6 address or prefix. Prefix with ! to invert.",
  );
const matchPort = scalarText(
  z
    .string()
    .refine((v) => {
      const match = /^!?(\d+)(?:-(\d+))?$/.exec(v);
      return (
        !!match &&
        +match[1] <= 65535 &&
        (match[2] === undefined || (+match[2] >= +match[1] && +match[2] <= 65535))
      );
    })
    .describe("Use one port or range within 0..65535, optionally inverted with !."),
);
/** Reject fractional kHz and fractional seconds before RouterOS silently truncates them. */
function capsFrequency(secondary: boolean) {
  return scalarText(
    z
      .string()
      .refine(
        (value) =>
          !value ||
          value
            .split(",")
            .every(
              (item) =>
                (secondary && item === "disabled") ||
                (/^\d+(?:\.\d{1,3})?$/.test(item) && Number(item) <= 4294967.295),
            ),
      )
      .describe(
        `Use comma-separated MHz from 0 to 4294967.295 with up to three decimals${secondary ? " or disabled" : ""}.`,
      ),
  );
}
const capsChannelFields = {
  frequency: capsFrequency(false),
  "secondary-frequency": capsFrequency(true),
  "tx-power": integer(-30, 40).describe("Use -30..40 dBm."),
  "reselect-interval": scalarText(
    z
      .string()
      .refine((value) => {
        const parts = value.split("..");
        return (
          parts.length <= 2 &&
          parts.every((item) => {
            const n = routerOSDurationNanos(item);
            return (
              n !== null &&
              n % 1000000000n === 0n &&
              n >= 1000000000n &&
              n <= 25920000n * 1000000000n
            );
          })
        );
      })
      .describe(
        "Use a whole-second interval or range such as 1h..2h. Each endpoint must be between 1s and 300d.",
      ),
  ),
};
const chainList = scalarText(wifiChains);
const wifiRadioFields = {
  "configuration.distance": wifiDistance,
  "configuration.chains": chainList,
  "configuration.tx-chains": chainList,
  "channel.reselect-interval": capsChannelFields["reselect-interval"],
  "channel.reselect-time": scalarText(wifiReselectTime),
  "channel.frequency": scalarText(
    z
      .string()
      .refine(
        (v) =>
          !v ||
          v.split(",").every((item) => {
            const m =
              /^(\d+(?:\.\d{1,3})?)(?:-(\d+(?:\.\d{1,3})?))?(?::(\d+(?:\.\d{1,3})?))?$/.exec(item);
            return (
              m !== null &&
              [m[1], m[2] ?? m[1]].every((n) => Number(n) >= 85 && Number(n) <= 75000) &&
              (m[3] === undefined || (+m[3] >= 0.1 && +m[3] <= 1000))
            );
          }),
      )
      .describe(
        "Use comma-separated MHz from 85 to 75000, e.g. 5180-5240:20,5500. Optional step 0.1..1000 MHz, up to three decimals.",
      ),
  ),
  "channel.secondary-frequency": scalarText(
    z
      .string()
      .refine(
        (v) =>
          !v ||
          v
            .split(",")
            .every(
              (item) => item === "disabled" || (/^\d+$/.test(item) && Number(item) <= 4294967295),
            ),
      )
      .describe("Use comma-separated whole MHz or disabled."),
  ),
};
const signedField = integer(-2147483648, 2147483647).describe("Use a signed 32-bit integer.");
const radioMtuField = numericField(radioMtu).describe(radioMtu.description!);
const radioSizes = { mtu: radioMtuField, l2mtu: radioMtuField };
const radioPeer = adapterMac
  .refine((v) => v === legacyAnyMac || unicastMac(v))
  .describe("Use a unicast peer MAC or the all-zero default.");
const radioLink = { ...radioSizes, "arp-timeout": scalarText(interfaceTimers["arp-timeout"]) };
const bridgeAttachment = {
  "bridge-cost": integer(1, 200000000).describe("Use 1..200000000."),
  "bridge-horizon": integer(0, 4294967295)
    .or(z.literal("none"))
    .describe("Use none or 0..4294967295."),
};
const capsDataFields = {
  ...radioSizes,
  ...bridgeAttachment,
  "vlan-id": integer(1, 4095).describe("Use VLAN ID 1..4095."),
};
function profileOverrides(groups: Record<string, Record<string, z.ZodType>>) {
  return Object.fromEntries(
    Object.entries(groups).flatMap(([prefix, fields]) =>
      Object.entries(fields).map(([field, schema]) => [`${prefix}.${field}`, schema] as const),
    ),
  );
}
const capsHardware = {
  "hw-protection-threshold": scaledInteger(0, 65535),
  "hw-retries": scaledInteger(0, 15),
  "max-sta-count": scaledInteger(1, 2007),
};
const capsOverrides = profileOverrides({
  channel: capsChannelFields,
  rates: capsRateFields,
  datapath: capsDataFields,
});
const wifiVlan = z.union([integer(1, 4095), z.literal("none")]).describe("Use none or 1..4095.");
const wifiDatapath = { ...bridgeAttachment, "vlan-id": wifiVlan };
const wanRates = { "wan-downlink": uint32Field, "wan-uplink": uint32Field };
const wifiInterworking = {
  ...wanRates,
  "wan-downlink-load": uint32Field.describe("Use 0..255 on RouterOS 7.26 or later."),
  "wan-uplink-load": uint32Field.describe("Use 0..255 on RouterOS 7.26 or later."),
  "wan-measurement-duration": uint32Field.describe(
    "Use 0..65535 tenths of a second on RouterOS 7.26 or later.",
  ),
};
const wifiSteering = {
  "transition-threshold-time": scalarText(wholeSecondTimer("0s")),
  "transition-request-period": scalarText(wholeSecondTimer("0s")),
  "transition-time": scalarText(wifiTransitionTime),
  "transition-threshold": signedField,
  "transition-request-count": uint32Field
    .or(z.literal("unlimited"))
    .describe("Use unlimited or 0..4294967295."),
};
const saeLimit = integer(0, 65535).or(z.literal("disabled")).describe("Use disabled or 0..65535.");
const saeFields = { "sae-anti-clogging-threshold": saeLimit, "sae-max-failure-rate": saeLimit };
const wifiChannelTimers = {
  "reselect-interval": scalarText(wifiReselectInterval),
  "reselect-time": scalarText(wifiReselectTime),
};
const wifiOverrides = profileOverrides({
  channel: wifiChannelTimers,
  datapath: wifiDatapath,
  interworking: wifiInterworking,
  security: saeFields,
  steering: wifiSteering,
});
const wifiProfile = {
  ...wifiTiming,
  ...wifiOverrides,
  "aaa.mac-caching": scalarText(wifiMacCaching),
  "aaa.interim-update": scalarText(wifiInterimUpdate),
};
const capsInterfaceFields = {
  ...capsOverrides,
  ...profileOverrides({ configuration: capsHardware }),
  ...radioSizes,
  "configuration.ssid": wifiTiming.ssid,
};
const bridgeVid = numericField(vlanId()).describe("Use a bridge VLAN ID from 1 to 4094.");
const portCost = uint32Field.describe(bridgePortCostHint);
const timeProperties = (fields: Record<string, z.ZodString>) =>
  Object.fromEntries(Object.entries(fields).map(([field, timer]) => [field, scalarText(timer)]));
const pimCandidate = {
  instance: serviceName,
  address: scopedPeerAddress.describe(
    "Candidate IP with %interface, e.g. 192.0.2.1%ether2. Only disabled rows may omit the interface.",
  ),
  priority: byteField.describe("Use 0..255. RouterOS 7.17.2 can store 0..4294967295."),
};
const igmpSettings = {
  ...timeProperties({
    "query-interval": igmpInterval,
    "query-response-interval": igmpInterval,
    "last-member-query-interval": igmpInterval,
  }),
  robustness: numericField(igmpRobustness).describe(igmpRobustness.description!),
};
const portTimes = timeProperties(interfaceTimers);
const tunnelProperties = {
  mtu: numericField(tunnelMtu).describe(tunnelMtu.description!),
  keepalive: scalarText(tunnelKeepalive),
};
const vplsMtu = integer(32, 65535).describe(
  "Use 32..65535 bytes. Interface mtu cannot exceed pw-l2mtu.",
);
const vplsPreferenceNote =
  " Warning: local-pref is unverified. CHR 7.17.2, 7.25.3 and 7.26rc4 advertised 100 over iBGP for RFC 4761 despite custom values. Check list_bgp_advertisements with detail=true and the receiving peer.";

const vplsFields = {
  ...bridgeAttachment,
  "bridge-pvid": bridgeVid,
  "pw-l2mtu": vplsMtu,
};
const tickTimer = (minimum: number) =>
  scalarText(
    z
      .string()
      .refine((value) => {
        const ns = routerOSDurationNanos(value);
        return (
          ns !== null &&
          ns >= BigInt(minimum) * 1000000000n &&
          ns <= 42949672950000000n &&
          ns % 10000000n === 0n
        );
      })
      .describe(
        `Use a multiple of 10ms from ${minimum} to 42949672.95s. The driver truncates smaller fractions.`,
      ),
  );
const radioChannelTime = tickTimer(0);
const teLegacyTimers: Record<string, z.ZodType> = {
  "refresh-time": scalarText(wholeMillisecondTimer(0)),
  "igp-flood-period": scalarText(wholeSecondTimer("0s")),
  "auto-bandwidth-avg-interval": scalarText(wholeSecondTimer("1s", 1)),
  "auto-bandwidth-update-interval": scalarText(wholeSecondTimer("60s", 60)),
  "primary-retry-interval": scalarText(wholeSecondTimer("0s")),
};
const scaledUint32 = scaledInteger(0, 4294967295);
const distanceField = scaledInteger(1, 255);
const missingOn7172: Readonly<Record<string, readonly string[]>> = {
  "/console/settings": ["tab-width", "log-script-errors"],
  "/system/package/update": ["mode", "check-certificate", "ip-version"],
  "/interface/lte/settings": ["link-recovery-timer"],
  "/system/leds": ["color"],
  "/caps-man/configuration": ["hw-protection-threshold"],
  "/caps-man/interface": ["configuration.hw-protection-threshold"],
  "/caps-man/actual-interface-configuration": ["configuration.hw-protection-threshold"],
  "/ipv6/nd/settings": ["router-advertisement-route-distance"],
  ...missingBgp7172,
  ...missingIoT7172,
  "/iot/lora/traffic/options": ["pckt-limit"],
};
const tePriority = scaledInteger(0, 7);
const tePath = {
  "setup-priority": tePriority,
  "holding-priority": tePriority,
  "affinity-exclude": scaledUint32,
  "affinity-include-all": scaledUint32,
  "affinity-include-any": scaledUint32,
};
const teBandwidth = scaledInteger(0, 9223372036854775807n, "bps").describe(
  "Whole bits per second through 9223372036854775807. Use a string above 9007199254740991, e.g. 10Mbps or a decimal integer.",
);
const tePercent = scaledInteger(0, 4294967295, "%");
// Reject precision that RouterOS would silently discard on write.
const channelMHz = z
  .union([z.number(), z.string()])
  .refine((v) => {
    const khz = scaledValue(String(v).replace(/^\./, "0."), 1000n);
    return khz !== undefined && khz <= 4294967295n;
  })
  .describe("Use 0..4294967.295 MHz in whole kHz.");
const meshTimers = {
  "arp-timeout": interfaceTimers["arp-timeout"],
  "hwmp-prep-lifetime": wholeSecondTimer("5m", 0, 3600),
  "hwmp-preq-waiting-time": wholeSecondTimer("4s", 1, 30),
  "hwmp-rann-interval": wholeSecondTimer("10s", 0, 1800),
  "hwmp-rann-lifetime": wholeSecondTimer("22s", 0, 3600),
};

/** Compare stored HWMP+ settings in native units, including hundredths of a second for RANN delay. */
async function verifyMesh(
  ctx: ToolContext,
  menu: "/interface/mesh" | "/interface/mesh/port",
  id: string,
  changes: NonNullable<z.infer<typeof properties>>,
) {
  const path = menu === "/interface/mesh" ? "/interface mesh" : "/interface mesh port";
  const find = new Cmd(`${path} find where`).set(".id", id).raw("and !dynamic");
  const keys = Object.keys(changes).filter((key) => {
    if (key === "copy-from") return false;
    if (key === "interface" || key === "mesh") {
      find.raw("and").raw(namedReferenceCondition("/interface", key, String(changes[key]), true));
      return false;
    }
    if (key === "comment") {
      find.raw("and").raw(referenceCondition(key, String(changes[key])));
      return false;
    }
    return true;
  });
  const values = await readRowValues(ctx, path, find, keys);
  const failed = keys.filter((key, index) => {
    const saved = values?.[index];
    if (saved === undefined) return true;
    const value = String(changes[key]);
    if (key === "hwmp-rann-propagation-delay")
      return String(scaledValue(value.replace(/^\./, "0."), 100n)) !== saved;
    if (value === saved) return false;
    if (key === "admin-mac") return value.toUpperCase() !== saved.toUpperCase();
    if (key === "hello-interval" || Object.hasOwn(meshTimers, key)) {
      const ns = routerOSDurationNanos(value);
      if (key === "arp-timeout" && saved === "auto") return ns !== 0n;
      return ns === null || ns !== routerOSDurationNanos(saved);
    }
    return (
      !["mtu", "path-cost", "hwmp-default-hoplimit", "hwmp-preq-retries"].includes(key) ||
      String(scaledValue(value)) !== saved
    );
  });
  if (!values || failed.length)
    return `Error: Mesh settings unconfirmed${failed.length ? ` (${failed.join(", ")})` : ""}. Inspect the row before retrying.`;
}
const meshDelay = z
  .union([z.number(), z.string()])
  .refine((v) => {
    const ticks = scaledValue(String(v).replace(/^\./, "0."), 100n);
    return ticks !== undefined && ticks >= 10n && ticks <= 500n;
  })
  .describe("Use 0.1..5 seconds in steps of 0.01.");
const passthroughPeer = z
  .string()
  .max(255)
  .regex(/^(?!\*|\d+$|\s)(?!.*\s$)[^\p{Cc}]+$/u)
  .describe(
    "CCR2004-1G-2XS-PCIe only. Use the exact Ethernet peer name or none to detach. Disable both standalone ports first. Submit this field alone over an independent management connection.",
  );

/** Rewire only an idle pair. PCIe ports may also carry management traffic. */
async function setEthernetPassthrough(ctx: ToolContext, id: string, peer: string) {
  const path = "/interface ethernet";
  const key = "passthrough-interface";
  const args = await inspectArguments("/interface/ethernet/set", ctx, true).catch(() => undefined);
  if (!args?.has(key)) return "Error: Cannot verify PCIe passthrough support. No change sent.";
  const run = async (command: string) =>
    (await executeMikrotikCommand(command, ctx).catch(() => "")).trim();
  const get = new Cmd(`${path} get`).set("number", id).set("value-name", key);
  const current = await run(`:put [${get.build()}]`);
  if (!passthroughPeer.safeParse(current).success || looksLikeError(current))
    return "Error: Cannot identify the current PCIe mapping. No change sent.";
  if (current === peer) return "PCIe mapping already matches. No change.";
  if (current !== "none" && peer !== "none")
    return "Error: Detach the current PCIe mapping with none before assigning another port.";
  const name = peer === "none" ? current : peer;
  const other = await resolveSingleRowId(path, "name", name, undefined, ctx).catch(() => undefined);
  if (!other || other.toLowerCase() === id.toLowerCase())
    return "Error: Expected a distinct Ethernet peer. Use its complete name.";
  const idle = (row: string) =>
    new Cmd(`${path} find where`).set(".id", row).raw("and disabled=yes and !running and !slave");
  const source = idle(id).raw("and").set(key, current);
  const target = idle(other).raw("and").set("name", name);
  const guards = [
    `[:len [${source.build()}]]=1`,
    `[:len [${target.build()}]]=1`,
    '[:len [/interface find where name="none"]]=0',
  ];
  if (peer !== "none") {
    const assigned = new Cmd(`${path} find where`).set(key, peer);
    guards.push(`[:len [${assigned.build()}]]=0`);
  }
  const set = new Cmd(`${path} set`).set("numbers", id).set(key, peer);
  const write = `:if (${guards.join(" and ")}) do={ ${set.build()}; :put "accepted" }`;
  if ((await run(write)) !== "accepted" || (await run(`:put [${get.build()}]`)) !== peer)
    return "Error: PCIe mapping unconfirmed. Verify both disabled standalone ports before retrying.";
  return "PCIe mapping verified. Check both endpoints before enabling the ports.";
}

const ldpFilter = { prefix: ldpAddress, neighbor: ldpAddress };
const ldpMapping = { "dst-address": ldpAddress, label: mappingLabel };
const propertyValidators: Readonly<Record<string, Readonly<Record<string, z.ZodType>>>> = {
  [vteps]: {
    interface: z.string().trim().min(1).describe("Use the full VXLAN interface name."),
    "remote-ip": serviceHost.describe("Use a unicast IP matching the parent vteps-ip-version."),
    port: numericField(portNumber()).describe(
      "Destination UDP port, 1..65535 before 7.18. On newer releases configure the parent VXLAN port.",
    ),
  },
  "/console/settings": { "tab-width": scaledInteger(1, 8) },
  "/system/resource/irq": {
    cpu: scaledUint32
      .or(z.literal("auto"))
      .describe("Use auto or a CPU index available on the router."),
  },
  "/interface/ethernet": {
    "passthrough-interface": passthroughPeer,
    mtu: scaledInteger(0, 65536),
    l2mtu: scaledInteger(0, 65536),
    "sfp-shutdown-temperature": scaledInteger(0, 4294967295, "C"),
  },
  [upsMenu]: {
    "min-runtime": scalarText(upsRuntime),
    "offline-time": scalarText(upsOffline),
  },
  [lteSettings]: {
    "info-polling-interval": scaledInteger(1, 4294967295).describe(
      "Use 1..4294967295 seconds. Requires tr069-client and an advertised setting.",
    ),
    "link-recovery-timer": scaledInteger(120, 4294967295),
    "log-file-count": uint32Field,
    "log-dir": dataPath.describe("Use a relative modem log directory."),
    "log-filter-file": dataPath
      .refine((v) => !reservedFile.test(v))
      .describe("Use a relative modem filter file path."),
  },
  "/interface/mesh": {
    ...timeProperties(meshTimers),
    "admin-mac": z.mac().describe("Use a six-byte MAC address in colon notation."),
    "hwmp-default-hoplimit": distanceField,
    "hwmp-preq-retries": scaledInteger(0, 10),
    "hwmp-rann-propagation-delay": meshDelay,
    mtu: scaledInteger(68, 1500),
  },
  "/interface/mesh/port": {
    "path-cost": scaledUint32,
    "hello-interval": scalarText(wholeSecondTimer("10s", 1, 60)),
  },
  "/interface/xfrm": { mtu: scaledInteger(1280, 65535) },
  "/interface/l2tp-client": { "default-route-distance": distanceField },
  "/interface/pptp-client": { "default-route-distance": distanceField },
  "/interface/sstp-client": {
    "default-route-distance": distanceField,
    port: listenPort,
    "proxy-port": listenPort,
  },
  [wirelessAlign]: {
    "audio-monitor": wifiClientMac.describe("Use a six-byte MAC address."),
    "filter-mac": wifiClientMac.describe("Use a six-byte MAC address."),
    "audio-min": signedField,
    "audio-max": signedField,
    "frame-size": scaledInteger(200, 1500),
    "frames-per-second": scaledInteger(1, 100),
  },
  [wirelessChannels]: { frequency: channelMHz, width: channelMHz },
  "/interface/wireless/nstreme": { "framer-limit": scaledInteger(100, 4000) },
  "/iot/lora/radios": {
    "center-freq": scaledUint32,
    "tx-freq-max": scaledUint32,
    "tx-freq-min": scaledUint32,
  },
  "/iot/lora/traffic/options": { "pckt-limit": scaledInteger(10, 1024) },
  "/iot/lora/channels": { datarate: scaledUint32 },
  "/ip/dhcp-server/network": {
    address: dhcpSubnet,
    netmask: dhcpNetworkMask,
    gateway: dhcpAddressList,
    "dns-server": dhcpAddressList,
    "wins-server": dhcpAddressList,
    "ntp-server": dhcpAddressList,
    "caps-manager": dhcpAddressList,
    "next-server": z.ipv4().describe("IPv4 address of the boot server."),
    "cmr-server": z.ipv4().describe("IPv4 address of the CMR server."),
  },
  ...dhcpCodeFields,
  "/ip/dhcp-server/lease": {
    address: leaseAddress,
    "agent-circuit-id": dhcpAgentId,
    "agent-remote-id": dhcpAgentId,
    "mac-address": z.mac().describe("Client MAC address."),
    "lease-time": dhcpAllocationTime,
  },
  "/ipv6/dhcp-server/binding": {
    address: hostOrNetwork(6).describe("IPv6 host or aligned prefix."),
    duid: dhcpDuid.describe("Use a DUID in 0x-prefixed hexadecimal octets."),
    "life-time": dhcpAllocationTime,
    iaid: dhcpIaid.describe("Use a decimal or hexadecimal 32-bit IAID."),
  },
  "/ipv6/nd/settings": { "router-advertisement-route-distance": distanceField },
  "/mpls/ldp/local-mapping": ldpMapping,
  "/mpls/ldp/remote-mapping": ldpMapping,
  "/mpls/ldp/accept-filter": ldpFilter,
  "/mpls/ldp/advertise-filter": ldpFilter,
  "/mpls/mangle": {
    chain: z
      .string()
      .regex(/^(?:(?:forward|output)(?:, *(?:forward|output))*)?$/)
      .describe("Use forward, output or both separated by commas."),
    exp: z
      .union([z.int().min(0).max(7), z.string().regex(/^(?:[0-7](?:, *[0-7])*)?$/)])
      .describe("Match EXP values 0..7 separated by commas."),
  },
  "/mpls/traffic-eng/interface": {
    "refresh-time": tickTimer(0),
    "igp-flood-period": tickTimer(0),
    "resource-class": scaledUint32,
    "up-flood-thresholds": teThresholds,
    "down-flood-thresholds": teThresholds,
    "te-metric": scaledUint32,
    "k-factor": scaledUint32,
    "blockade-k-factor": scaledUint32,
    bandwidth: teBandwidth,
  },
  "/mpls/traffic-eng/path": {
    ...tePath,
    hops: teHops,
    "reoptimize-interval": scalarText(wholeSecondTimer("0s")),
  },
  "/mpls/traffic-eng/tunnel": {
    ...tePath,
    "to-address": peerAddress.describe("Use a tunnel destination IPv4 or IPv6 address."),
    "from-address": peerAddress.describe("Use a tunnel source IPv4 or IPv6 address."),
    "auto-bandwidth-range": teRange,
    "auto-bandwidth-avg-interval": tickTimer(1),
    "auto-bandwidth-update-interval": tickTimer(60),
    "primary-retry-interval": tickTimer(0),
    "reoptimize-interval": scalarText(wholeSecondTimer("0s")),
    bandwidth: teBandwidth,
    "bandwidth-limit": tePercent,
    "auto-bandwidth-reserve": tePercent,
  },
  "/routing/bgp/evpn": {
    vni: scalarText(evpnVni),
    rd: bgpRd,
    "import.route-targets": bgpTargets,
    "export.route-targets": bgpTargets,
  },
  "/routing/bgp/vpn": {
    "route-distinguisher": bgpRd,
    "import.route-targets": bgpTargets,
    "export.route-targets": bgpTargets,
    "export.redistribute": vpnRedistribute,
    "import.router-id": z
      .string()
      .min(1)
      .describe("Before RouterOS 7.20 only. Supply an IPv4 address or exact /routing/id name."),
    instance: z
      .string()
      .min(1)
      .describe("Exact BGP instance name. Required for creation from RouterOS 7.20."),
    vrf: z.string().min(1).describe("Exact VRF name."),
  },
  "/routing/bgp/instance": {
    multipath: scaledUint32,
    "cluster-id": z.ipv4().describe("Use an IPv4 cluster ID."),
    "router-id": z.string().min(1).describe("Use an IPv4 address or an exact /routing/id name."),
  },
  "/system/console": { channel: scaledUint32 },
  [wirelessSniffer]: {
    "channel-time": radioChannelTime,
    "memory-limit": integer(10, 4294967295).describe(
      "Memory limit in kilobytes from 10 to 4294967295.",
    ),
    "file-limit": integer(10, 4294967295).describe(
      "Use 10 to 4294967295 and clear file-name in the same request.",
    ),
    "file-name": z.literal("").describe("Only the empty string is allowed to disable file output."),
    "streaming-server": z
      .literal("0.0.0.0")
      .describe("Clear the server with 0.0.0.0 and streaming-enabled=false."),
    "streaming-max-rate": uint32Field.describe(
      "Use 0 to 4294967295 with streaming-enabled=false. Zero removes the rate limit.",
    ),
  },
  [wirelessSnooper]: { "channel-time": radioChannelTime },
  "/interface/vpls": {
    ...vplsFields,
    "mac-address": adapterMac.refine(unicastMac).describe("Use a nonzero unicast MAC address."),
    mtu: vplsMtu,
    "arp-timeout": scalarText(interfaceTimers["arp-timeout"]),
    "cisco-static-id": uint32Field,
    peer: peerAddressWithVrf.describe(
      "Use a peer IPv4 or IPv6 address, optionally followed by @VRF.",
    ),
    "vpls-id": bgpRd.describe(
      "Use a tunnel ID such as 65000:1, 65000L:1 or 192.0.2.1:1. Omit cisco-static-id.",
    ),
  },
  "/routing/bgp/vpls": {
    ...vplsFields,
    rd: bgpRd,
    "import-route-targets": bgpTargets,
    "export-route-targets": bgpTargets,
    "interface-list": serviceName.describe(
      "Use an exact interface list name. Unavailable on RouterOS 7.17.2.",
    ),
    "cisco-id": z
      .string()
      .refine((value) => {
        const [address, rd, extra] = value.split("&");
        return (
          extra === undefined && z.ipv4().safeParse(address).success && bgpRd.safeParse(rd).success
        );
      })
      .describe(
        "Cisco signaling uses IPv4&RD, e.g. 192.0.2.21&65011:42. Omit site-id when enabled.",
      ),
    "site-id": integer(0, 65535).describe(
      "Use a site ID from 0 to 65535 for RFC 4761. Omit cisco-id when enabled.",
    ),
    "local-pref": uint32Field.describe(`Use 0..4294967295.${vplsPreferenceNote}`),
  },
  "/interface/gre6": tunnelProperties,
  "/interface/ipipv6": tunnelProperties,
  "/interface/6to4": tunnelProperties,
  "/interface/eoipv6": {
    ...tunnelProperties,
    ...portTimes,
    "tunnel-id": numericField(eoipv6Id).describe(eoipv6Id.description!),
  },
  "/ipv6/dhcp-client": {
    "custom-iana-id": dhcpCustomId,
    "custom-iapd-id": dhcpCustomId,
    "default-route-distance": distanceField,
    "pool-prefix-length": numericField(dhcp6PoolLength).describe(dhcp6PoolLength.description!),
  },
  "/mpls/interface": { "mpls-mtu": numericField(mplsMtu).describe(mplsMtu.description!) },
  [wirelessWds]: { ...radioLink, "wds-address": radioPeer },
  [nstremeDual]: {
    ...radioLink,
    ...nstremeRates,
    "remote-mac": radioPeer,
    "framer-limit": scaledInteger(64, 4000),
    "rx-frequency": scaledUint32,
    "tx-frequency": scaledUint32,
  },
  "/interface/macvlan": portTimes,
  "/interface/vlan": portTimes,
  "/interface/vxlan": portTimes,
  "/interface/bridge": timeProperties(bridgeTimers),
  "/interface/bonding": timeProperties(bondTimers),
  "/ip/dns/static": {
    ttl: scalarText(dnsTtl),
    ...Object.fromEntries(
      ["srv-port", "srv-weight", "srv-priority", "mx-preference"].map((k) => [
        k,
        integer(0, 65535),
      ]),
    ),
  },
  "/ip/dns": {
    ...timeProperties(dnsTimers),
    "max-udp-packet-size": numericField(dnsPacketSize).describe("Use 64..65507 bytes."),
    "cache-size": numericField(dnsCacheSize).describe("Use 64..4294967295 KiB."),
    "max-concurrent-queries": uint32Field,
    "max-concurrent-tcp-sessions": uint32Field,
    "doh-max-concurrent-queries": numericField(dohLimit).describe("Use 1..4294967295."),
    "doh-max-server-connections": numericField(dohLimit).describe("Use 1..4294967295."),
  },
  "/routing/rule": { realm: uint32Field, "min-prefix": uint32Field },
  "/routing/ospf/instance": {
    "domain-tag": uint32Field,
    "domain-id": ospfDomainId,
    "mpls-te-address": z
      .union([z.ipv4(), z.ipv6()])
      .describe("Use a complete IPv4 or IPv6 address."),
    redistribute: ospfRedistribute,
  },
  "/port": {
    "latency-timer": numericField(serialLatency).describe("Use 0..255 on FTDI adapters."),
  },
  "/interface/bridge/host": {
    vid: bridgeVid,
    "mac-address": bridgeHostMac.describe("Use a six-byte MAC address in colon notation."),
  },
  "/interface/bridge/mdb": {
    vid: bridgeVid,
    group: z
      .union([bridgeHostMac, z.ipv4(), z.ipv6()])
      .refine((value) => {
        if (bridgeHostMac.safeParse(value).success)
          return (Number.parseInt(value.slice(0, 2), 16) & 1) === 1;
        if (!ipaddr.isValid(value)) return false;
        const ip = ipaddr.parse(value);
        return (
          ip.range() === "multicast" && !value.startsWith("224.0.0.") && ip.toString() !== "ff02::1"
        );
      })
      .describe("Use a multicast IP or MAC group other than 224.0.0.0/24 or ff02::1."),
  },
  "/interface/bridge/port": {
    pvid: bridgeVid,
    horizon: bridgeAttachment["bridge-horizon"],
    "path-cost": portCost,
    "internal-path-cost": portCost,
  },
  "/interface/bridge/port/mst-override": {
    identifier: integer(1, 31).describe("Use a spanning tree instance identifier from 1 to 31."),
    "internal-path-cost": bridgeAttachment["bridge-cost"],
  },
  [systemDashboard]: {
    "uplink-interfaces": z
      .string()
      .refine(
        (value) =>
          !value ||
          value.split(",").every((item) => item.trim().length > 0 && !item.includes("\0")),
      )
      .describe(
        "Use comma-separated exact interface or interface list names or stable IDs. An empty string selects an empty list. Use unset to restore the default.",
      ),
  },
  "/interface/wifi/dashboard/settings": {
    "wifi-log-bytes": integer(10000, 4294967295).describe("Use 10000..4294967295 bytes."),
    "wifi-log-time": scalarText(wholeSecondTimer("1h", 3600)),
  },
  [chipHost]: { "vlan-id": hostVlan, "mac-address": z.mac().describe("Use a MAC address.") },
  [chipRule]: switchMatches,
  "/interface/wireless": {
    "allow-sharedkey": legacyRadioReset.shape["allow-sharedkey"].describe(
      "Only false is supported. Disable unauthenticated WEP shared-key associations.",
    ),
  },
  "/ip/ssh": {
    "known-hosts-trusted-subnets": z
      .literal("")
      .describe("Use an explicit empty string to clear host verification exceptions."),
  },
  "/system/gps": { channel: uint32Field, "init-channel": uint32Field, port: serviceName },
  "/tr069-client": {
    "acs-url": directoryUrl
      .refine(
        (s) =>
          /^https:\/\/[^/?#]/i.test(s) &&
          !s.includes("\\") &&
          URL.canParse(s) &&
          new URL(s).port !== "0",
      )
      .describe("Use a trusted HTTPS ACS URL without credentials, query or fragment."),
    "connection-request-port": listenPort,
    "periodic-inform-interval": scalarText(wholeSecondTimer("1s", 1)),
    "client-certificate": serviceName,
    vrf: serviceName,
    username: serviceName,
    "connection-request-username": serviceName,
    "provisioning-code": z
      .string()
      .describe("Provisioning code sent to the ACS. Use an empty string to clear it."),
  },
  ...Object.fromEntries(
    Object.keys(dudeResetFields).map((menu) => [
      menu,
      {
        name: serviceName,
        comment: z
          .string()
          .describe(
            "RouterOS 7.25.3 and 7.26rc4 ignore comments on local Dude objects. Omit comment on those versions.",
          ),
      },
    ]),
  ),
  "/dude/agent": {
    name: serviceName.describe(
      "Use a nonempty agent name. RouterOS 7.25.3 and 7.26rc4 do not implement agent creation.",
    ),
  },
  [socksUser]: { "rate-limit": scalarText(socksRate) },
  [socksAccess]: {
    "src-address": socksSource,
    "dst-address": z
      .union([socksSource, z.string().regex(/^!?(?![\d.]+$)(?:\*\.)?[\w.-]+$/)])
      .describe(
        "Use an IP address, IPv4 range, subnet or destination domain, optionally inverted with !.",
      ),
    "src-port": matchPort,
    "dst-port": matchPort,
  },
  [reverseProxy]: {
    sni: z.string().trim().min(1).describe("Supply a nonempty TLS server name."),
    "ip-address": serviceAddress
      .refine((v) => numeric(v) !== 0n)
      .describe("Use a nonzero backend IPv4 or IPv6 address."),
    port: listenPort,
  },
  [media]: {
    path: mediaPath,
    "allowed-hostname": z.string().describe("Exact DHCP hostname or an empty string to clear."),
    "allowed-ip": z.ipv4().describe("One client IPv4 address. Use 0.0.0.0 to clear."),
  },
  [tftp]: { "ip-addresses": tftpClients },
  [hotspot]: {
    "addresses-per-mac": z
      .union([z.literal("unlimited"), cliInteger(0, 2147483647)])
      .describe("Use 1..2147483647 addresses or unlimited (0)."),
    "idle-timeout": hotspotTimeout,
    "login-timeout": hotspotTimeout,
    "keepalive-timeout": hotspotTimeout,
  },
  [binding]: {
    "mac-address": hotspotMac,
    address: z
      .string()
      .refine((v) => !!addressInterval(v, 4))
      .describe("Use an IPv4 address, subnet or range."),
    "to-address": z.ipv4().describe("Use an IPv4 address."),
  },
  [garden]: {
    "src-address": hotspotRange,
    method: proxyFilters.method,
    "dst-port": proxyFilters["dst-port"],
  },
  [gardenIp]: {
    "src-address": hotspotRange,
    "dst-address": hotspotRange,
    "dst-port": matchPort.describe(
      "Use a single port or range in 0..65535, optionally inverted with !. Requires a port-bearing protocol.",
    ),
  },
  [hotspotUser]: {
    "mac-address": hotspotMac,
    address: z.ipv4().describe("Use an IPv4 address."),
    "limit-uptime": hotspotPeriod,
    "limit-bytes-in": byteQuota,
    "limit-bytes-out": byteQuota,
    "limit-bytes-total": byteQuota,
  },
  [kidControl]: {
    name: kidName,
    "rate-limit": kidRate,
    ...Object.fromEntries(
      ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].flatMap((day) => [
        [day, kidWindow],
        [`tur-${day}`, kidWindow],
      ]),
    ),
  },
  [kidDevice]: {
    name: kidName,
    user: kidName,
    "mac-address": z.mac().refine(unicastMac).describe("Use a nonzero unicast MAC address."),
  },
  ...Object.fromEntries(proxyRules.map((menu) => [menu, proxyFilters])),
  "/container/config": {
    "memory-high": memoryLimit,
    "memory-max": memoryLimit,
    "swap-max": scalarText(
      z
        .string()
        .refine((v) => containerBytes(v, true) !== undefined)
        .describe("Use unlimited or a nonnegative binary size in whole bytes."),
    ),
    "registry-url": z
      .string()
      .refine((v) => !v || (!v.includes(",") && validAppStores(v)))
      .describe(
        "Use a trusted HTTPS registry URL without embedded credentials, query or fragment.",
      ),
  },
  "/ip/dhcp-server/config": {
    "interim-update": scalarText(wholeSecondTimer("0s")),
    "store-leases-disk": scalarText(
      z
        .union([z.literal("immediately"), wholeSecondTimer("never")])
        .describe("Use immediately, never or an interval in whole seconds."),
    ),
  },
  "/tool/romon": {
    id: z
      .union([z.literal("00:00:00:00:00:00"), hotspotMac])
      .describe("Use a unicast MAC address or all zeros for automatic selection."),
  },
  [romonPort]: {
    cost: numericField(z.uint32()).describe("Use an integer from 0 to 4294967295."),
    interface: serviceName,
  },
  "/tool/sms": {
    port: serviceName,
    channel: numericField(z.uint32()).describe("Use an integer from 0 to 4294967295."),
    "allowed-number": z
      .string()
      .regex(/^\+?\d+(?:,\+?\d+)*$/)
      .describe("Use one or more complete phone numbers separated by commas."),
  },
  "/tool/e-mail": {
    server: z
      .union([
        serviceHost,
        z.hostname().refine((v) => !/^\d+(?:\.\d+)*$/.test(v) && !ipaddr.isValid(v)),
      ])
      .describe("Use a unicast IP address or SMTP hostname."),
    port: listenPort,
    from: serviceName,
    vrf: serviceName,
    user: z
      .string()
      .refine((v) => !v || !!v.trim())
      .describe("Use a username or an empty string for anonymous SMTP."),
  },
  "/system/package/local-update/mirror": {
    "primary-server": serviceAddress,
    "secondary-server": serviceAddress,
    "check-interval": scalarText(
      wholeSecondTimer("1d")
        .refine((v) => (exactRouterOSDurationSeconds(v) ?? 0) >= 300)
        .describe("Use 300..4294967295 whole seconds, e.g. 1d."),
    ),
  },
  [databaseMenu]: { "db-path": managerDirectory },
  "/user-manager": {
    "accounting-port": listenPort,
    "authentication-port": listenPort,
    "require-message-auth": z
      .enum(["no", "yes-access-request"])
      .describe("Use no or yes-access-request."),
  },
  "/app/settings": { "router-ip": z.ipv4().describe("Use a complete IPv4 address.") },
  "/dude": { "data-directory": serviceName },
  "/cmr": {
    "upgrade-check-interval": scalarText(wholeSecondTimer("10h", 60)),
    "packages-cache-limit": numericField(z.uint32()).describe(
      "Use an integer from 0 to 4294967295.",
    ),
  },
  "/cmr/client": {
    "peer-id": z
      .string()
      .regex(/^(?:[0-9a-fA-F]{2})*$/)
      .describe("Use complete hexadecimal bytes or an empty string."),
  },
  "/certificate/settings": {
    "builtin-trust-store": z
      .string()
      .refine((v) => !!trustScope(v))
      .describe("Use default, all, untrusted or comma-separated unique trust services."),
  },
  "/ip/cloud": {
    "ddns-enabled": z
      .enum(["yes", "auto"])
      .describe("Use yes to register a name or auto to follow Back To Home."),
    "ddns-update-interval": cloudInterval,
    "back-to-home-vpn": z
      .enum(["enabled", "revoked-and-disabled"])
      .describe("On supported devices only. Reset requires an inactive VPN."),
    "vpn-prefer-relay-code": z
      .string()
      .describe("Relay region code or empty for automatic selection."),
  },
  "/snmp": {
    "src-address": serviceAddress,
    vrf: serviceName,
    "trap-target": z
      .string()
      .refine((v) => !v || v.split(",").every((ip) => serviceAddress.safeParse(ip).success))
      .describe(
        "Comma-separated IPv4 or IPv6 addresses in collector order. Empty clears the targets.",
      ),
    "trap-generators": snmpList
      .refine(
        (v) =>
          !v ||
          v.split(",").every((g) => ["interfaces", "start-trap", "temp-exception"].includes(g)),
      )
      .describe(
        "Comma-separated interfaces, start-trap or temp-exception without repeats. Empty clears the generators.",
      ),
    "trap-interfaces": snmpList.describe(
      "Exact interface names separated by commas, all, or empty to clear. Omit duplicates.",
    ),
  },
  [logActionMenu]: {
    name: logActionName,
    "disk-file-name": z.string().min(1).describe("Use a unique file name."),
    "email-to": z.string().describe("Recipient for email actions."),
    "email-cc": z.string().describe("Comma-separated CC recipients or empty to clear."),
    "cef-event-delimiter": z.string().describe("CEF terminator. Use an empty string for none."),
    remote: z.string().min(1).describe("Server address or hostname."),
    "src-address": serviceAddress,
    vrf: serviceName,
  },
  [flowMenu]: {
    "src-address": flowAddress,
    "dst-address": flowAddress,
    port: listenPort,
    "v9-template-refresh": serviceCount,
    "v9-template-timeout": scalarText(flowTimeout),
  },
  "/system/watchdog": {
    "ping-timeout": scalarText(watchdogTimeout),
    "ping-start-after-boot": scalarText(watchdogDelay),
    "watch-address": watchdogAddress,
    "send-email-to": z.string().describe("Trusted recipient or empty to clear."),
    "send-email-from": z.string().describe("Sender override or empty to clear."),
    "send-smtp-server": z.string().describe("Server override or empty to clear."),
  },
  "/tool/mac-server": accessList,
  "/tool/mac-server/mac-winbox": accessList,
  "/ip/traffic-flow": {
    interfaces: serviceName,
    "cache-entries": flowCache,
    "active-flow-timeout": scalarText(flowTimeout),
    "inactive-flow-timeout": scalarText(flowTimeout),
    "sampling-interval": numericField(z.uint32()).describe("Use 0..4294967295 packets."),
    "sampling-space": numericField(z.uint32()).describe("Use 0..4294967295 packets."),
  },
  "/tool/bandwidth-server": {
    "allocate-udp-ports-from": numericField(bandwidthPort).describe(
      "Use a starting UDP port from 1000 to 64000.",
    ),
    "max-sessions": numericField(bandwidthSessions).describe("Use a session limit from 1 to 1000."),
    "allowed-addresses4": allowedPrefixes(4),
    "allowed-addresses6": allowedPrefixes(6),
  },
  "/ip/smb": {
    enabled: z.enum(["yes", "no", "auto"]).describe("Set yes, no or auto."),
    domain: serviceName,
    comment: z.string().min(1).describe("Supply a nonempty comment."),
    interfaces: serviceName,
  },
  "/radius/incoming": { vrf: serviceName, port: listenPort },
  "/ip/socks": {
    port: listenPort,
    vrf: serviceName,
    "max-connections": integer(1, 500).describe("Use 1..500 connections."),
    "connection-idle-timeout": scalarText(
      wholeSecondTimer("2m")
        .refine((v) => routerOSDurationNanos(v)! <= 42949672000000000n)
        .describe("Use whole seconds from 0 to 42949672. Larger values wrap on CHR."),
    ),
  },
  "/ip/proxy": {
    "src-address": serviceAddress,
    "parent-proxy": serviceAddress,
    "parent-proxy-port": integer(0, 65535).describe("Use 0..65535."),
    "cache-hit-dscp": integer(0, 63).describe("Use 0..63."),
    "cache-path": serviceName,
    "max-client-connections": serviceCount,
    "max-server-connections": serviceCount,
    "max-cache-size": cacheSize,
    "max-cache-object-size": kibibytes(1).describe("Use 1..4294967295 whole KiB."),
    "max-fresh-time": scalarText(wholeSecondTimer("3d")),
    port: scalarText(
      z
        .string()
        .refine((v) => v.split(",").every((p) => listenPort.safeParse(p).success))
        .describe("Use comma-separated ports from 1 to 65535."),
    ),
  },
  "/user/aaa": {
    ...aaaFields,
    "default-group": serviceName,
    "exclude-groups": z
      .string()
      .describe("Comma-separated exact group names. Empty clears exclusions."),
  },
  "/ppp/aaa": aaaFields,
  [firewallHelper]: {
    ports: helperPorts(0),
    "sip-timeout": scalarText(wholeSecondTimer("0s")).describe(
      "SIP helper only. Use whole seconds (0..4294967295).",
    ),
  },
  [hotspotHelper]: { ports: helperPorts(1) },
  "/ip/nat-pmp/interfaces": mappingFields,
  "/ip/upnp/interfaces": mappingFields,
  [layer7]: {
    name: z.string().trim().min(1).describe("Supply a nonempty Layer7 pattern name."),
    regexp: z
      .string()
      .describe("Use RouterOS regular expression text. An empty string clears the expression."),
  },
  "/ip/dhcp-server": {
    "client-mac-limit": numericField(dhcpClientMacLimit).describe(dhcpClientMacLimit.description!),
    "lease-time": scalarText(dhcpLeaseTime),
    "delay-threshold": scalarText(dhcpDelay),
    "bootp-lease-time": scalarText(dhcpBootpTime),
  },
  "/ipv6/dhcp-server": {
    "lease-time": scalarText(dhcp6LeaseTime),
    preference: scaledInteger(0, 255),
    "route-distance": distanceField,
  },
  "/ip/dhcp-server/alert": { "alert-timeout": scalarText(dhcpDelay) },
  [ipsecSettings]: {
    "ddos-cookie-threshold": scalarText(
      z
        .string()
        .regex(/^\d+$/)
        .refine((v) => Number(v) <= 4294967295)
        .describe("Use an integer from 0 to 4294967295."),
    ),
    "interim-update": scalarText(wholeSecondTimer("0s")),
  },
  [ipsecMode]: {
    name: ipsecName,
    address: z.ipv4().describe("Use an IPv4 address, or 0.0.0.0 to clear it."),
    address6: z.cidrv6().describe("Use an IPv6 prefix, or ::/0 to clear it."),
    "address-prefix-length": scalarText(
      z
        .string()
        .regex(/^(?:[1-9]|[12]\d|3[0-2])$/)
        .describe("Use an IPv4 prefix length from 1 to 32."),
    ),
  },
  [ipsecGroup]: { name: ipsecName },
  [openflow]: {
    name: z.string().trim().min(1).describe("Use a nonempty OpenFlow switch name."),
    "datapath-id": z
      .string()
      .refine((value) => {
        const [num, mac, ...rest] = value.split("/");
        return (
          !rest.length && !!mac && datapathNumber.safeParse(num).success && datapathMac.test(mac)
        );
      })
      .describe("Use number/MAC with number 0..65535, e.g. 3/02:00:00:00:00:01."),
    "passive-port": controllerPort
      .or(z.literal("disabled"))
      .describe("Use disabled or a TCP port from 1 to 65535."),
    controllers: z
      .string()
      .refine(
        (value) =>
          !value ||
          value.split(",").every((item) => {
            const [protocol, address, port, ...rest] = item.split("/");
            return (
              !rest.length &&
              (protocol === "tls" || protocol === "tcp") &&
              controllerAddress.safeParse(address).success &&
              controllerPort.safeParse(port).success
            );
          }),
      )
      .describe(
        "Comma-separated tls/IP/port or tcp/IP/port entries, e.g. tls/2001:db8::1/6653. Use unbracketed IPv6 and ports 1..65535. An empty string clears the list.",
      ),
  },
  [openflowPort]: {
    "port-id": scaledInteger(1, 4294967040).describe(
      "Use an OpenFlow port ID from 1 to 4294967040.",
    ),
  },
  "/cmr/device": {
    ids: z
      .string()
      .regex(/^[0-9a-f]{64}(?:\/[0-9a-f]{64})?$/i)
      .describe(
        "Supply a 64-digit hexadecimal remote ID, optionally followed by / and the 64-digit local ID.",
      ),
  },
  "/cmr/layout": { scale: integer(10, 1000).describe("Use 10..1000 percent.") },
  "/cmr/layout/node": { x: signedField, y: signedField },
  "/cmr/wifi/radio": wifiRadioFields,
  "/interface/wifi/network/radio": wifiRadioFields,
  "/interface/wifi": {
    ...wifiOverrides,
    "configuration.distance": wifiDistance,
    "configuration.chains": chainList,
    "configuration.tx-chains": chainList,
  },
  "/interface/wifi/channel": wifiChannelTimers,
  "/interface/wifi/datapath": wifiDatapath,
  "/interface/wifi/interworking": wifiInterworking,
  "/interface/wifi/steering": wifiSteering,
  "/interface/wifi/security": saeFields,
  [legacyInterworking]: wanRates,
  "/cmr/wifi": wifiTiming,
  "/interface/wifi/network": wifiProfile,
  "/interface/wifi/configuration": {
    ...wifiProfile,
    ...wifiDriverFields,
    distance: wifiDistance,
    chains: chainList,
    "tx-chains": chainList,
  },
  "/interface/wifi/aaa": {
    "mac-caching": scalarText(wifiMacCaching),
    "interim-update": scalarText(wifiInterimUpdate),
  },
  "/interface/wireless/cap": {
    "caps-man-addresses": z
      .string()
      .refine(
        (v) =>
          !v ||
          v.split(",").every((a) => z.ipv4().safeParse(a).success || z.ipv6().safeParse(a).success),
      )
      .describe("Use comma-separated IPv4 or IPv6 addresses without zones, or an empty list."),
  },
  "/interface/wifi/access-list": {
    ...accessSignal,
    time: wifiAccessTime,
    "mac-address": wifiClientMac,
    "mac-address-mask": wifiClientMac,
    days: wifiDays,
  },
  "/caps-man/access-list": {
    ...accessSignal,
    time: wifiAccessTime,
    "ap-tx-limit": scaledUint32,
    "client-tx-limit": scaledUint32,
  },
  "/caps-man/aaa": {
    "mac-caching": scalarText(wholeSecondTimer("disabled", 1)),
    "interim-update": scalarText(wifiInterimUpdate),
  },
  "/caps-man/channel": capsChannelFields,
  "/caps-man/datapath": capsDataFields,
  "/caps-man/rates": capsRateFields,
  "/caps-man/provisioning": { "hw-supported-modes": capsModes },
  "/caps-man/configuration": { ...capsOverrides, ...capsHardware, ssid: wifiTiming.ssid },
  "/caps-man/interface": capsInterfaceFields,
  "/caps-man/actual-interface-configuration": capsInterfaceFields,
  "/interface/wireless/access-list": {
    ...accessSignal,
    time: wifiAccessTime,
    "mac-address": wifiClientMac,
    "ap-tx-limit": numericField(wirelessRate).describe(wirelessRate.description!),
    "client-tx-limit": numericField(wirelessRate).describe(wirelessRate.description!),
  },
  "/interface/wireless/connect-list": accessSignal,
  [legacySecurity]: {
    "group-key-update": scalarText(wirelessGroupUpdate),
    "interim-update": scalarText(wholeSecondTimer("0s")),
    "radius-mac-caching": scalarText(wifiMacCaching),
  },
  "/interface/wifi/provisioning": {
    "supported-bands": provisioningBands.or(z.literal("")).describe(provisioningBands.description!),
    "supported-hw-caps": provisioningCapabilities
      .or(z.literal(""))
      .describe(provisioningCapabilities.description!),
    "address-ranges": z
      .string()
      .refine(
        (value) =>
          !value ||
          value
            .split(",")
            .every(
              (range) =>
                range.includes("-") && (addressInterval(range, 4) || addressInterval(range, 6)),
            ),
      )
      .describe(
        "Use comma-separated IPv4 or IPv6 start-end pairs in ascending order, e.g. 192.0.2.1-192.0.2.15. Repeat the address for one host. Use an empty string to clear.",
      ),
  },
  "/routing/filter/num-list": {
    range: z
      .union([filterRange, z.number().int().nonnegative()])
      .describe(filterRange.description!),
  },
  [selectRule]: {
    "do-take": integer(-2147483648, 2147483647).describe(
      "Use one do-* action. Supply an integer from -2147483648 to 2147483647.",
    ),
    "do-select-num": routeExpression(routeNumbers, false),
    "do-select-prfx": routeExpression(routePrefixes, false),
    "do-group-num": routeExpression(routeNumbers, true),
    "do-group-prfx": routeExpression(routePrefixes, true),
  },
  "/zerotier": {
    port: numericField(zerotierPort).describe(zerotierPort.description!),
    "backup-priorities": zerotierPriorities,
    "route-distance": numericField(routeDistance()).describe("Route distance, 1..255."),
  },
  [socksify]: {
    name: z.string().trim().min(1).describe("Unique SOCKSify service name."),
    port: numericField(portNumber()).describe("Unique local TCP port, 1..65535. Default 952."),
    "socks5-port": numericField(portNumber()).describe(
      "Upstream TCP port, 1..65535. Default 1080.",
    ),
    "socks5-server": z
      .ipv4()
      .describe("Upstream IPv4 address. The default 0.0.0.0 is unconfigured."),
    "connection-timeout": integer(0, 3000).describe("0..3000 seconds. Zero disables the timeout."),
    "socks5-user": z
      .string()
      .refine((v) => !v.includes("\0") && new TextEncoder().encode(v).length <= 255)
      .describe(
        "Upstream username, at most 255 bytes without NUL. RouterOS detail output may expose it.",
      ),
  },
  [keymat]: {
    "key-size": numericField(z.uint32().positive()).describe(
      "Positive bit count. Use a multiple of 8 for HKDF.",
    ),
    "qkd-cache-size": numericField(z.uint32()).describe(
      "Nonnegative number of unused keys to cache.",
    ),
  },
  [macsec]: macsecFields,
  [macsecProfile]: {
    ciphers: macsecCiphers,
    "server-priority": integer(0, 255).describe("0..255. Lower priority values take precedence."),
  },
  "/user-manager/profile": profileFields,
  "/user-manager/user/group": groupMethods,
  "/user-manager/limitation": limitationFields,
  "/user-manager/profile-limitation": {
    "from-time": managerTime,
    "till-time": managerTime,
    weekdays: managerDays,
  },
  "/user-manager/router": { "coa-port": integer(1, 65535).describe("Use port 1..65535.") },
  "/user-manager/attribute": {
    "type-id": integer(1, 255).describe("Use a RADIUS type ID from 1 to 255."),
    "vendor-id": z
      .enum(["standard", "Cisco", "Microsoft", "Mikrotik"])
      .or(integer(0, 2147483647))
      .describe("Use standard, Cisco, Microsoft, Mikrotik or a vendor ID through 2147483647."),
    "packet-types": packetTypes,
  },
  [userProfile]: {
    "session-timeout": hotspotPeriod,
    "idle-timeout": hotspotTimeout,
    "keepalive-timeout": hotspotTimeout,
    "status-autorefresh": hotspotTimeout,
    "mac-cookie-timeout": hotspotPeriod,
    "advertise-timeout": scalarText(
      z
        .union([z.literal("never"), wholeSecondTimer("immediately")])
        .describe("Use immediately, never or a whole-second interval."),
    ),
    "advertise-interval": scalarText(
      z
        .string()
        .refine((v) => v.split(",").every((item) => hotspotPeriod.safeParse(item).success))
        .describe("Use comma-separated whole-second intervals."),
    ),
    "shared-users": z
      .union([z.literal("unlimited"), integer(0, 2147483647)])
      .describe("Use 1..2147483647 concurrent devices, or unlimited (0)."),
  },
  "/user-manager/user": userFields,
  "/routing/ospf/area": {
    "default-cost": uint32Field,
    "area-id": z.ipv4().describe("Use a complete IPv4 area ID."),
    name: z.string().trim().min(1).describe("Use a nonempty OSPF area name."),
  },
  "/routing/ospf/area/range": { cost: uint32Field, prefix: ospfNetwork },
  "/mpls/ldp": {
    "hop-limit": byteField,
    "path-vector-limit": byteField,
    "lsr-id": z.ipv4().describe("Use an IPv4 LSR ID."),
    afi: z
      .enum(["ip", "ipv6", "ip,ipv6", "ipv6,ip"])
      .describe("Use ip, ipv6 or both, separated by a comma."),
  },
  "/routing/rip/instance": { ...ripTimerFields, redistribute: ripRedistribute },
  "/routing/rip/static-neighbor": { address: scopedPeerAddress },
  "/routing/rip/interface-template": {
    cost: uint32Field,
    interfaces: routingInterfaces,
    "source-addresses": ripSources,
  },
  "/routing/rip/keys": { "valid-from": routerDateTime, "valid-till": routerDateTime },
  "/routing/bfd/configuration": {
    ...timeProperties({ "min-rx": bfdInterval, "min-tx": bfdInterval }),
    addresses: bfdAddresses,
  },
  "/routing/pimsm/instance": {
    name: serviceName,
    vrf: serviceName,
    "rp-hash-mask-length": integer(0, 128).describe("Use 0..32 bits for IPv4 or 0..128 for IPv6."),
    "ssm-range": pimGroup,
    "switch-to-spt-interval": scalarText(pimSptInterval),
    "switch-to-spt-bytes": uint32Field,
  },
  "/routing/pimsm/interface-template": {
    ...timeProperties(pimTimers),
    instance: serviceName,
    priority: uint32Field,
    "source-addresses": pimSources,
  },
  "/routing/pimsm/igmp-interface-template": { ...igmpSettings, instance: serviceName },
  "/routing/pimsm/static-rp": { instance: serviceName, address: serviceAddress, group: pimGroup },
  "/routing/pimsm/bsr/candidate": {
    ...pimCandidate,
    "hash-mask-length": integer(0, 127).describe("Use 0..31 bits for IPv4 or 0..127 for IPv6."),
    scope4: pimGroup
      .refine((v) => !v.includes(":"))
      .describe("IPv4 multicast scope. Check for an inactive candidate after setting it."),
    scope6: uint32Field,
  },
  "/routing/pimsm/bsr/rp-candidate": {
    ...pimCandidate,
    group: pimGroup,
    holdtime: integer(150, 65535).describe(
      "Use 150..65535 seconds. RouterOS 7.17.2 can store 0..4294967295.",
    ),
  },
  "/routing/igmp-proxy": igmpSettings,
  "/routing/igmp-proxy/interface": {
    ...igmpSettings,
    "alternative-subnets": igmpSubnets,
    threshold: byteField,
  },
  "/mpls/ldp/interface": {
    ...timeProperties(ldpTimers),
    afi: LdpFamilies.describe("Use ip, ipv6 or both."),
    "transport-addresses": ldpTransports,
  },
  "/mpls/settings": { "dynamic-label-range": dynamicLabelRange },
  "/routing/rpki": { ...rpkiIntervals, address: serviceAddress, group: serviceName },
  "/routing/ospf/interface": ospfLinkFields,
  "/routing/ospf/interface-template": {
    ...ospfLinkFields,
    interfaces: routingInterfaces,
    networks: ospfNetworks,
  },
  "/routing/ospf/static-neighbor": {
    "instance-id": byteField,
    address: scopedPeerAddress.describe(
      "Use a complete IP address, with %interface required on 7.17.2.",
    ),
    "poll-interval": z
      .preprocess((v) => (typeof v === "number" ? String(v) : v), pollSeconds)
      .describe(pollSeconds.description!),
  },
  [isisInstance]: {
    ...isisNumbers(isisInstance, /^(?:areas-max$|l[12]\.lsp-)/),
    afi: isisFamilies,
    "l1.redistribute": isisRedistribute,
    "l2.redistribute": isisRedistribute,
  },
  [isisTemplate]: {
    ...isisNumbers(isisTemplate, /^(?:ptp|bcast)\./),
    interfaces: routingInterfaces,
  },
  [serverProfile]: {
    "login-by": z
      .string()
      .regex(
        /^(?:mac|cookie|http-chap|https|http-pap|trial|mac-cookie)(?:,(?:mac|cookie|http-chap|https|http-pap|trial|mac-cookie))*$/,
      )
      .describe(
        "Comma-separated login methods: mac, cookie, http-chap, https, http-pap, trial, mac-cookie.",
      ),
    "trial-uptime-limit": hotspotPeriod,
    "trial-uptime-reset": hotspotPeriod,
    "http-cookie-lifetime": hotspotPeriod,
    "radius-interim-update": scalarText(wholeSecondTimer("received")),
    "nas-port-type": z
      .union([z.enum(["ethernet", "cable", "wireless-802.11"]), cliInteger(0, 2147483647)])
      .describe(
        "Use ethernet, cable, wireless-802.11 or an integer from 0 to 2147483647. RouterOS hides this field while use-radius is off.",
      ),
  },
  "/ip/tftp/settings": {
    "max-block-size": cliInteger(512, 65536).describe("Use an integer from 512 to 65536 bytes."),
  },
};
const label = z.string().trim().min(1).max(128);
const ripKeyId = z.int().min(0).max(254);
const percent = integer(0, 100);
const domainId = z.union([integer(0, 65535), z.string().regex(/^0[xX][0-9a-fA-F]{1,4}$/)]);
const wifiNetwork = {
  "dtim-period": integer(1, 255),
  "max-clients": integer(1, 1000),
  "security.ft-mobility-domain": domainId,
};
const wifiRadio = z
  .object({
    "configuration.antenna-gain": integer(0, 30),
    "configuration.tx-power": integer(0, 40),
  })
  .partial();
const milliseconds = (min: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && /^\d+(?:ms)?$/.test(v) ? Number.parseInt(v, 10) : v),
    z.int().min(min).max(10240),
  );
const tunnelFields = z.object({ dscp: TunnelDscp.optional() });
const tunnelReset = tunnelFields.extend({
  name: interfaceName(),
  disabled: z.literal(true),
  "local-address": serviceHost,
  "remote-address": serviceHost,
  "dont-fragment": DontFragment.optional(),
  mtu: tunnelProperties.mtu.optional(),
  keepalive: tunnelKeepalive.optional(),
});
const eoipReset = z
  .object(interfaceTimers)
  .partial()
  .extend({
    "tunnel-id": integer(0, 65535),
    "mac-address": z.mac().refine(unicastMac),
    arp: Arp.optional(),
    "loop-protect": bridgePortFields["loop-protect"].optional(),
  });
const routeFields = z
  .object({
    distance: numericField(routeDistance()),
    scope: integer(0, 255),
    "target-scope": integer(0, 255),
  })
  .partial();
/** RouterOS represents a zero refresh interval as never. */
function graphSetting(key: string, value: unknown) {
  return key === "page-refresh" && value !== "never"
    ? String(Number(value) || "never")
    : String(value);
}

const graphFields = z.object({ "allow-address": graphAddress }).partial();
const vlanFields = z
  .object({ "vlan-ids": z.union([vlanRanges, z.int().min(1).max(4094)]) })
  .partial();
const serviceLabel = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/);
const netinstallRange = z
  .string()
  .max(31)
  .refine((value) => {
    const range = addressInterval(value, 4);
    return (
      range !== null &&
      (!value.includes("/") ||
        (z.cidrv4().safeParse(value).success && numeric(value.split("/")[0]) === range.low))
    );
  }, "Use a single IPv4 address, an ordered start-end range or a network CIDR.")
  .describe("Address or IPv4 range for the selected MAC. Use the network address for CIDR.");

const netinstallVersion = z.string().regex(/^7\.\d{1,3}(?:\.\d{1,3})?(?:(?:beta|rc)\d{1,3})?$/);
const netinstallScript = dataPath.regex(/\.rsc$/i).refine((name) => !reservedFile.test(name));
const netinstallPackages = z
  .array(dataPath.regex(/\.(?:dpk|npk)$/i))
  .min(1)
  .max(32)
  .refine((files) => new Set(files).size === files.length, "Use distinct package paths.");
const confirmSerialLogging = z
  .literal(true)
  .optional()
  .describe(
    "Approve the serial log destination on this disabled row. After activation it may contain sensitive traffic. Check storage access and retention before enabling.",
  );
const serialLogPath = dataPath.regex(/\.(?:log|txt)$/i);
const confirmFiles = z
  .literal(true)
  .optional()
  .describe(
    "Confirm review of every referenced Netinstall file and its source. Verify contents again before enabling. Only file names and presence are checked.",
  );
async function netinstallInputError(
  ctx: ToolContext,
  confirmed: boolean | undefined,
  fields: Record<string, unknown>,
) {
  const script = fields["script-file"],
    mode = fields["mode-file"],
    packages = fields["branding-and-custom-packages"];
  if ((script || mode || packages) && !confirmed)
    return "Error: Review Netinstall files and supply confirm_files=true.";
  if ((script || mode) && fields["keep-old-configuration"] !== false)
    return "Error: Netinstall scripts require keep-old-configuration=false.";
  if (script && fields["apply-default-configuration"] === true)
    return "Error: Choose either script-file or apply-default-configuration.";
  for (const name of [script, mode, ...(typeof packages === "string" ? packages.split(",") : [])]) {
    if (typeof name !== "string" || !name) continue;
    const check = new Cmd("/file print count-only where")
      .set("name", name)
      .raw("and type!=directory and type!=disk and size>0");
    if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
      return "Error: Expected existing, nonempty Netinstall files.";
  }
  // Interface-valued comparisons accept abbreviations such as eth for ether1.
  if (typeof fields.interface === "string") {
    const exact = new Cmd("/interface print count-only where").set("name", fields.interface);
    if ((await executeMikrotikCommand(exact.build(), ctx).catch(() => "")).trim() !== "1")
      return "Error: Supply the exact name of an existing Netinstall interface.";
  }
}
function netinstallIp(value: string) {
  const range = addressInterval(value, 4)!;
  return range.low === range.high ? value.split(/[-/]/)[0] : value;
}
/** Keep edit and reset consistent for installation defaults and singleton address ranges. */
function prepareNetinstallChanges(changes: NonNullable<z.infer<typeof properties>>) {
  if (
    changes["apply-default-configuration"] === true &&
    changes["keep-old-configuration"] !== false
  )
    return "Error: Applying defaults requires keep-old-configuration=false.";
  const range = changes["ip-range"];
  if (typeof range === "string" && netinstallRange.safeParse(range).success)
    changes["ip-range"] = netinstallIp(range);
}

// Netinstall omits the default state for Etherboot, FlashFig and wait on 7.25.3.
function matchSettings(check: Cmd, fields: Record<string, string | number | boolean | undefined>) {
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    check.raw("and");
    if (field === "allow-etherboot" && value === true) check.raw("allow-etherboot!=no");
    else if (field === "allow-flashfig" && value === true) check.raw("allow-flashfig!=no");
    else if (field === "wait" && value === false) check.raw("wait!=yes");
    else if (
      value === "" &&
      [
        "version",
        "ip-range",
        "extra-packages",
        "script-file",
        "mode-file",
        "branding-and-custom-packages",
      ].includes(field)
    )
      check.switch(field, false);
    // A LoRa server with certificate=none omits the certificate field on 7.25.3.
    else if (field === "certificate" && value === "none")
      check.raw("(!certificate or certificate=none)");
    else if (typeof value === "boolean") check.bool(field, value);
    else check.set(field, value);
  }
}
/** Incomplete resets can clear option names, empty sets or activate a matcher with code zero. */
function dhcpDefinitionReset(menu: string) {
  if (dhcpAllocationRules[menu]) return dhcpAllocationRules[menu];
  if (!dhcpCodeFields[menu] && !dhcpAssignment(menu, "options")) return;
  const matcher = menu === "/ip/dhcp-server/matcher";
  const required = (requiredOnCreate[menu] ?? "name code").split(" ");
  if (matcher) required.push("disabled");
  const warning = matcher
    ? "Supply the complete matcher and disabled state. Reset can enable the rule and remove its pool or option set."
    : menu.endsWith("/sets")
      ? "Supply name and options. An explicit empty list clears all members."
      : "Supply name and code. Omitted values are cleared. Check assignments before confirming.";
  return { required, warning };
}

function dhcpResetError(
  path: keyof typeof dhcpHooks,
  values: NonNullable<z.infer<typeof properties>>,
  unnamedClient: boolean,
) {
  if (
    typeof values.interface !== "string" ||
    !values.interface.trim() ||
    typeof values.disabled !== "boolean"
  )
    return "Error: Supply interface and disabled explicitly for a DHCP reset.";
  if (
    (path.endsWith("dhcp-server") || (path === "/ip dhcp-client" && !unnamedClient)) &&
    (typeof values.name !== "string" || !values.name.trim())
  )
    return "Error: Supply name. Reset otherwise clears the DHCP name.";
  if (path === "/ipv6 dhcp-client") {
    const request = values.request;
    if (
      typeof request !== "string" ||
      !["address", "prefix", "address,prefix", "prefix,address", "info"].includes(request)
    )
      return "Error: Specify request as address, prefix, both separated by a comma, or info alone.";
    if (
      request.includes("prefix") &&
      (typeof values["pool-name"] !== "string" || !values["pool-name"].trim())
    )
      return "Error: Supply pool-name when requesting a prefix.";
  }
  if (
    path === "/ip dhcp-server" &&
    values["bootp-lease-time"] !== undefined &&
    values["bootp-support"] !== "dynamic"
  )
    return "Error: Set bootp-support=dynamic to use bootp-lease-time.";
  if (
    path.endsWith("dhcp-client") &&
    values["default-route-distance"] !== undefined &&
    (path === "/ipv6 dhcp-client"
      ? values["add-default-route"] !== true
      : values["add-default-route"] === "no")
  )
    return "Error: Enable add-default-route to set default-route-distance.";
}

// CHR omits these defaults in print and get. Only accept absence for the matching value.
const dhcpDefaults: Record<string, string | number | boolean> = {
  "add-arp": false,
  "add-dns-entries": false,
  "allow-dual-stack-queue": true,
  "always-broadcast": false,
  authoritative: "yes",
  "bootp-support": "static",
  "conflict-detection": true,
  "delay-threshold": "none",
  "insert-queue-before": "first",
  "ipv6-only-preferred": false,
  "parent-queue": "none",
  relay: "0.0.0.0",
  "server-address": "0.0.0.0",
  "use-framed-as-classless": true,
  dscp: 0,
  "vlan-priority": 0,
  "use-interface-duid": false,
};
async function verifyDhcpReset(
  ctx: ToolContext,
  path: string,
  id: string,
  values: NonNullable<z.infer<typeof properties>>,
) {
  const menu = path.replaceAll(" ", "/");
  const service = dhcpPath(menu);
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if (dhcpAllocationRules[menu]) check.raw("and !dynamic");
  for (const [key, value] of Object.entries(values)) {
    if (service && key === dhcpHooks[service]) continue;
    const assignment = dhcpAssignmentCondition(menu, key, String(value), "=");
    if (assignment) {
      check.raw("and").raw(assignment);
      continue;
    }
    if (dhcpAllocationRules[menu]) {
      check.raw("and").raw(allocationCondition(menu, key, value));
      continue;
    }
    if (!service) {
      if (key === "server" || key === "address-pool" || key === "option-set")
        check.raw("and").raw(matcherCondition(key, String(value)));
      else if (key === "force" && value === false) check.raw("and !force");
      else if (key === "value" || key === "name" || key === "comment")
        check.raw(`and ([:tostr $"${key}"]=${quoted(String(value))})`);
      else matchSettings(check, { [key]: value });
      continue;
    }
    if (key === "interface") {
      check.raw("and").raw(interfaceCondition(String(value)));
      continue;
    }
    const fallback =
      key === "rapid-commit" && path === "/ipv6 dhcp-client" ? true : dhcpDefaults[key];
    if (value === "" || (key === "delay-threshold" && routerOSDurationNanos(String(value)) === 0n))
      check.raw("and").switch(key, false);
    else if (fallback !== undefined && String(fallback) === String(value)) {
      const term = new Cmd("").set(key, typeof value === "boolean" ? yesno(value) : value).build();
      check.raw("and (").raw(term).raw("or").switch(key, false).raw(")");
    } else matchSettings(check, { [key]: value });
  }
  if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
    return "Error: DHCP reset unconfirmed. Verify the saved fields before retrying.";
  return service
    ? "Reset accepted. Requested DHCP settings and event binding verified. Review omitted defaults."
    : "Reset accepted. Requested DHCP fields verified. Review omitted defaults.";
}

/** RouterOS accepts a destination port only on positive matches for these IP protocols. */
function gardenPortProtocol(value: unknown) {
  return ["tcp", "udp", "udp-lite", "dccp", "sctp", "6", "17", "136", "33", "132"].includes(
    String(value).replace(/^0+(?=\d)/, ""),
  );
}

async function ipRowError(
  ctx: ToolContext,
  menu: string,
  operation: "add" | "set" | "reset",
  changes: NonNullable<z.infer<typeof properties>>,
  row?: string,
) {
  if (menu === "/ip/packing" && changes.interface !== undefined) {
    if (typeof changes.interface !== "string")
      return "Error: Specify the complete packing interface name.";
    return interfaceNameError(ctx, changes.interface);
  }
  if (menu.startsWith("/tool/graphing/")) {
    const queue = menu === "/tool/graphing/queue";
    const field = queue ? "simple-queue" : "interface";
    const target = changes[field];
    if (target === undefined) return;
    if (typeof target !== "string" || !target.trim())
      return `Error: Supply the complete ${field} name or all.`;
    if (row && !(await isRouterOS6(ctx))) {
      const current = new Cmd(`${cli(menu)} get`).set("number", row).set("value-name", field);
      if ((await executeMikrotikCommand(`:put [${current.build()}]`, ctx)).trim() !== target)
        return `Error: Repeat the current ${field}. Create a new graph rule to change it.`;
      return;
    }
    return graphTargetError(ctx, queue ? "queue" : "interface", target);
  }
  if (menu === vteps) {
    const source = operation === "set" ? row : changes["copy-from"];
    return vtepError(ctx, changes, typeof source === "string" ? source : undefined);
  }
  // On 7.26rc4 an IPv4 override silently leaves the original IPv6 backend in place.
  const sourceRule = row ?? changes["copy-from"];
  if (
    menu === reverseProxy &&
    operation !== "reset" &&
    typeof sourceRule === "string" &&
    z.ipv4().safeParse(changes["ip-address"]).success &&
    (await routerOSVersion(ctx.device))?.raw === "7.26rc4"
  ) {
    const current = new Cmd("/ip reverse-proxy get")
      .set("number", sourceRule)
      .set("value-name", "ip-address");
    const address = (
      await executeMikrotikCommand(`:put [${current.build()}]`, ctx).catch(() => "")
    ).trim();
    if (!z.ipv4().safeParse(address).success)
      return "Error: Cannot verify an IPv4 source backend. RouterOS 7.26rc4 retains an IPv6 backend on edit or copy. No changes sent.";
  }
  if (
    menu === reverseProxy &&
    operation === "add" &&
    !changes["copy-from"] &&
    (!changes.sni || !changes["ip-address"] || !changes.port)
  )
    return "Error: Specify sni, ip-address and port for the new rule.";
  if (
    menu === reverseProxy &&
    operation === "reset" &&
    (!changes.sni ||
      !changes["ip-address"] ||
      !changes.port ||
      !changes.vrf ||
      !changes.certificate)
  )
    return "Error: Repeat the SNI, backend address, port and VRF. Specify certificate explicitly.";
  if (menu === media) {
    const problem = await mediaClientError(
      ctx,
      operation === "reset" ? undefined : (row ?? changes["copy-from"]),
      changes["allowed-ip"],
      changes["allowed-hostname"],
    );
    if (problem) return `Error: ${problem}`;
    if (
      operation === "reset" &&
      (!changes.interface ||
        !changes.path ||
        !("allowed-ip" in changes || "allowed-hostname" in changes))
    )
      return "Error: Repeat the media interface and path. Specify allowed-ip or allowed-hostname.";
  }
  if (
    operation === "reset" &&
    menu === smbShare &&
    (!changes.name ||
      !changes.directory ||
      ["valid-users", "invalid-users"].some((k) => typeof changes[k] !== "string") ||
      ["read-only", "require-encryption"].some((k) => typeof changes[k] !== "boolean"))
  )
    return "Error: Repeat share name and directory. Specify valid-users, invalid-users, read-only and require-encryption.";
  if (
    operation === "reset" &&
    menu === tftp &&
    (["req-filename", "real-filename", "ip-addresses"].some(
      (k) => typeof changes[k] !== "string",
    ) ||
      ["allow", "allow-overwrite", "allow-rollover", "read-only"].some(
        (k) => typeof changes[k] !== "boolean",
      ))
  )
    return "Error: Repeat req-filename and real-filename. Specify ip-addresses, allow, read-only, allow-overwrite and allow-rollover.";
  if (
    menu === binding &&
    operation !== "set" &&
    !changes["copy-from"] &&
    !changes.address &&
    !changes["mac-address"]
  )
    return "Error: Supply address or mac-address for a HotSpot binding.";
  if (
    menu === userProfile &&
    changes["add-mac-cookie"] === false &&
    "mac-cookie-timeout" in changes
  )
    return "Error: Setting mac-cookie-timeout enables MAC cookies. Omit the timeout to disable them.";
  if (menu === gardenIp) {
    if (changes["dst-host"] && changes["dst-address"])
      return "Error: Supply either dst-host or dst-address.";
    if (
      changes["dst-port"] !== undefined &&
      (changes.protocol !== undefined || (operation !== "set" && !changes["copy-from"])) &&
      !gardenPortProtocol(changes.protocol)
    )
      return "Error: A destination port requires tcp, udp, udp-lite, dccp or sctp.";
  }
  if (
    menu === modbusRule &&
    operation !== "set" &&
    !changes["copy-from"] &&
    (!changes["ip-range"] || !changes["allowed-function-codes"])
  )
    return "Error: Supply ip-range and allowed-function-codes.";
  if (policyRows.has(menu) && operation === "reset") {
    if (menu === hotspot && (!changes.interface || !changes.name || !changes.profile))
      return "Error: Repeat the HotSpot name, interface and profile.";
    if (menu === binding && (!changes.server || !changes.type))
      return "Error: Repeat server and specify the binding type.";
    if ((menu === garden || menu === gardenIp) && !changes.action)
      return "Error: Specify the Walled Garden action explicitly.";
    if (changes.disabled !== true)
      return "Error: Select a disabled policy row and specify disabled=true.";
    if ((proxyRules.includes(menu) || menu === socksAccess) && !changes.action)
      return "Error: Supply the action explicitly. A reset can remove all match conditions.";
    if ((menu === kidControl || menu === kidDevice) && !changes.name)
      return "Error: Repeat the current Kid Control name.";
  }
  if (menu === kidDevice) {
    if (operation !== "set" && !changes["copy-from"] && (!changes.user || !changes["mac-address"]))
      return "Error: Supply the MAC address and exact Kid Control profile in user.";
    if (changes.user !== undefined) {
      const profile = new Cmd("/ip kid-control print count-only where").set("name", changes.user);
      if ((await executeMikrotikCommand(profile.build(), ctx)).trim() !== "1")
        return "Error: Use the exact name of one existing Kid Control profile.";
    }
  }
  if (operation === "reset") {
    if (
      (menu === firewallHelper || menu === hotspotHelper) &&
      typeof changes.disabled !== "boolean"
    )
      return "Error: Specify disabled explicitly when resetting a service port.";
    if (
      mappingMenus.has(menu) &&
      (!changes.interface || !changes.type || typeof changes.disabled !== "boolean")
    )
      return "Error: Supply interface, type and disabled. Reset can otherwise leave an invalid interface.";
    if (
      menu === flowMenu &&
      (!changes["dst-address"] || !changes["src-address"] || typeof changes.disabled !== "boolean")
    )
      return "Error: Supply dst-address, src-address and disabled. Reset can retain the previous collector addresses.";
    if (menu === layer7 && (!changes.name || typeof changes.regexp !== "string"))
      return "Error: Supply name and regexp. Reset clears omitted Layer7 fields.";
  }
  const source = changes["copy-from"];
  if (
    operation === "add" &&
    mappingMenus.has(menu) &&
    !source &&
    (!changes.interface || !changes.type)
  )
    return "Error: Supply interface and type for the new assignment.";
  if (mappingMenus.has(menu) || menu === layer7) {
    const key = menu === layer7 ? "name" : "interface";
    const value = changes[key];
    if (value === undefined && source) return `Error: Supply a new ${key} for the copy.`;
    if (value !== undefined) {
      const duplicate = new Cmd(`${cli(menu)} print count-only where`).set(key, value);
      if (row) duplicate.raw(`and .id!=${quoted(row)}`);
      if ((await executeMikrotikCommand(duplicate.build(), ctx)).trim() !== "0")
        return `Error: Duplicate or inaccessible ${key}. Select an unused value.`;
    }
  }
  if (menu === firewallHelper && ("sip-direct-media" in changes || "sip-timeout" in changes)) {
    // Non-SIP rows silently ignore these fields.
    if (!row) return "Error: Missing service port ID.";
    const sip = new Cmd("/ip firewall service-port print count-only where")
      .set(".id", row)
      .raw("and name=sip");
    if ((await executeMikrotikCommand(sip.build(), ctx)).trim() !== "1")
      return "Error: Select the SIP helper for sip-direct-media or sip-timeout.";
  }

  // NAT-PMP counts disabled external assignments too. UPnP permits more than one.
  if (
    menu === "/ip/nat-pmp/interfaces" &&
    (changes.type === "external" || (source && changes.type === undefined))
  ) {
    const other = new Cmd("/ip nat-pmp interfaces print count-only where type=external");
    if (row) other.raw(`and .id!=${quoted(row)}`);
    if (source && changes.type === undefined) other.raw("and").set(".id", source);
    if ((await executeMikrotikCommand(other.build(), ctx)).trim() !== "0")
      return "Error: NAT-PMP permits only one external interface, including disabled rows. Check the existing assignment.";
  }
}

/** RouterOS stores SMB directories with one leading slash and strips a trailing slash. */
function smbDirectory(value: string | number | boolean) {
  return `/${String(value).replace(/^\/+|\/+$/g, "")}`;
}
async function verifyRowSettings(
  ctx: ToolContext,
  path: string,
  id: string,
  changes: NonNullable<z.infer<typeof properties>>,
  unset: string[] = [],
) {
  if (path === "/routing gmp" || path === "/routing igmp-proxy mfc")
    return verifyMulticast(ctx, path, id, changes, unset);
  if (path.startsWith("/routing filter ")) return verifyFilterList(ctx, path, id, changes, unset);
  if (path === flowPath) return verifyFlowTarget(ctx, id, changes);
  if (path === "/ipv6 nd" || path === "/ipv6 nd prefix" || path === "/ipv6 nd proxy")
    return verifyNdRow(ctx, path, id, ndFields(changes));
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  // CHR 7.26rc4 accepts !certificate, !verify-peer and !isolate-controllers without clearing them.
  const defaults: Record<string, string | boolean> = {
    certificate: "none",
    "verify-peer": "if-cert-present",
    "isolate-controllers": false,
  };
  for (const key of unset) {
    if (
      key === "forced-ip" ||
      path.startsWith("/ip proxy ") ||
      path === "/ip socks access" ||
      path.startsWith("/ip hotspot walled-garden")
    )
      check.raw("and").switch(key, false);
    else matchSettings(check, { [key]: defaults[key] });
  }
  const attachment = Object.hasOwn(attachmentResets, path.replaceAll(" ", "/"));
  for (const [key, value] of Object.entries(changes)) {
    if (key === "copy-from" || key === "place-before") continue;
    if (key === "allow-address" && path.startsWith("/tool graphing ")) {
      const [address, prefix] = String(value).split("/");
      const host = ipaddr.parse(address!);
      const expected = `${host.toString()}/${prefix ?? (host.kind() === "ipv4" ? 32 : 128)}`;
      check.raw(
        `and ([:tostr [${path} get number=$".id" value-name=allow-address]]=${quoted(expected)})`,
      );
      continue;
    }
    if (attachment) {
      const field =
        path === "/interface bridge mdb" && key === "interface"
          ? mdbPortField(await routerOSVersion(ctx.device))
          : key;
      const saved = `[:tostr [${path} get number=$".id" value-name=${quoted(field)} as-string]]`;
      // 7.17.2 never matches arp-timeout=2m in a print filter. Zero reads back as auto.
      if (key === "arp-timeout") {
        const auto = value === "auto" || routerOSDurationNanos(String(value)) === 0n;
        check.raw(
          auto
            ? `and (${saved}="auto")`
            : `and ([:totime ${saved}]=[:totime ${quoted(String(value))}])`,
        );
        continue;
      }
      // get as-string retains IPv6 host bits on VETH and comma separators on legacy bridge lists.
      if (
        ["address", "tagged", "untagged", "mvrp-forbidden", "vlan-ids", "comment"].includes(key) ||
        (key === "interface" && path === "/interface bridge mdb") ||
        ((key === "gateway" || key === "gateway6") && value === "")
      ) {
        check.raw(`and (${saved}=${quoted(String(value))})`);
        continue;
      }
    }
    if (path === "/interface list" && (key === "include" || key === "exclude")) {
      check.raw("and").raw(listCondition(key, String(value)));
      continue;
    }
    if (path === "/interface list member" && (key === "list" || key === "interface")) {
      check.raw("and").raw(referenceCondition(key, String(value)));
      continue;
    }
    if (path === "/disk" && key === "ramdisk-size") {
      const result = await verifyRamdiskReset(ctx, id, value);
      if (result.startsWith("Error:")) return result;
      continue;
    }
    if (path === "/interface ethernet switch rule" && key === "new-dst-ports" && value === "") {
      if (!(await switchDropVerified(ctx, id)))
        return "Error: Switch rule drop unconfirmed. Verify the destination before enabling.";
      continue;
    }
    if ((path === "/system scheduler" || path === "/tool traffic-monitor") && key === "on-event")
      continue;
    if (path === "/tool netwatch" && key.endsWith("-script")) continue;
    if (path === "/iot mqtt subscriptions" && key === "on-message") continue;
    if (path === "/interface vrrp" && key.startsWith("on-")) continue;
    if (path === "/certificate" && key === "trusted" && value === false) {
      check.raw("and !trusted");
      continue;
    }
    if (path === "/radius" && matchRadiusAddress(check, key, value)) continue;
    if (absentWireguardValue(path, key, value)) {
      check.raw("and").switch(key, false);
      continue;
    }
    if (path === "/ppp profile" && (key === "on-up" || key === "on-down")) continue;
    if (path === "/ip socks users" && key === "rate-limit") {
      const rate = socksRateText(String(value));
      if (rate === undefined) return "Error: Cannot verify SOCKS rate.";
      if (rate) check.raw("and").set(key, rate);
      else check.raw("and !rate-limit");
      continue;
    }
    if (path === "/ip smb shares" && key === "directory" && value) {
      check.raw("and").set(key, smbDirectory(value));
      continue;
    }
    if (path === "/interface l2tp-ether" && key === "unmanaged-mode") {
      check.raw("and").bool("unmanaged", Boolean(value));
      continue;
    }
    if (path === "/ip tftp" && key === "ip-addresses") {
      // RouterOS returns IPv6 first, preserving order within each family.
      const addresses = String(value).split(",");
      check
        .raw("and")
        .set(
          key,
          addresses.sort((a, b) => Number(b.includes(":")) - Number(a.includes(":"))).join(","),
        );
      continue;
    }
    if (path.startsWith("/ip hotspot")) {
      if (key === "on-login" || key === "on-logout") continue;
      if (
        (key === "type" && value === "regular") ||
        (key === "address-pool" && value === "none") ||
        (key.startsWith("limit-bytes-") && String(value) === "0") ||
        ((key === "session-timeout" || key === "limit-uptime") &&
          routerOSDurationNanos(String(value)) === 0n) ||
        (key === "dst-host" && value === "" && path === "/ip hotspot walled-garden ip")
      ) {
        check.raw("and").switch(key, false);
        continue;
      }
    }
    if (
      (key === "controllers" ||
        key === "comment" ||
        key === "ports" ||
        (key === "denied-oids" && path === "/snmp community")) &&
      value === ""
    )
      check.raw("and").switch(key, false);
    else matchSettings(check, { [key]: value });
  }
  if (path === "/system scheduler") {
    if (changes.days === undefined) check.raw("and !days");
    if (changes["start-time"] === "startup") check.raw("and !start-date");
  }
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return path.startsWith("/interface ")
      ? "Error: Interface settings unconfirmed. Verify the selected row before retrying."
      : Object.hasOwn(guardedRowLabels, path.replaceAll(" ", "/"))
        ? "Error: Settings unconfirmed. Verify the selected row before retrying."
        : path === "/system scheduler" || path === "/tool traffic-monitor"
          ? "Error: Event settings unconfirmed. Check the row before enabling."
          : path.startsWith("/iot ")
            ? "Error: IoT settings unconfirmed. Verify the selected row before retrying."
            : path === "/tool netwatch"
              ? "Error: Netwatch settings unconfirmed. Verify the probe before retrying."
              : path.startsWith("/ip ")
                ? "Error: IP settings unconfirmed. Verify the selected row before retrying."
                : "Error: OpenFlow settings unconfirmed. Read the row before retrying. RouterOS may ignore unset. Supply explicit settings instead.";
}
async function verifySocksify(
  ctx: ToolContext,
  id: string,
  changes: NonNullable<z.infer<typeof properties>>,
  creating = false,
) {
  const { "copy-from": source, comment, ...settings } = changes;
  const check = new Cmd("/ip socksify print count-only where").set(".id", id).raw("and !dynamic");
  if (creating && settings.disabled === undefined) check.raw("and disabled=yes");
  matchSettings(check, settings);
  if (comment === "") check.raw("and !comment");
  else if (comment !== undefined) check.raw("and").set("comment", String(comment));
  if (typeof source === "string") {
    for (const key of ["socks5-server", "socks5-port", "connection-timeout"]) {
      if (settings[key] !== undefined) continue;
      const read = new Cmd("/ip socksify get").set("number", source).set("value-name", key);
      check.raw(`and ${key}=[${read.build()}]`);
    }
  }
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: SOCKSify settings unconfirmed. Verify the record before retrying.";
}

/** Require complete provider settings unless a same-type edit can retain existing values. */
function keymatError(
  settings: NonNullable<z.infer<typeof properties>>,
  type: string,
  secret?: string,
  partial = false,
) {
  if (type === "hkdf") {
    if (Object.keys(settings).some((k) => k.startsWith("qkd-")))
      return "Error: QKD fields require type=qkd.";
    if (Number(settings["key-size"] ?? 0) % 8)
      return "Error: HKDF key-size must be a multiple of 8 bits.";
    if (!partial && !secret) return "Error: Supply a separate hkdf_secret, including on copies.";
    return;
  }
  if (secret || settings["hkdf-hash"] !== undefined) return "Error: HKDF fields require type=hkdf.";
  for (const key of ["qkd-address", "qkd-certificate", "qkd-kme-id", "qkd-peer-sae-id"]) {
    const value = settings[key];
    if (value === undefined && partial) continue;
    if (
      typeof value !== "string" ||
      !value.trim() ||
      (key === "qkd-certificate" && value === "none")
    )
      return `Error: Supply a nonempty ${key} for QKD.`;
  }
}

async function writeKeymat(
  ctx: ToolContext,
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  secret?: string,
  id?: string,
) {
  const path = cli(keymat);
  const { "copy-from": source, ...settings } = changes;
  const copy = typeof source === "string" ? source : undefined;
  if (!id && (!label.safeParse(settings.name).success || !settings.type))
    return "Error: Supply a provider name and type.";
  if (id ? settings.disabled === false : settings.disabled !== true)
    return "Error: Stage key material on disabled providers. Enable separately.";
  const rowCheck = (row: string) => new Cmd(`${path} print count-only where`).set(".id", row);
  const one = async (check: Cmd) =>
    (await executeMikrotikCommand(check.build(), ctx)).trim() === "1";
  try {
    let current: string | undefined;
    if (id) {
      if (!(await one(rowCheck(id).raw("and disabled=yes"))))
        return "Error: Disable the provider before changing key material.";
      const get = new Cmd(`${path} get`).set("number", id).set("value-name", "type");
      current = (await executeMikrotikCommand(`:put [${get.build()}]`, ctx)).trim();
      if (current !== "hkdf" && current !== "qkd") return "Error: Cannot verify provider type.";
    }
    const type = String(settings.type ?? current);
    const converting = !!current && current !== type;
    const issue = keymatError(
      settings,
      type,
      secret,
      (!!id && !converting) || (type === "qkd" && !!copy),
    );
    if (issue) return issue;
    const cleared: Record<string, string> = {};
    if (type === "hkdf") {
      cmd.opt("hkdf-secret", secret);
      if (converting)
        Object.assign(cleared, {
          "qkd-address": "",
          "qkd-kme-id": "",
          "qkd-peer-sae-id": "",
          "qkd-certificate": "none",
        });
    } else {
      const cert = settings["qkd-certificate"];
      if (
        typeof cert === "string" &&
        !(await one(
          new Cmd("/certificate print count-only where")
            .set("name", cert)
            .raw("and private-key=yes"),
        ))
      )
        return "Error: Supply the exact name of a client certificate with its private key.";
      // RouterOS keeps the old secret on a type change or copy.
      if (converting || copy) cleared["hkdf-secret"] = "";
    }
    if (copy && !(await one(rowCheck(copy).raw("and").set("type", type))))
      return "Error: Source missing or provider type differs.";
    for (const [k, v] of Object.entries(cleared)) cmd.set(k, v);
    const verify = async (row: string) => {
      const check = rowCheck(row);
      matchSettings(check, { ...settings, type, disabled: true, ...cleared });
      if (type === "hkdf") {
        check.raw('and hkdf-secret~"."');
        if (copy) {
          const get = new Cmd(`${path} get`).set("number", copy).set("value-name", "hkdf-secret");
          check.raw(`and hkdf-secret!=[${get.build()}]`);
        }
      }
      if (!(await one(check)))
        return "Error: Provider settings unconfirmed. Inspect the disabled row before retrying.";
    };
    if (!id) return await addVerifiedRow(path, cmd, ctx, { copy_from: copy }, verify);
    if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
      return "Error: RouterOS rejected the provider edit.";
    return (await verify(id)) ?? "Edit accepted. Disabled provider settings verified.";
  } catch {
    return "Error: Provider change unconfirmed. Inspect the table before retrying.";
  }
}

async function writeMacsec(
  ctx: ToolContext,
  menu: string,
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  id?: string,
) {
  const path = cli(menu);
  const { "copy-from": source, ...settings } = changes;
  const profile = menu === macsecProfile;
  if (
    ((!id && (profile || source)) || changes.name !== undefined) &&
    (typeof changes.name !== "string" || !changes.name.trim())
  )
    return "Error: Supply a non-empty MACsec name.";
  if (!id && profile && !source && !changes.ciphers)
    return "Error: Supply the ordered MACsec ciphers.";
  if (!id && !profile && !changes.interface) return "Error: Supply the parent Ethernet interface.";
  if (!profile && source && changes.disabled !== true)
    return "Error: Copy MACsec interfaces with disabled=true. Verify both peers before enabling.";
  const count = async (check: Cmd) => (await executeMikrotikCommand(check.build(), ctx)).trim();
  try {
    if (typeof changes.interface === "string") {
      const parent = quoted(changes.interface);
      if (
        (await count(
          new Cmd("/interface ethernet print count-only where").raw(`name=${parent} and !slave`),
        )) !== "1"
      )
        return "Error: Select an exact Ethernet name outside a bridge or bond.";
      const occupied = new Cmd("/interface macsec print count-only where").raw(
        `interface=${parent}`,
      );
      if (id) occupied.raw(`and .id!=${quoted(id)}`);
      if ((await count(occupied)) !== "0")
        return "Error: MACsec parent is already in use or unavailable.";
    }
    if (
      typeof changes.profile === "string" &&
      (await count(
        new Cmd("/interface macsec profile print count-only where").raw(
          `name=${quoted(changes.profile)}`,
        ),
      )) !== "1"
    )
      return "Error: Select an existing MACsec profile by its exact name.";
    // Native copy-from silently reuses both values. Empty assignments generate fresh material on CHR.
    const generated =
      source && !profile ? ["cak", "ckn"].filter((key) => changes[key] === undefined) : [];
    for (const key of generated) cmd.set(key, "");
    const verify = async (row: string) => {
      const check = new Cmd(`${path} print count-only where`).set(".id", row);
      const { comment, ...fields } = settings;
      matchSettings(check, fields);
      if (comment === "") check.raw("and !comment");
      else if (comment !== undefined) check.raw("and").set("comment", String(comment));
      for (const key of generated) {
        const read = new Cmd(`${path} get`).set("number", String(source)).set("value-name", key);
        check.raw(`and ${key}!=[${read.build()}]`);
      }
      if ((await count(check)) !== "1")
        return "Error: MACsec settings unconfirmed. Verify the row before retrying.";
    };
    if (!id)
      return await addVerifiedRow(
        path,
        cmd,
        ctx,
        { copy_from: typeof source === "string" ? source : undefined },
        verify,
      );
    if (!(await exists(path, id, ctx))) return "Error: Expected a single accessible row.";
    if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
      return "Error: RouterOS rejected the MACsec edit.";
    return (await verify(id)) ?? "Edit accepted. MACsec settings verified.";
  } catch {
    return "Error: MACsec change unconfirmed. Inspect the row before retrying.";
  }
}

const appSources = ["app-store-urls", "registry-mirrors"] as const;
function validAppStores(value: string) {
  if (value === "") return true;
  const seen = new Set<string>();
  for (const entry of value.split(",")) {
    if (
      !/^https:\/\/[^/?#]/i.test(entry) ||
      /[\s\\?#]/.test(entry) ||
      !directoryUrl.safeParse(entry).success
    )
      return false;
    const url = new URL(entry);
    if (url.port === "0" || seen.has(url.href)) return false;
    seen.add(url.href);
  }
  return true;
}
function validAppMirrors(value: string) {
  if (value === "") return true;
  const seen = new Set<string>();
  for (const mapping of value.toLowerCase().split(",")) {
    const [src, dst, port, ...extra] = mapping.split(":");
    if (
      !src ||
      (src !== "*" && !z.hostname().safeParse(src).success) ||
      !z.hostname().safeParse(dst).success ||
      extra.length ||
      seen.has(src)
    )
      return false;
    if (
      port !== undefined &&
      (!/^\d{1,5}$/.test(port) || !portNumber().safeParse(Number(port)).success)
    )
      return false;
    seen.add(src);
  }
  return true;
}
async function writeAppSources(
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  ctx: ToolContext,
) {
  const fields = appSources.filter((key) => changes[key] !== undefined);
  if (changes["auto-update"] === true)
    return "Error: Review the new app sources before enabling automatic updates.";
  const available = await inspectArguments("/app/settings/set", ctx);
  if (!available || fields.some((key) => !available.has(key)))
    return "Error: Could not confirm app source support on this router.";
  if (
    changes["auto-update"] !== false &&
    (await executeMikrotikCommand(":put [/app settings get auto-update]", ctx)).trim() !== "false"
  )
    return "Error: Review per-app update overrides and disable automatic updates before changing sources.";
  // Compare on-device so existing store URLs never enter the response.
  const checks = fields.map(
    (key) => `([/app settings get ${key}] = [:toarray ${quoted(String(changes[key]))}])`,
  );
  try {
    if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
      return "Error: RouterOS rejected the app settings.";
    const check = new Cmd(":put").raw(
      `(${checks.join(" and ")} and ![/app settings get auto-update])`,
    );
    if ((await executeMikrotikCommand(check.build(), ctx)).trim() === "true")
      return "Settings accepted. App source lists verified. Check per-app update overrides and source trust before installing.";
  } catch {
    // Do not echo transport details or retry a possibly applied change.
  }
  return "Error: App source change unconfirmed. Verify settings before retrying.";
}

const appNetwork = z.enum(["default", "internal", "lan"]);
function buttonRange(value: string) {
  const parts = value.split("..");
  if (parts.length !== 2) return;
  const [min, max] = parts.map((part) =>
    exactRouterOSDurationSeconds(/^\d+$/.test(part) ? `${part}s` : part),
  );
  if (min != null && max != null && min <= max && max <= 60) return `${min}..${max}`;
}
const buttonFields = z
  .object({
    "hold-time": z
      .string()
      .refine(
        (value) => !!buttonRange(value),
        "Use an ordered range from 0s through 1m, e.g. 3..5.",
      ),
    "on-event": z.union([eventScriptName, z.literal("")]),
  })
  .partial();

function buttonScriptError(
  ctx: ToolContext,
  changes: NonNullable<z.infer<typeof properties>>,
  confirmed: boolean | undefined,
) {
  const name = changes["on-event"];
  if (typeof name === "string" && name)
    return eventScriptError(ctx, [name], confirmed, [
      "ftp",
      "reboot",
      "read",
      "write",
      "test",
      "romon",
    ]);
}
const buttonWarning =
  "Specify enabled. An omitted on-event clears the binding and an omitted hold-time becomes 0s..1m. Enabling requires a reviewed saved script and confirm_scripts=true. Check physical button behavior separately.";
const thermalWarning =
  "Repeat every current thermal control. Keep CPU overtemperature checks enabled and fan-switch on or auto. Check sensor readings and actual cooling after changing the settings.";
async function writeButton(
  menu: string,
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  confirmed: boolean | undefined,
  ctx: ToolContext,
) {
  const error = await buttonScriptError(ctx, changes, confirmed);
  if (error) return error;
  const path = cli(menu);
  // Unsupported buttons can have a command tree but no settings on the board.
  const available = await inspectArguments(`${menu}/set`, ctx, true);
  if (
    !Object.keys(changes).every((key) => available?.has(key)) ||
    (
      await executeMikrotikCommand(
        new Cmd(":put").raw(`([:len [${path} print as-value]]>0)`).build(),
        ctx,
      )
    ).trim() !== "true"
  )
    return "Error: Cannot verify support for this button and its settings.";
  return applyButton(path, cmd.build(), changes, ctx);
}

async function applyButton(
  path: string,
  command: string,
  changes: NonNullable<z.infer<typeof properties>>,
  ctx: ToolContext,
) {
  const name = changes["on-event"];
  const hold = changes["hold-time"];
  const unknown = "Error: Button settings unconfirmed. Check the device before retrying.";
  try {
    if ((await executeMikrotikCommand(command, ctx)).trim()) return unknown;
    const checks: string[] = [];
    if (typeof name === "string")
      checks.push(`[:tostr [${path} get value-name=on-event]]=${quoted(name)}`);
    if (typeof changes.enabled === "boolean")
      checks.push(`[${path} get enabled]=${changes.enabled}`);
    if (
      checks.length &&
      (
        await executeMikrotikCommand(
          new Cmd(":put").raw(`((${checks.join(") and (")}))`).build(),
          ctx,
        )
      ).trim() !== "true"
    )
      return unknown;
    if (typeof hold === "string") {
      const read = new Cmd(":put").raw(`[:tostr [${path} get value-name=hold-time]]`);
      if (
        buttonRange((await executeMikrotikCommand(read.build(), ctx)).trim()) !== buttonRange(hold)
      )
        return unknown;
    }
    return "Button settings verified.";
  } catch {
    return unknown;
  }
}
const bgpHints: Readonly<Record<string, z.ZodType>> = {
  as: bgpAs,
  "remote.as": bgpConfederationAs,
  afi: bgpFamilies,
  "output.redistribute": bgpRedistribute,
  "save-to": bgpOutputFile,
  "hold-time": bgpHoldTime,
  "keepalive-time": bgpKeepaliveTime,
  "input.allow-as": bgpAllowAs,
};
const pppSizes = (mtu: z.ZodType) =>
  z
    .object({
      "max-mtu": numericField(mtu),
      "max-mru": numericField(mtu),
      mrru: pppMrru,
      "keepalive-timeout": pppKeepalive,
    })
    .partial();
const l2tpCookie = z.string().regex(/^(?:[a-fA-F0-9]{8}){1,2}$/);
const l2tpId = integer(0, 65535);
const serialPPP = pppSizes(pppMtu.max(1600)).extend({
  "data-channel": integer(0, 4294967295).optional(),
});
const vlanField = integer(1, 4094).optional();
const reauthPeriod = wholeSecondTimer("1h", 1).optional();
const scepLifetime = scalarText(wholeSecondTimer("1h", 300));
const coordinate = (max: number) =>
  scalarText(
    z
      .string()
      .regex(/^-?\d{1,3}(?:\.\d{1,6})?$/)
      .refine((s) => Math.abs(Number(s)) <= max, "Coordinate outside geographic range."),
  );
const gpsFields = { lat: coordinate(90), long: coordinate(180) };
const radioFlags = (options: string[]) =>
  scalarText(
    z.string().refine(
      (value) => {
        const parts = value.split(",");
        return new Set(parts).size === parts.length && parts.every((k) => options.includes(k));
      },
      `Choose distinct comma-separated values from ${options.join(", ")}.`,
    ),
  );
const randomStaticAddress = z.mac().refine((address) => {
  const hex = address.replaceAll(":", "").toUpperCase();
  return /^[C-F]/.test(hex) && hex !== "C00000000000" && hex !== "FFFFFFFFFFFF";
}, "Use a Bluetooth random static address with the top two bits set and a nonconstant random part.");
const whitelistAddress = z.string().refine((address) => {
  const octets = address.split(":");
  const wildcard = octets.indexOf("*");
  return (
    octets.length === 6 &&
    octets.every((octet, i) =>
      wildcard >= 0 && i >= wildcard ? octet === "*" : /^[\da-f]{2}$/i.test(octet),
    )
  );
}, "Supply six colon-separated hexadecimal octets. Only trailing octets can be wildcards.");

const wireguardKey = z
  .string()
  .regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/)
  .refine((k) => k !== `${"A".repeat(43)}=`, "Supply a nonzero 32-byte key.");
const relayFields = {
  name: z.string().trim().min(1),
  interface: z.string().trim().min(1),
  "delay-threshold": z.union([dhcpRelayDelay, z.int().min(0).max(4294967295)]),
};
const fieldChecks: Readonly<Record<string, z.ZodType>> = {
  "/interface/wireless": legacyRadioReset,
  "/interface/wireguard": z
    .object({ "listen-port": listenPort, mtu: numericField(wireguardMtu) })
    .partial(),
  "/interface/wireguard/peers": z
    .object({
      "public-key": wireguardKey,
      "client-listen-port": integer(0, 65535),
      "endpoint-port": integer(0, 65535),
      "client-mtu": numericField(clientMtu),
      "persistent-keepalive": scalarText(wireguardKeepalive),
      "client-keepalive": scalarText(wireguardKeepalive),
    })
    .partial(),
  "/interface/vrrp": z
    .object({
      vrid: integer(0, 255),
      priority: integer(1, 255),
      version: integer(2, 3),
      interval: scalarText(vrrpInterval),
      "arp-timeout": scalarText(wholeSecondTimer("auto")),
      "connection-tracking-port": listenPort,
      "remote-address": z.ipv4(),
      "v3-protocol": z.enum(["ipv4", "ipv6"]),
      authentication: z.enum(["none", "simple", "ah"]),
      "connection-tracking-mode": z.enum(["passive-active", "active-active"]),
    })
    .partial(),
  "/interface/ppp-client": serialPPP.extend({
    "info-channel": integer(0, 4294967295).optional(),
    "keepalive-timeout": integer(0, 4294967295).optional(),
    "default-route-distance": integer(1, 255).optional(),
  }),
  "/interface/ppp-server": serialPPP.extend({ "ring-count": integer(1, 100).optional() }),
  "/ppp/profile": z
    .object({
      "bridge-horizon": integer(0, 4294967295),
      "bridge-path-cost": integer(1, 200000000),
      "bridge-port-priority": integer(0, 255),
      "bridge-port-vid": vlanField,
      "idle-timeout": accountingInterval,
      "session-timeout": accountingInterval,
      "dhcpv6-lease-time": accountingInterval,
    })
    .partial(),
  "/interface/lte/apn": z.object({ "default-route-distance": integer(1, 4294967295).optional() }),
  "/radius": z
    .object({
      "accounting-port": listenPort,
      "authentication-port": listenPort,
      ...radiusFields,
    })
    .partial(),
  "/interface/dot1x/server": z.object({
    "auth-timeout": dot1xTimer.optional(),
    "retrans-timeout": dot1xTimer.optional(),
    "interim-update": accountingInterval.optional(),
    "guest-vlan-id": vlanField,
    "reject-vlan-id": vlanField,
    "server-fail-vlan-id": vlanField,
    "reauth-period": reauthPeriod,
    "reauth-timeout": reauthPeriod,
  }),
  "/interface/sstp-server/server": pppSizes(sstpServerMtu).extend({ port: listenPort.optional() }),
  "/interface/l2tp-server/server": pppSizes(pppMtu).extend({
    "max-sessions": numericField(pppSessions).optional(),
  }),
  "/interface/pptp-server/server": pppSizes(pptpMtu),
  "/interface/l2tp-ether": z.object({
    mtu: numericField(z.union([pppMtu, z.literal("auto")])).optional(),
    "local-session-id": l2tpId.optional(),
    "remote-session-id": l2tpId.optional(),
    "local-tunnel-id": l2tpId.optional(),
    "remote-tunnel-id": l2tpId.optional(),
    "send-cookie": l2tpCookie.or(z.literal("")).optional(),
    "peer-cookie": l2tpCookie.or(z.literal("")).optional(),
  }),
  "/interface/ovpn-server/server": z
    .object({
      "max-mtu": numericField(ovpnMtu),
      "keepalive-timeout": pppKeepalive,
      port: listenPort,
      "ipv6-prefix-len": integer(1, 128),
      netmask: integer(0, 32),
      "reneg-sec": numericField(z.uint32()),
      "push-routes": z.string().max(1400),
      "tun-server-ipv6": z.ipv6(),
    })
    .partial(),
  "/interface/pppoe-client": pppSizes(pppoeMtu),
  "/interface/pppoe-server/server": pppSizes(pppoeMtu).extend({
    "pado-delay": numericField(padoDelay).optional(),
    "max-sessions": numericField(pppSessions).optional(),
  }),
  "/interface/sstp-client": pppSizes(pppMtu),
  "/interface/l2tp-client": pppSizes(pppMtu),
  "/interface/pptp-client": pppSizes(pptpMtu),
  "/interface/ovpn-client": z.object({ "max-mtu": numericField(ovpnMtu).optional() }),
  "/ip/dhcp-relay": z
    .object({
      ...relayFields,
      "dhcp-server": dhcpServers,
      "local-address": z.ipv4(),
      "relay-info-remote-id": z.string().min(1),
    })
    .partial(),
  "/ipv6/dhcp-relay": z
    .object({
      ...relayFields,
      "dhcp-server": dhcpv6Servers,
      "link-address": z.ipv6(),
    })
    .partial(),
  "/system/ntp/key": z.object({ "key-id": numericField(keyId) }).partial(),
  "/zerotier/interface": z
    .object({ "arp-timeout": scalarText(wholeSecondTimer("auto")), network: zerotierNetwork })
    .partial(),
  "/zerotier/controller": z
    .object({
      ...zerotierControllerFields,
      mtu: numericField(zerotierControllerFields.mtu),
      "multicast-limit": numericField(zerotierControllerFields["multicast-limit"]),
      network: z.union([zerotierNetwork, z.literal("")]),
    })
    .partial(),
  "/zerotier/peer/hint": z.object(zerotierHintFields),
  "/tool/netinstall": z
    .object({
      "auto-reboot": netinstallBoot,
      version: netinstallVersion.or(z.literal("")),
      "script-file": netinstallScript.or(z.literal("")),
      "mode-file": netinstallScript.or(z.literal("")),
      "branding-and-custom-packages": z
        .string()
        .refine(
          (value) => !value || netinstallPackages.safeParse(value.split(",")).success,
          "Use distinct comma-separated .dpk or .npk file paths.",
        ),
      interface: netinstallInterface,
      "ip-range": netinstallRange,
      "mac-address": adapterMac.refine(unicastMac, "Use one unicast hardware address."),
      "extra-packages": z
        .string()
        .refine(
          (value) => value === "" || netinstallExtras.safeParse(value.split(",")).success,
          "Use a comma-separated list of distinct extra packages.",
        ),
    })
    .partial(),
  "/app/settings": z
    .object({
      "app-store-urls": z
        .string()
        .refine(
          validAppStores,
          "Use distinct HTTPS URLs without credentials, queries or fragments.",
        ),
      "registry-mirrors": z
        .string()
        .refine(
          validAppMirrors,
          "Use distinct source:destination mappings, such as *:mirror.example.com. Only the destination may include a port.",
        ),
    })
    .partial(),
  "/app": z.object({ network: appNetwork, "network-pvid": numericField(vlanId()) }).partial(),
  "/certificate": z.object({ "days-valid": uint32Field }).partial(),
  "/certificate/scep-server": z
    .object({
      path: z.string().startsWith("/scep/"),
      "days-valid": uint32Field,
      "request-lifetime": scepLifetime,
    })
    .partial(),
  "/certificate/scep-server/ra": z.object({ "ra-transaction-lifetime": scepLifetime }).partial(),
  "/ip/proxy/access": z
    .object({
      "action-data": z.string(),
    })
    .partial(),
  "/tool/graphing": z.object({
    "page-refresh": integer(0, 86400).or(z.literal("never")).optional(),
  }),
  "/ip/media/settings": z.object({ thumbnails: z.string().optional() }),
  "/tool/graphing/interface": graphFields,
  "/tool/graphing/queue": graphFields,
  "/tool/graphing/resource": graphFields,
  "/queue/simple": z.object({ "total-priority": integer(1, 8) }).partial(),
  "/interface/bridge/vlan": vlanFields,
  "/cmr/vlan": vlanFields,
  "/interface/bridge": z
    .object({
      pvid: numericField(vlanId()),
      ...bridgeLimits,
      ...bridgeIdentity,
      ...bridgeRelayIds,
      mtu: numericField(bridgeLimits.mtu),
      "mlag-priority": numericField(bridgeLimits["mlag-priority"]),
      "max-hops": numericField(bridgeLimits["max-hops"]),
      "startup-query-count": uint32Field,
      "last-member-query-count": uint32Field,
      "transmit-hold-count": integer(1, 10),
      "region-revision": integer(0, 65535),
      "dhcp-snooping-vlan-ids": vlanRanges,
    })
    .partial(),
  "/interface/bonding": z
    .object({
      "lacp-user-key": integer(0, 1023),
      "mlag-id": numericField(bondMlagId),
      "lacp-system-priority": numericField(bondPriority),
      "min-links": uint32Field,
      "arp-ip-targets": bondTargets,
      mtu: numericField(bondMtu),
      esi: z.string().regex(/^(?:[0-9a-fA-F]{2}:){9}[0-9a-fA-F]{2}$/),
    })
    .partial(),
  "/interface/lte": z
    .object({
      ...lteFields,
      mtu: numericField(lteFields.mtu),
      band: z.union([lteFields.band, z.int().positive()]),
      "nr-band": z.union([lteFields["nr-band"], z.int().positive()]),
      operator: z.union([lteFields.operator, z.int().min(10000).max(999999)]),
      master: z.string().trim().min(1),
    })
    .partial(),
  "/interface/vlan": z
    .object({
      "vlan-id": numericField(vlanId()),
      mtu: numericField(mtuBytes()),
      "forced-mac-address": vlanForcedMac,
    })
    .partial(),
  "/interface/macvlan": z
    .object({
      mtu: numericField(mtuBytes()),
      "mac-address": adapterMac,
    })
    .partial(),
  "/interface/veth": z
    .object({
      address: z
        .string()
        .refine(
          (value) =>
            !value ||
            value
              .split(",")
              .every(
                (item) => z.cidrv4().safeParse(item).success || z.cidrv6().safeParse(item).success,
              ),
          "Use comma-separated IPv4 or IPv6 addresses with prefixes, or empty text to clear.",
        ),
      gateway: z.ipv4().or(z.literal("")),
      gateway6: z.ipv6().or(z.literal("")),
      "mac-address": adapterMac,
      "container-mac-address": adapterMac,
    })
    .partial(),
  "/interface/vxlan": z
    .object({
      vni: integer(1, 16777215),
      group: vxlanGroup,
      "local-address": vxlanSource,
      "vtep-vrf": label,
      interface: label,
      mtu: numericField(mtuBytes()),
      "max-fdb-size": numericField(vxlanFdbSize),
      ttl: numericField(vxlanTtl),
      "bridge-pvid": numericField(vlanId()),
      port: numericField(portNumber()),
    })
    .partial(),
  "/system/clock": z
    .object({ date: clockDate, time: clockTime, "time-zone-name": clockZone })
    .partial(),
  "/system/ntp/server": z
    .object({ "auth-key": ntpKeyReference, "local-clock-stratum": integer(1, 16) })
    .partial(),
  "/ip/route": routeFields,
  "/ipv6/route": routeFields,
  "/routing/bfd/configuration": z.object({ multiplier: integer(1, 255) }).partial(),
  "/routing/rpki": z
    .object({ port: numericField(portNumber()), preference: integer(0, 4294967295) })
    .partial(),
  "/queue/type": z
    .object({ "cake-overhead": integer(-64, 256), "cake-mpu": integer(0, 256) })
    .partial(),
  "/routing/rip/keys": z.object({ chain: label, "key-id": numericField(ripKeyId) }).partial(),
  "/system/note": z.object({ note: z.string().optional() }),
  "/system/identity": z.object({ name: systemIdentity.optional() }),
  "/ip/pool": z
    .object({
      ranges: z.string().trim().min(1),
      name: z.string(),
      "next-pool": z.string(),
      comment: z.string(),
    })
    .partial(),
  "/ipv6/pool": z
    .object({
      prefix: poolPrefix,
      "prefix-length": integer(1, 128),
      "from-pool": z.union([z.literal(""), z.string().trim().min(1)]),
      name: z.string(),
      "address-lists": poolLists,
      comment: z.string(),
    })
    .partial(),
  "/interface/gre6": tunnelFields,
  "/interface/eoipv6": tunnelFields,
  "/interface/ipipv6": tunnelFields,
  "/interface/6to4": tunnelFields,
  "/cmr/alert": z
    .object({
      "cpu-above": percent,
      "cpu-below": percent,
      "mem-above": percent,
      "mem-below": percent,
      "hdd-above": percent,
      "hdd-below": percent,
      "health-above": integer(0, 4294967295),
      "health-below": integer(0, 4294967295),
      "disconnected-more-than": scalarText(wholeSecondTimer("0s")),
    })
    .partial(),
  "/cmr/wifi": z.object({ ...wifiNetwork, "vlan-id": wifiVlan }).partial(),
  "/cmr/wifi/radio": wifiRadio,
  "/interface/bridge/msti": z.object({ identifier: integer(1, 31) }).partial(),
  "/caps-man/access-list": z.object({ "vlan-id": integer(1, 4095) }).partial(),
  "/interface/wireless/access-list": z.object({ "vlan-id": integer(1, 4095) }).partial(),
  "/interface/wifi/access-list": z.object({ "vlan-id": wifiVlan }).partial(),
  "/interface/wifi/configuration": z
    .object({ ...wifiNetwork, "antenna-gain": integer(0, 30), "tx-power": integer(0, 40) })
    .partial(),
  "/interface/wifi/network": z.object(wifiNetwork).partial(),
  "/interface/wifi/network/radio": wifiRadio,
  "/interface/wifi/security": z.object({ "ft-mobility-domain": domainId }).partial(),
  "/interface/wifi/security/multi-passphrase": z
    .object({ group: label, "vlan-id": wifiVlan, expires: routerDateTime })
    .partial(),
  [legacyInterworking]: z
    .object({
      hessid: wifiClientMac,
      "wan-downlink-load": integer(0, 255),
      "wan-uplink-load": integer(0, 255),
      "wan-measurement-duration": integer(0, 65535),
    })
    .partial(),
  "/iot/bluetooth": z.object({ "random-static-address": randomStaticAddress }).partial(),
  "/iot/bluetooth/whitelist": z.object({ address: whitelistAddress }).partial(),
  [peripherals]: z.object({ address: z.mac() }).partial(),
  "/iot/bluetooth/advertisers": z
    .object({
      "min-interval": milliseconds(20),
      "max-interval": milliseconds(20),
      "channel-map": radioFlags(["37", "38", "39"]),
    })
    .partial()
    .refine(
      (v) =>
        v["min-interval"] === undefined ||
        v["max-interval"] === undefined ||
        v["min-interval"] <= v["max-interval"],
      "min-interval cannot exceed max-interval.",
    ),
  "/iot/bluetooth/scanners": z
    .object({ interval: milliseconds(3), window: milliseconds(3) })
    .partial()
    .refine(
      (v) => v.window === undefined || v.interval === undefined || v.window <= v.interval,
      "window cannot exceed interval.",
    ),
  "/user": z.object({
    "inactivity-policy": inactivitySettings.inactivity_policy,
    "inactivity-timeout": inactivitySettings.inactivity_timeout,
  }),
  "/special-login": z.object({ channel: uint32Field }).partial(),
  "/disk/btrfs/transfer": z.object({ "ssh-port": numericField(portNumber()) }).partial(),
  "/ip/service": z
    .object({
      port: numericField(portNumber()),
      "max-sessions": numericField(serviceSessions),
      "tls-version": tlsVersion,
    })
    .partial(),
  "/iot/lora/servers": z
    .object({
      port: numericField(portNumber()),
      "up-port": numericField(portNumber()),
      "down-port": numericField(portNumber()),
      interval: integer(600, 4294967295),
    })
    .partial(),
  "/iot/lora": z
    .object({
      ...gpsFields,
      "antenna-gain": integer(-128, 127),
      "listen-time": z.preprocess(
        (v) => (typeof v === "string" ? v.replace(/us$/, "") : v),
        uint32Field,
      ),
      "rssi-threshold": integer(-32768, 32767),
      "tx-immediate-delay-us": scaledUint32,
      alt: signedField,
      forward: radioFlags(["crc-validation", "dev-addr-validation", "proprietary-traffic"]),
    })
    .partial(),
  "/iot/wiliot/servers": z.object({ port: numericField(portNumber()) }).partial(),
  "/iot/wiliot": z
    .object({
      ...gpsFields,
      features: z.enum(["gateway", "bridge", "gateway,bridge", "bridge,gateway"]),
    })
    .partial(),
  "/iot/lora/channels": z.object({ "freq-off": integer(-400000, 400000) }).partial(),
  "/ip/packing": z.object({ "aggregated-size": integer(20, 16384) }).partial(),
  "/system/leds": z
    .object({
      "modem-signal-threshold": integer(-113, -51),
      color: z.union([
        z.enum([
          "none",
          "red",
          "orange",
          "yellow",
          "green-yellow",
          "green",
          "green-cyan",
          "cyan",
          "blue-cyan",
          "blue",
          "blue-magenta",
          "magenta",
          "red-magenta",
        ]),
        scaledInteger(0, 0xffffff),
      ]),
    })
    .partial(),
  "/user/settings": z
    .object({
      "minimum-categories": integer(0, 4),
      "minimum-password-length": integer(0, 4294967295),
    })
    .partial(),
  "/routing/bgp/instance": z.object({ as: bgpConfederationAs }).partial(),
  "/routing/bgp/template": z
    .object({
      as: bgpAs,
      "save-to": bgpOutputFile,
      afi: bgpFamilies,
      "output.redistribute": bgpRedistribute,
      "input.allow-as": numericField(bgpAllowAs),
      "output.default-prepend": integer(0, 255),
      "hold-time": z.preprocess((v) => (typeof v === "number" ? String(v) : v), bgpHoldTime),
      "keepalive-time": z.preprocess(
        (v) => (typeof v === "number" ? String(v) : v),
        bgpKeepaliveTime,
      ),
      "input.affinity": numericField(bgpInputAffinity),
      "output.affinity": numericField(bgpOutputAffinity),
      "input.limit-process-routes-ipv4": numericField(bgpRouteLimit),
      "input.limit-process-routes-ipv6": numericField(bgpRouteLimit),
    })
    .partial(),
  "/system/logging/action": z
    .object({
      script: eventScriptName,
      "memory-lines": numericField(logCount),
      "disk-file-count": numericField(logCount),
      "disk-lines-per-file": numericField(logCount),
      "remote-port": numericField(logPort),
    })
    .partial(),
  [modbusRule]: z.object({ "ip-range": netinstallRange, comment: z.string() }).partial(),
  [mqttBroker]: z
    .object({
      port: numericField(portNumber()),
      "keep-alive": numericField(mqttKeepAlive),
      "will-qos": numericField(mqttQos),
      "parallel-scripts-limit": numericField(mqttScriptLimit),
      "will-message": z.string(),
    })
    .partial(),
  [mqttSubscription]: z.object({ qos: numericField(mqttQos) }).partial(),
  "/iot/wiliot/options": z
    .object({
      "token-refresh-handicap": numericField(z.int().min(0).max(4294967295)),
      "pckt-limit": numericField(z.int().min(10).max(1024)),
    })
    .partial(),
  "/system/health/settings": z
    .object({
      ...thermalFields,
      "fan-min-speed-percent": z.int().min(0).max(100),
      "fan-target-temp": fanTemp,
      "fan-full-speed-temp": fanTemp,
      "fan-control-interval": z.string().refine((value) => {
        const seconds = exactRouterOSDurationSeconds(value);
        return seconds !== null && seconds >= 5 && seconds <= 30;
      }, "Use 5s through 30s."),
    })
    .partial()
    .refine(
      (x) =>
        x["fan-target-temp"] === undefined ||
        x["fan-full-speed-temp"] === undefined ||
        x["fan-target-temp"] <= x["fan-full-speed-temp"],
      "The fan target cannot exceed the full-speed temperature.",
    ),
  "/system/routerboard/mode-button": buttonFields,
  "/system/routerboard/reset-button": buttonFields,
  "/system/routerboard/wps-button": buttonFields,
  "/system/routerboard/settings": z
    .object({
      "boot-delay": z.string().regex(/^[1-9]s$/, "Use 1s through 9s."),
      "init-delay": z.string().regex(/^[0-9]s$/, "Use 0s through 9s."),
    })
    .partial(),
  "/iot/modbus": z
    .object({
      "hardware-port": z.string().trim().min(1),
      "tcp-port": portNumber(),
      timeout: z.int().min(0).max(10000),
      "rx-switch-offset": z.int().min(-100).max(100),
      "interframe-gap": z.int().min(0).max(1000),
      "disable-security-rules": z.literal(false),
      disabled: z.boolean(),
    })
    .partial()
    .refine(
      (v) => v.disabled !== false || v["disable-security-rules"] === false,
      "Explicitly set disable-security-rules=false when enabling Modbus.",
    ),
};

const isisFlag = (value: unknown) => value === true || value === "yes";
function isisLinkError(row: Record<string, unknown>) {
  const levels = typeof row.levels === "string" ? row.levels.split(",") : row.levels;
  if (levels !== undefined && !Array.isArray(levels)) return "Error: Invalid IS-IS levels.";
  for (const [key, value] of Object.entries(row)) {
    if (!key.startsWith("ptp.") && !key.startsWith("bcast.")) continue;
    if (key === "ptp.hello-3way" && !isisFlag(value)) continue;
    if (isisFlag(row.passive)) return `Error: Clear ${key} before enabling passive mode.`;
    if (isisFlag(row.ptp) !== key.startsWith("ptp."))
      return `Error: ${key} conflicts with the IS-IS link type.`;
    const level = key.split(".")[1]!;
    if (levels && (level === "l1" || level === "l2") && !levels.includes(level))
      return `Error: ${key} requires level ${level}.`;
  }
}

/** Read one configured row by stable ID and exclude dynamic routing entries. */
async function readStaticRow(ctx: ToolContext, menu: string, id: string) {
  const read = new Cmd(`${cli(menu)} print as-value where`).set(".id", id).jsonResult(true);
  try {
    const rows = JSON.parse(await executeMikrotikCommand(read, ctx));
    const row = rows?.[0];
    if (
      Array.isArray(rows) &&
      rows.length === 1 &&
      row?.[".id"]?.toUpperCase() === id.toUpperCase() &&
      !row.dynamic &&
      (menu !== isisTemplate || (Array.isArray(row.levels) && row.levels.length))
    )
      return row as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** RouterOS sorts bit sets and omits clear switches, but a stored timer of zero is significant. */
function isisMatches(menu: string, row: Record<string, unknown>, changes: Record<string, unknown>) {
  for (const [key, value] of Object.entries(changes)) {
    const actual = row[key];
    if (["disabled", "ptp", "passive", "ptp.hello-3way"].includes(key)) {
      if (actual !== undefined && typeof actual !== "boolean") return false;
      if (isisFlag(actual) !== isisFlag(value)) return false;
    } else if (key === "interfaces") {
      if (!Array.isArray(actual) || actual.join(",") !== value) return false;
    } else if (key === "levels" || key === "afi" || key.endsWith(".redistribute")) {
      if (!Array.isArray(actual)) return false;
      const requested = new Set(String(value) === "" ? [] : String(value).split(","));
      if (requested.size !== actual.length || actual.some((v) => !requested.has(v))) return false;
    } else if (propertyValidators[menu]![key]) {
      if (actual !== Number(value)) return false;
    } else if ((Array.isArray(actual) ? actual.join(",") : (actual ?? "")) !== String(value))
      return false;
  }
  return true;
}

/** Reset clears protocol options but retains identity, membership and omitted comments. */
function isisReset(
  menu: string,
  id: string,
  cmd: Cmd,
  before: string,
  changes: Record<string, unknown>,
) {
  const row = JSON.parse(before);
  const template = menu === isisTemplate;
  const key = template ? "instance" : "name";
  if (typeof row[key] !== "string" || !row[key]) return "Error: Cannot verify IS-IS reset target.";
  if (template) {
    const issue = isisLinkError({ levels: row.levels, ...changes });
    if (issue) return issue;
  }
  const retained = template
    ? ["instance", "levels"]
    : ["name", "system-id", "areas", "areas-max", "afi", "vrf"];
  const expected = {
    ...Object.fromEntries(
      [...retained, "comment", "disabled"].filter((k) => k in row).map((k) => [k, row[k]]),
    ),
    ...changes,
  };
  const find = new Cmd(`${cli(menu)} find where`)
    .set(".id", id)
    .raw("and")
    .set(key, row[key])
    .raw(row.disabled ? "and disabled=yes" : "and !disabled");
  return {
    command: `:if ([:len [${find.build()}]]=1) do={ ${cmd.build()} } else={ :put "skipped" }`,
    verified(after: string) {
      const saved = JSON.parse(after);
      const fields = fieldsOf(resetFields[menu]!);
      return (
        isisMatches(menu, saved, expected) &&
        [...fields.values, ...fields.switches].every(
          (k) => Object.hasOwn(expected, k) || !(k in saved) || saved[k] === false,
        )
      );
    },
  };
}

async function editIsisTemplate(
  ctx: ToolContext,
  id: string,
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  unset: string[] = [],
) {
  const current = () => readStaticRow(ctx, isisTemplate, id);
  const before = await current();
  if (!before) return "Error: Could not read the selected IS-IS template. No changes made.";
  const merged = { ...before, ...changes };
  for (const key of unset) delete merged[key];
  const problem = isisLinkError(merged);
  if (problem) return problem;
  const uncertain = "Error: IS-IS template edit unconfirmed. Inspect the row before retrying.";
  const reply = await executeMikrotikCommand(cmd.build(), ctx).catch(() => undefined);
  if (reply === undefined || looksLikeError(reply)) return uncertain;
  const after = await current();
  if (
    !after ||
    unset.some((key) =>
      key === "interfaces"
        ? !Array.isArray(after.interfaces) || after.interfaces.length !== 0
        : Object.hasOwn(after, key),
    ) ||
    !isisMatches(isisTemplate, after, changes)
  )
    return uncertain;
  return "Edit accepted. IS-IS template changes verified.";
}

function isQueuePath(path: string) {
  return path === "/queue simple" || path === "/queue tree" || path === "/queue interface";
}

async function applyFields(
  ctx: ToolContext,
  menu: string,
  cmd: Cmd,
  spec: FieldList,
  changes: NonNullable<z.infer<typeof properties>>,
  unset: string[] = [],
  row?: string,
  reset = false,
) {
  if (menu === "/routing/settings") return prepareRoutingSettings(ctx, cmd, changes, unset, reset);
  if (menu === gmpMenu || menu === mfcMenu) {
    const error = await multicastError(ctx, menu, changes, reset ? "reset" : row ? "set" : "add");
    if (error) return `Error: ${error}`;
  }
  const queuePath = cli(menu);
  const { values, switches, unset: clearable } = fieldsOf(spec);
  if (menu === "/routing/rip/instance") {
    if (changes.name !== undefined && (typeof changes.name !== "string" || !changes.name.trim()))
      return "Error: Supply a nonempty RIP instance name.";
    const error = await bgpReferenceError(ctx, changes);
    if (error) return error;
  }
  if (menu === "/routing/id" || menu === "/routing/table") {
    const error = await policyError(ctx, queuePath, changes, unset, row);
    if (error) return error;
  }
  const legacyOspf = Object.hasOwn(ospfResetWarnings, menu) && (await isRouterOS6(ctx));
  if (legacyOspf) {
    if (menu === "/routing/ospf/static-neighbor")
      return "Error: RouterOS 6 has no OSPF static-neighbor menu.";
    if (unset.length)
      return "Error: RouterOS 6 lacks unset on this OSPF menu. Specify explicit settings.";
    if (menu === "/routing/ospf/area/range") {
      const error = legacyOspfRangeError(changes.prefix, changes.cost);
      if (error) return error;
    }
  }
  if (
    (menu === "/routing/rip/static-neighbor" || menu === "/routing/ospf/static-neighbor") &&
    typeof changes.address === "string"
  ) {
    const scope = changes.address.split("%")[1];
    if (
      menu === "/routing/ospf/static-neighbor" &&
      !scope &&
      isRouterOS7172(await routerOSVersion(ctx.device))
    )
      return "Error: RouterOS 7.17.2 requires address%interface for an OSPF static neighbor.";
    if (scope) {
      const error = await interfaceNameError(ctx, scope);
      if (error) return error;
    }
  }
  if (dhcpCodeFields[menu] || dhcpAssignment(menu, "options")) {
    if (changes.name !== undefined && !String(changes.name).trim())
      return "Error: Supply a nonempty DHCP option, set or matcher name.";
    if (menu === "/ip/dhcp-server/matcher" && changes.value !== undefined) {
      const value = String(changes.value);
      // RouterOS accepts malformed hex but saves an empty matcher.
      if (!value || (value.startsWith("0x") && !/^0x(?:[a-fA-F0-9]{2})+$/.test(value)))
        return "Error: Use nonempty matcher text or 0x followed by whole hexadecimal bytes.";
    }
  }
  if (menu === "/user-manager/user/group") {
    const error = normalizeGroupMethods(changes, await legacyManagerGroups(ctx.device), !!row);
    if (error) return error;
  }
  if (
    menu === "/ipv6/address" ||
    isDhcpServiceMenu(menu) ||
    dhcpRowTables.has(menu) ||
    menu === "/ipv6/dhcp-server/binding"
  ) {
    const version = await routerOSVersion(ctx.device);
    const unavailable = dhcpMenuError(menu, version);
    if (unavailable) return unavailable;
    if (
      menu === "/ipv6/dhcp-server/binding" &&
      changes["ia-type"] === "na" &&
      typeof changes.address === "string" &&
      changes.address.includes("/") &&
      !changes.address.endsWith("/128")
    )
      return "Error: An IA_NA binding needs a host or /128.";
    if (reset && version?.major === 6 && menu === "/ip/dhcp-client")
      return "Error: RouterOS 6 has no DHCP client reset. Use set_dhcp_client.";
    const unsupported = missingAddressFields(menu, version).find(
      (key) => Object.hasOwn(changes, key) || unset.includes(key),
    );
    if (unsupported) return `Error: This RouterOS version lacks ${unsupported} on ${menu}.`;
  }
  if (
    menu === "/ipv6/pool" &&
    (Object.hasOwn(changes, "from-pool") || unset.includes("from-pool")) &&
    isRouterOS6Or7172(await routerOSVersion(ctx.device))
  )
    return "Error: This RouterOS version lacks from-pool on /ipv6/pool.";
  const family =
    (menu === "/routing/bgp/template" || menu === "/routing/bgp/connection") &&
    ("afi" in changes || unset.includes("afi"))
      ? bgpFamilyField(await routerOSVersion(ctx.device))
      : "afi";
  const mdbField =
    menu === "/interface/bridge/mdb"
      ? mdbPortField(await routerOSVersion(ctx.device))
      : "interface";
  const vxlan = menu === "/interface/vxlan";
  const vxVersion = vxlan ? await routerOSVersion(ctx.device) : null;
  if (vxlan) {
    const issue = vxlanUnderlayError(
      changes["local-address"],
      changes.group,
      changes.interface,
      changes["vteps-ip-version"],
      changes["vtep-vrf"],
      true,
    );
    if (issue) return issue;
    if (typeof changes.interface === "string") {
      const error = await interfaceNameError(ctx, changes.interface);
      if (error) return error;
    }
  }
  const propertyName = (key: string) =>
    vxlan && key === "vtep-vrf"
      ? vxlanVrfField(vxVersion)
      : key === "afi"
        ? family
        : key === "interface" && menu === "/interface/bridge/mdb"
          ? mdbField
          : key;
  if (menu === "/routing/bgp/template") {
    const issue = await bgpReferenceError(
      ctx,
      changes,
      typeof changes.name === "string" ? changes.name : undefined,
    );
    if (issue) return issue;
  }
  if (menu === "/ip/dns/forwarders") {
    const error = forwarderError(changes, reset);
    if (error) return error;
  }
  const members: BondMembers = {};
  if (isLinkMenu(menu)) {
    const problem = await linkMemberError(ctx, menu, changes, unset, members);
    if (problem) return problem;
  }
  if (menu === "/console/settings" && (await isRouterOS6(ctx)))
    return "Error: RouterOS 6 has no /console/settings menu.";
  if (
    menu === "/system/package/update" &&
    ["mode", "check-certificate", "ip-version"].some((k) => k in changes) &&
    (await isRouterOS6(ctx))
  )
    return "Error: RouterOS 6 only supports channel here.";
  const missing = missingOn7172[menu]?.find((k) => Object.hasOwn(changes, k) || unset.includes(k));
  if (missing && isRouterOS7172(await routerOSVersion(ctx.device)))
    return `Error: RouterOS 7.17.2 lacks ${missing} on ${menu}.`;
  const legacyMpls = isMplsInterface(menu) && (await isRouterOS6(ctx));
  if (legacyMpls) {
    const error = legacyMplsError(changes, unset);
    if (error) return error;
  }
  if (isMplsRule(menu) && !isMplsInterface(menu) && (await isRouterOS6(ctx))) {
    if (menu === "/mpls/mangle") return "Error: RouterOS 6 has no /mpls/mangle.";
    if (unset.length || changes.vrf !== undefined)
      return "Error: RouterOS 6 LDP filters have no vrf or unset.";
    if (changes.neighbor !== undefined && !z.ipv4().safeParse(changes.neighbor).success)
      return "Error: RouterOS 6 requires one IPv4 neighbor without a prefix length.";
    if (changes.prefix !== undefined && !hostOrNetwork(4).safeParse(changes.prefix).success)
      return "Error: RouterOS 6 requires an IPv4 host or aligned network prefix.";
  }
  const legacyTe = isTeMenu(menu) && (await isRouterOS6(ctx));
  if (legacyTe) {
    const missing = ["vrf", "secondary-standby"].find(
      (k) => Object.hasOwn(changes, k) || unset.includes(k),
    );
    if (missing) return `Error: RouterOS 6 lacks ${missing} on this tunnel.`;
  }
  // These builds accept the path controls on tunnels but omit them from get and export.
  if (menu === "/mpls/traffic-eng/tunnel" && tePathOnly.some((k) => Object.hasOwn(changes, k))) {
    const version = await routerOSVersion(ctx.device);
    if (
      isRouterOS7172(version) ||
      (version?.major === 7 && version.minor === 25 && version.patch === 3) ||
      version?.raw === "7.26rc4"
    )
      return "Error: This RouterOS build does not save tunnel priorities, affinities, record-route or reoptimize-interval. Configure them on /mpls/traffic-eng/path and reference it with primary-path.";
  }
  if (menu === "/system/leds") {
    const version = await routerOSVersion(ctx.device);
    if (version?.major === 6 && (changes.color !== undefined || unset.includes("color")))
      return "Error: RouterOS 6 lacks LED color control.";
    // 7.26rc4 only accepts the numeric form of the documented zero color.
    if (version?.raw === "7.26rc4" && changes.color === "none") changes.color = 0;
    if (changes.interface !== undefined) {
      if (typeof changes.interface !== "string") return "Error: Supply a complete interface name.";
      const error = await interfaceNameError(ctx, changes.interface);
      if (error) return error;
    }
    for (const key of ["type", "leds"]) {
      const value = changes[key];
      if (value === undefined) continue;
      if (typeof value !== "string") return `Error: Supply exact LED ${key} names.`;
      const names = key === "leds" ? value.split(",") : [value];
      const wanted = new Set(names);
      if (names.some((n) => !n.trim()) || wanted.size !== names.length)
        return "Error: Supply distinct, nonempty LED names.";
      if (version?.major !== 6) {
        const allowed = await inspectFieldNames(`/system/leds/add ${key}=`, ctx, wanted).catch(
          () => undefined,
        );
        if (!allowed || names.some((n) => !allowed.has(n)))
          return `Error: Choose exact ${key} values advertised by this board.`;
      }
    }
  }
  if (menu === wirelessWds && changes["disable-running-check"] !== undefined) {
    const version = await routerOSVersion(ctx.device);
    if (!version || ["6.49.18", "7.17.2", "7.25.3", "7.26rc4"].includes(version.raw))
      return "Error: Cannot verify disable-running-check on WDS with this wireless build. No change sent.";
  }
  if (menu === legacyInterworking) {
    if (changes.name !== undefined && (typeof changes.name !== "string" || !changes.name.trim()))
      return "Error: Supply a nonempty Interworking profile name.";
    if (changes["wan-symmetric"] === true || changes["wan-at-capacity"] === true) {
      // On these builds either true flag sets the low bit of wan-status instead.
      const version = await routerOSVersion(ctx.device);
      if (!version || ["6.49.18", "7.17.2", "7.25.3", "7.26rc4"].includes(version.raw))
        return "Error: Cannot safely enable wan-symmetric or wan-at-capacity on this wireless build. RouterOS may change wan-status and leave the flag off.";
    }
  }
  if (menu === wirelessAlign) {
    const thresholds = reset ? { ...alignDefaults, ...changes } : changes;
    if (Number(thresholds["audio-min"]) > Number(thresholds["audio-max"]))
      return "Error: audio-min must not exceed audio-max. Reset defaults are -100 and -20.";
  }
  if (menu === wirelessSniffer) {
    if (
      changes["only-headers"] === false ||
      changes["multiple-channels"] === true ||
      changes["streaming-enabled"] === true
    )
      return "Error: Only headers-only, single-channel and disabled streaming are allowed.";
    if (changes["file-limit"] !== undefined && changes["file-name"] !== "")
      return "Error: Clear file-name when setting file-limit.";
    if (
      (changes["streaming-server"] !== undefined || changes["streaming-max-rate"] !== undefined) &&
      changes["streaming-enabled"] !== false
    )
      return "Error: Supply streaming-enabled=false with streaming settings.";
  }
  if (menu === "/routing/pimsm/instance") {
    const problem = pimInstanceError(
      changes.afi,
      changes["rp-hash-mask-length"],
      changes["ssm-range"],
    );
    if (problem) return `Error: ${problem}`;
  }
  if (menu === "/routing/pimsm/static-rp" || menu === "/routing/pimsm/bsr/rp-candidate") {
    const problem = pimGroupError(changes.address, changes.group);
    if (problem) return `Error: ${problem}`;
  }
  const candidate =
    menu === "/routing/pimsm/bsr/candidate" || menu === "/routing/pimsm/bsr/rp-candidate";
  if (candidate) {
    // The CLI rejects the second scope even if one of the two operations is an unset.
    if (["scope4", "scope6"].every((key) => Object.hasOwn(changes, key) || unset.includes(key)))
      return "Error: Change scope4 and scope6 in separate commands.";
    const address = changes.address;
    if (typeof address === "string") {
      const [ip, iface] = address.split("%");
      if (!iface && changes.disabled !== true)
        return "Error: Supply the candidate address with %interface, e.g. 192.0.2.1%ether2.";
      if (!ip!.includes(":") && Number(changes["hash-mask-length"]) > 31)
        return "Error: IPv4 BSR hash masks cannot exceed 31 bits.";
    }
    if (changes.disabled !== true && [0, 1, 2, 15].includes(Number(changes.scope6)))
      return "Error: RouterOS rejects non-routable scope6 values 0, 1, 2 and 15.";
  }
  if (menu === "/cmr/layout/node") {
    if (changes.device !== undefined && changes["target-layout"] !== undefined)
      return "Error: Select either device or target-layout, never both.";
    if (changes.layout !== undefined && changes.layout === changes["target-layout"])
      return "Error: A node cannot target its own layout.";
  }
  if (menu === "/ppp/profile") {
    const queueError = await pppQueueError(ctx, changes["queue-type"]);
    if (queueError) return queueError;
  }
  if (filterLists.includes(menu)) {
    const error = prepareFilterList(menu, changes, !row && !reset && !changes["copy-from"]);
    if (error) return error;
  }
  if (new Set(unset).size !== unset.length) return "Error: Duplicate unset field.";
  for (const key of unset) {
    if (!clearable.includes(key))
      return "Error: Field cannot be unset here. Preview the menu to see supported fields.";
    if (Object.hasOwn(changes, key)) return "Error: Cannot set and unset the same field.";
    if (filterLists.includes(menu)) {
      // !regexp can resurrect old communities. An empty value clears both modes.
      if (key !== unset[0] || changes.communities !== undefined || changes.regexp !== undefined)
        continue;
      if (unset.length === 1 && row) {
        const other = key === "regexp" ? "communities" : "regexp";
        const check = new Cmd(`${queuePath} print count-only where`)
          .set(".id", row)
          .raw("and")
          .raw(`([:tostr $"${other}"]="")`);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: The other matcher may be active. Read the row or explicitly unset both communities and regexp.";
      }
      cmd.set("communities", "");
      continue;
    }
    // A template requires the interfaces property even when it has no members.
    if (menu === isisTemplate && key === "interfaces") cmd.set(key, "");
    else if (
      menu === "/ip/dhcp-server/network" &&
      key === "next-server" &&
      (await routerOSVersion(ctx.device))?.major === 6
    )
      cmd.set(key, "0.0.0.0");
    else cmd.switch(propertyName(key), false);
  }
  if (menu === selectRule) {
    const count = Object.keys(changes).filter((key) => key.startsWith("do-")).length;
    if (count > 1 || (!row && !changes["copy-from"] && count === 0))
      return "Error: Supply exactly one do-* action when adding or resetting a selection rule. Set one to replace an existing action.";
    if (!row && !changes["copy-from"] && changes.chain === undefined)
      return "Error: Supply a chain for the selection rule.";
  }
  // Multi-passphrase get returns 0 for none, but even 7.26rc4 refuses vlan-id=0.
  if (menu === "/interface/wifi/security/multi-passphrase" && String(changes["vlan-id"]) === "0")
    changes["vlan-id"] = "none";
  if (menu === modbusRule) {
    if (changes.comment && (await routerOSVersion(ctx.device))?.raw === "7.26rc4")
      return "Error: RouterOS 7.26rc4 ignores Modbus security rule comments.";
    const codes = changes["allowed-function-codes"];
    if (codes !== undefined) {
      const parts = String(codes).split(",");
      if (parts.some((k) => !/^[1-9]\d{0,2}$/.test(k) || Number(k) > 127))
        return "Error: Supply comma-separated Modbus function codes from 1 to 127.";
      // RouterOS stores these as a set in ascending order.
      changes["allowed-function-codes"] = [...new Set(parts.map(Number))]
        .sort((a, b) => a - b)
        .join(",");
    }
  }
  if (menu === "/iot/lora") {
    if (Number(changes["antenna-gain"]) < 0 && (await isRouterOS725OrLater(ctx)))
      return "Error: Use antenna-gain 0..127 on RouterOS 7.25 or later.";
    if (
      changes["lbt-enabled"] === false &&
      (changes["listen-time"] !== undefined || changes["rssi-threshold"] !== undefined)
    )
      return "Error: Omit listen-time and rssi-threshold when disabling LBT.";
    if (changes["spoof-gps"] === false && changes.alt !== undefined)
      return "Error: Omit alt when disabling spoof-gps.";
  }
  if (menu === "/iot/wiliot" || menu === "/iot/lora") {
    if (changes["spoof-gps"] === true && (changes.lat === undefined || changes.long === undefined))
      return "Error: Supply both lat and long when enabling spoof-gps. RouterOS can retain hidden coordinates.";
    if (changes["spoof-gps"] === false && (changes.lat !== undefined || changes.long !== undefined))
      return "Error: Omit lat and long when disabling spoof-gps. Stored coordinates become hidden.";
    if (menu === "/iot/wiliot" && changes.features === "bridge,gateway")
      changes.features = "gateway,bridge";
  }
  if (menu === "/iot/bluetooth/advertisers/ad-structures" && changes.data !== undefined) {
    const data = String(changes.data);
    if (!data) return "Error: Supply nonempty Bluetooth AD data.";
    if (
      (changes.type === "service-data" || changes.type === "manufacturer-data") &&
      !/^(?:[a-fA-F0-9]{2}){2,}$/.test(data)
    )
      return "Error: Supply at least two complete hexadecimal bytes for the service UUID or company ID.";
  }
  if (
    (menu === "/interface/wifi/access-list" ||
      menu === "/interface/wireless/access-list" ||
      menu === "/caps-man/access-list") &&
    (changes.time !== undefined || changes.days !== undefined || unset.includes("days"))
  ) {
    const modern = menu === "/interface/wifi/access-list";
    const version = modern ? await routerOSVersion(ctx.device) : undefined;
    const combined = !modern || combinedWifiTime(version);
    if (combined && (changes.days !== undefined || unset.includes("days")))
      return "Error: This driver has no separate days field. Supply time=8h-18h,mon,tue or unset time.";
    if (
      typeof changes.time === "string" &&
      (version || !modern) &&
      changes.time.includes(",") !== combined
    )
      return combined
        ? "Error: Include weekdays in time, e.g. 8h-18h,mon,tue."
        : "Error: RouterOS 7.21+ WiFi takes weekdays in days, separately from time.";
  }
  if (
    menu === "/port" &&
    reset &&
    changes.name !== undefined &&
    (typeof changes.name !== "string" || !changes.name.trim())
  )
    return "Error: Supply a nonempty serial port name.";
  if (menu === logRule && reset) {
    if (changes.topics !== undefined && typeof changes.topics !== "string")
      return "Error: Supply comma-separated logging topics.";
    if (changes.regex !== undefined && typeof changes.regex !== "string")
      return "Error: Supply a logging regex string.";
    const issue = await loggingVersionError(ctx, {
      topics: changes.topics,
      regex_negated: changes.regex?.startsWith("!"),
    });
    if (issue) return issue;
  }
  if (timeMenu(menu)) {
    const error = await timeInputError(ctx, menu, changes);
    if (error) return error;
  }
  const checked = fieldChecks[menu]?.safeParse(changes);
  if (checked && !checked.success) {
    const issue = checked.error.issues[0]!;
    return `Error: ${issue.path.join(".") || menu} — ${issue.message}`;
  }
  if (menu === "/ip/dhcp-relay" || menu === "/ipv6/dhcp-relay") {
    const error = await relayInputError(ctx, changes, unset);
    if (error) return error;
    if (reset && typeof changes.interface === "string") {
      const issue = await interfaceNameError(ctx, changes.interface);
      if (issue) return issue;
      if (
        menu === "/ipv6/dhcp-relay" &&
        typeof changes["link-address"] === "string" &&
        isRouterOS7172(await routerOSVersion(ctx.device))
      ) {
        const link = await relayLinkError(ctx, changes.interface, changes["link-address"]);
        if (link) return link;
      }
    }
  }
  if (menu === "/iot/modbus") {
    const timing = modbusTimingFields.some((k) => k in changes);
    const timeout = changes.timeout;
    const legacy =
      (timing || typeof timeout === "number") && isRouterOS7172(await routerOSVersion(ctx.device));
    if (legacy && timing)
      return "Error: RouterOS 7.17.2 lacks rx-switch-offset and interframe-gap.";
    // The 7.17.2 polling service rejects more than one second despite the advertised uint32.
    if (typeof timeout === "number" && (legacy ? timeout > 1000 : timeout < 10))
      return legacy
        ? "Error: Modbus timeout must be 0..1000 ms on RouterOS 7.17.2."
        : "Error: Modbus timeout must be 10..10000 ms.";
  }
  const entries = Object.entries(changes);
  if (!entries.length && !unset.length) return "Error: Supply at least one property.";
  for (const [key, value] of entries) {
    if (spec.bare?.split(" ").includes(key)) {
      if (typeof value !== "boolean" && value !== "yes" && value !== "no")
        return `Error: Expected a boolean for ${key}.`;
      if (legacyOspf) ospfField(cmd, key, value, true);
      else cmd.switch(key, value === true || value === "yes");
    } else if (switches.includes(key)) {
      if (typeof value !== "boolean") return `Error: Expected a boolean for ${key}.`;
      cmd.bool(key, value);
    } else if (values.includes(key)) {
      if (key === "copy-from" || key === "place-before") {
        if (!stableId.safeParse(value).success)
          return `Error: Supply the stable .id of an existing row for ${key}.`;
        continue; // addVerifiedRow appends the validated selectors once.
      }
      const validator =
        candidate &&
        (key === "priority" || key === "holdtime") &&
        isRouterOS7172(await routerOSVersion(ctx.device))
          ? uint32Field
          : legacyTe && Object.hasOwn(teLegacyTimers, key)
            ? teLegacyTimers[key]
            : propertyValidators[menu]?.[key];
      if (validator) {
        const parsed = validator.safeParse(value);
        if (!parsed.success) return `Error: ${key} — ${validator.description}`;
        if (
          validator === ripSources ||
          validator === ospfRedistribute ||
          validator === ripRedistribute ||
          validator === ospfNetworks
        ) {
          const list = String(parsed.data);
          if (validator === ripRedistribute) {
            const error = await ripRedistributionError(ctx, list);
            if (error) return error;
          }
          cmd.set(key, list);
          changes[key] = list;
          continue;
        }
      }
      const choices = configChoices[menu]?.[key];
      // Tunnel callers used false before dont-fragment became a no/inherit enum.
      // CHR 7.17.2 through 7.26rc4 turn IPv6 graph prefixes into 0.0.0.0/0 on reset.
      if (
        reset &&
        fieldChecks[menu] === graphFields &&
        key === "allow-address" &&
        String(value).includes(":")
      ) {
        if (changes.disabled !== true)
          return "Error: Use disabled=true for an IPv6 graph reset. Verify access before enabling.";
        cmd.set(key, "127.0.0.1/32");
        continue;
      }
      if (
        ((menu === "/interface/wifi/interworking" || menu === legacyInterworking) &&
          key === "authentication-types") ||
        ((menu === "/interface/wifi" || menu.startsWith("/interface/wifi/")) &&
          key === "interworking.authentication-types")
      ) {
        if (typeof value !== "string") return "Error: Supply authentication-types as text.";
        const err = appendInterworkingAuth(cmd, key, value);
        if (err) return err;
        continue;
      }
      const scalar = key === "dont-fragment" && choices && value === false ? "no" : value;
      if (typeof scalar === "boolean") return `Error: Expected a string or number for ${key}.`;
      if (choices && !choices.includes(String(scalar)))
        return `Error: Expected ${choices.join(" or ")} for ${key}.`;
      if (menu === "/mpls/settings" && key === "dynamic-label-range") {
        const range = await mplsRange(ctx, String(scalar));
        if (range.startsWith("Error:")) return range;
        cmd.set(key, range);
        changes[key] = range;
        continue;
      }
      if (isMplsInterface(menu) && key === "interface") {
        const ref = typeof scalar === "string" && (await mplsInterfaceRef(ctx, menu, scalar));
        if (!ref) return "Error: Supply an exact interface or interface list name or ID.";
        cmd.set(key, ref.id);
        changes[key] = ref.name;
        continue;
      }
      if (legacyMpls && key === "transport-addresses") {
        cmd.set("transport-address", scalar);
        continue;
      }
      if (mappingDirection(menu) && key === "nexthop") {
        if (typeof scalar !== "string") return "Error: Supply a next hop.";
        const problem = await nextHopError(ctx, scalar);
        if (problem) return `Error: ${problem}`;
      }
      if (key === "vrf" && (mappingDirection(menu) || (isMplsRule(menu) && scalar !== "any"))) {
        if (typeof scalar !== "string") return "Error: Supply the VRF name or ID.";
        const problem = await teField(ctx, cmd, key, scalar, changes, false);
        if (problem) return problem;
        continue;
      }
      if (isTeMenu(menu) && key === "name" && (typeof scalar !== "string" || !scalar.trim()))
        return "Error: Supply a nonempty MPLS TE name.";
      if (
        isTeMenu(menu) &&
        ["interface", "hops", "primary-path", "secondary-paths", "vrf"].includes(key)
      ) {
        if (typeof scalar !== "string") return `Error: Supply text for ${key}.`;
        const problem = await teField(ctx, cmd, key, scalar, changes, legacyTe);
        if (problem) return problem;
        continue;
      }
      if (menu === "/interface/mesh/port" && (key === "mesh" || key === "interface")) {
        const byId = stableId.safeParse(scalar).success;
        const ref =
          typeof scalar === "string" &&
          (await resolveSingleRowId(
            key === "mesh" ? "/interface mesh" : "/interface",
            "name",
            byId ? undefined : scalar,
            byId ? scalar : undefined,
            ctx,
          ));
        if (!ref) return `Error: Supply an exact existing name or ID for ${key}.`;
        cmd.set(key, ref);
        continue;
      }
      if (menu === "/interface/bonding") {
        // 7.17.2 rejects even the current name on reset. Keep it in the identity guard.
        if (reset && key === "name" && isRouterOS7172(await routerOSVersion(ctx.device))) continue;
        const member = key === "slaves" || key === "primary" ? members[key] : undefined;
        if (member) {
          cmd.set(key, member.ids);
          changes[key] = member.names;
          continue;
        }
      }
      if (menu === "/interface/list" && key === "name" && !String(scalar).trim())
        return "Error: Supply a nonempty interface list name.";
      if (
        (menu === "/interface/list" && (key === "include" || key === "exclude")) ||
        (menu === "/interface/list/member" && (key === "interface" || key === "list")) ||
        menu === "/interface/detect-internet"
      ) {
        const name = await listField(ctx, cmd, key, String(scalar));
        if (name === undefined)
          return key === "request-interval"
            ? "Error: Use 60 to 86400 whole seconds."
            : `Error: Supply exact names or stable IDs for ${key}.`;
        changes[key] = name;
        continue;
      }
      if (menu === "/ip/dhcp-server/lease" && key === "address") {
        const address = await resolveLeaseAddress(ctx, String(scalar).trim());
        if (!address) return "Error: Use an IPv4 address or one existing address pool.";
        cmd.set(key, address);
        if (reset) changes[key] = address;
        continue;
      }
      const sources = dhcpAssignment(menu, key);
      if (sources) {
        const resolved = await resolveDhcpAssignment(ctx, sources, key, scalar);
        if (!resolved)
          return `Error: Cannot resolve ${key}. ${key === "dhcp-option-set" ? dhcpSetHint : dhcpOptionHint}`;
        cmd.set(key, resolved.ids);
        changes[key] = resolved.names;
        continue;
      }
      if (
        menu === "/routing/bgp/vpls" &&
        [
          "bridge-cost",
          "bridge-horizon",
          "bridge-pvid",
          "site-id",
          "pw-l2mtu",
          "local-pref",
        ].includes(key) &&
        /^\d+$/.test(String(scalar))
      ) {
        changes[key] = Number(scalar);
        cmd.set(key, Number(scalar));
        continue;
      }
      if (key === "code" && dhcpCodeFields[menu]) {
        const code = dhcpCodeNumber(scalar);
        cmd.set(key, code);
        if (reset) changes[key] = code;
        continue;
      }
      if (menu === "/ip/dhcp-server/matcher" && Object.hasOwn(matcherReferences, key)) {
        const ref = await matcherReference(
          ctx,
          key as keyof typeof matcherReferences,
          String(scalar),
        );
        if (!ref)
          return `Error: Supply an exact, unambiguous ${key} or its stable ID. A row can shadow a reserved name.`;
        cmd.set(key, ref);
        if (reset) changes[key] = ref;
        continue;
      }
      if (legacyOspf) {
        ospfField(cmd, key, scalar, true);
        continue;
      }
      if (menu === "/routing/ospf/static-neighbor" && key === "poll-interval") {
        changes[key] = Number(routerOSDurationNanos(String(scalar).trim())! / 1000000000n);
        cmd.set(key, changes[key]);
        continue;
      }
      if (menu === isisTemplate && key === "interfaces") continue;
      if (
        key === "interfaces" &&
        row &&
        (menu === "/ip/vrf" ||
          menu === "/routing/rip/interface-template" ||
          menu === "/routing/ospf/interface-template")
      ) {
        const resolved =
          typeof scalar === "string" && (await resolveRoutingInterfaces(ctx, scalar));
        if (!resolved) return "Error: Supply exact interface or list names or stable IDs.";
        cmd.set(key, resolved.ids);
        changes[key] = resolved.names;
      } else if (menu === "/routing/rip/instance" && key === "afi") {
        changes[key] = await ripAfi(ctx, String(scalar));
        cmd.set(key, changes[key]);
      } else if (menu === "/routing/rip/instance" && Object.hasOwn(ripTimerFields, key)) {
        changes[key] = ripSeconds(String(scalar).trim())!;
        cmd.set(key, changes[key]);
      } else if (menu === "/routing/rpki" && Object.hasOwn(rpkiIntervals, key)) {
        cmd.set(key, rpkiSeconds(scalar)!);
      } else if (menu === "/ip/pool" && key === "next-pool") {
        const next = await resolveNextPool(ctx, String(scalar));
        if (!next) return nextPoolError;
        if (next.toUpperCase() === row?.toUpperCase())
          return "Error: A pool cannot point to itself.";
        cmd.set(key, next);
        if (reset) changes[key] = next;
      } else if (menu === systemDashboard && key === "uplink-interfaces" && scalar !== "") {
        const uplinks = await resolveInterfaceRefs(ctx, String(scalar));
        if (!uplinks)
          return "Error: Supply exact existing interface or interface list names or stable IDs for uplink-interfaces.";
        cmd.set(key, uplinks.ids);
        changes[key] = uplinks.names;
      } else if (menu === "/interface/bridge" && key === "mlag-peer-port") {
        const peer = await bridgePeer(ctx, String(scalar));
        if (!peer) return peerError;
        cmd.set(key, peer);
      } else if (isQueuePath(queuePath) && queueReferences.has(key)) {
        const ref = await queueField(ctx, queuePath, cmd, key, String(scalar));
        if (ref === undefined) return queueFieldError(key);
        changes[key] = ref;
      } else if (menu === "/queue/simple" && pairedFields.has(key)) {
        const pair = (key === "priority" ? queuePriority : queuePairValue).safeParse(
          String(scalar),
        );
        if (!pair.success) return `Error: Invalid upload/download value for ${key}.`;
        changes[key] = queuePair(pair.data)!;
        cmd.set(key, changes[key]);
      } else if (
        menu === "/container/config" &&
        ["memory-high", "memory-max", "swap-max"].includes(key)
      ) {
        cmd.set(key, containerLimit(scalar, key === "swap-max")!);
      } else if (menu === "/system/logging" && key === "action") {
        const action = await loggingActionId(ctx, String(scalar));
        if (!action) return logNameError;
        cmd.set(key, action);
      } else if (menu === flowMenu && key === "src-address") {
        const source = await flowSource(ctx, String(scalar), row ?? changes["copy-from"]);
        if (!source) return "Error: Cannot verify the existing Traffic Flow source address.";
        cmd.set(key, source);
      } else if (isPonChange(menu, { [key]: scalar }, false))
        cmd.raw(`${key}=${quoted(String(scalar))}`);
      else cmd.set(propertyName(key), scalar);
    } else
      return "Error: Property is unavailable for this menu. Omit properties to inspect accepted fields.";
  }
  if (menu === "/routing/bgp/instance") {
    const version = await routerOSVersion(ctx.device);
    const requested = [...Object.keys(changes), ...unset];
    if (legacyBgpVpn(version))
      return "Error: Separate BGP instances require RouterOS 7.20 or later on v7.";
    if (
      version &&
      version.major === 7 &&
      version.minor < 25 &&
      requested.includes("always-compare-med")
    )
      return "Error: always-compare-med requires RouterOS 7.25 or later.";
    if (version?.major === 6) {
      if (
        requested.some((key) => ["always-compare-med", "multipath", "vrf"].includes(key)) ||
        String(changes.as).includes("/")
      )
        return "Error: RouterOS 6 lacks these BGP instance options.";
      if (changes["router-id"] !== undefined && !z.ipv4().safeParse(changes["router-id"]).success)
        return "Error: RouterOS 6 requires an IPv4 router-id.";
    } else {
      const issue = await bgpReferenceError(ctx, {
        "import.router-id": changes["router-id"],
        "routing-table": changes["routing-table"],
        vrf: changes.vrf,
      });
      if (issue) return issue.replace("import.router-id", "router-id");
    }
  }
  if (menu === "/routing/rpki") {
    const issue = await bgpReferenceError(ctx, changes);
    if (issue) return issue;
  }
  if (menu === "/routing/bgp/vpn") {
    const version = await routerOSVersion(ctx.device);
    const legacy = legacyBgpVpn(version);
    if (legacy && changes.instance !== undefined)
      return "Error: Before RouterOS 7.20 omit instance and optionally use import.router-id.";
    if (
      !legacy &&
      (changes["import.router-id"] !== undefined || unset.includes("import.router-id"))
    )
      return "Error: import.router-id is only available before RouterOS 7.20. Use instance on later releases.";
    if (
      isRouterOS7172(version) &&
      String(changes["export.redistribute"]).split(",").includes("slaac")
    )
      return "Error: RouterOS 7.17.2 lacks slaac for VPN export.redistribute.";
    if (spec === rowAddFields[menu] && !changes["copy-from"]) {
      for (const key of requiredOnCreate[menu]!.split(" ")) {
        if (legacy && key === "instance") continue;
        if (!changes[key]) return `Error: Supply ${key} for ${menu}.`;
      }
    }
    const issue = await bgpReferenceError(ctx, changes);
    if (issue) return issue;
  }
  if (menu === "/routing/bgp/evpn") {
    const version = await routerOSVersion(ctx.device);
    if (version?.major === 6 || legacyBgpVpn(version))
      return "Error: EVPN requires a RouterOS release with BGP instances.";
    const source = row ?? changes["copy-from"];
    if (spec === rowAddFields[menu] && !source && !changes.instance)
      return "Error: Supply the BGP instance.";
    const problem = await evpnError(
      ctx,
      changes,
      typeof source === "string" ? source : undefined,
      unset,
    );
    if (problem) return problem;
  }
  if (
    menu === "/mpls/traffic-eng/tunnel" &&
    changes["to-address"] &&
    changes["from-address"] &&
    String(changes["to-address"]).includes(":") !== String(changes["from-address"]).includes(":")
  )
    return "Error: Supply tunnel endpoints in the same address family.";
  if (menu === "/interface/mesh") {
    // Edits and copies inherit omitted timers. A fresh add or reset uses 10s and 22s.
    const defaults = !row && changes["copy-from"] === undefined;
    const interval = changes["hwmp-rann-interval"] ?? (defaults ? "10s" : undefined);
    const lifetime = changes["hwmp-rann-lifetime"] ?? (defaults ? "22s" : undefined);
    if (
      interval !== undefined &&
      lifetime !== undefined &&
      routerOSDurationNanos(String(interval))! > routerOSDurationNanos(String(lifetime))!
    )
      return "Error: hwmp-rann-interval cannot exceed hwmp-rann-lifetime.";
  }
  if (menu === "/interface/bridge/port") {
    const problem = await bridgePortCostError(
      ctx,
      changes["path-cost"],
      changes["internal-path-cost"],
    );
    if (problem) return problem;
  }
  if (
    (menu === "/interface/bridge/port" || menu === "/interface/bridge/port/mst-override") &&
    unset.some((key) => key === "path-cost" || key === "internal-path-cost") &&
    (await isRouterOS6(ctx))
  )
    return "Error: RouterOS 6 cannot unset bridge port costs. Supply an explicit cost.";
  if (menu === "/ip/arp" && !reset && changes.interface !== undefined) {
    if (typeof changes.interface !== "string") return "Error: Supply the complete interface name.";
    const error = await interfaceNameError(ctx, changes.interface);
    if (error) return error;
  }
  if (menu === "/ipv6/neighbor" || menu === "/ipv6/nd" || menu.startsWith("/ipv6/nd/")) {
    const problem = await checkNdProperties(ctx, menu, changes);
    if (problem) return problem;
  }
  if (menu === "/interface/vpls" || menu === "/routing/bgp/vpls") {
    const source = row ?? changes["copy-from"];
    const issue = await vplsError(
      ctx,
      menu,
      changes,
      typeof source === "string" ? source : undefined,
      unset,
      reset,
    );
    if (issue) return issue;
    const vrf = typeof changes.peer === "string" ? changes.peer.split("@")[1] : changes.vrf;
    const reference = await bgpReferenceError(ctx, { ...changes, vrf });
    if (reference) return reference;
  }
  if (menu === "/cmr/alert") {
    const issue = cmrConditionError(changes, !row && changes["copy-from"] === undefined);
    if (issue) return issue;
  }
  if (menu === "/routing/ospf/instance" && !legacyOspf) {
    const error = await ospfInstanceError(ctx, changes, row);
    if (error) return error;
  }
  // Only interface and template resets already compare the saved area in their identity guard.
  if (menu.startsWith("/routing/ospf/") && (row || spec !== routingResetFields[menu])) {
    const error = await routingReferenceError(ctx, "OSPF", changes);
    if (error) return error;
  }
  if (
    (menu === "/routing/rip/interface-template" && row) ||
    menu === "/routing/rip/static-neighbor"
  ) {
    const error = await routingReferenceError(ctx, "RIP", changes);
    if (error) return error;
    if (changes["key-chain"] !== undefined) {
      const missing = await ripKeyChainError(ctx, changes["key-chain"]);
      if (missing) return missing;
    }
  }
  if (menu === isisTemplate) {
    if ("instance" in changes && !label.safeParse(changes.instance).success)
      return "Error: Supply a nonempty instance value.";
    if (!row) {
      const error = isisLinkError(changes);
      if (error) return error;
    }
    if (typeof changes.instance === "string" && !(await exactIsisInstance(ctx, changes.instance)))
      return "Error: Supply the exact IS-IS instance name.";
    if (typeof changes.interfaces === "string") {
      const resolved = await resolveRoutingInterfaces(ctx, changes.interfaces);
      if (!resolved) return "Error: Supply exact IS-IS interface or list names or stable IDs.";
      cmd.set("interfaces", resolved.ids);
      changes.interfaces = resolved.names;
    }
  }
  if (menu === "/iot/lora/servers") {
    const udp = ["up-port", "down-port", "netid", "joineui"].some((key) => key in changes);
    const station = ["ssl", "certificate", "port", "interval"].some((key) => key in changes);
    if (udp && station) return "Error: Separate UDP fields from LNS and CUPS settings.";
    if (udp || station) {
      let protocol = changes.protocol;
      if (row && protocol === undefined) {
        const read = new Cmd("/iot lora servers get")
          .set("number", row)
          .set("value-name", "protocol");
        protocol = (
          await executeMikrotikCommand(new Cmd(":put").raw(`[${read.build()}]`).build(), ctx)
        ).trim();
      }
      if (udp && protocol !== "UDP")
        return "Error: up-port, down-port, netid and joineui require UDP.";
      if (station && protocol !== "LNS" && protocol !== "CUPS")
        return "Error: port, ssl and certificate require LNS or CUPS.";
      if (changes.interval !== undefined && protocol !== "CUPS")
        return "Error: interval requires CUPS.";
    }
  }
  // Switching away from a redirect hides its data. Switching back can reactivate an old URL.
  if (
    menu === "/ip/proxy/access" &&
    (changes.action === "redirect" || changes.action === "url-append") &&
    !changes["action-data"]
  )
    return "Error: Specify action-data explicitly for redirect or url-append.";
  if (menu === gardenIp) {
    const source = row ?? changes["copy-from"];
    if (typeof source === "string") {
      const match = new Cmd("/ip hotspot walled-garden ip print count-only where").set(
        ".id",
        source,
      );
      const host = changes["dst-address"] && changes["dst-host"] === undefined;
      const address = changes["dst-host"] && !unset.includes("dst-address");
      const port = changes["dst-port"] !== undefined && changes.protocol === undefined;
      if (port && unset.includes("protocol"))
        return "Error: Cannot unset protocol while specifying dst-port.";
      // A copy or edit can inherit even a zero or inverted port. Never drop it implicitly.
      const needsNoPort =
        changes["dst-port"] === undefined &&
        !unset.includes("dst-port") &&
        (unset.includes("protocol") ||
          (changes.protocol !== undefined && !gardenPortProtocol(changes.protocol)));
      if (needsNoPort) match.raw("and !dst-port");
      if (host) match.raw("and !dst-host");
      if (address) match.raw("and !dst-address");
      if (port)
        match.raw(
          "and (protocol=tcp or protocol=udp or protocol=udp-lite or protocol=dccp or protocol=sctp)",
        );
      if (
        (host || address || port || needsNoPort) &&
        (await executeMikrotikCommand(match.build(), ctx)).trim() !== "1"
      )
        return needsNoPort
          ? "Error: Check the inherited dst-port and destination. Unset dst-port in the same edit or copy from a rule without a port."
          : 'Error: Check the inherited protocol and destination. Clear dst-host with "" or unset dst-address before changing match type.';
    }
  }
  if (menu === "/ip/proxy/access" && changes["action-data"] !== undefined) {
    const source = row ?? changes["copy-from"];
    if (changes.action === undefined && typeof source === "string") {
      const check = new Cmd("/ip proxy access print count-only where")
        .set(".id", source)
        .raw("and (action=redirect or action=url-append)");
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: action-data requires an existing redirect or url-append action.";
    } else if (changes.action !== "redirect" && changes.action !== "url-append")
      return "Error: action-data requires action=redirect or url-append.";
  }
  // These builds accept the scope but immediately deactivate the elected BSR.
  if (
    menu === "/routing/pimsm/bsr/candidate" &&
    changes.disabled !== true &&
    (changes.scope4 !== undefined || changes.scope6 !== undefined || changes.disabled === false)
  ) {
    const version = await routerOSVersion(ctx.device);
    if (
      version?.raw === "7.26rc4" ||
      (version?.major === 7 && version.minor === 25 && version.patch === 3)
    ) {
      const source = row ?? changes["copy-from"];
      const prior = typeof source === "string" ? await readStaticRow(ctx, menu, source) : undefined;
      if (source && !prior)
        return "Error: Cannot verify the existing BSR candidate. Refresh the table.";
      if (changes.disabled === false || !prior?.disabled) {
        const address = String(changes.address ?? prior?.address ?? "");
        const scope = address.split("%")[0]!.includes(":") ? "scope6" : "scope4";
        if (!unset.includes(scope) && (changes[scope] ?? prior?.[scope]) !== undefined)
          return `Error: RouterOS ${version.raw} leaves this BSR candidate inactive with explicit ${scope}. Omit it or clear the existing override before enabling.`;
      }
    }
  }
  if (menu === "/disk/btrfs/subvolume") {
    const version = await routerOSVersion(ctx.device);
    if (
      version?.raw === "7.26rc4" ||
      (version?.major === 7 && version.minor === 25 && version.patch === 3)
    ) {
      if (row && ["name", "parent", "read-only"].some((key) => key in changes))
        return "Error: RouterOS cannot change a subvolume's name, parent or read-only flag. Set them at creation.";
      if (!row && changes["read-only"] === true && !String(changes.parent ?? "").trim()) {
        const source = changes["copy-from"];
        const error = "Error: Only a snapshot with a parent can be created read-only.";
        if (typeof source !== "string" || changes.parent !== undefined) return error;
        const check = new Cmd("/disk btrfs subvolume print count-only where")
          .set(".id", source)
          .raw("and snapshot=yes");
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1") return error;
      }
    }
  }
  if (
    (menu === "/dude/agent" && !row) ||
    (Object.hasOwn(dudeResetFields, menu) && changes.comment !== undefined)
  ) {
    const version = await routerOSVersion(ctx.device);
    if (
      version?.raw === "7.26rc4" ||
      (version?.major === 7 && version.minor === 25 && version.patch === 3)
    ) {
      const release = version.raw ?? "7.25.3";
      return menu === "/dude/agent"
        ? `Error: RouterOS ${release} does not implement Dude agent creation.`
        : `Error: RouterOS ${release} ignores comments on these Dude objects. Omit comment.`;
    }
  }
  if (fieldChecks[menu] === graphFields) return graphCommentError(ctx, changes.comment);
  if (iotRow(menu)) {
    if (changes.name !== undefined && (typeof changes.name !== "string" || !changes.name.trim()))
      return "Error: Supply a nonempty name.";
    if (menu === upsMenu) {
      if (changes.comment !== undefined) {
        const issue = await upsCommentError(ctx);
        if (issue) return issue;
      }
      return upsPortError(ctx, changes.port);
    } else {
      const key = menu === netIdMenu ? "netids" : "joineuis";
      const width = key === "netids" ? 6 : 16;
      if (
        changes[key] !== undefined &&
        !validLoraRanges(
          changes[key],
          width,
          key === "netids" && isRouterOS7172(await routerOSVersion(ctx.device)),
        )
      )
        return `Error: Use comma-separated ascending ${key} ranges with ${width} hexadecimal digits per endpoint.`;
    }
  }
  if (menu === ipsecMode) return ipsecModeError(ctx, changes, row);
  if (menu === ipsecGroup && changes.comment !== undefined) {
    const version = await routerOSVersion(ctx.device);
    if (
      version?.raw === "7.26rc4" ||
      (version?.major === 7 && version.minor === 25 && version.patch === 3)
    )
      return "Error: This RouterOS version ignores IPsec policy group comments. Omit comment.";
  }
  if (menu === irqMenu) return cpuError(ctx, changes.cpu);
  if (menu === "/system/package/update" && changes.vrf !== undefined) {
    const version = await routerOSVersion(ctx.device);
    if (version && (version.major < 7 || (version.major === 7 && version.minor < 26)))
      return "Error: Package update VRF requires RouterOS 7.26 or later.";
    const problem = await vrfNameError(ctx, changes.vrf);
    if (problem) return problem;
  }
  if (
    [
      "/interface/sstp-client",
      "/interface/ovpn-client",
      "/interface/sstp-server/server",
      "/interface/ovpn-server/server",
    ].includes(menu) &&
    typeof changes["tls-version"] === "string"
  )
    return tlsVersionError(ctx, changes["tls-version"], "vpn");
  if (menu.startsWith("/caps-man/")) return wifiReferenceError(ctx, menu, changes);
  if (
    menu === "/interface/wifi" ||
    menu === "/interface/wireless" ||
    menu === nstremeDual ||
    menu === wirelessWds ||
    menu.startsWith("/interface/wifi/") ||
    menu === "/cmr/wifi/radio"
  ) {
    const error = await wifiVersionError(ctx, changes, unset, menu);
    if (error) return error;
    if (
      menu.startsWith("/interface/wifi/") ||
      menu === "/interface/wifi" ||
      menu === wirelessWds ||
      menu === nstremeDual
    )
      return wifiReferenceError(ctx, menu, changes, row);
    return;
  }
  if (menu === "/routing/rule") return policyError(ctx, queuePath, changes, unset, row);
}

/** Read the new path and service flags before reporting a database change as verified. */
async function writeManagerPath(ctx: ToolContext, command: string, destination: string) {
  try {
    const result = (await executeMikrotikCommand(command, ctx)).trim();
    if (result === "changed")
      return "Error: User Manager state changed. No database switch attempted.";
    if (!result && (await inactiveManagerPath(ctx)) === destination)
      return "Database path accepted and verified. User Manager and payments are disabled. Check accounts, RADIUS ports and advanced settings before enabling.";
  } catch {
    // A transport failure can occur after RouterOS has selected the database.
  }
  return "Error: Database switch unconfirmed. Immediately check the active path, RADIUS and payment settings before retrying.";
}
const settingsCredential = z.string().min(1).max(512).optional();
const settingsInput = {
  web_private_password: settingsCredential.describe(
    "User Manager /um/PRIVATE/ report password. Set separately from PayPal and public settings.",
  ),
  paypal_password: settingsCredential.describe(
    "User Manager PayPal API password. Requires paypal-allow=no. May accompany paypal_signature.",
  ),
  paypal_signature: settingsCredential.describe(
    "User Manager PayPal API signature. Requires paypal-allow=no. May accompany paypal_password.",
  ),
  backup_verified: databaseBackup,
  confirm_routerboot: confirmRouterBoot,
  confirm_scripts: confirmScripts,
  cmr_identity_secret: cmrIdentity,
  trap_community_id: stableId
    .optional()
    .describe(
      "For /snmp only. Select an existing /snmp/community by stable .id from read_routeros_table. Never pass the community name. Check the trap targets and version before changing the community.",
    ),
  secret: settingsCredential.describe(
    "Supply alone with menu and confirm_menu. Fixed DHCP RADIUS password (applies immediately, excludes empty and same-as-user) or replacement password for a disabled local update mirror with a username and primary server.",
  ),
  menu: menuOf(globalSetFields),
  unset: unsetFields,
  properties,
  confirm_menu: z
    .string()
    .optional()
    .describe("Repeat the exact menu path to confirm this operation."),
};

// Do not reset learned entries, protocol-generated records or the main routing table.
const resetHasDynamic = new Set([
  ...pppBindings,
  ...mappingMenus,
  "/ip/dhcp-client",
  "/ip/dhcp-server",
  "/ipv6/dhcp-client",
  "/ipv6/dhcp-server",
  "/ip/firewall/address-list",
  "/ipv6/firewall/address-list",
  "/interface/bridge",
  "/interface/bridge/host",
  "/interface/bridge/port",
  "/interface/bridge/vlan",
  "/interface/mesh/port",
  "/interface/vpls",
  "/interface/vxlan/vteps",
  "/ip/arp",
  "/ip/dhcp-server/lease",
  "/ip/dhcp-server/network",
  "/ip/dns/static",
  "/ipv6/dhcp-server/binding",
  "/ipv6/neighbor",
  "/caps-man/manager/interface",
  wirelessWds,
  "/system/ntp/client/servers",
  "/interface/bridge/mdb",
  "/interface/bridge/msti",
  "/interface/bridge/port/mst-override",
  "/interface/list",
  "/interface/list/member",
  "/ip/address",
  "/ipv6/address",
  "/ipv6/nd/prefix",
  "/ipv6/pool",
  "/mpls/ldp/local-mapping",
  "/mpls/ldp/remote-mapping",
  "/queue/simple",
  openflowPort,
  "/routing/id",
  "/routing/igmp-proxy/interface",
  "/routing/igmp-proxy/mfc",
  "/routing/ospf/area",
  "/routing/table",
]);
const resetInterfaces = new Set([
  wirelessWds,
  nstremeDual,
  ...pppBindings,
  "/interface/bridge",
  "/interface/vlan",
  "/interface/macvlan",
  "/interface/vxlan",
  "/interface/bonding",
  "/interface/mesh",
  "/interface/veth",
  "/interface/vpls",
]);
function resetSettingsError(
  menu: string,
  current: Record<string, string>,
  changes: NonNullable<z.infer<typeof properties>>,
  args: ReadonlySet<string>,
) {
  const { switches, values } = fieldsOf(verifiedResetSettings[menu]!);
  if (Object.keys(current).some((key) => !args.has(key)))
    return "Error: Reset arguments do not cover the current settings.";
  for (const key of args) {
    if (switches.includes(key)) {
      if (!["yes", "no"].includes(current[key]!))
        return `Error: Cannot verify ${key} before reset.`;
      // These switches default to yes. Omission could publish a service or export more data.
      if (
        (menu === "/ip/service/webserver" ||
          (menu === ipsecSettings && key === "accounting") ||
          (menu === "/ip/traffic-flow/ipfix" && key !== "nat-events")) &&
        current[key] === "no" &&
        changes[key] === undefined
      )
        return `Error: Specify ${key} explicitly. Reset can enable it.`;
    } else if (!values.includes(key) || current[key] === undefined) {
      return `Error: Cannot verify ${menu} reset fields on this router.`;
    }
  }
  if (menu === "/user/settings") {
    for (const key of values)
      if (
        !/^\d+$/.test(current[key] ?? "") ||
        changes[key] === undefined ||
        Number(changes[key]) < Number(current[key])
      )
        return "Error: Supply both password policy thresholds without lowering either.";
  }
  if (menu === "/ip/tftp/settings" && current.vrf !== "main" && changes.vrf === undefined)
    return "Error: Specify the TFTP vrf explicitly to avoid moving the service to main.";
  if (menu === "/disk/settings") {
    if (changes["auto-smb-sharing"] && !String(changes["auto-smb-user"] ?? "").trim())
      return "Error: Specify auto-smb-user explicitly to avoid sharing as guest.";
    if (changes["auto-media-sharing"] && !String(changes["auto-media-interface"] ?? "").trim())
      return "Error: Specify auto-media-interface when enabling media sharing.";
  }
}

const ospfCredential = z
  .string()
  .min(1)
  .max(4096)
  .refine((v) => !v.includes("\0"), "Omit NUL characters.")
  .optional()
  .describe(
    "OSPF interface or interface-template authentication key. Supply auth=sha256, sha384 or sha512, auth-id and disabled=true. Use a trusted client.",
  );
const socks5Credential = z
  .string()
  .min(1)
  .refine(
    (value) => !value.includes("\0") && new TextEncoder().encode(value).length <= 255,
    "SOCKS5 credentials must fit in 255 bytes without NUL.",
  )
  .optional();
const snmpPassword = z
  .string()
  .min(12)
  .max(128)
  .refine((v) => !v.includes("\0"), "Omit NUL characters.");
const snmpPasswords = {
  authentication_password: snmpPassword
    .optional()
    .describe(
      "For disabled private read-only SNMPv3 rows. Supply both passwords and both protocols.",
    ),
  encryption_password: snmpPassword
    .optional()
    .describe("A distinct privacy password for SNMPv3. Supply both passwords and both protocols."),
};
const syncPassword = z.string().min(1).max(256);
const syncReplacement = syncPassword
  .optional()
  .describe(
    "Replacement password for a disabled /file/sync rule. Required when setting remote-address or user. Use a trusted client and transport.",
  );
const ipsecReplacement = z.string().min(1).max(512).optional();
const loraKey = z.string().min(1).max(4096).optional();
const scepChallenge = z.string().min(1).max(512).optional();
function hardwareResetWarning(menu: string) {
  if (menu === routerBootMenu) return routerBootResetHelp;
  if (menu === healthMenu) return thermalWarning;
  if (fieldChecks[menu] === buttonFields) return buttonWarning;
}

const tagKey = z
  .string()
  .regex(/^[0-9a-fA-F]{32}$/, "Supply the tag's 32 hexadecimal characters.")
  .optional();
const hkdfSecret = z
  .string()
  .max(4096)
  .regex(/^(?:[0-9a-fA-F]{2})+$/)
  .optional()
  .describe(
    "Secret in hexadecimal byte pairs for a disabled /system/keymat-provider of type hkdf. Use fresh random material on copies. Never put it in properties.",
  );
const resetInput = {
  hkdf_secret: hkdfSecret,
  ...diskResetInputs,
  ...ponInputs,
  backup_verified: databaseBackup,
  confirm_routerboot: confirmRouterBoot,
  mtik_key: tagKey.describe(
    "Replacement key for a persistent Bluetooth tag. Disable scanners and repeat the current address, address-type, name and persist=true.",
  ),
  confirm_drop: z
    .boolean()
    .optional()
    .describe(
      "Required only to store an empty new-dst-ports on a disabled switch rule. This drops matching packets when enabled.",
    ),
  ...nv2Credentials.schema,
  init_string: gpsInit,
  connection_request_password: settingsCredential.describe(
    "Replacement HTTP Digest password for connection requests on a disabled TR-069 client. Supply the separate ACS password in secret.",
  ),
  script_source: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Complete reviewed replacement source for /system/script. Supply confirm_scripts=true. Existing schedulers and event handlers can run the replacement immediately.",
    ),
  lora_auth_key: loraKey.describe(
    "Optional replacement key for the same TLS-enabled LoRa LNS or CUPS server. Omit to keep its key on the router.",
  ),
  scep_challenge_password: scepChallenge.describe(
    "Optional replacement challenge for an idle disabled SCEP registration authority. Omit to keep the current value on the router.",
  ),
  zerotier_identity_secret: zerotierIdentitySecret.describe(
    "Optional identity replacement for an unused disabled instance only. Keep the original node offline. Omit to preserve the identity on the router.",
  ),
  wireguard_private_key: wireguardKey
    .optional()
    .describe(
      "Leave out to preserve the key. Replace only on a disabled interface without peers. For a managed peer repeat the current key.",
    ),
  wireguard_preshared_key: wireguardKey
    .optional()
    .describe(
      "Optional replacement preshared key for a disabled WireGuard peer. Omit to keep the current key.",
    ),
  cak: macsecFields.cak
    .optional()
    .describe("Replacement MACsec CAK. Supply with ckn, or omit both to preserve."),
  ckn: macsecFields.ckn
    .optional()
    .describe("Replacement MACsec CKN. Supply with cak, or omit both to preserve."),
  ppp_password: z
    .string()
    .min(1)
    .max(1000)
    .optional()
    .describe(
      "Replacement password for one disabled PPP secret or client. Send separately over a trusted connection. L2TP also requires ipsec_secret.",
    ),
  ppk_secret: settingsCredential.describe(
    "Replacement static PPK for a disabled IKEv2 peer. Send separately over a trusted connection.",
  ),
  ipsec_password: settingsCredential.describe(
    "Replacement password for a disabled EAP identity with a remote certificate. Send separately over a trusted connection.",
  ),
  peer_cookie: l2tpCookie
    .optional()
    .describe(
      "Peer cookie for an existing disabled unmanaged L2TPv3 tunnel. Supply 8 or 16 hexadecimal digits.",
    ),
  send_cookie: l2tpCookie
    .optional()
    .describe("Send cookie for the same unmanaged tunnel. Supply 8 or 16 hexadecimal digits."),
  ipsec_secret: ipsecReplacement.describe(
    "Replacement key for a disabled L2TP client, server or managed Ethernet tunnel, IPsec PSK identity or disabled IPv4 GRE, IPIP or EoIP with allow-fast-path=false. Supply it separately over a trusted connection if IPsec is configured.",
  ),
  sync_password: syncReplacement,
  confirm_serial_logging: confirmSerialLogging,
  confirm_files: confirmFiles,
  modem_init: lteFields["modem-init"]
    .refine((value) => value.length > 0)
    .optional()
    .describe(
      "Replacement AT%CLCMD or AT^SYSCFGEX configuration for a disabled physical LTE modem.",
    ),
  sim_pin: ltePin
    .optional()
    .describe(
      "For a disabled physical LTE modem, disabled serial PPP client or SMS with reception disabled. Replace a stored SIM PIN explicitly. A wrong PIN can lock the SIM.",
    ),
  ...snmpPasswords,
  will_message: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe(
      "Replacement MQTT last will payload. Pair with will-topic. Omit only on a broker without a last will.",
    ),
  socks5_user: socks5Credential.describe(
    "Replacement upstream username for a disabled SOCKSify service. Pair with socks5_password.",
  ),
  socks5_password: socks5Credential.describe(
    "Replacement upstream password for a disabled SOCKSify service. Use a trusted client and transport.",
  ),
  hotspot_otp_secret: hotspotOtpSecret
    .optional()
    .describe(
      "Replacement HotSpot OTP key in Base32. Required for an existing OTP account. Missing padding is added.",
    ),
  ...containerCredentials,
  confirm_image_metadata_loss: z
    .literal(true)
    .optional()
    .describe(
      "For /container only. Confirm a backup and accept that reset can clear image ID, tag, architecture and OS even with the same image source.",
    ),
  otp_secret: z
    .string()
    .regex(/^[A-Z2-7]+$/)
    .max(512)
    .optional()
    .describe(
      "Replacement User Manager OTP key in unpadded uppercase Base32. Only for a disabled user, together with secret.",
    ),
  ospf_auth_key: ospfCredential,
  management_protection_key: managementKey,
  mschapv2_password: stationPassword.optional(),
  wireless_private_key: z
    .string()
    .regex(/^[0-9a-fA-F]{32}$/)
    .optional()
    .describe(
      "Legacy wireless client AES-CCM key, 32 hex digits. Only for a disabled single-client rule.",
    ),
  tcp_md5_key: bgpTcpKey
    .optional()
    .describe(
      "Replacement TCP authentication key for a disabled BGP connection, LDP instance or static LDP neighbor. Never put it in properties.",
    ),
  ...wifiCredentials,
  cmr_identity_secret: cmrIdentity,
  trap_community_id: settingsInput.trap_community_id,
  secret: settingsCredential.describe(
    "Replacement password for a disabled local /user (write-only), VRRP replacement password (up to 16 bytes), RADIUS UDP shared secret, 802.1X client password, LTE APN password, SMTP password, SMS command secret, comma-separated RoMON secrets, NTP replacement key, package source password, existing private SNMPv3 community name, MQTT broker, SOCKS or SMB account password, HotSpot user or profile MAC password, disabled User Manager account password or RADIUS client shared secret, RIP key or template password (up to 16 bytes), fixed DHCP RADIUS password or mode (empty or same-as-user), container registry password, local package mirror password or TR-069 ACS password. Never include a password in properties.",
  ),
  paypal_password: settingsCredential.describe(
    "User Manager PayPal password. Supply with paypal_signature and paypal-user while payments remain disabled.",
  ),
  paypal_signature: settingsInput.paypal_signature,
  web_private_password: settingsCredential.describe(
    "User Manager report password. Supply with web-private-username.",
  ),
  confirm_scripts: confirmScripts,
  menu: menuOf(resetFields),
  id: stableId.optional().describe("Stable .id for a row. Omit for a settings menu."),
  properties,
  confirm_target: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional()
    .describe("Copy from the preview after reviewing all defaults and overrides."),
};
const rowCredentials = {
  hkdf_secret: hkdfSecret,
  socks5_password: socks5Credential.describe(
    "Upstream SOCKS5 password for a disabled SOCKSify service. Set socks5-user at creation. RouterOS detail output may expose credentials.",
  ),
  ppp_password: z
    .string()
    .min(1)
    .max(512)
    .optional()
    .describe(
      "For serial PPP supply user and disabled=true. For a disabled L2TP, SSTP or legacy PPTP client with a username, omit properties. L2TP requires IPsec and no FastPath. SSTP requires certificate and address verification.",
    ),
  sim_pin: ltePin
    .optional()
    .describe(
      "SIM PIN for serial PPP or for new LTE interfaces. Stage disabled and verify before enabling. Repeated wrong PINs can lock the SIM.",
    ),
  ipsec_secret: ipsecReplacement.describe(
    "For disabled L2TP clients with a username and IPsec on, turn off FastPath and omit properties. For L2TP Ethernet use this shared secret. Set use-ipsec and disabled to true. Supply circuit-id for managed L2TPv3 if the row has none.",
  ),
  ospf_auth_key: ospfCredential,
  scep_challenge_password: scepChallenge.describe(
    "One-time registration authority challenge. Use a disabled row. For add, supply a template, server-url, name and disabled=true.",
  ),
  lora_auth_key: loraKey.describe(
    "LoRa LNS or CUPS server key. Use ssl=true and import the trusted root certificate first.",
  ),
};
async function snmpCredentialError(
  ctx: ToolContext,
  auth: string,
  privacy: string,
  encryption: unknown,
) {
  if (auth === privacy) return "Error: Use distinct authentication and encryption credentials.";
  if (encryption === "AES256") {
    const v = await routerOSVersion(ctx.device);
    if (!v || v.major < 7 || (v.major === 7 && v.minor < 26))
      return "Error: SNMP AES256 requires a verified RouterOS 7.26 or later.";
  }
}
const editCredentialInputs = {
  mtik_key: tagKey.describe(tagKeyHelp),
  management_protection_key: managementKey,
  mschapv2_password: stationPassword.optional(),
  ...ponInputs,
  ...snmpPasswords,
  sync_password: syncReplacement,
  ...rowCredentials,
  ...wifiCredentials,
  secret: z
    .string()
    .min(1)
    .max(512)
    .optional()
    .describe(
      "Replace a credential on a disabled, non-default SMB user, SOCKS user, RIP key, Wi-Fi multi-passphrase, User Manager router, static RoMON port (comma-separated secrets) or RIP template without a key chain (plain text on the wire, 16 bytes max). For credential-only edits on NTP keys, L2TP secrets, local package sources, MQTT brokers, LTE APNs and HotSpot MAC login profiles, omit properties. This can affect subsequent authentication. Use only a trusted client and transport. Enable separately.",
    ),
};
const rowScriptHelp =
  "For logging action script, HotSpot user profile on-login or on-logout and MQTT subscription on-message, use reviewed saved script names in properties with confirm_scripts=true. Empty strings clear bindings. Staging on-message requires a disconnected TLS broker with auto-connect=no. The saved script runs via /system script run without inline event variables such as $msgData or $msgTopic.";
const rowInput = {
  confirm_group: confirmWifiGroup,
  app_definition: appDefinition,
  confirm_serial_logging: confirmSerialLogging,
  confirm_files: confirmFiles,
  confirm_scripts: confirmScripts,
  cmr_actions: cmrActions,
  ...editCredentialInputs,
  menu: menuOf(rowEditFields),
  unset: unsetFields,
  id: stableId.optional().describe("Stable .id, required for changes."),
  properties,
  confirm_target: z
    .string()
    .optional()
    .describe(
      `Confirm by repeating the menu, a space and the stable ID. ${netinstallClearHint} ${credentialClearHint}`,
    ),
};
async function exists(
  path: string,
  id: string,
  ctx: ToolContext,
  guard?: "and static=yes" | "and !dynamic" | "and !default" | "and !read-only",
  expectedName?: string,
) {
  const count = new Cmd(`${path} print count-only where`).set(".id", id).raw(guard);
  if (path === "/interface list" || path === "/ip vrf") count.raw("and !builtin");
  if (!guard && (path === "/interface list" || path === "/interface list member"))
    count.raw("and !dynamic");
  if (expectedName !== undefined) count.raw("and").set("name", expectedName);
  return (await executeMikrotikCommand(count.build(), ctx)).trim() === "1";
}

const unsetSince726: Partial<Record<string, string[]>> = {
  "/interface/bonding": ["esi"],
  "/interface/ethernet/switch/port": ["egress-rate", "ingress-rate"],
  "/interface/wireguard/peers": ["client-address", "client-allowed-address", "client-dns"],
  "/tool/netwatch": ["http-host", "http-path", "sni", "thr-fail-count", "thr-resolve-time"],
};

/** Clear only local overrides. The actual CAPsMAN view can still show an inherited key. */
async function unsetRowCredentials(menu: string, id: string, keys: string[], ctx: ToolContext) {
  const path = cli(menu);
  const source = menu === "/caps-man/actual-interface-configuration" ? "/caps-man interface" : path;
  const find = new Cmd(`${source} find where`).set(".id", id);
  const shared = sharedCapsProfile(menu);
  if (!shared) find.raw("and disabled=yes");
  if (source === "/interface wifi" || source === "/caps-man interface")
    find.raw("and !dynamic and !running");
  if (menu === "/interface/wifi/network") find.raw("and managed=no");
  if (menu.startsWith("/routing/") || menu === "/mpls/ldp") find.raw("and !dynamic");
  const unused = shared
    ? capsUnused(menu, new Cmd(`${source} get`).set("number", id).set("value-name", "name"))
    : "";
  return clearRowCredentials(ctx, path, id, keys, find, unused);
}

async function unsetRow(menu: string, id: string, keys: string[], ctx: ToolContext) {
  const allowed = dedicatedUnset[menu]!.split(" ");
  if (Object.hasOwn(policyWarnings, menu)) {
    if (await isRouterOS6(ctx)) return "Error: On RouterOS 6 use update_routing_rule.";
    const error = await policyError(ctx, cli(menu), {}, keys);
    if (error) return error;
  }
  if (menu === "/container" && keys.includes("layer-dir"))
    return "Error: RouterOS cannot clear layer-dir on an extracted container. Set the path when creating the container.";
  if (new Set(keys).size !== keys.length || keys.some((key) => !allowed.includes(key)))
    return "Error: Select distinct unset fields from the menu preview.";
  if (menu === "/interface/wifi") {
    const error = await wifiVersionError(ctx, {}, keys, menu);
    if (error) return error;
  }
  if (
    menu === "/tool/netwatch" &&
    netwatchEarlyFields.some((k) => keys.includes(k)) &&
    isRouterOS7172(await routerOSVersion(ctx.device))
  )
    return "Error: RouterOS 7.17.2 lacks early failure and success detection.";
  if (keys.some((key) => unsetSince726[menu]?.includes(key))) {
    const version = await routerOSVersion(ctx.device);
    if (version && (version.major < 7 || (version.major === 7 && version.minor < 26)))
      return "Error: Selected unset field requires RouterOS 7.26 or later.";
  }
  if (menu === "/container") return unsetContainerOverrides(id, keys, ctx);
  const path = cli(menu);
  const verifyOverrides = await prepareWifiOverrides(ctx, path, "set", {}, keys);
  if (typeof verifyOverrides === "string") return verifyOverrides;
  const match = new Cmd(`${path} find where`).set(".id", id).build();
  // CHR 7.26rc4 accepts both unset policy and !policy but leaves the grants intact.
  if (menu === "/system/script") {
    const write = new Cmd("/system script set").set("numbers", id).set("policy", "");
    const clear = new Cmd(
      `:if ([:len [${match}]]=1) do={ ${write.build()}; :put [:len [${match} and policy=""]] }`,
    );
    const result = await executeMikrotikCommand(clear.build(), ctx).catch(() => "");
    return result.trim() === "1"
      ? "Unset accepted. Script policy verified empty."
      : "Error: Script policy clear unconfirmed. Verify grants before retrying.";
  }
  // Native unset takes one value-name. Clear multiple overrides in one set to avoid partial loops.
  const legacyOspf = menu === "/routing/ospf/instance" && (await isRouterOS6(ctx));
  if (legacyOspf) {
    const problem = await legacyInstanceError(ctx, {}, keys);
    if (problem) return problem;
  }
  const single = !legacyOspf && keys.length === 1 && path !== "/ppp secret" && !verifyOverrides;
  const write = new Cmd(`${path} ${single ? "unset" : "set"}`).set("numbers", id);
  if (legacyOspf) clearOspfInstance(write, keys, true);
  else if (single) write.set("value-name", keys[0]!);
  else for (const key of keys) write.switch(key, false);
  const update =
    path === "/ppp secret"
      ? pppQuotaWrite(write, id)
      : path === "/interface wireguard peers" && !keys.includes("client-listen-port")
        ? await preservePeerPort(
            ctx,
            id,
            new Cmd(`${path} set`).set("numbers", id).unset(keys).build(),
            write.build(),
          )
        : write.build();
  const check = `[:len [${match}]]=1`;
  const cmd = new Cmd(
    `:do { :if (${check}) do={ ${update}; :if (${check}) do={ :put "accepted" } } }`,
  );
  const raw = await executeMikrotikCommand(cmd.build(), ctx).catch(() => "");
  if (raw.trim() === "accepted" && menu === "/routing/rpki")
    return (
      (await verifyBgpRow(ctx, path, id, {}, keys)) ??
      "Unset accepted. Validator overrides verified."
    );
  if (raw.trim() === "accepted" && Object.hasOwn(policyWarnings, menu))
    return (
      (await verifyPolicy(ctx, path, id, {}, keys)) ?? "Unset accepted. Routing overrides verified."
    );
  if (raw.trim() === "accepted" && menu === "/routing/ospf/instance")
    return (
      (await verifyOspfRow(ctx, path, id, {}, keys)) ?? "Unset accepted. OSPF overrides verified."
    );
  if (raw.trim() === "accepted" && menu === "/routing/rip/instance")
    return (
      (await verifyRipRow(ctx, path, id, {}, keys)) ?? "Unset accepted. RIP overrides verified."
    );
  if (raw.trim() === "accepted" && verifyOverrides)
    return (await verifyOverrides(id)) ?? "Unset accepted. Wi-Fi override removal verified.";
  return raw.trim() === "accepted"
    ? "Unset accepted. Read the row to check inherited or default values."
    : "Error: Unset not confirmed. Check the row before retrying.";
}

async function commentRow(path: string, id: string, value: string, ctx: ToolContext) {
  const match = new Cmd(`${path} find where`).set(".id", id).build();
  const cmdName = path === "/ppp secret" ? "set" : "comment";
  const change = new Cmd(`${path} ${cmdName}`).set("numbers", id).raw("comment=$newLabel");
  const write =
    path === "/container"
      ? preserveRestart(
          id,
          new Cmd("/container set").set("numbers", id).raw("comment=$newLabel"),
          change,
        )
      : path === "/ppp secret"
        ? pppQuotaWrite(change, id)
        : path === "/interface wireguard peers"
          ? await preservePeerPort(
              ctx,
              id,
              new Cmd(`${path} set`).set("numbers", id).raw("comment=$newLabel").build(),
              change.build(),
            )
          : change.build();
  const read = new Cmd(`${path} get`).set("number", id).set("value-name", "comment").build();
  // Never send the old label back. A missing row can also read as an empty string on CHR.
  const check = `[:len [${match}]]=1`;
  const cmd = new Cmd(
    `:do { :local newLabel ${quoted(value)}; :if (${check}) do={ ${write}; :if (${check}) do={ :put ([:tostr [${read}]] = $newLabel) } } }`,
  );
  const reply = await executeMikrotikCommand(cmd.build(), ctx).catch(() => "");
  return reply.trim() === "true"
    ? "Comment accepted and verified."
    : "Error: Comment not confirmed. Check the row and its comment before retrying.";
}

const createInput = {
  zerotier_identity_secret: zerotierIdentitySecret,
  confirm_scripts: confirmScripts,
  cmr_actions: cmrActions,
  ...wifiCredentials,
  ...rowCredentials,
  mac_auth_password: z
    .string()
    .min(1)
    .max(255)
    .optional()
    .describe(
      "HotSpot profile password for login-by=mac and mac-auth-mode=mac-as-username. Use a trusted client.",
    ),
  menu: menuOf(rowAddFields),
  properties,
  confirm_menu: z.string().optional().describe("Repeat the selected menu to confirm creation."),
};

async function applyLinkCredentials(
  ctx: ToolContext,
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  {
    menu,
    ppp_password,
    sim_pin,
    ipsec_secret,
    ospf_auth_key,
  }: { menu: string } & z.infer<z.ZodObject<typeof rowCredentials>>,
) {
  const source = changes["copy-from"];
  if (
    (menu === "/routing/ospf/interface" || menu === "/routing/ospf/interface-template") &&
    (source || ospf_auth_key)
  ) {
    if (changes.disabled !== true)
      return "Error: Stage OSPF copies and credentials with disabled=true.";
    if (
      source &&
      (changes.type === "virtual-link" || changes["vlink-neighbor-id"] !== undefined
        ? !z.ipv4().safeParse(changes["vlink-neighbor-id"]).success ||
          changes.interface !== undefined
        : !String(changes.interface ?? "").trim())
    )
      return "Error: Supply an interface or a virtual link neighbor ID for the copy.";
    if (ospf_auth_key) {
      if (
        !["sha256", "sha384", "sha512"].includes(String(changes.auth)) ||
        !integer(0, 255).safeParse(changes["auth-id"]).success
      )
        return "Error: Supply auth=sha256, sha384 or sha512 and auth-id from 0 to 255.";
      cmd.set("auth-key", ospf_auth_key);
    }
  }
  if (menu === "/interface/l2tp-ether" && (source || ipsec_secret)) {
    if (
      changes.disabled !== true ||
      changes["use-ipsec"] !== true ||
      !ipsec_secret ||
      changes["allow-fast-path"] === true
    )
      return "Error: Supply disabled=true, use-ipsec=true, an ipsec_secret and keep FastPath off.";
    if (source) {
      if (!String(changes["connect-to"] ?? "").trim())
        return "Error: Supply connect-to for the L2TP copy.";
      const error = await tunnelMacError(ctx, changes["mac-address"], "mac-address", true);
      if (error) return error;
    }
    if (changes["allow-fast-path"] === undefined) {
      cmd.bool("allow-fast-path", false);
      changes["allow-fast-path"] = false;
    }
    cmd.set("ipsec-secret", ipsec_secret);
  }
  if (menu === "/interface/ppp-client" || menu === "/interface/ppp-server") {
    if (
      (source || ppp_password || sim_pin || changes["dial-command"] !== undefined) &&
      changes.disabled !== true
    )
      return "Error: Stage serial PPP copies, credentials and dial commands with disabled=true.";
    if (source && !String(changes.port ?? "").trim())
      return "Error: Supply the destination serial port.";
    if (ppp_password && !String(changes.user ?? "").trim())
      return "Error: Supply the PPP username.";
    if (menu === "/interface/ppp-client") {
      if (source || ppp_password) cmd.set("password", ppp_password ?? "");
      if (source || sim_pin) cmd.set("pin", sim_pin ?? "");
    }
  }
}

function applyWifiCredentials(
  cmd: Cmd,
  menu: string,
  changes: NonNullable<z.infer<typeof properties>>,
  psk?: string,
  password?: string,
  editing = false,
  management?: string,
) {
  const credentials = (editing ? editableCredentials : creationCredentials)[menu];
  const field = Object.entries(credentials ?? {}).find(
    ([, input]) => input === "wifi_passphrase",
  )?.[0];
  if (!field && !psk && !password) return;
  if (!field) return "Error: Wi-Fi credentials are unavailable for this menu.";
  const modern = !!(credentials?.["security.eap-password"] || credentials?.["eap-password"]);
  if (
    (editing || modern || menu === "/caps-man/interface" || menu === "/caps-man/access-list") &&
    changes.disabled !== true
  )
    return "Error: Stage Wi-Fi copies and credentials with disabled=true.";
  if (changes["copy-from"]) {
    if (
      (menu === "/interface/wifi/network" || menu === "/cmr/wifi") &&
      !String(changes.ssid ?? "").trim()
    )
      return "Error: Supply the destination SSID for the copy.";
    if (menu === "/caps-man/interface" && !changes["radio-mac"] && !changes["master-interface"])
      return "Error: Supply a radio-mac or master-interface for the copy.";
  }
  if (
    menu === "/caps-man/access-list" ||
    menu === "/interface/wifi/access-list" ||
    menu === "/interface/wireless/access-list"
  ) {
    const address = changes["mac-address"];
    const mask = "FF:FF:FF:FF:FF:FF";
    if (!singleWifiClient(address, changes["mac-address-mask"]))
      return "Error: Match one unicast MAC address.";
    if (menu === "/interface/wireless/access-list") {
      if (
        (!psk && !management) ||
        (psk && psk.length < 8) ||
        changes.authentication !== true ||
        changes["mac-address-mask"] !== undefined ||
        changes.action !== undefined
      )
        return "Error: Supply authentication=true and a management key or a client passphrase of at least eight characters for a single legacy MAC.";
      cmd.opt(field, psk).opt("management-protection-key", management);
      return;
    }
    if (changes["mac-address-mask"] === undefined) cmd.set("mac-address-mask", mask);
    if (psk && changes.action !== "accept")
      return "Error: Only an accept rule can have a client passphrase.";
    if (menu === "/interface/wifi/access-list") {
      if (!psk || password || psk.length < 8 || changes["multi-passphrase-group"] !== undefined)
        return "Error: Supply a client passphrase of at least eight characters without a passphrase group.";
      cmd.set(field, psk);
      return;
    }
  }
  return appendWifiCredentials(cmd, changes, psk, password, field, modern);
}

async function addBtrfsTransfer(
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  ctx: ToolContext,
) {
  const path = "/disk btrfs transfer";
  const { type, file, fs, "copy-from": source } = changes;
  if (type !== "send" && type !== "receive") return "Error: Select type=send or type=receive.";
  const copy_from = typeof source === "string" ? source : undefined;
  if (!copy_from && (typeof fs !== "string" || !fs.trim()))
    return "Error: Supply the Btrfs filesystem label in fs.";
  if (type === "send" && !copy_from && !changes["send-subvolumes"])
    return "Error: Supply snapshot names in send-subvolumes.";
  if (
    type === "receive" &&
    (changes["send-parent"] !== undefined || changes["send-subvolumes"] !== undefined)
  )
    return "Error: Receive does not accept send parameters.";
  if (
    type === "send" &&
    file === undefined &&
    !copy_from &&
    (typeof changes["ssh-address"] !== "string" || !changes["ssh-address"].trim())
  )
    return "Error: A Btrfs send requires a destination file or ssh-address.";
  if (file !== undefined || copy_from || type === "receive") {
    if (typeof file !== "string" || !dataPath.safeParse(file).success || reservedFile.test(file))
      return "Error: Supply a relative data file path.";
    if (Object.keys(changes).some((key) => key.startsWith("ssh-")))
      return "Error: File and SSH transfer options cannot be combined.";
    if (copy_from) {
      const check = new Cmd(`${path} print count-only where`)
        .set(".id", copy_from)
        .raw("and")
        .set("type", type)
        .raw('and file!="" and ssh-address="" and ssh-receive-mount="" and ssh-user="" and')
        .raw(`file!=${quoted(file)}`);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Transfer source missing. Select a local transfer in the same direction with a different file.";
    }
    const check = new Cmd("/file print count-only where").set("name", file);
    if (type === "receive") check.raw("and type!=directory and type!=disk");
    if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== (type === "send" ? "0" : "1"))
      return type === "send"
        ? "Error: Destination file exists or is inaccessible."
        : "Error: Expected one existing source file.";
  }
  return addVerifiedRow(path, cmd, ctx, { copy_from }, async (id) => {
    // A row can exist even when the stream failed.
    const read = new Cmd(`${path} get`).set("number", id).set("value-name", "status");
    const status = (
      await executeMikrotikCommand(`:put [${read.build()}]`, ctx).catch(() => "")
    ).trim();
    if (status === "done")
      return `Created and verified ${id} in /disk/btrfs/transfer. Transfer completed.`;
    if (/^error\b/i.test(status) || looksLikeError(status))
      return `Error: Transfer ${id} failed. Inspect its status before retrying.`;
    return `Transfer row ${id} created. Completion unconfirmed. Check status before retrying.`;
  });
}
async function ntpSourceError(
  changes: NonNullable<z.infer<typeof properties>>,
  creating: boolean,
  ctx: ToolContext,
  row?: string,
) {
  if (
    (creating || changes.address !== undefined) &&
    (typeof changes.address !== "string" || !changes.address.trim())
  )
    return "Error: Supply an NTP server address.";
  if (changes["auth-key"] !== undefined && !ntpKeyReference.safeParse(changes["auth-key"]).success)
    return "Error: Use an existing NTP key ID (1-65535) or none.";
  const source = row ?? changes["copy-from"];
  if (source !== undefined && !stableId.safeParse(source).success)
    return "Error: Supply the stable .id of an existing row for copy-from.";
  const defaults = creating && !source;
  let min = changes["min-poll"] ?? (defaults ? 6 : undefined);
  let max = changes["max-poll"] ?? (defaults ? 10 : undefined);
  const poll = /^(?:[3-9]|1[0-7])$/;
  if ([min, max].some((v) => v !== undefined && !poll.test(String(v))))
    return "Error: NTP poll values must be integers from 3 to 17.";
  if (typeof source === "string" && (min === undefined) !== (max === undefined)) {
    const key = min === undefined ? "min-poll" : "max-poll";
    const read = new Cmd("/system ntp client servers get")
      .set("number", source)
      .set("value-name", key);
    const other = (
      await executeMikrotikCommand(`:put [${read.build()}]`, ctx).catch(() => "")
    ).trim();
    if (!poll.test(other))
      return "Error: Cannot verify the existing NTP polling interval. Refresh the source row.";
    min ??= other;
    max ??= other;
  }
  if (min === undefined || max === undefined || Number(min) < Number(max)) return;
  // 7.25.3 accepts equal intervals. The 7.26 reference requires strict ordering.
  if (Number(min) === Number(max)) {
    const version = await routerOSVersion(ctx.device);
    if (version && version.major === 7 && version.minor < 26) return;
  }
  return "Error: min-poll must be smaller than max-poll.";
}

async function ntpCommentMatches(id: string, comment: string, ctx: ToolContext) {
  const read = new Cmd("/system ntp key get").set("number", id).set("value-name", "comment");
  const check = new Cmd(":put").raw(`([:tostr [${read.build()}]] = ${quoted(comment)})`);
  return (await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() === "true";
}

const credentialComment = z
  .string()
  .max(255)
  .optional()
  .describe("Public comment. Never include a key or password.");
const credentialSource = stableId
  .optional()
  .describe(
    "Copy settings from this stable .id. Supply a distinct target and a replacement secret. Review inherited settings and activation before use.",
  );
function credentialSizeError(kind: keyof typeof provisionMenus, secret: string) {
  const size = new TextEncoder().encode(secret).length;
  if (kind === "socks" && size > 255) return "Error: SOCKS passwords must fit in 255 bytes.";
  if (kind === "rip" && size > 16) return "Error: RIP keys must fit in 16 bytes.";
  if (kind === "wifi" && (size < 8 || size > 63))
    return "Error: Wi-Fi passphrases must contain 8 to 63 bytes.";
}
const provisionInput = {
  target: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("ipsec"),
      copy_from: credentialSource,
      peer: label,
      id: label
        .refine(
          (value) => new TextEncoder().encode(value).length >= 16,
          "The IPsec key ID must contain at least 16 bytes.",
        )
        .describe("Peer identifier of at least 16 bytes."),
    }),
    z.strictObject({
      kind: z.literal("ntp"),
      copy_from: credentialSource,
      key_id: keyId,
      comment: credentialComment,
    }),
    z.strictObject({
      kind: z.literal("rip"),
      copy_from: credentialSource,
      chain: label,
      key_id: ripKeyId,
      valid_from: routerDateTime.optional(),
      valid_till: routerDateTime.optional(),
    }),
    z.strictObject({
      kind: z.literal("l2tp"),
      copy_from: stableId
        .optional()
        .describe(
          "Stable source .id. Supply a new address range and a replacement secret. Takes effect immediately.",
        ),
      address: z.union([z.cidrv4(), z.cidrv6(), z.ipv4(), z.ipv6()]),
      comment: credentialComment,
    }),
    z.strictObject({
      kind: z.literal("wifi"),
      copy_from: stableId
        .optional()
        .describe("Copy settings from this .id and supply a new secret. The copy starts disabled."),
      group: label,
      vlan_id: z
        .union([z.literal("none"), z.number().int().min(0).max(4095)])
        .optional()
        .describe(
          "Use none or 0 for no VLAN override. Clients assigned a VLAN need AP VLAN offload.",
        ),
      expires: routerDateTime.optional(),
      isolation: z.boolean().optional(),
      comment: credentialComment,
    }),
    z.strictObject({
      kind: z.literal("smb"),
      copy_from: credentialSource,
      name: label,
      read_only: z
        .boolean()
        .optional()
        .describe("Defaults to true. False permits writes once enabled."),
      comment: credentialComment,
    }),
    z.strictObject({
      kind: z.literal("socks"),
      copy_from: credentialSource,
      name: label,
      only_one: z.boolean().optional().describe("Defaults to true."),
      rate_limit: socksRate.optional(),
    }),
    z.strictObject({
      kind: z.literal("package_source"),
      copy_from: credentialSource,
      address: z.union([z.ipv4(), z.ipv6()]),
      user: label,
    }),
  ]),
  secret: z
    .string()
    .min(1)
    .max(4096)
    .describe(
      "New value for the selected record. For IPsec key/psk supply at least 128 bytes as pairs of hex digits. Use only a trusted client and transport.",
    ),
  confirm_menu: z.string().describe("Repeat the exact slash-separated menu without /add."),
};
const syncPath = z
  .string()
  .min(1)
  .max(241)
  .refine((value) => {
    const path = value.endsWith("/") ? value.slice(0, -1) : value;
    return dataPath.safeParse(path).success && !reservedFile.test(path);
  }, "Use a relative data file or directory path. Packages and automatic scripts are excluded.")
  .describe("Relative file or folder, e.g. disk1/reports/ or disk1/stats.txt.");
const syncPeers = z.array(serviceHost).min(1).max(32);
const syncMode = z.enum(syncModes);
function normalizePeers(peers: string[]) {
  const addresses = peers.map((address) => ipaddr.parse(address).toString());
  return new Set(addresses).size === addresses.length ? addresses.join(",") : undefined;
}
function prepareSyncChanges(changes: NonNullable<z.infer<typeof properties>>, password?: string) {
  if (changes.disabled === false)
    return "Error: Activate separately after reviewing the disabled rule.";
  if ((changes["remote-address"] !== undefined || changes.user !== undefined) && !password)
    return "Error: Supply sync_password when setting remote-address or user.";
  if (changes.user !== undefined && !serviceLabel.safeParse(changes.user).success)
    return "Error: Invalid file sync user.";
  for (const key of ["local-path", "remote-path"]) {
    if (changes[key] !== undefined && !syncPath.safeParse(changes[key]).success)
      return "Error: Use a relative data file or folder path.";
  }
  const addresses = changes["remote-address"];
  if (addresses !== undefined) {
    const peers = syncPeers.safeParse(
      typeof addresses === "string" ? addresses.split(",").map((a) => a.trim()) : addresses,
    );
    if (!peers.success) return "Error: Supply 1 to 32 comma-separated unicast addresses.";
    const normalized = normalizePeers(peers.data);
    if (!normalized) return "Error: Supply distinct file sync peers.";
    changes["remote-address"] = normalized;
  }
}
const serialProtocol = z.enum(["tcp-server", "rfc2217", "tcp-client", "udp"]);
/** Select the serial dialect before choosing the local binding and peer fields. */
async function serialDialect(ctx: ToolContext, operation: "add" | "set") {
  const v = await routerOSVersion(ctx.device);
  if (v?.major === 6) return "v6";
  // 6.49 and 7.17 use raw/tcp-port. Unknown intermediate builds must advertise a matching pair.
  let modern = !!v && (v.major > 7 || (v.major === 7 && v.minor >= 25));
  if (!v || (v.major === 7 && v.minor > 17 && v.minor < 25)) {
    const available = await inspectArguments(`/port/remote-access/${operation}`, ctx);
    modern = !!available?.has("ip-port") && available.has("remote-addresses");
    if (!modern && !(available?.has("tcp-port") && available.has("allowed-addresses")))
      return undefined;
  }

  return modern ? "modern" : "legacy";
}

/** Stage a new local log destination without touching a file or sharing another serial row's log. */
async function serialLogError(ctx: ToolContext, file: unknown, approved?: boolean, id?: string) {
  if (file === undefined || file === "")
    return approved ? "Error: Supply confirm_serial_logging only with a new log-file." : undefined;
  if (!approved || typeof file !== "string" || !serialLogPath.safeParse(file).success)
    return "Error: Use an unused relative .log or .txt path with confirm_serial_logging=true, or an empty string to disable logging.";
  const parent = file.split("/").slice(0, -1).join("/");
  if (parent) {
    const dir = new Cmd("/file print count-only where")
      .set("name", parent)
      .raw("and (type=directory or type=disk)");
    if ((await executeMikrotikCommand(dir.build(), ctx)).trim() !== "1")
      return "Error: Serial log directory missing or inaccessible.";
  }
  const target = new Cmd("/file print count-only where").set("name", file);
  const other = new Cmd("/port remote-access print count-only where").set("log-file", file);
  if (id) other.raw(`and .id!=${quoted(id.toUpperCase())}`);
  if (
    (await executeMikrotikCommand(target.build(), ctx)).trim() !== "0" ||
    (await executeMikrotikCommand(other.build(), ctx)).trim() !== "0"
  )
    return "Error: Serial log destination exists, is in use or could not be verified.";
}
function serialPeer(client: ReturnType<typeof ipaddr.parse>, remotePort?: number) {
  return remotePort !== undefined
    ? `${client.toString()}@${remotePort}`
    : client.toString() + (client.kind() === "ipv6" ? "/128" : "/32");
}
async function serialChannelError(ctx: ToolContext, port: string, index: number) {
  const find = new Cmd("/port find where").set("name", port);
  const channel = new Cmd(":put").raw(`[/port get [${find.build()}] channels]`);
  const count = Number((await executeMikrotikCommand(channel.build(), ctx).catch(() => "")).trim());
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(index) || index < 0 || index >= count)
    return "Error: Serial channel unavailable on this port.";
}
/** RouterOS accepts unusable channel numbers, even on a single-channel port. */
async function consolePairError(
  ctx: ToolContext,
  p: NonNullable<z.infer<typeof properties>>,
  id?: string,
) {
  if (p.port === undefined && p.channel === undefined) return;
  const copy = p["copy-from"];
  const source = id ?? (typeof copy === "string" ? copy : undefined);
  let port = p.port,
    channel = p.channel;
  if (source && (port === undefined || channel === undefined)) {
    const current = await readRowValues(
      ctx,
      "/system console",
      new Cmd("/system console find where").set(".id", source),
      ["port", "channel"],
    );
    if (!current) return "Error: Unable to verify the current console channel.";
    port ??= current[0];
    channel ??= current[1];
  }
  const index = Number(scaledValue(String(channel ?? 0)));
  if (typeof port !== "string" || !port.trim())
    return "Error: Supply an exact serial port for the channel.";
  const error = await serialChannelError(ctx, port, index);
  if (error || copy) return error;
  const check = new Cmd("/system console print count-only where")
    .set("port", port)
    .raw("and")
    .set("channel", index);
  // 6.49.18 and 7.17.2 return lowercase IDs but compare quoted exclusions as uppercase.
  if (id) check.raw(`and .id!=${quoted(id.toUpperCase())}`);
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
    return "Error: Console port and channel occupied or unavailable.";
}
function prepareSerialChanges(changes: NonNullable<z.infer<typeof properties>>) {
  if (changes.disabled === false)
    return "Error: Activate separately after reviewing the disabled service.";
  if (changes.port !== undefined || changes.channel !== undefined) {
    if (
      !serviceLabel.safeParse(changes.port).success ||
      !integer(0, 4294967295).safeParse(changes.channel).success
    )
      return "Error: Supply the serial port and channel together.";
    changes.channel = Number(changes.channel);
  }
  if (
    !["local-address", "remote-addresses", "ip-port", "protocol"].some(
      (key) => changes[key] !== undefined,
    )
  )
    return;
  const local = serviceHost.safeParse(changes["local-address"]);
  const protocol = serialProtocol.safeParse(changes.protocol);
  if (
    !local.success ||
    !protocol.success ||
    !integer(1, 65535).safeParse(changes["ip-port"]).success
  )
    return "Error: Supply local-address, remote-addresses, ip-port and protocol together.";
  const outbound = protocol.data === "tcp-client";
  const parts = String(changes["remote-addresses"] ?? "").split(outbound ? "@" : "/");
  const host = serviceHost.safeParse(parts[0]);
  if (!host.success || parts.length > 2) return "Error: Supply one unicast peer.";
  const peer = ipaddr.parse(host.data);
  const localIP = ipaddr.parse(local.data);
  if (peer.kind() !== localIP.kind())
    return "Error: Client and local address must use the same IP family.";
  if (
    outbound
      ? !integer(1, 65535).safeParse(parts[1]).success
      : parts[1] !== undefined && parts[1] !== (peer.kind() === "ipv6" ? "128" : "32")
  )
    return "Error: Use host@port for tcp-client or a single host for other protocols.";
  changes["ip-port"] = Number(changes["ip-port"]);
  changes["local-address"] = localIP.toString();
  changes["remote-addresses"] = serialPeer(peer, outbound ? Number(parts[1]) : undefined);
}

async function writeDisabledService(
  menu: string,
  id: string,
  cmd: Cmd,
  changes: NonNullable<z.infer<typeof properties>>,
  ctx: ToolContext,
) {
  const serial = menu === "/port/remote-access";
  const label = serial ? "serial service" : "file sync rule";
  const path = cli(menu);
  if (
    serial &&
    Object.keys(changes).some((k) => k !== "log-file" && k !== "disabled") &&
    (await serialDialect(ctx, "set")) !== "modern"
  )
    return "Error: Editing serial settings requires ip-port and remote-addresses support.";
  const target = new Cmd("where").set(".id", id).raw("and disabled=yes");
  if (serial) target.raw("and !active and !logging-active");
  const check = new Cmd(`${path} print count-only`).raw(target.build());
  if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
    return `Error: Edit only a disabled ${label}.`;
  if (serial && typeof changes.port === "string" && typeof changes.channel === "number") {
    const problem = await serialChannelError(ctx, changes.port, changes.channel);
    if (problem) return problem;
  }
  const key = serial ? "ip-port" : "local-path";
  if (changes[key] !== undefined) {
    const duplicate = new Cmd(`${path} print count-only where`)
      .set(key, changes[key])
      .raw(`and .id!=${quoted(id.toUpperCase())}`);
    if ((await executeMikrotikCommand(duplicate.build(), ctx)).trim() !== "0")
      return serial
        ? "Error: Duplicate or inaccessible serial IP port."
        : "Error: Duplicate or inaccessible local sync path.";
  }
  try {
    // print count-only also writes its count to stdout inside :if.
    const write = serial
      ? new Cmd(`:if ([:len [${path} find ${target.build()}]]=1) do={`)
          .raw(cmd.build())
          .raw('} else={ :put "skipped" }')
          .build()
      : cmd.build();
    const reply = (await executeMikrotikCommand(write, ctx)).trim();
    if (looksLikeError(reply) || (serial && reply))
      return `Error: RouterOS rejected the ${label} edit.`;
    matchSettings(check, changes);
    if ((await executeMikrotikCommand(check.build(), ctx)).trim() === "1")
      return serial
        ? "Edit accepted. Disabled serial settings verified. Review the peer before enabling."
        : "Edit accepted. Disabled file sync settings verified. Review both paths before enabling.";
  } catch {
    // A transport error may contain the password. Never replay the write.
  }
  return serial
    ? "Error: Serial settings unconfirmed. Verify state before retrying."
    : "Error: File sync change unconfirmed. Verify state before retrying.";
}
/** Verify explicit overrides without reading app stores, mirrors or certificates over SSH. */
async function writeAppSettings(
  cmd: Cmd,
  values: Record<string, string | number | boolean>,
  unset: string[],
  ctx: ToolContext,
) {
  const unknown = "Error: App settings unconfirmed. Verify state before retrying.";
  try {
    if ((await executeMikrotikCommand(cmd.build(), ctx)).trim()) return unknown;
    const keys = [...new Set(["disk", ...Object.keys(values), ...unset])];
    const rows = await projectedRecords(new Cmd("/app settings print as-value"), keys, ctx, true);
    const saved = rows?.[0];
    if (rows?.length !== 1 || !saved?.disk || unset.some((key) => saved[key] !== ""))
      return unknown;
    if (Object.entries(values).some(([key, value]) => saved[key] !== String(value))) return unknown;
    return "Settings accepted. App settings verified.";
  } catch {
    return unknown;
  }
}
const appSetupFields = [
  { name: "disk", input_key: "request.disk", setting: "disk" },
  { name: "lan-bridge", input_key: "request.bridge", setting: "lan-bridge" },
  { name: "router-ip-alt", input_key: "request.router_ip", setting: "router-ip" },
];
const appRequest = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("setup"),
    disk: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,63}$/)
      .describe("Mounted ext4, btrfs or xfs app disk slot, or none to clear the disk selection."),
    bridge: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,63}$/)
      .describe("Existing LAN bridge or none to detach. Review any LAN apps first."),
    router_ip: z
      .union([z.ipv4(), z.literal("auto")])
      .describe(
        "Use a client-reachable IPv4 address or auto to remove the override. Review assumed-router-ip before enabling apps.",
      ),
  }),
  z.strictObject({
    action: z.literal("add"),
    copy_from: addSelectors.copy_from.describe(
      "Disabled custom app ID without environment, devices, secrets, redirects, configs or mounts. Supply new name and image.",
    ),
    network: appNetwork.optional().describe("Internal uses NAT. LAN requires a bridge with DHCP."),
    network_pvid: vlanId("App bridge port VLAN ID").optional(),
    network_outgoing_access: z.boolean().optional(),
    use_https: z
      .boolean()
      .optional()
      .describe("Use the app certificate and HTTPS reverse proxy for web access."),
    ...appResources,
    environment: appEnvironment,
    name: appName,
    image: appImage,
  }),
]);
const stageServiceInput = {
  request: z.discriminatedUnion("menu", [
    z.strictObject({
      menu: z.literal("/file/sync"),
      copy_from: addSelectors.copy_from.describe(
        "Copy settings from this stable .id. Supply a new local path, remote path, peers and replacement credentials. Starts disabled. Omitted mode selects download.",
      ),
      address: z.union([serviceHost, syncPeers]),
      mode: syncMode
        .optional()
        .describe("Default download. Upload sends local data to the named peers if enabled later."),
      user: serviceLabel,
      password: syncPassword,
      local: syncPath,
      remote: syncPath,
      comment: z.string().max(512).optional(),
    }),
    z.strictObject({
      menu: z.literal("/port/remote-access"),
      copy_from: addSelectors.copy_from.describe(
        "Copy a stable .id into a disabled service on an unused IP port. Supply the port and peer again. Omitted channel selects 0. The source log is never inherited.",
      ),
      remote_port: portNumber()
        .optional()
        .describe("Destination TCP port. Required only with tcp-client, in addition to ip_port."),
      port: serviceLabel,
      local_address: z
        .union([serviceHost, z.literal("unbound")])
        .describe(
          "Local unicast address. RouterOS 6 only accepts unbound here because it discards a requested local binding.",
        ),
      log_file: z
        .union([serialLogPath, z.literal("")])
        .optional()
        .describe(
          "New relative .log or .txt path in an existing directory. Omit or leave empty for no logging, including on copies.",
        ),
      confirm_serial_logging: confirmSerialLogging,
      tcp_port: portNumber().optional().describe("Legacy input alias for ip_port."),
      ip_port: portNumber()
        .optional()
        .describe("Local IP port for the serial service. Supply this or tcp_port."),
      protocol: serialProtocol
        .optional()
        .describe("Defaults to tcp-server (raw on older routers)."),
      channel: z.number().int().min(0).max(4294967295).optional(),
      comment: z.string().max(512).optional(),
      client: serviceHost,
    }),
    z.strictObject({
      menu: z.literal("/snmp/community"),
      copy_from: addSelectors.copy_from.describe(
        "Copy from a stable .id. Supply a new name, manager and fresh credentials. Uses private read-only access. Review inherited denied OIDs before enabling.",
      ),
      name: serviceLabel,
      manager: serviceHost,
      authentication_protocol: z.enum(snmpAuth).optional().describe("Defaults to SHA256."),
      encryption_protocol: z
        .enum(snmpEncryption)
        .optional()
        .describe("Defaults to AES. AES256 requires RouterOS 7.26+."),
      denied_oids: z
        .array(
          z
            .string()
            .max(255)
            .regex(/^\.?\d+(?:\.\d+)+$/),
        )
        .min(1)
        .max(128)
        .optional()
        .describe("OID subtrees to exclude from reads, e.g. 1.3.6.1.2.1.1.5."),
      comment: z.string().max(512).optional(),
      authentication_password: snmpPassword,
      encryption_password: snmpPassword,
    }),
    z.strictObject({
      menu: z.literal("/tool/netinstall"),
      extra_packages: netinstallExtras,
      copy_from: addSelectors.copy_from.describe(
        "Copy a disabled rule without scripts or custom packages. Configuration retention defaults to yes. Branding removal defaults to no.",
      ),
      place_before: addSelectors.place_before,
      allow_etherboot: z.boolean().optional().describe("Answer Etherboot requests when enabled."),
      allow_flashfig: z.boolean().optional().describe("Allow FlashFig when enabled."),
      wait: z
        .boolean()
        .optional()
        .describe("Wait for a separate install command after the device enters Etherboot."),
      keep_old_configuration: z
        .boolean()
        .optional()
        .describe(
          "Restore configuration after installation. Defaults to true. User files are not retained.",
        ),
      apply_default_configuration: z
        .boolean()
        .optional()
        .describe(
          "Requires keep_old_configuration=false. Replaces configuration during installation.",
        ),
      remove_branding: z
        .boolean()
        .optional()
        .describe("Remove non-factory branding during installation."),
      comment: z.string().max(512).optional(),
      interface: netinstallInterface,
      mac: adapterMac,
      auto_reboot: netinstallBoot
        .optional()
        .describe("After a future successful installation. Defaults to none."),
      install_once: z
        .boolean()
        .optional()
        .describe("Defaults to true. False permits repeated installations when enabled."),
      ip: netinstallRange
        .optional()
        .describe(
          "Single IPv4 address, range or network CIDR. Omit for link-local addressing, even on copies.",
        ),
      version: netinstallVersion
        .optional()
        .describe("Pin RouterOS 7, or omit to follow the server update channel, even on copies."),
      confirm_files: confirmFiles,
      script_file: netinstallScript
        .optional()
        .describe(
          "Existing custom default script reused after resets. Requires keep_old_configuration=false and no default configuration.",
        ),
      mode_file: netinstallScript
        .optional()
        .describe(
          "Existing first-boot script. May change device mode and cause a reboot. Requires keep_old_configuration=false.",
        ),
      branding_and_custom_packages: netinstallPackages
        .optional()
        .describe("Existing .dpk or .npk files on the server."),
    }),
  ]),
  confirm_menu: z.string(),
};
export const routerConfigTools: ToolModule = [
  defineTool({
    name: "reset_routeros_properties",
    title: "Reset one RouterOS row or settings menu to defaults",
    annotations: DANGEROUS,
    description:
      "RouterOS reset can restore omitted properties to defaults, including names and enabled state. For a static DNS record supply disabled. For a DNS forwarder repeat name, disabled and resolver lists. Use verify-doh-cert=true for DoH on reset. For a bridge port supply bridge, interface and disabled together. For HWMP+ mesh specify disabled. For its ports supply mesh, interface and disabled together. For bonding specify disabled and repeat the desired mode. For disabled BGP peers and custom templates supply name and disabled=true. On peers specify local.role and remote.address or an exact local.address interface for unnumbered BGP. Supply instance on RouterOS 7.20+ and omit it on 7.17.2. Replace any TCP key separately with tcp_md5_key. For disabled wireless lists preserve the client MAC and mask, connection interface or passphrase group. Supply action, authentication or connect for rules. Use wifi_passphrase for a group entry. For unused CAPsMAN configuration or security profiles supply the current name. For static disabled WiFi and CAPsMAN interfaces repeat the name and keep the radio or parent unchanged. For disabled WiFi configuration, security, network or network/radio rows, repeat the current name, SSID or labels and disabled=true. Supply any stored PSK or EAP password separately via wifi_passphrase or wifi_eap_password. Firewall address-list resets require a static row, list, address and explicit disabled state. Timed entries become dynamic. For ND prefix and proxy resets repeat the interface, disabled state and prefix or address. IPv6 pools require a name. On 7.17.2 repeat prefix and prefix-length to prevent a zero allocation. Newer builds can retain both prefix and from-pool. Queue resets require name, plus target and disabled for simple queues or parent and disabled for queue trees. Specify kind when resetting algorithm parameters. For logging actions use an unreferenced custom action, name and target. Supply confirm_scripts=true for a reviewed saved script. For Traffic Flow targets specify src-address, dst-address and disabled. USB requires explicit authorization. For Watchdog specify watch-address, watchdog-timer, automatic-supout and auto-send-supout. Six failed pings may cause repeated reboots. For service settings specify enabled or RADIUS accept. Keep proxy resets disabled and bandwidth authentication on. Supply the exact MAC interface list. Specify use-radius and accounting for AAA and both group fields for user AAA. Service port resets require disabled. For NAT-PMP and UPnP interfaces supply interface, type and disabled. Layer7 resets require name and regexp. Routing filter resets require chain, rule and disabled. A DNS adlist must stay disabled and keep its source type. Supply a file or verified HTTPS URL. For DHCP resets, read reset.required in describe_routeros_fields. Repeat the network address or the reservation identity, server and disabled state. DHCPv6 binding reset restores the row to static. DHCP service resets require interface and disabled, plus name for servers and the IPv4 client or request for the IPv6 client. Reset schedules and traffic monitors only while disabled. Repeat name and disabled=true, specify start-time, start-date unless startup, interval and policy for schedules, or current interface, trigger, threshold and traffic for monitors. Omitted on-event is cleared. For Modbus rules repeat ip-range, disabled=true and allowed-function-codes. Disconnect MQTT and disable auto-connect before reset. For brokers keep TLS on and replace stored passwords and will payloads separately. Repeat broker, topic and qos for subscriptions. Netwatch resets require a disabled probe, disabled=true, current host, type and any existing name. For HTTPS include check-certificate=true and certificate. Omitted event hooks are cleared. To bind a reviewed saved script include its name and confirm_scripts=true. IPsec group resets require name. For mode-config specify name, responder and the DNS mode. Omitted addresses, split routes and DNS servers can persist. OpenFlow resets require disabled and either name, datapath-id and verify-peer for a switch or interface, switch and port-id for a port. It can disrupt connectivity. For one property use unset instead. Supply menu alone to list fields. Read the existing settings, then preview with properties ({} for no overrides) and a stable id for a static row. For routes, verify the destination and management path. For interfaces, omit name or keep the current name. Reset can remove VLAN filtering or port isolation. Package update settings always use HTTPS and certificate checks. Preserve or strengthen both password policy thresholds. Specify disabled Web and IPFIX options that reset would enable. Specify a non-default TFTP VRF and explicit user or interface for automatic disk sharing. Resetting the Back To Home file relay preference without a code restores automatic selection. Repeat the preview with confirm_target only after operator review. This does not reset counters or factory settings.",
    inputSchema: resetInput,
    async handler(input, ctx) {
      const parsed = z.object(resetInput).parse(input);
      const {
        menu,
        id,
        properties,
        confirm_target,
        confirm_scripts,
        trap_community_id,
        cmr_identity_secret,
        secret,
        otp_secret,
        paypal_password,
        paypal_signature,
        web_private_password,
        tcp_md5_key,
        ospf_auth_key,
        wifi_passphrase,
        wifi_eap_password,
        management_protection_key,
        wireless_private_key,
      } = parsed;
      const dhcp = dhcpPath(menu);
      const definition = dhcpDefinitionReset(menu);
      const poolReset = menu === "/ipv6/pool" ? await ipv6PoolReset(ctx.device) : undefined;
      const ndReset = ndResets[menu];
      const multicastReset = multicastResets[menu];
      const listReset = listResets[menu];
      const queue = queueResets[menu];
      const dnsReset = dnsResets[menu];
      const linkReset = linkResets[menu];
      const spec = resetFields[menu]!;
      if (properties && menu === "/mpls/settings") {
        const version = await routerOSVersion(ctx.device);
        if (version?.major === 6 || isRouterOS7172(version))
          return "Error: This RouterOS build has no global MPLS reset. Use update_mpls_settings.";
      }
      if (properties && (mappingDirection(menu) || isMplsRule(menu)) && (await isRouterOS6(ctx)))
        return "Error: RouterOS 6 has no reset for this MPLS table. Use individual edits.";
      if (properties && Object.hasOwn(policyWarnings, menu) && (await isRouterOS6(ctx)))
        return "Error: RouterOS 6 does not support this routing reset.";
      if (properties && Object.hasOwn(ospfResetWarnings, menu) && (await isRouterOS6(ctx)))
        return "Error: RouterOS 6 has no reset on this OSPF menu.";
      if (properties && isTeMenu(menu) && (await isRouterOS6(ctx)))
        return "Error: RouterOS 6 has no MPLS TE reset. Use edit_routeros_item.";
      if ((menu === chipRule && properties?.["new-dst-ports"] === "") !== !!parsed.confirm_drop)
        return "Error: Supply confirm_drop=true only with empty new-dst-ports on a switch rule.";
      const row = !Object.hasOwn(resetSettingsFields, menu);
      const firewall = Object.hasOwn(firewallResetFields, menu);
      const wifiList = Object.hasOwn(wifiListResetFields, menu);
      const shared = sharedCapsProfile(menu);
      const profile =
        shared ||
        menu === "/caps-man/manager/interface" ||
        menu === "/caps-man/provisioning" ||
        wifiList ||
        Object.hasOwn(wifiResetFields, menu);
      const bgp = Object.hasOwn(bgpResetFields, menu);
      const routing = Object.hasOwn(routingResetFields, menu);
      const manager = Object.hasOwn(managerResetFields, menu);
      const container = Object.hasOwn(containerResetFields, menu);
      const netwatch = menu === "/tool/netwatch";
      const schedule = menu === "/system/scheduler";
      const monitor = menu === "/tool/traffic-monitor";
      const eventRow = schedule || monitor;
      const button = fieldChecks[menu] === buttonFields;
      if (parsed.backup_verified && (menu !== databaseMenu || !properties))
        return "Error: Supply backup_verified only with User Manager database properties.";
      if (parsed.confirm_routerboot && (menu !== routerBootMenu || !properties))
        return "Error: Supply confirm_routerboot only with RouterBOOT reset properties.";
      if (parsed.confirm_files && (menu !== netinstallRule || !properties))
        return "Error: Supply confirm_files only with Netinstall reset properties.";
      if (parsed.confirm_serial_logging && (menu !== serialRule || !properties))
        return "Error: Supply confirm_serial_logging only with serial reset properties.";
      if (parsed.confirm_image_metadata_loss && (menu !== "/container" || !properties))
        return "Error: Only /container accepts confirm_image_metadata_loss with properties.";
      if (tcp_md5_key && (!properties || !resetCredentials[menu]?.["tcp-md5-key"]))
        return "Error: Supply tcp_md5_key only with BGP connection or LDP reset properties.";
      if (ospf_auth_key && (!properties || !resetCredentials[menu]?.["auth-key"]))
        return "Error: Supply ospf_auth_key only with OSPF interface or template reset properties.";
      const wifiSecrets = {
        nv2_preshared_key: parsed.nv2_preshared_key,
        nv2_sync_secret: parsed.nv2_sync_secret,
        mschapv2_password: parsed.mschapv2_password,
        wifi_passphrase,
        wifi_eap_password,
        management_protection_key,
        wireless_private_key,
      };
      const allowed = Object.values(resetCredentials[menu] ?? {});
      const containerSecrets = Object.fromEntries(
        Object.keys(containerCredentials).map((k) => [
          k,
          parsed[k as keyof typeof containerCredentials],
        ]),
      );
      const accounts = {
        hkdf_secret: parsed.hkdf_secret,
        encryption_key: parsed.encryption_key,
        smb_password: parsed.smb_password,
        sshfs_password: parsed.sshfs_password,
        nvme_tcp_password: parsed.nvme_tcp_password,
        smb_server_password: parsed.smb_server_password,
        nvme_tcp_server_password: parsed.nvme_tcp_server_password,
        init_string: gpsCommands(parsed.init_string)?.join(";"),
        connection_request_password: parsed.connection_request_password,
        script_source: parsed.script_source,
        ...containerSecrets,
        scep_challenge_password: parsed.scep_challenge_password,
        lora_auth_key: parsed.lora_auth_key,
        zerotier_identity_secret: parsed.zerotier_identity_secret,
        wireguard_private_key: parsed.wireguard_private_key,
        wireguard_preshared_key: parsed.wireguard_preshared_key,
        cak: parsed.cak,
        ckn: parsed.ckn,
        sim_pin: parsed.sim_pin,
        modem_init: parsed.modem_init,
        pon_loid: parsed.pon_loid,
        pon_loid_password: parsed.pon_loid_password,
        pon_ploam_password: parsed.pon_ploam_password,
        pon_registration_id: parsed.pon_registration_id,
        pon_serial_number: parsed.pon_serial_number,
        mtik_key: parsed.mtik_key,
        sync_password: parsed.sync_password,
        ipsec_secret: parsed.ipsec_secret,
        send_cookie: parsed.send_cookie,
        peer_cookie: parsed.peer_cookie,
        ppp_password: parsed.ppp_password,
        ppk_secret: parsed.ppk_secret,
        ipsec_password: parsed.ipsec_password,
        authentication_password: parsed.authentication_password,
        encryption_password: parsed.encryption_password,
        socks5_user: parsed.socks5_user,
        socks5_password: parsed.socks5_password,
        will_message: parsed.will_message,
        hotspot_otp_secret: parsed.hotspot_otp_secret,
        secret,
        otp_secret,
        paypal_password,
        paypal_signature,
        web_private_password,
      };
      if (
        Object.entries(accounts).some(
          ([k, v]) => v !== undefined && (!properties || !allowed.includes(k) || v.includes("\0")),
        )
      )
        return "Error: Supply credentials only for the matching reset menu without NUL characters.";
      if (
        Object.entries(wifiSecrets).some(
          ([k, v]) => v !== undefined && (!properties || !allowed.includes(k)),
        )
      )
        return "Error: Supply WiFi credentials only with the matching WiFi reset properties.";
      const cmr = cmrSettings(menu);
      if (cmr_identity_secret && (!cmr || properties?.enabled !== false))
        return "Error: Restore a CMR identity only on a disabled role with enabled=false.";
      const tunnel = Object.hasOwn(tunnelResetFields, menu);
      const tunnelWarning = tunnel
        ? `Repeat the disabled tunnel's name, local-address, remote-address and disabled=true. Repeat MAC and tunnel ID on EoIP. ${
            resetCredentials[menu]
              ? "Supply allow-fast-path=false and a replacement ipsec_secret for IPsec."
              : "Only tunnels without an IPsec secret. CHR 7.26rc4 rejects keys during reset. GRE6 DSCP is not verifiable."
          }`
        : undefined;
      const preferenceNote =
        menu === "/routing/bgp/vpls" && properties?.["local-pref"] !== undefined
          ? vplsPreferenceNote
          : "";
      const warning =
        (menu === loraChannels
          ? "Use a custom channel plan. Specify datarate only on FSK and spread-factor only on LoRa. Omitted settings can return to defaults."
          : menu === loraRadios
            ? "Use Hz for center and transmit limits. Reset can change omitted limits and all relative channel frequencies."
            : undefined) ??
        definition?.warning ??
        poolReset?.warning ??
        multicastReset?.warning ??
        (menu === "/routing/settings" ? routingResetWarning : undefined) ??
        policyWarnings[menu] ??
        ospfResetWarnings[menu] ??
        (menu === "/routing/rip/instance" ? ripResetWarning : undefined) ??
        (filterLists.includes(menu) ? filterListWarning : undefined) ??
        ndReset?.warning ??
        listReset?.warning ??
        dnsReset?.warning ??
        linkReset?.warning ??
        queue?.warning ??
        (menu === lteSettings ? lteWarning : undefined) ??
        (menu === "/interface/vpls"
          ? "Repeat vpls-id or cisco-static-id. Reset keeps mtu but defaults pw-l2mtu to 1500 when omitted."
          : undefined) ??
        (bgpWarnings[menu] ? bgpWarnings[menu] + preferenceNote : undefined) ??
        (menu === "/interface/vxlan"
          ? "Reset can change the underlay to IPv4 and leave IPv6 VTEPs unused. Repeat the required local-address, vteps-ip-version, port, VRF and disabled state."
          : undefined) ??
        (menu === "/caps-man/manager/interface"
          ? "Repeat the current interface, disabled=true and forbid. Only custom static disabled rules can be reset."
          : undefined) ??
        (menu === "/caps-man/provisioning"
          ? "Repeat the current radio-mac, disabled=true and action. Reset can clear matching conditions and profile assignments."
          : undefined) ??
        (menu === "/caps-man/aaa"
          ? "Reset restores omitted accounting and MAC authentication defaults. Check clients before confirming."
          : undefined) ??
        (menu === systemDashboard
          ? "Omit uplink-interfaces to clear the dashboard override. An empty string explicitly selects no uplinks."
          : undefined) ??
        (menu === databaseMenu ? databaseWarning : undefined) ??
        cmrResetWarnings[menu] ??
        tunnelWarning ??
        hardwareResetWarning(menu) ??
        ipsecResetWarnings[menu] ??
        resetWarnings[menu] ??
        containerWarning[menu] ??
        accessWarnings[menu] ??
        (eventRow
          ? `Repeat name and disabled=true on a disabled row. Omitted on-event is cleared. Use confirm_scripts=true for a reviewed saved script. ${
              schedule
                ? "Specify policy, interval and start-time with start-date unless startup. Omit days for continuous scheduling. A previous comment may persist."
                : "Repeat interface and specify traffic, trigger and threshold. The always trigger runs every poll when enabled."
            }`
          : undefined) ??
        (netwatch
          ? "Repeat the current host, type and existing name on a disabled probe with disabled=true. HTTPS requires check-certificate=true and certificate. Reset clears omitted scripts and may reset thresholds or retain comments. Use reviewed script names with confirm_scripts=true."
          : proxyRules.includes(menu)
            ? "Select a disabled rule and specify disabled=true and action. Repeat every condition you need. Omitted filters can leave an unrestricted match. Supply action-data explicitly for redirect or url-append."
            : menu === kidControl
              ? "Repeat name and disabled=true on a disabled profile. Omitted days restore factory hours. A blank day grants no access. tur-* removes rate limits only during allowed time. Pauses can survive reset."
              : menu === kidDevice
                ? "Repeat the name, mac-address and exact profile in user on a disabled static device. Specify disabled=true. Omission can erase the assignment."
                : undefined) ??
        (manager
          ? "Keep User Manager off and repeat the existing name or profile and limitation pair. Include profile display name and price, limit schedule, group methods or attribute IDs. For users and routers supply disabled=true and replacement secret. Repeat the group and any OTP key via otp_secret for users, address and protocol for routers. Omitted overrides may clear quotas, schedules or attributes. Check all dependent subscribers before enabling."
          : undefined) ??
        (routing
          ? "Supply disabled=true and repeat the existing area, instance, chain and key ID, LSR ID or neighbor transport. Include all routing selectors and explicit replacements for stored credentials. Reset may remove filters or retain comments, timers and key validity dates. Verify routing scope before enabling."
          : undefined) ??
        (cmr
          ? "Specify enabled and pairing-requirement. Omitted settings can revert to defaults. Reset preserves the existing local-id unless you supply cmr_identity_secret on a disabled role."
          : menu === "/cmr/wifi"
            ? "Supply disabled=true, the current SSID and existing labels. Reset can clear VLAN and security settings. Supply replacement credentials separately."
            : wifiList
              ? "Supply disabled=true and the existing MAC and mask for access rules, interface for connection rules or group for multi-passphrases. Repeat the access decision or connect flag. Supply replacement keys separately. Omitted matchers, isolation, VLAN and expiry settings can be cleared. Review before enabling."
              : shared
                ? "Supply the current name of a CAPsMAN profile with no interface, configuration or provisioning references. Omitted channel, rate, VLAN and security settings can be cleared. Comments, MTU and ARP can persist. Replace any stored WPA2 key explicitly with wifi_passphrase."
                : bgp
                  ? "Specify the current name and disabled=true. On connections include instance, local.role and an explicit replacement for any TCP key. Omitting remote.address selects unnumbered BGP on the specified local.address interface. Reset can remove remote AS restrictions, filters and inherited policy. Comments, connect, listen and TTL settings can persist. Review all template consumers before enabling."
                  : profile
                    ? "Omitted WiFi overrides can be cleared, including authentication and VLAN settings. Comments may persist. Supply the current name, SSID or radio labels and disabled=true. Replace existing credentials explicitly. Check inherited settings and dependent interfaces before enabling."
                    : firewall
                      ? "Only disabled static rules can be reset. Specify chain, action and disabled=true. Omitted matchers can be cleared, broadening the rule. The comment can persist. Use an empty comment to clear it. Inspect the complete rule before enabling it separately."
                      : `Omitted properties can revert to device defaults. This can rename or enable the target, change routing or disconnect management access.${
                          menu === "/ip/cloud"
                            ? " Supply ddns-enabled and update-time. Reset can delete the DNS name. On VPN-capable routers supply back-to-home-vpn explicitly. Enabling creates VPN access and firewall rules. Reset is blocked while Back To Home runs."
                            : menu === "/certificate/settings"
                              ? " Specify builtin-trust-store, crl-use and crl-download. Changing trusted authorities or revocation policy can break TLS connections."
                              : menu === "/snmp"
                                ? " Supply enabled=false, trap-version and a separate trap_community_id. Check access before enabling SNMP. An IPv6 source is reapplied with set because reset can discard it."
                                : wifiControl(menu)
                                  ? wifiResetWarning(menu)
                                  : menu === logActionMenu
                                    ? ` Reset can discard buffered logs or redirect output. Supply name, target and explicit destination settings. Only unreferenced custom actions can be reset.${
                                        logEmailNote
                                      }`
                                    : dhcp
                                      ? " Specify interface and disabled. Reset removes the previous event script unless you supply a reviewed saved script. Clients can accept peer DNS and routes again."
                                      : menu === ipsecMode
                                        ? " Omitted static DNS, IPv6 allocations and split routes can persist. Review the saved mode-config before using it."
                                        : menu === "/system/clock"
                                          ? " RouterOS can interpret a combined time change using the old UTC offset. Use set_system_clock to change the zone, date and time separately."
                                          : ""
                        }`);
      if (trap_community_id && (menu !== "/snmp" || !properties))
        return "Error: Supply trap_community_id with /snmp reset properties only.";
      const ipsecRow = menu === ipsecMode || menu === ipsecGroup;
      if (properties === undefined)
        return JSON.stringify({
          menu,
          ...fieldsOf(spec, true),
          id_required: row,
          required:
            definition?.required ??
            poolReset?.required ??
            multicastReset?.required ??
            ndReset?.required ??
            listReset?.required ??
            dnsReset?.required ??
            linkReset?.required ??
            queue?.required,
          warning,
          credential_inputs: resetCredentials[menu]
            ? Object.values(resetCredentials[menu])
            : undefined,
        });
      if (row !== (id !== undefined))
        return row
          ? "Error: Supply one stable row ID."
          : "Error: This settings menu takes no row ID.";
      const path = cli(menu);
      const cmd = new Cmd(`${path} reset`).opt("numbers", id);
      if (Object.hasOwn(bgpWarnings, menu)) {
        const version = await routerOSVersion(ctx.device);
        if (
          version?.major === 6 ||
          ((menu === "/routing/bgp/instance" || menu === "/routing/bgp/evpn") &&
            legacyBgpVpn(version))
        )
          return "Error: Reset unavailable on this RouterOS version.";
      }
      if (
        listReset?.required.some((key) => properties[key] === undefined || properties[key] === "")
      )
        return `Error: ${listReset.warning}`;
      if (multicastReset) {
        if (await isRouterOS6(ctx)) return "Error: RouterOS 6 has no reset on this multicast menu.";
        if (
          multicastReset.required.some((k) => properties[k] === undefined || properties[k] === "")
        )
          return `Error: ${multicastReset.warning}`;
      }
      if (menu === "/routing/settings" && !Object.keys(properties).length) {
        const version = await routerOSVersion(ctx.device);
        if (version?.major === 6 || isRouterOS7172(version))
          return "Error: Reset unavailable for routing settings on this version.";
      }
      if (ndReset) {
        const version = await routerOSVersion(ctx.device);
        if (
          version?.major === 6 ||
          (menu !== "/ipv6/nd" && menu !== "/ipv6/nd/prefix" && isRouterOS7172(version))
        )
          return `Error: This RouterOS version lacks reset on ${menu}.`;
        if (ndReset.required.some((key) => properties[key] === undefined || properties[key] === ""))
          return `Error: ${ndReset.warning}`;
      }
      if (definition) {
        const version = await routerOSVersion(ctx.device);
        const unavailable = dhcpMenuError(menu, version);
        if (unavailable) return unavailable;
        if (version?.major === 6)
          return "Error: RouterOS 6 has no reset on this DHCP menu. Use the corresponding edit tool.";
        const types = configChoices[menu]?.["ia-type"];
        if (
          types &&
          properties["ia-type"] !== undefined &&
          !types.includes(String(properties["ia-type"]))
        )
          return `Error: Expected ${types.join(" or ")} for ia-type.`;
        for (const key of definition.required) {
          if (properties[key] === undefined)
            return `Error: Supply ${key} for ${menu} reset. ${definition.warning}`;
        }
        if (dhcpAllocationRules[menu]) {
          const problem = await prepareDhcpAllocation(
            ctx,
            menu,
            properties,
            isRouterOS7172(version),
          );
          if (problem) return problem;
        }
      }
      const addressList =
        menu === "/ip/firewall/address-list" || menu === "/ipv6/firewall/address-list";
      if (addressList) {
        // Without an address reset stores 0.0.0.0 or ::/0, even on a previously specific row.
        if (
          typeof properties.address !== "string" ||
          !properties.address.trim() ||
          typeof properties.list !== "string" ||
          !properties.list.trim() ||
          typeof properties.disabled !== "boolean"
        )
          return "Error: Supply list, address and disabled for a static address-list reset.";
        const error = await listEntryError(ctx, path, properties);
        if (error) return error;
      }
      const updates = menu === "/system/package/update";
      const relay = menu === "/ip/cloud/back-to-home-file/settings";
      if (updates) {
        properties.mode ??= "https";
        properties["check-certificate"] ??= "yes";
      }
      const filter = menu === filterRule ? filterReset.safeParse(properties) : undefined;
      if (filter && !filter.success)
        return "Error: Supply chain, rule and disabled for a routing filter reset.";
      const list = menu === dnsAdlist ? adlistReset.safeParse(properties) : undefined;
      if (list) {
        if (!list.success)
          return "Error: Reset requires disabled=true, a local file or HTTPS URL and certificate verification for HTTPS.";
        const url = listURL(list.data);
        if (typeof url === "string") return url;
        if (url) {
          properties.url = url.href;
          properties["ssl-verify"] = true;
        } else if (list.data["ssl-verify"] !== undefined)
          return "Error: Use ssl-verify only with a URL.";
      }
      if (dhcp) properties[dhcpHooks[dhcp]] ??= "";
      const verifyNetwatch = netwatch
        ? await prepareNetwatchReset(ctx, properties, confirm_scripts)
        : undefined;
      if (typeof verifyNetwatch === "string") return verifyNetwatch;
      if (eventRow) {
        if (
          typeof properties.name !== "string" ||
          !properties.name.trim() ||
          properties.disabled !== true
        )
          return "Error: Repeat the existing name and disabled=true on a disabled event row.";
        const checked = (schedule ? schedulerReset : trafficMonitorReset).safeParse(properties);
        if (!checked.success) {
          const issue = checked.error.issues[0]!;
          return `Error: ${issue.path.join(".") || menu} — ${issue.message}`;
        }
        Object.assign(properties, checked.data);
        properties["on-event"] ??= "";
      }
      const subscription = menu === mqttSubscription;
      if (subscription) {
        if (
          typeof properties.broker !== "string" ||
          !properties.broker.trim() ||
          typeof properties.topic !== "string" ||
          !properties.topic.trim() ||
          properties.qos === undefined
        )
          return "Error: Repeat the subscription broker and topic with explicit qos.";
        properties["on-message"] ??= "";
      }
      if (menu === mqttBroker) {
        for (const key of ["address", "certificate", "client-id", "username", "will-topic"]) {
          const value = properties[key];
          if (value !== undefined && (typeof value !== "string" || !value.trim()))
            return `Error: Supply a nonempty string for ${key}.`;
        }
      }
      if (menu === "/certificate" && Object.hasOwn(properties, "pem")) return resetPemHelp;
      const guardedLabel = guardedRowLabels[menu];
      if (menu === "/system/script" && !confirm_scripts)
        return "Error: Review the replacement and all automatic callers. Supply confirm_scripts=true.";
      if (menu === "/user/group") {
        if (await isRouterOS6(ctx))
          return "Error: RouterOS 6 lacks user group reset. Use update_user_group with explicit grants and revocations.";
        const policy =
          typeof properties.policy === "string" ? resetGroupPolicy(properties.policy) : undefined;
        if (!policy)
          return "Error: Repeat the complete RouterOS group grants as a comma-separated policy. Do not mix or repeat permission names.";
        properties.policy = policy;
      }
      // Reset fills in ten retries, while set retains the previous count.
      if (tunnel && typeof properties.keepalive === "string" && !properties.keepalive.includes(","))
        properties.keepalive = `${properties.keepalive},10`;
      if (menu === syncRule) {
        const error = prepareSyncChanges(properties, parsed.sync_password);
        if (error) return error;
      } else if (menu === serialRule) {
        const log = await serialLogError(
          ctx,
          properties["log-file"],
          parsed.confirm_serial_logging,
          id,
        );
        if (log) return log;
        const error = prepareSerialChanges(properties);
        if (error) return error;
      } else if (menu === netinstallRule) {
        const problem = prepareNetinstallChanges(properties);
        if (problem) return problem;
      }
      if (
        menu === packageSource &&
        (!serviceHost.safeParse(properties.address).success ||
          !label.safeParse(properties.user).success)
      )
        return "Error: Repeat the package source address and user.";
      const protectedAccess =
        guardedLabel !== undefined ||
        menu === mqttBroker ||
        menu === socksUser ||
        menu === socksify ||
        menu === smbUser ||
        menu === hotspotUser ||
        menu === userProfile ||
        menu === serverProfile;
      if (menu === userProfile) {
        properties["on-login"] ??= "";
        properties["on-logout"] ??= "";
      }
      if (menu === "/interface/vrrp") {
        const issue = await vrrpTimingError(ctx, properties.version, properties.interval);
        if (issue) return issue;
      }
      if (menu === "/interface/bonding") {
        const issue = await bondError(ctx, {
          mlag_id: properties["mlag-id"],
          link_monitoring: properties["link-monitoring"],
          mii_interval: properties["mii-interval"],
          arp_interval: properties["arp-interval"],
          arp_ip_targets: properties["arp-ip-targets"],
        });
        if (issue) return issue;
      }
      if (menu === "/interface/vrrp" && properties["group-master"] !== undefined) {
        if (properties["group-authority"] !== undefined)
          return "Error: Supply only one VRRP group authority.";
        // CHR accepts group-master on reset but silently drops it.
        properties["group-authority"] = properties["group-master"];
        delete properties["group-master"];
      }
      // Expand reviewed script names into command text before applyFields.
      const verifyHook =
        menu === userProfile ||
        subscription ||
        dhcp ||
        eventRow ||
        menu === "/ppp/profile" ||
        menu === "/interface/vrrp"
          ? await prepareRowScripts(ctx, menu, properties, confirm_scripts, id)
          : undefined;
      if (typeof verifyHook === "string") return verifyHook;
      if (container) {
        const issue = normalizeContainerReset(menu, properties, parsed.confirm_image_metadata_loss);
        if (issue) return issue;
      }
      if (button) {
        if (
          typeof properties.enabled !== "boolean" ||
          (properties.enabled && !properties["on-event"])
        )
          return `Error: ${buttonWarning}`;
        properties["on-event"] ??= "";
        properties["hold-time"] ??= "0s..1m";
      }
      if (menu === "/container/config" && isRouterOS7172(await routerOSVersion(ctx.device)))
        return "Error: RouterOS 7.17.2 lacks container config reset. Use set_container_config for individual settings.";
      let resetArgs: Set<string> | undefined;
      if (menu === mqttBroker && isRouterOS7172(await routerOSVersion(ctx.device))) {
        const supported = await inspectArguments(`${menu}/reset`, ctx, true);
        if (!supported?.has("password") || missingIoT7172[menu].some((k) => supported.has(k)))
          return "Error: Cannot verify 7.17.2 MQTT reset arguments.";
        resetArgs = supported;
      }
      if (
        menu === "/interface/lte" &&
        (properties["apn-profile"] !== undefined || properties["apn-profiles"] !== undefined)
      ) {
        if (properties["apn-profile"] !== undefined && properties["apn-profiles"] !== undefined)
          return "Error: Supply only one APN parameter.";
        const key = properties["apn-profile"] !== undefined ? "apn-profile" : "apn-profiles";
        const apn = lteFields[key].safeParse(properties[key]);
        if (!apn.success) return "Error: Supply the current APN profile or complete legacy list.";
        resetArgs = await inspectArguments(`${menu}/reset`, ctx, true);
        if (!resetArgs?.has("numbers")) return "Error: Cannot verify LTE reset on this router.";
        const modern = resetArgs.has("apn-profile");
        if (modern && apn.data.includes(","))
          return "Error: From 7.26, use one APN per LTE interface.";
        if (!modern && properties.master !== undefined)
          return "Error: LTE master requires RouterOS 7.26 or later.";
        delete properties[key];
        properties[modern ? "apn-profile" : "apn-profiles"] = apn.data;
      }
      if (menu === "/disk") {
        const problem = normalizeDiskReset(properties);
        if (problem) return problem;
        resetArgs = await inspectArguments("/disk/reset", ctx, true);
        if (!resetArgs?.has("parent")) return "Error: Cannot verify disk reset dependencies.";
      }
      if (
        menu === databaseMenu &&
        (!properties["db-path"] || (confirm_target !== undefined && !parsed.backup_verified))
      )
        return `Error: ${databaseWarning}`;
      // Unlike add and set, reset assumes IPv4 even with an explicit IPv6 source.
      if (menu === "/interface/vxlan" && properties["vteps-ip-version"] === undefined) {
        const address = properties["local-address"] ?? properties.group;
        if (typeof address === "string" && z.ipv6().safeParse(address).success)
          properties["vteps-ip-version"] = "ipv6";
      }
      if (menu === "/interface/bridge") {
        const issue = await bridgeOption82Error(ctx, properties);
        if (issue) return issue;
      }
      if (menu === "/interface/bridge" && properties["last-member-query-interval"] !== undefined) {
        if (properties["last-member-interval"] !== undefined)
          return "Error: Use last-member-query-interval without its deprecated alias.";
        if (legacyBridgeInterval(await routerOSVersion(ctx.device))) {
          properties["last-member-interval"] = properties["last-member-query-interval"];
          delete properties["last-member-query-interval"];
        }
      }
      if (menu === "/ip/dns/static") {
        const types = configChoices[menu]?.type;
        if (types && properties.type !== undefined && !types.includes(String(properties.type)))
          return `Error: Expected ${types.join(" or ")} for type.`;
        const error = staticDnsReset(properties);
        if (error) return error;
      }
      if (menu === "/ip/dns/forwarders" && !Object.keys(properties).length)
        return "Error: Supply name, disabled and at least one resolver.";
      if (menu === "/ip/dns") {
        const error = await resolverError(ctx, properties);
        if (error) return error;
        if (properties["use-doh-server"] && properties["verify-doh-cert"] !== true)
          return "Error: Specify verify-doh-cert=true with a DoH URL during reset.";
      }
      if (addressResetMenu(menu)) {
        const policies = configChoices[menu]?.["from-pool-policy"];
        const policy = properties["from-pool-policy"];
        if (policies && policy !== undefined && !policies.includes(String(policy)))
          return `Error: Expected ${policies.join(" or ")} for from-pool-policy.`;
        const error = await addressResetError(ctx, menu, properties);
        if (error) return error;
      }
      const keys = Object.keys(properties);
      let queueInput: Record<string, unknown> | undefined;
      if (queue) {
        const error = normalizeQueueReset(menu, properties);
        if (error) return error;
      }
      const vpls = menu === "/interface/vpls" || menu === "/routing/bgp/vpls";
      if (keys.length || menu === selectRule || vpls) {
        // 7.17.2 rejects these resets with name=. Keep the identity guard and readback.
        const overrides =
          (menu === "/interface/wifi" ||
            menu === wirelessWds ||
            menu === nstremeDual ||
            menu === "/interface/bridge" ||
            menu === "/interface/mesh" ||
            menu === "/interface/vlan" ||
            menu === "/interface/macvlan" ||
            menu === "/interface/veth" ||
            menu === "/interface/vxlan" ||
            menu === "/interface/vpls" ||
            pppBindings.has(menu)) &&
          isRouterOS7172(await routerOSVersion(ctx.device))
            ? Object.fromEntries(Object.entries(properties).filter(([key]) => key !== "name"))
            : properties;
        const problem = await applyFields(
          ctx,
          menu,
          cmd,
          spec,
          overrides,
          [],
          menu === flowMenu ||
            menu === "/ip/vrf" ||
            menu === "/ip/pool" ||
            menu === "/routing/ospf/instance" ||
            menu === "/routing/rule" ||
            vpls
            ? id
            : undefined,
          true,
        );
        if (problem) return problem;
      }
      if (menu === keymat) {
        const type = properties.type;
        if (
          properties.disabled !== true ||
          !label.safeParse(properties.name).success ||
          (type !== "hkdf" && type !== "qkd") ||
          properties["key-size"] === undefined ||
          properties[type === "hkdf" ? "hkdf-hash" : "qkd-cache-size"] === undefined
        )
          return `Error: ${warning}`;
        const issue = keymatError(properties, type, parsed.hkdf_secret);
        if (issue) return issue;
      }
      if (
        menu === "/interface/xfrm" &&
        (properties.disabled !== true ||
          !interfaceName().safeParse(properties.name).success ||
          !numericField(mtuBytes()).safeParse(properties.mtu).success)
      )
        return `Error: ${warning}`;
      if (tunnel) {
        const checked = tunnelReset.safeParse(properties);
        if (!checked.success || (parsed.ipsec_secret && properties["allow-fast-path"] !== false))
          return `Error: ${warning}`;
        const ipv6 = menu.endsWith("6");
        for (const key of ["local-address", "remote-address"] as const)
          if (checked.data[key].includes(":") !== ipv6)
            return "Error: Use the tunnel's address family.";
        if (menu.startsWith("/interface/eoip") && !eoipReset.safeParse(properties).success)
          return "Error: Repeat the EoIP tunnel-id and unicast mac-address and check ARP and loop protection.";
      }
      if (menu === community) {
        const { authentication_password: auth, encryption_password: privacy } = parsed;
        const manager = String(properties.addresses).split("/");
        const host = serviceHost.safeParse(manager[0]);
        const denied = properties["denied-oids"];
        if (
          !auth ||
          !privacy ||
          !serviceLabel.safeParse(secret).success ||
          properties.disabled !== true ||
          properties["read-access"] !== true ||
          properties["write-access"] !== false ||
          properties.security !== "private" ||
          !properties["authentication-protocol"] ||
          !properties["encryption-protocol"] ||
          !host.success ||
          manager.length !== 2 ||
          manager[1] !== (host.data.includes(":") ? "128" : "32") ||
          typeof denied !== "string" ||
          (denied !== "" && !denied.split(",").every((oid) => /^\d+(?:\.\d+)+$/.test(oid)))
        )
          return `Error: ${accessWarnings[community]}`;
        const issue = await snmpCredentialError(
          ctx,
          auth,
          privacy,
          properties["encryption-protocol"],
        );
        if (issue) return issue;
      }
      if (menu === syncRule || menu === serialRule || menu === netinstallRule) {
        const { values, switches } = fieldsOf(spec, true);
        if (
          properties.disabled !== true ||
          [...values, ...switches].some(
            (key) => key !== "comment" && key !== "ip-range" && properties[key] === undefined,
          )
        )
          return `Error: ${warning}`;
      }
      if (menu === serialRule) {
        const problem = await serialChannelError(
          ctx,
          String(properties.port),
          Number(properties.channel),
        );
        if (problem) return problem;
      }
      if (menu === netinstallRule) {
        const problem = await netinstallInputError(ctx, parsed.confirm_files, properties);
        if (problem) return problem;
      }
      const access =
        protectedAccess && id
          ? accessReset(
              ctx,
              menu,
              path,
              id,
              cmd,
              properties,
              { ...accounts, ...wifiSecrets },
              resetArgs,
            )
          : undefined;
      if (typeof access === "string") return access;
      const cmrRow = Object.hasOwn(cmrResetWarnings, menu);
      const guarded =
        access ??
        (cmrRow && id ? cmrRowReset(ctx, menu, path, id, cmd, properties) : undefined) ??
        (container && id
          ? containerReset(ctx, menu, path, id, cmd, properties, containerSecrets)
          : (profile || bgp || routing || manager) && id
            ? await profileReset(ctx, menu, path, id, cmd, properties, {
                ...wifiSecrets,
                tcp_md5_key,
                ospf_auth_key,
                otp_secret,
                secret,
              })
            : undefined);
      if (typeof guarded === "string") return guarded;
      if (guarded)
        keys.push(...(access?.credentialFields ?? Object.keys(resetCredentials[menu] ?? {})));
      if (firewall) {
        const problem = await firewallResetError(ctx, menu, properties);
        if (problem) return problem;
      }
      if (menu === "/snmp") {
        if (!trap_community_id || !(await exists("/snmp community", trap_community_id, ctx)))
          return "Error: Supply trap_community_id from an existing /snmp/community row.";
        cmd.set("trap-community", trap_community_id);
        properties["trap-community"] = trap_community_id;
        keys.push("trap-community");
        // CHR 7.26rc4 can silently replace an IPv6 source with 0.0.0.0 during reset.
        const source = properties["src-address"];
        if (typeof source === "string" && source.includes(":"))
          cmd.raw("; /snmp set").set("src-address", source);
      }
      if (menu === logActionMenu) {
        const error = await logActionError(ctx, properties, "reset", confirm_scripts, id);
        if (error) return error;
      }
      if (verifiedIpRows.has(menu)) {
        const error = await ipRowError(ctx, menu, "reset", properties, id);
        if (error) return error;
        const access = properties["allow-address"];
        if (
          id &&
          fieldChecks[menu] === graphFields &&
          typeof access === "string" &&
          access.includes(":")
        )
          cmd.raw(`; ${path} set`).set("numbers", id).set("allow-address", access);
        // CHR 7.17.2 through 7.26rc4 store :: for IPv4 on reset. A legacy set also clears an omitted comment.
        const remote = properties["remote-ip"];
        if (
          menu === vteps &&
          id &&
          typeof remote === "string" &&
          z.ipv4().safeParse(remote).success
        ) {
          cmd.raw("; /interface vxlan vteps set").set("numbers", id).set("remote-ip", remote);
          if (properties.comment !== undefined) cmd.set("comment", String(properties.comment));
        }
      }
      if (dhcp) {
        const error =
          dhcpResetError(
            dhcp,
            properties,
            dhcp === "/ip dhcp-client" && isRouterOS7172(await routerOSVersion(ctx.device)),
          ) ?? (await interfaceNameError(ctx, String(properties.interface)));
        if (error) return error;
      }
      if (queue) {
        if (!String(properties.name ?? "").trim())
          return "Error: Specify a name. RouterOS otherwise resets the queue name to an empty string.";
        if (menu === "/queue/type") {
          queueInput = Object.fromEntries(
            Object.entries(properties).map(([k, v]) => [k.replaceAll("-", "_"), v]),
          );
          const error = await queueTypeIssue(queueInput, properties.kind?.toString(), ctx);
          if (error) return error;
        } else {
          const field = menu === "/queue/simple" ? "target" : "parent";
          if (!String(properties[field] ?? "").trim() || typeof properties.disabled !== "boolean")
            return `Error: Specify ${field} and disabled explicitly for a queue reset.`;
        }
      }
      if (ipsecRow && !ipsecName.safeParse(properties.name).success)
        return "Error: Specify a name. RouterOS otherwise clears the name during reset.";
      if (
        menu === ipsecMode &&
        (properties.responder === undefined ||
          (properties.responder ? properties["system-dns"] : properties["use-responder-dns"]) ===
            undefined)
      )
        return "Error: Specify responder and its DNS mode (system-dns for responders or use-responder-dns for initiators).";
      if (menu === openflow || menu === openflowPort) {
        const required =
          menu === openflow
            ? ["name", "datapath-id", "verify-peer"]
            : ["interface", "switch", "port-id"];
        if (
          typeof properties.disabled !== "boolean" ||
          required.some((k) => !String(properties[k] ?? "").trim())
        )
          return `Error: OpenFlow reset requires disabled and ${required.join(", ")}. Omitted identifiers can be lost.`;
      }
      if (menu === isisTemplate && properties.interfaces === undefined)
        return "Error: IS-IS template reset requires interfaces.";
      if (menu === "/interface/bridge") {
        const issue = bridgeModeError(
          properties["protocol-mode"],
          properties["vlan-filtering"],
          properties["forward-reserved-addresses"],
        );
        if (issue) return issue;
      }
      if (poolReset) {
        if (
          poolReset.unsupported ||
          poolReset.required.some((key) => !String(properties[key] ?? "").trim())
        )
          return `Error: ${poolReset.warning}`;
        const prefix = properties.prefix;
        if (typeof prefix === "string") {
          const issue = poolLengthError(prefix, Number(properties["prefix-length"]));
          if (issue) return issue;
          if (poolReset.required.includes("prefix") && prefix.endsWith("/0"))
            return "Error: Supply a static IPv6 network for this RouterOS version.";
        }
      }
      if (linkReset?.required.some((key) => properties[key] === undefined))
        return `Error: ${linkReset.warning}`;
      if (wifiProfileMenu(menu) && properties.disabled !== true)
        return "Error: Specify disabled=true when resetting a Wi-Fi profile or provisioning rule.";
      if (menu === serialConsole) {
        const issue = await consolePairError(ctx, properties, id);
        if (issue) return issue;
      }
      // Reset drops omitted attachments and enables a disabled port by default.
      if (
        menu === "/interface/bridge/port" &&
        (!properties.bridge || !properties.interface || properties.disabled === undefined)
      )
        return "Error: Supply bridge, interface and disabled explicitly. Reset can detach or enable the port.";
      if (menu === "/system/ntp/client/servers") {
        const issue = await ntpSourceError(
          { "min-poll": 6, "max-poll": 10, ...properties },
          false,
          ctx,
        );
        if (issue) return issue;
      }
      if (menu === "/system/clock" && typeof properties.date === "string") {
        const issue = await clockDateError(properties.date, ctx);
        if (issue) return issue;
      }
      if (list?.success && id) {
        const source = new Cmd("/ip dns adlist print count-only where").set(
          list.data.file ? "file" : "url",
          properties.file ?? properties.url,
        );
        const problem = await checkListSource(ctx, source, list.data.file, id);
        if (problem) return problem;
      }
      if (button) {
        const issue = await buttonScriptError(ctx, properties, confirm_scripts);
        if (issue) return issue;
      }
      if (menu === routerBootMenu) {
        const issue = routerBootResetError(properties, parsed.confirm_routerboot);
        if (issue) return issue;
      }
      const isis = menu === isisInstance || menu === isisTemplate;
      const staticRoute =
        menu === "/ip/route" || menu === "/ipv6/route" || menu === "/routing/route";
      if (staticRoute && typeof properties.blackhole === "string")
        properties.blackhole = properties.blackhole === "yes";
      if (
        staticRoute &&
        properties.gateway !== undefined &&
        (typeof properties.gateway !== "string" ||
          (properties.gateway !== "" && !properties.gateway.trim()))
      )
        return "Error: Use a gateway string, or empty text to clear it.";
      if (staticRoute && properties.blackhole === true && properties.gateway !== undefined)
        return "Error: A blackhole route discards the gateway. Supply only one forwarding mode.";
      if (bgp && keys.includes("afi"))
        keys[keys.indexOf("afi")] = bgpFamilyField(await routerOSVersion(ctx.device));
      if (menu === "/interface/bridge/mdb" && keys.includes("interface"))
        keys[keys.indexOf("interface")] = mdbPortField(await routerOSVersion(ctx.device));
      if (menu === "/interface/vxlan" && keys.includes("vtep-vrf"))
        keys[keys.indexOf("vtep-vrf")] = vxlanVrfField(await routerOSVersion(ctx.device));
      const args = resetArgs ?? (await inspectArguments(`${menu}/reset`, ctx, true));
      if (!args?.size || args.has("numbers") !== row || keys.some((k) => !args.has(k)))
        return "Error: Cannot verify reset and its arguments on this router.";
      if (
        (menu === netIdMenu || menu === joinEuiMenu) &&
        args.has("type") &&
        properties.type === undefined
      )
        return "Error: Specify type explicitly. Reset defaults to whitelist.";
      if (menu === vteps && args.has("disabled") && properties.disabled === undefined)
        return "Error: Repeat disabled explicitly to avoid enabling a remote VTEP.";
      if (menu === databaseMenu && args.size !== 1)
        return "Error: Unexpected database reset fields. Check this RouterOS version.";
      if (menu === routerBootMenu || Object.hasOwn(switchResetFields, menu)) {
        const { values, switches } = fieldsOf(spec);
        if ([...args].some((k) => k !== "numbers" && !values.includes(k) && !switches.includes(k)))
          return menu === routerBootMenu
            ? "Error: This board advertises additional settings. Use configure_routeros_settings."
            : "Error: This chip advertises additional settings. Use a targeted switch update.";
      }
      const read = id
        ? new Cmd(`${path} print detail show-ids where`).set(".id", id).build()
        : new Cmd(`${path} print`).build();
      const guard = ipsecRow
        ? "and !default"
        : staticRoute
          ? "and static=yes"
          : resetHasDynamic.has(menu) && (menu !== vteps || args.has("disabled"))
            ? "and !dynamic"
            : undefined;
      // CHR accepts the current interface name on reset but rejects a simultaneous rename.
      const currentName =
        resetInterfaces.has(menu) && properties.name !== undefined
          ? String(properties.name)
          : undefined;
      const service = Object.hasOwn(serviceResetFields, menu);
      // Recheck identity at write time. Reset otherwise accepts a blank user and all-zero MAC.
      const policy =
        id &&
        (policyRows.has(menu) || wifiProfileMenu(menu) || netwatch || subscription || eventRow)
          ? new Cmd("where").set(".id", id).raw(subscription ? undefined : "and disabled=yes")
          : undefined;
      if (policy && eventRow) {
        policy.raw("and").set("name", properties.name!);
        if (monitor) policy.raw("and").set("interface", properties.interface!);
      }
      if (policy && menu === modbusRule) policy.raw("and").set("ip-range", properties["ip-range"]!);
      if (policy && subscription) {
        const broker = new Cmd("/iot mqtt brokers find where")
          .set("name", properties.broker!)
          .raw("and connected=no and auto-connect=no");
        if (properties["on-message"]) broker.raw("and ssl=yes");
        policy
          .raw("and")
          .set("broker", properties.broker!)
          .raw("and")
          .set("topic", properties.topic!)
          .raw(`and ([:len [${broker.build()}]]=1)`);
      }
      if (policy && netwatch) {
        policy.raw("and").set("host", properties.host!).raw("and").set("type", properties.type!);
        if (properties.name === undefined) policy.raw("and !name");
        else policy.raw("and").set("name", properties.name);
      }
      if (policy && menu === reverseProxy) {
        policy.raw("and !dynamic");
        for (const key of ["sni", "ip-address", "port", "vrf"])
          policy.raw("and").set(key, properties[key]!);
      }
      if (policy && menu === smbShare)
        policy
          .raw("and !default and !dynamic and")
          .set("name", properties.name!)
          .raw("and")
          .set("directory", smbDirectory(properties.directory!));
      if (policy && menu === media)
        policy
          .raw("and !dynamic and")
          .set("interface", properties.interface!)
          .raw("and")
          .set("path", properties.path!);
      if (policy && menu === tftp)
        policy
          .raw("and")
          .set("req-filename", properties["req-filename"]!)
          .raw("and")
          .set("real-filename", properties["real-filename"]!);
      if (policy && hotspotRows.includes(menu)) bindHotspotRow(policy, menu, properties);
      if (policy && (menu === kidControl || menu === kidDevice))
        policy.raw("and").set("name", properties.name!);
      if (policy && menu === kidDevice)
        policy
          .raw("and !dynamic and")
          .set("mac-address", properties["mac-address"]!)
          .raw("and")
          .set("user", properties.user!);
      const snapshot = async () => {
        if (menu === "/system/identity" || menu === "/system/note")
          return systemTextState(ctx, menu);
        if (menu === wifiRadioSettings) return wifiRadioState(ctx, [...args]);
        if (id && deviceRow(menu)) return JSON.stringify(await deviceRowState(ctx, menu, id));
        if (timeMenu(menu)) return JSON.stringify(await timeState(ctx, menu, id));
        if (menu === databaseMenu) return inactiveManagerPath(ctx);
        if (guarded) return guarded.snapshot();
        if (firewall && id) return firewallSnapshot(ctx, path, id);
        if (menu === logActionMenu && id) return logResetState(ctx, id);
        if (service) return readServiceState(ctx, menu, path, args);
        if (id && isis) return JSON.stringify(await readStaticRow(ctx, menu, id));
        if (id && !policy && !(await exists(path, id, ctx, guard, currentName))) return;
        if (id && staticRoute) return readStaticRoute(ctx, path, id);
        if (id && (dhcp || list || policy)) {
          // Bind the policy, including pauses but excluding counters. Keep URLs and scripts on the router.
          const fields = fieldsOf(spec, true);
          const keysToRead = [...fields.values, ...fields.switches].filter((k) => args.has(k));
          if (menu === kidControl) keysToRead.push("paused");
          const query = new Cmd(`${path} print as-value`)
            .set("proplist", keysToRead.join(","))
            .raw(policy?.build() ?? new Cmd("where").set(".id", id).build());
          if (list) query.raw("and disabled=yes").raw(adlistGuard(!!properties.url));
          const digest = await executeMikrotikCommand(
            `:local rows [${query.build()}]; :if ([:len $rows]=1) do={ :put [:convert [:serialize to=json options=json.no-string-conversion value=$rows] from=raw to=hex transform=sha512] }`,
            ctx,
          ).catch(() => "");
          return /^[a-f0-9]{128}$/i.test(digest.trim()) ? digest.trim() : undefined;
        }
        // Detail omits port-id and includes live fast-path counters. Bind the preview to writable state.
        if (id && (menu === openflow || menu === openflowPort)) {
          const fields = fieldsOf(spec, true);
          const query = new Cmd(`${path} print as-value`)
            .set("proplist", [...fields.values, ...fields.switches].join(","))
            .raw("where")
            .set(".id", id);
          try {
            const raw = await executeMikrotikCommand(query.jsonResult(true), ctx);
            const rows: unknown = JSON.parse(raw);
            if (Array.isArray(rows) && rows.length === 1 && rows[0]?.[".id"] === id.toUpperCase())
              return raw;
          } catch {
            return;
          }
          return;
        }
        const raw = await executeMikrotikCommand(read, ctx);
        if (looksLikeError(raw)) return;
        if (button) {
          const current = parseKeyValues(raw);
          if (
            !["yes", "no"].includes(current.enabled ?? "") ||
            !buttonRange(current["hold-time"] ?? "")
          )
            return;
        }
        if (menu === healthMenu) {
          // The active fan can change independently of the configured cooling policy.
          const current = parseKeyValues(raw);
          delete current["active-fan"];
          delete current["active-fan2"];
          if (
            !keys.length ||
            keys.some((k) => !Object.hasOwn(current, k)) ||
            Object.keys(current).some((k) => !Object.hasOwn(properties, k))
          )
            return;
          return JSON.stringify(current);
        }
        if (relay) {
          // Relay round-trip times change independently of the configured preference.
          if (parseKeyValues(raw)["prefer-relay-code"] === undefined) return;
          return raw
            .split(/\r?\n/)
            .filter((line) => /^\s*(prefer-relay-code|enabled|dns-name):/.test(line))
            .join("\n");
        }
        // Ignore only runtime counters. Configuration values still invalidate the preview.
        if (menu === "/ip/dns" || menu === "/mpls/settings") {
          const counter =
            menu === "/ip/dns" ? /^\s*cache-used:/ : /^\s*mpls-fast-path-(?:bytes|packets):/;
          return (
            raw
              .split(/\r?\n/)
              .filter((line) => !counter.test(line))
              .join("\n")
              .trim() || undefined
          );
        }
        if (raw.trim()) return raw;
      };
      const boot =
        menu === routerBootMenu ? await routerBootResetState(ctx, properties, args) : undefined;
      if (typeof boot === "string") return boot;
      const lora =
        id && (menu === loraChannels || menu === loraRadios)
          ? await prepareLoraWrite(ctx, menu, id, cmd, properties, true)
          : undefined;
      if (typeof lora === "string") return lora;
      const before = lora?.state ?? boot?.state ?? (await snapshot());
      if (!before && deviceRow(menu))
        return `Error: Cannot verify reset eligibility. ${deviceResets[menu].warning}`;
      if (!before && menu === databaseMenu)
        return `Error: Cannot verify the inactive database. ${databaseWarning}`;
      if (!before && cmrRow) return `Error: Check the CMR row ID and current selection. ${warning}`;
      if (!before && (button || menu === healthMenu))
        return `Error: Cannot verify current hardware settings. ${warning}`;
      if (!before && eventRow)
        return "Error: Check the disabled row ID, name and current monitor interface.";
      if (!before && subscription)
        return "Error: Check the subscription topic and disconnected broker with auto-connect off.";
      if (!before && menu === mqttBroker)
        return "Error: Check broker identity and port, disconnect and disable auto-connect. Replace any configured credentials and last will.";
      if (!before && menu === modbusRule)
        return "Error: Expected a disabled Modbus rule with the same IP range.";
      if (!before && netwatch)
        return "Error: Expected a disabled probe with the same host, type and name.";
      if (!before && [socksUser, socksAccess, socksify, reverseProxy].includes(menu))
        return "Error: Verify the disabled static row, name and endpoints. Replace configured credentials and check active SOCKS sessions.";
      if (!before && (fileRows.includes(menu) || menu === smbUser))
        return "Error: Check the disabled static row, current name, directory, interface or file mapping. Default SMB rows cannot be reset.";
      if (!before && guardedLabel) return `Error: Check the target. ${warning}`;
      if (!before && protectedAccess)
        return "Error: Check the unused non-default HotSpot profile or disabled static account, existing bindings, OTP replacement and active sessions.";
      if (!before && hotspotRows.includes(menu))
        return "Error: Verify the disabled HotSpot target, interface, server and binding before reset.";
      if (!before && wifiProfileMenu(menu)) return `Error: ${linkReset!.warning}`;
      if (!before && policy)
        return "Error: Verify the disabled rule or exact Kid Control assignment and refresh the table.";
      if (!before && container)
        return "Error: Check the exact disabled list entry or stopped container, current storage, image, interface and protected overrides.";
      if (!before && manager)
        return "Error: Verify that User Manager is disabled and the same non-default row, required identity fields and credential replacements are present.";
      if (!before && routing)
        return "Error: Check the disabled static routing row, current selectors, unique RIP key ID and explicit replacement for any stored key.";
      if (!before && bgp)
        return "Error: Verify the disabled non-default BGP row, current name and replacement for any stored TCP key.";
      if (!before && shared)
        return "Error: Verify the CAPsMAN profile name and credential replacement. Remove references from interfaces, configurations and provisioning rules before resetting.";
      if (!before && profile)
        return "Error: Verify the disabled local WiFi row, current identity and explicit replacement for any stored credential.";
      if (!before && firewall)
        return "Error: Expected a disabled static firewall rule. Refresh the table and select one stable ID.";
      if (!before && menu === logActionMenu)
        return "Error: Cannot verify an unreferenced custom logging action. Check the ID, default or managed flags and all logging rules.";
      if (!before)
        return currentName === undefined
          ? list
            ? "Error: Expected a disabled adlist of the same source type."
            : "Error: Cannot verify one readable, static reset target."
          : "Error: Check the static interface ID and current name. Rename the interface separately.";
      const verified = verifiedResetSettings[menu];
      if (verified) {
        const problem = resetSettingsError(menu, parseKeyValues(before), properties, args);
        if (problem) return problem;
      }
      if (service) {
        const error =
          serviceResetError(menu, JSON.parse(before), properties) ??
          (await exactServiceNames(ctx, menu, properties));
        if (error) return error;
      }
      if (cmr) {
        const current = JSON.parse(before);
        if (cmr_identity_secret && current.enabled !== "no")
          return "Error: Disable CMR before replacing its local identity.";
        if (cmr_identity_secret || current["local-id"]) {
          properties["local-id"] = cmr_identity_secret
            ? cmrDigest(cmr_identity_secret)
            : current["local-id"];
          keys.push("local-id");
          if (!cmr_identity_secret) cmd.raw(`local-id=[${path} get local-id]`);
        }
      }
      const account = service
        ? protectedReset(menu, cmd, properties, JSON.parse(before), accounts)
        : undefined;
      if (typeof account === "string") return account;
      const route =
        id && staticRoute ? staticRouteReset(path, id, cmd, before, properties) : undefined;
      if (typeof route === "string") return route;
      const circuit = id && isis ? isisReset(menu, id, cmd, before, properties) : undefined;
      if (typeof circuit === "string") return circuit;
      const command =
        (id && deviceRow(menu) ? resetDeviceRow(menu, id, cmd) : undefined) ??
        (id && dhcpAllocationRules[menu] ? allocationCommand(menu, id, cmd) : undefined) ??
        (menu === databaseMenu ? guardManagerDatabase(before, cmd.build()) : undefined) ??
        lora?.command ??
        circuit?.command ??
        route?.command ??
        account?.preview ??
        (cmr_identity_secret
          ? disabledCmr(path, new Cmd(cmd.build()).set("local-id", "<cmr_identity_secret>").build())
          : policy
            ? `:if ([:len [${path} find ${policy.build()}]]=1) do={ ${cmd.build()} } else={ :put "skipped" }`
            : guarded
              ? guarded.preview
              : firewall && id
                ? guardedFirewallReset(cmd, path, id)
                : menu === "/ip/cloud" && args.has("back-to-home-vpn")
                  ? `:if ([/ip cloud get back-to-home-vpn]="revoked-and-disabled") do={ ${cmd.build()} } else={ :put "changed" }`
                  : menu === "/tool/mac-server" || menu === "/tool/mac-server/mac-winbox"
                    ? macAccessCommand(path, String(properties["allowed-interface-list"]), "reset")
                    : list && id
                      ? guardAdlist(cmd, id, !!properties.url).build()
                      : cmd.build());
      // Natural clock ticks must not invalidate an otherwise unchanged preview.
      const state = menu === "/system/clock" ? before.replace(/^[ \t]*time:.*$/gm, "") : before;
      const approval = fingerprintOf("reset_routeros_properties", ctx.device, [
        account
          ? [command, account.expected]
          : (guarded?.approval ??
            (cmr_identity_secret ? [command, properties["local-id"]] : command)),
        listReset ||
        queue ||
        linkReset ||
        menu === "/queue/interface" ||
        menu === "/interface/bridge" ||
        menu === "/interface/bridge/port"
          ? [state, properties]
          : menu === systemDashboard
            ? [state, properties["uplink-interfaces"]]
            : menu === isisTemplate
              ? [state, properties.interfaces]
              : state,
      ]);
      if (confirm_target === undefined)
        return JSON.stringify({
          menu,
          id,
          command: netwatch && properties["http-path"] ? redactSecrets(command) : command,
          warning,
          confirm_target: approval,
        });
      if (confirm_target !== approval)
        return "Error: Device, command or target state changed. Preview again.";
      if (menu === databaseMenu)
        return writeManagerPath(ctx, command, String(properties["db-path"]));
      if (button) return applyButton(path, command, properties, ctx);
      if (menu === routerBootMenu) return applyRouterBoot(command, properties, ctx);
      if (menu === "/system/health")
        return applyHealthBootState(command, properties["state-after-reboot"], ctx);
      if (menu === healthMenu) return applyThermal(command, properties, ctx);
      try {
        const sent = performance.now();
        const actual =
          account?.command ??
          (cmr_identity_secret
            ? disabledCmr(path, cmd.set("local-id", cmr_identity_secret).build())
            : (guarded?.command ?? command));
        const reply = await executeMikrotikCommand(actual, ctx);
        if (lora) return lora.verify(reply);
        if (guarded) {
          const after = reply.trim() ? undefined : await guarded.snapshot();
          if (cmrRow)
            return after && guarded.verified(after)
              ? "CMR reset verified. Review the saved settings before deployment."
              : "Error: CMR reset unconfirmed. Verify the saved row before retrying.";
          if (protectedAccess && id) {
            const label =
              guardedLabel ??
              (menu === mqttBroker
                ? "MQTT broker"
                : menu === socksUser
                  ? "SOCKS user"
                  : menu === socksify
                    ? "SOCKSify"
                    : menu === smbUser
                      ? "SMB user"
                      : "HotSpot");
            if (!after || !guarded.verified(after))
              return `Error: ${label} reset unconfirmed. Verify state before retrying.`;
            if (menu === "/disk")
              return (
                (await verifyRowSettings(ctx, path, id, properties)) ??
                "Disabled disk settings verified. Review mounts and exports before enabling. Data and remote connectivity were not tested."
              );
            if (menu === chipHost || menu === chipMenu)
              return (
                (await verifyRowSettings(ctx, path, id, properties)) ??
                `${label} reset verified. Check forwarding and management access now.`
              );
            if (menu === "/system/script")
              return (
                (await verifyRowSettings(ctx, path, id, properties)) ??
                "Stored script settings and source verified. The tool did not run the script."
              );
            if (menu === "/user")
              return (
                (await verifyRowSettings(ctx, path, id, properties)) ??
                "Disabled user settings verified. RouterOS accepted the replacement password. It is write-only. Login was not tested."
              );
            if (Object.hasOwn(dudeResetFields, menu))
              return (
                (await verifyRowSettings(ctx, path, id, properties)) ??
                `The Dude reset verified. Check references to the previous name.${dudeServiceNote(menu)}`
              );
            if (menu === legacySecurity)
              return (
                (await verifyRowSettings(ctx, path, id, properties)) ??
                "Unused legacy wireless security profile and replacement credentials verified. Check settings before assignment."
              );
            if (Object.hasOwn(btrfsResetFields, menu))
              return (
                (await verifyRowSettings(ctx, path, id, properties)) ??
                "Btrfs reset verified. Check mount paths before mounting."
              );
            if (Object.hasOwn(ipsecResetFields, menu))
              return (
                (await verifyIpsecReset(ctx, menu, id, properties)) ??
                "IPsec reset verified. Check dependencies and negotiation settings before enabling."
              );
            return (
              (await verifyHook?.(id)) ??
              (await verifyRowSettings(ctx, path, id, properties)) ??
              `${label} reset verified. Check omitted settings and access policy before enabling.`
            );
          }
          if (container)
            return after && guarded.verified(after)
              ? menu === "/container"
                ? "Stopped container settings and layers verified. Image metadata may be empty. Check the image before starting."
                : "Disabled container list entry verified. Review consumers before enabling."
              : "Error: Container reset unconfirmed. Verify the row before retrying.";
          if (manager)
            return after && guarded.verified(after)
              ? "User Manager row and requested settings verified. Review subscriber policies before enabling."
              : "Error: User Manager reset unconfirmed. Verify the row before retrying.";
          if (routing)
            return after && guarded.verified(after)
              ? "Disabled routing row and requested settings verified. Review retained defaults and scope before enabling."
              : "Error: Routing reset unconfirmed. Verify the row before retrying.";
          return after && guarded.verified(after)
            ? bgp
              ? "Disabled BGP row and requested local settings verified. Review omitted fields and inherited policy before enabling."
              : shared
                ? "Unused CAPsMAN profile and requested overrides verified. Check security before assigning it."
                : "Disabled WiFi row and requested overrides verified. Check inherited settings before enabling."
            : bgp
              ? "Error: BGP reset unconfirmed. Verify the row before retrying."
              : "Error: WiFi reset unconfirmed. Verify the row before retrying.";
        }
        if (list && id) {
          if (reply.trim() === "skipped")
            return "Error: Expected a disabled adlist of the same source type.";
          if (reply.trim() !== "changed")
            return "Error: Adlist reset unconfirmed. Read the row before retrying.";
          // CHR omits ssl-verify even after an explicit yes. Check only observable fields.
          const check = new Cmd("/ip dns adlist print count-only where")
            .set(".id", id)
            .raw("and disabled=yes")
            .raw(adlistGuard(!!properties.url))
            .raw("and")
            .set(properties.url ? "url" : "file", properties.url ?? properties.file);
          if (properties.comment === "") check.raw("and !comment");
          else if (properties.comment !== undefined)
            check.raw("and").set("comment", properties.comment);
          if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
            return "Error: Adlist reset unconfirmed. Verify the source and disabled state.";
          return "Disabled adlist source verified. Check TLS verification and import status separately.";
        }
        if (filter?.success && id && !reply.trim()) {
          return (
            (await filterMismatch(ctx, path, id, filter.data)) ??
            "Reset accepted. Requested routing filter settings verified. Omitted fields may persist."
          );
        }
        if (addressList && id && !reply.trim()) {
          // A successful timed reset makes the row dynamic, invalidating the static precondition.
          return (
            await executeMikrotikCommand(listResetCheck(path, id, properties), ctx)
          ).trim() === "1"
            ? "Reset accepted. Address-list target, disabled state and lifetime mode verified."
            : "Error: Address-list reset unconfirmed. Verify state before retrying.";
        }
        if (route) {
          if (reply.trim() === "skipped") return "Error: Static route changed. Reset skipped.";
          if (reply.trim() || (await executeMikrotikCommand(route.verify, ctx)).trim() !== "1")
            return "Error: Static route reset unconfirmed. Verify the destination and next hop before retrying.";
          return "Static route reset verified. Review omitted settings and route selection.";
        }
        if (reply.trim() === "skipped" && dhcpAllocationRules[menu])
          return "Error: Static DHCP row changed. Reset skipped.";
        const after = reply.trim() ? undefined : await snapshot();
        if (menu === wifiRadioSettings && after) {
          const current = JSON.parse(after);
          if ([...args].every((k) => current[k] === String(properties[k] ?? "")))
            return "Radio settings reset verified. Check local regulatory requirements before enabling radios.";
          return "Error: Radio reset unconfirmed. Check the hardware and regulatory settings.";
        }
        if (after && id && iotRow(menu))
          return (
            (await verifyIotRow(ctx, menu, id, properties)) ??
            "Requested row settings verified. Review omitted defaults."
          );
        if (after && id && menu === "/interface/vpls")
          return (
            (await verifyBgpRow(ctx, path, id, properties)) ??
            "VPLS reset verified. Check the bridge and the peer separately."
          );
        if (after && (menu === lteSettings || menu === loraOptions || menu === wiliotOptions)) {
          const expected = Object.fromEntries(
            [...args].map((k) => [k, properties[k] ?? radioDefaults[k]]),
          );
          return verifyRadioSettings(ctx, menu, expected);
        }
        if (after && menu === wirelessAlign) {
          const expected = { ...alignDefaults, ...properties };
          return (
            (await verifyLegacyWireless(ctx, expected)) ??
            `Alignment reset verified. active-mode=${expected["active-mode"]}. Monitor not started.`
          );
        }
        if (after && id && legacyWirelessRow(menu))
          return (
            (await verifyLegacyWireless(ctx, properties, menu, id)) ??
            "Requested wireless reset settings verified. Review omitted fields before use."
          );
        if (after && id && wifiProfileMenu(menu))
          return (await verifyWifiProfile(ctx, menu, id, properties))
            ? "Disabled Wi-Fi settings verified. Review omitted values and references before enabling."
            : "Error: Wi-Fi reset unconfirmed. Inspect the profile before enabling.";
        if (after && id && pppBindings.has(menu))
          return (
            (await verifyRowSettings(ctx, path, id, properties)) ??
            "Static PPP binding reset verified. Check user and service before enabling."
          );
        if (after && id && (menu === "/ip/dhcp-relay" || menu === "/ipv6/dhcp-relay"))
          return (await verifyRelayReset(ctx, menu, id, properties))
            ? "DHCP relay reset verified. Check omitted settings and forwarding separately."
            : "Error: Relay reset unconfirmed. Check the saved destination and settings before retrying.";
        if (id && deviceRow(menu)) {
          if (!after)
            return "Error: Reset skipped or unconfirmed. Verify availability and the same row ID.";
          return (
            (await verifyDeviceRow(ctx, menu, id, properties, { before, after })) ??
            "Reset accepted. Requested row settings verified. Review omitted defaults before use."
          );
        }
        if (systemSettingsMenu(menu) && !updates) {
          if (!after || !(await systemSettingsMatch(ctx, menu, properties, true)))
            return "Error: System reset unconfirmed. Verify settings before retrying.";
          return menu === "/system/identity" && properties.name === undefined
            ? "Reset accepted. A nonempty identity was verified. Read the device-specific name with get_system_identity."
            : "Reset accepted. System settings verified.";
        }
        if (timeMenu(menu))
          return after
            ? ((await verifyTime(ctx, menu, properties, id, before, after)) ??
                "Time settings reset verified. Check clock operation and synchronization separately.")
            : "Error: Time settings reset unconfirmed. Verify state before retrying.";
        if (after && menu === "/mpls/settings") {
          const current = parseKeyValues(after);
          const expected = {
            "dynamic-label-range": "16-1048575",
            "allow-fast-path": true,
            "propagate-ttl": true,
            ...properties,
          };
          if (
            Object.entries(expected).some(
              ([key, value]) =>
                current[key] !== (typeof value === "boolean" ? yesno(value) : String(value)),
            )
          )
            return "Error: MPLS settings reset unconfirmed. Verify the effective range and flags before retrying.";
          return "Reset accepted. MPLS label range and forwarding settings verified.";
        }
        if (after && id && (mappingDirection(menu) || isMplsRule(menu))) {
          const omitted = fieldsOf((rowSetFields[menu] ?? dedicatedEditFields[menu])!).unset.filter(
            (key) => !Object.hasOwn(properties, key),
          );
          return (
            (await verifyMpls(ctx, menu, id, properties, omitted)) ??
            "MPLS reset verified. Check forwarding separately."
          );
        }
        if (after && id && isTeMenu(menu))
          return (
            (await verifyTe(
              ctx,
              menu,
              id,
              properties,
              fieldsOf(rowSetFields[menu]!).unset.filter((key) => !Object.hasOwn(properties, key)),
            )) ?? "MPLS TE reset verified. Check path selection and reservations separately."
          );
        if (after && id && addressResetMenu(menu))
          return verifyAddressReset(ctx, menu, id, properties);
        if (after && id && Object.hasOwn(attachmentResets, menu))
          return (
            (await verifyRowSettings(ctx, path, id, properties)) ??
            "Interface reset verified. Check omitted settings and forwarding before enabling."
          );
        if (after && id && (menu === "/interface/mesh" || menu === "/interface/mesh/port"))
          return (
            (await verifyMesh(ctx, menu, id, properties)) ??
            "Mesh reset verified. Review omitted defaults."
          );
        if (after && id && (menu === "/interface/bridge" || menu === "/interface/bridge/port"))
          return (
            (await verifyBridgeSettings(ctx, menu, id, properties)) ??
            "Bridge reset verified. Review omitted defaults."
          );
        if (
          after &&
          (menu === "/ip/dns" || menu === "/ip/dns/static" || menu === "/ip/dns/forwarders")
        )
          return (
            (await verifyDns(ctx, menu, properties, id)) ??
            (keys.length
              ? "Reset accepted. Requested DNS settings verified. Review omitted defaults."
              : "Reset accepted. Review effective DNS defaults.")
          );
        if (after && id && menu === "/interface/bonding")
          return (
            (await verifyBond(ctx, id, properties)) ??
            "Bond reset verified. Check active members before relying on the link."
          );
        if (after && id && isQueuePath(path)) {
          return (
            (await verifyQueue(ctx, path, id, properties)) ??
            "Queue reset verified. Review omitted defaults."
          );
        }
        if (after && id && queueInput)
          return (
            (await verifyQueueType(ctx, id, String(properties.name), queueInput)) ??
            "Queue type reset verified. Review omitted defaults."
          );
        if (circuit)
          return after && circuit.verified(after)
            ? "IS-IS reset verified. Check adjacencies and route selection."
            : "Error: IS-IS reset unconfirmed. Verify the row before retrying.";
        if (firewall) {
          if (reply.trim() === "skipped")
            return "Error: Expected a disabled static firewall rule. Reset skipped.";
          if (!after || !firewallMatches(JSON.parse(after), properties))
            return "Error: Firewall reset unconfirmed. Inspect the complete rule before retrying or enabling it.";
          return "Disabled firewall rule and requested fields verified. Review omitted matchers and any retained comment before enabling.";
        }
        if (
          after &&
          menu === "/system/clock" &&
          !clockMatches(
            after,
            {
              date: typeof properties.date === "string" ? properties.date : undefined,
              time: typeof properties.time === "string" ? properties.time : undefined,
              time_zone_name:
                typeof properties["time-zone-name"] === "string"
                  ? properties["time-zone-name"]
                  : undefined,
              time_zone_autodetect:
                typeof properties["time-zone-autodetect"] === "boolean"
                  ? properties["time-zone-autodetect"]
                  : undefined,
            },
            performance.now() - sent,
          )
        )
          return "Error: Clock reset did not match the requested local settings. Check get_system_clock before retrying.";
        if (after && id && eventRow) {
          if (!verifyHook) return "Error: Cannot verify on-event.";
          return (
            (await verifyHook(id)) ??
            (await verifyRowSettings(ctx, path, id, properties)) ??
            "Disabled row, event settings and script binding verified. Review before enabling."
          );
        }
        if (after && id && subscription) {
          if (!verifyHook) return "Error: Cannot verify the MQTT event binding.";
          return (
            (await verifyHook(id)) ??
            (await verifyRowSettings(ctx, path, id, properties)) ??
            "MQTT subscription and event binding verified. Review before connecting."
          );
        }
        if (after && menu === "/interface/detect-internet")
          return detectionMatches(after, properties, true)
            ? "Detect Internet reset verified."
            : "Error: Detect Internet reset unconfirmed. Verify state before retrying.";
        if (after && id && listReset)
          return (
            (await verifyRowSettings(ctx, path, id, {
              ...(menu === "/interface/list" ? { include: "", exclude: "" } : {}),
              comment: "",
              ...properties,
            })) ?? "Interface list reset verified."
          );
        if (after && menu === "/routing/settings") return verifyRoutingSettings(ctx, properties);
        if (after && id && multicastReset)
          return (
            (await verifyMulticast(
              ctx,
              path,
              id,
              properties,
              menu === gmpMenu ? ["sources", "exclude"] : ["downstream-interfaces"],
            )) ?? "Multicast reset verified. Review forwarding before enabling."
          );
        if (after && !id && ndReset)
          return (await verifyNdSettings(ctx, menu, properties, true))
            ? "ND settings reset verified. Review the effective advertisements."
            : "Error: ND settings reset unconfirmed. Verify the values before retrying.";
        if (after && id && poolReset) {
          const check = new Cmd("/ipv6 pool print count-only where")
            .set(".id", id)
            .raw("and !dynamic and")
            .set("name", String(properties.name));
          const result = await executeMikrotikCommand(
            matchPoolFields(check, properties).build(),
            ctx,
          );
          return result.trim() === "1"
            ? "IPv6 pool reset verified. Check actual-prefix before assigning clients."
            : "Error: IPv6 pool reset unconfirmed. Verify the allocation settings before retrying.";
        }
        if (after && id && definition) return await verifyDhcpReset(ctx, path, id, properties);
        if (after && id && dhcp) {
          if (!verifyHook) return "Error: Cannot verify the DHCP event binding.";
          return (await verifyHook(id)) ?? (await verifyDhcpReset(ctx, dhcp, id, properties));
        }
        if (after && id && menu === logActionMenu)
          return (
            (await logActionMismatch(ctx, { id }, properties)) ??
            `Reset accepted. Requested logging action settings verified. Review omitted defaults.${
              properties.target === "email" ? logEmailNote : ""
            }`
          );
        if (after && id && verifyNetwatch)
          return (
            (await verifyNetwatch(id)) ??
            (await verifyRowSettings(ctx, path, id, properties)) ??
            "Disabled Netwatch probe, requested settings and script bindings verified. Review omitted defaults before enabling."
          );
        if (after && id && menu === "/interface/vxlan") {
          const expected = { ...properties };
          // 7.17.2 stores the time but a typed equality filter returns zero rows.
          if (
            expected["arp-timeout"] !== undefined &&
            isRouterOS7172(await routerOSVersion(ctx.device))
          ) {
            const find = new Cmd("/interface vxlan find where").set(".id", id);
            const saved = (
              await readRowValues(ctx, "/interface vxlan", find, ["arp-timeout"])
            )?.[0];
            const timeout = String(expected["arp-timeout"]);
            const nanos = routerOSDurationNanos(timeout);
            if (
              !saved ||
              (timeout !== saved &&
                (nanos === null ||
                  (saved === "auto" ? nanos !== 0n : routerOSDurationNanos(saved) !== nanos)))
            )
              return "Error: VXLAN arp-timeout unconfirmed. Inspect the interface before retrying.";
            delete expected["arp-timeout"];
          }
          if (expected.ttl === "auto") expected.ttl = 0;
          if (expected["dont-fragment"] === "inherit" && args.has("ttl"))
            expected["dont-fragment"] = "auto";
          if (expected["vtep-vrf"] !== undefined && args.has("vrf")) {
            expected.vrf = expected["vtep-vrf"];
            delete expected["vtep-vrf"];
          }
          return (
            (await verifyRowSettings(ctx, path, id, expected)) ??
            "VXLAN reset verified. Check remote VTEPs against the underlay address family."
          );
        }
        if (
          after &&
          id &&
          (menu === "/routing/rip/instance" || menu === "/routing/rip/static-neighbor")
        )
          return (
            (await verifyRipRow(ctx, path, id, properties, dedicatedUnset[menu]?.split(" "))) ??
            "RIP reset verified. Check routing policy before enabling."
          );
        if (after && id && Object.hasOwn(bgpWarnings, menu)) {
          const version = await routerOSVersion(ctx.device);
          const clearable = dedicatedUnset[menu]?.split(" ") ?? fieldsOf(rowSetFields[menu]!).unset;
          const cleared = clearable.filter(
            (k) =>
              !(k === "import.router-id" && !legacyBgpVpn(version)) &&
              !(k === "interface-list" && isRouterOS7172(version)) &&
              !(k === "always-compare-med" && version?.major === 7 && version.minor < 25),
          );
          return (
            (await verifyBgpRow(ctx, path, id, properties, cleared)) ??
            `Routing reset verified. Check active routes and sessions separately.${preferenceNote}`
          );
        }
        if (after && id && Object.hasOwn(policyWarnings, menu))
          return (
            (await verifyPolicy(ctx, path, id, properties)) ??
            "Routing reset verified. Check policy before enabling."
          );
        if (after && id && Object.hasOwn(ospfResetWarnings, menu))
          return (
            (await verifyOspfRow(
              ctx,
              path,
              id,
              properties,
              dedicatedUnset[menu]?.split(" ") ?? fieldsOf(rowSetFields[menu]!).unset,
              before,
            )) ?? "OSPF reset verified. Check routing policy before enabling."
          );
        if (after && id && verifiedIpRows.has(menu))
          return (
            (await verifyRowSettings(ctx, path, id, properties)) ??
            (filterLists.includes(menu)
              ? "Routing filter list reset verified. Omitted fields may persist."
              : "Reset accepted. Requested IP settings verified. Review omitted defaults.")
          );
        if (after && id && ipsecRow)
          return (
            (await verifyIpsecRow(ctx, path, id, properties)) ??
            "Reset accepted. Requested IPsec fields verified. Inspect any retained settings."
          );
        if (after && id && (menu === openflow || menu === openflowPort))
          return (
            (await verifyRowSettings(ctx, path, id, properties)) ??
            "Reset accepted. Requested OpenFlow settings verified. Review omitted defaults."
          );
        if (after && service) {
          const saved = JSON.parse(after) as Record<string, string>;
          if (
            (account &&
              Object.entries(account.expected).some(([key, digest]) => saved[key] !== digest)) ||
            keys.some((key) => !serviceMatches(key, saved[key], properties[key]!)) ||
            (cmr &&
              Object.keys(saved).some(
                (k) => !Object.hasOwn(properties, k) && !(k === "local-id" && properties.enabled),
              )) ||
            ((menu === systemDashboard || wifiControl(menu)) &&
              !serviceDefaultsMatch(menu, saved, properties))
          )
            return "Error: Service reset unconfirmed. Verify the effective configuration before retrying.";
          return "Reset accepted. Requested service settings verified. Review omitted defaults.";
        }
        if (after && verified) {
          const settings = parseKeyValues(after);
          const matches = keys.every((key) => {
            const value = properties[key];
            if (menu === "/tool/graphing") return settings[key] === graphSetting(key, value);
            if (menu === ipsecSettings) return ipsecMatches(settings, key, value);
            if (typeof value === "boolean") return settings[key] === yesno(value);
            if (menu === "/user/settings" || key === "max-block-size")
              return settings[key] === String(Number(value));
            return settings[key] === String(value);
          });
          if (
            !matches ||
            [...args].some(
              (key) =>
                settings[key] === undefined ||
                (properties[key] === undefined &&
                  [
                    "enabled",
                    "auto-smb-sharing",
                    "auto-media-sharing",
                    "allow-disable-external-interface",
                  ].includes(key) &&
                  settings[key] !== "no"),
            )
          )
            return "Error: Settings reset unconfirmed. Verify the effective values before retrying.";
          return "Reset accepted. Requested settings verified. Review effective defaults for omitted fields.";
        }
        if (after && updates) {
          const settings = parseKeyValues(after);
          if (keys.some((key) => settings[key] !== String(properties[key])))
            return "Error: Package settings reset unconfirmed. Verify the update source and TLS settings before downloading.";
          return "Reset accepted. Package update overrides verified. Check the effective channel and routing settings.";
        }
        if (after && relay) {
          if (
            parseKeyValues(after)["prefer-relay-code"] !==
            String(properties["prefer-relay-code"] ?? "")
          )
            return "Error: File relay preference unconfirmed. Read the settings before retrying.";
          return "Reset accepted. File relay preference verified.";
        }
        if (after)
          return `Reset accepted. Read the target again to verify effective defaults and overrides.${
            preferenceNote
          }`;
      } catch {
        // A reset may disconnect the session before the readback.
      }
      if (menu === "/ipv6/dhcp-server/binding")
        return "Error: DHCPv6 reset unconfirmed. Check whether the binding became dynamic before retrying.";
      return "Error: Reset unconfirmed. Inspect the target before retrying.";
    },
  }),
  defineTool({
    name: "configure_routeros_settings",

    title: "Configure a RouterOS singleton",
    annotations: DANGEROUS,
    description: `${routerBootHelp} Change supported global settings, e.g. /user/settings, DHCP server defaults, SNMP, IPv6 ND, Wi-Fi CAP or bridge settings. For CLI edit, put the value-name and replacement in properties. Use unset to clear listed overrides. First supply only menu to see the allowed properties without device I/O. Confirm the exact menu after operator review. For /app/settings, review trust and per-app update overrides. With auto-update off, use comma-separated HTTPS app-store-urls and registry-mirrors in source:destination form. A wildcard source applies to every registry. An empty string clears the list. For RouterBOARD buttons supply hold-time as a range (3..5 or 0s..1m). For on-event use a reviewed saved script with confirm_scripts=true or an empty string to clear it. Check existing bindings before enabling a button. Use seconds with s for fan and boot delays. Fan switch supports auto or on. On supported boards cpu-overtemp-check accepts true only, cpu-overtemp-threshold accepts 0..105 and cpu-overtemp-startup-delay accepts 30s..5m. Check fan-on-threshold against the board specifications. Review Modbus access rules first and set disable-security-rules=false when enabling it. Modbus timeout is in milliseconds. Boot, cooling and service changes can interrupt access. For built-in certificate authorities use configure_builtin_trust_store. On /snmp use trap_community_id for trap-community. Never put credentials in properties. On /user-manager/advanced use web_private_password separately or paypal_password and/or paypal_signature while payments are disabled. Verify the account first. Use secret alone for a fixed DHCP RADIUS password or a disabled local update mirror. Verify the trusted server before changing its password.`,
    inputSchema: settingsInput,
    async handler(input, ctx) {
      const {
        menu,
        properties,
        unset,
        confirm_menu,
        secret,
        web_private_password,
        paypal_password,
        paypal_signature,
        trap_community_id,
        cmr_identity_secret,
        confirm_scripts,
        confirm_routerboot,
        backup_verified,
      } = z.object(settingsInput).parse(input);
      if (backup_verified && (menu !== databaseMenu || !properties))
        return "Error: Supply backup_verified only with User Manager database properties.";
      const spec = globalSetFields[menu]!;
      const paypal = paypal_password || paypal_signature;
      const cmr = cmrSettings(menu);
      if (
        cmr_identity_secret &&
        (!cmr ||
          properties ||
          unset ||
          secret ||
          trap_community_id ||
          web_private_password ||
          paypal)
      )
        return "Error: Supply cmr_identity_secret alone on a disabled CMR role.";
      if (cmr && unset?.includes("local-id") && properties?.enabled)
        return "Error: Clear local-id separately before enabling CMR.";
      if (web_private_password || paypal) {
        if (menu !== "/user-manager/advanced" || confirm_menu !== menu)
          return "Error: Confirm /user-manager/advanced before changing User Manager credentials.";
        if (properties || unset || secret || trap_community_id || (web_private_password && paypal))
          return "Error: Change the private report password, PayPal credentials and public settings separately.";
        if (
          [web_private_password, paypal_password, paypal_signature].some((value) =>
            value?.includes("\0"),
          )
        )
          return "Error: User Manager credentials cannot contain NUL.";
        const change = new Cmd("/user-manager advanced set")
          .opt("web-private-password", web_private_password)
          .opt("paypal-password", paypal_password)
          .opt("paypal-signature", paypal_signature);
        const write = new Cmd(":do {")
          .raw(
            paypal
              ? ':if ([/user-manager advanced get paypal-allow] != false) do={ :put "payments-active" } else={'
              : undefined,
          )
          .raw(change.build())
          .raw('; :put "updated"')
          .raw(paypal ? "}" : undefined)
          .raw("}");
        try {
          const status = (await executeMikrotikCommand(write.build(), ctx)).trim();
          if (status === "payments-active")
            return "Error: PayPal credential changes require paypal-allow=no.";
          if (status === "updated")
            return "User Manager accepted the change without reading back credentials.";
        } catch {
          // RouterOS and transport errors can include the command.
        }
        return "Error: User Manager credential change unconfirmed. Verify state before retrying.";
      }
      if (
        properties === undefined &&
        !unset &&
        !secret &&
        !trap_community_id &&
        !cmr_identity_secret
      )
        return preview(menu, spec);
      if (trap_community_id && (menu !== "/snmp" || secret))
        return "Error: Use trap_community_id only on /snmp without secret.";
      const changes = properties ?? {};
      if (confirm_menu !== menu) return "Error: Confirm the exact settings menu.";
      const cmd = new Cmd(`${cli(menu)} set`);
      if (secret) {
        const field =
          menu === "/system/package/local-update/mirror"
            ? "password"
            : menu === "/ip/dhcp-server/config"
              ? "radius-password"
              : undefined;
        if (!field || properties || unset || secret.includes("\0"))
          return "Error: Supply a credential separately on a supported settings menu without NUL characters.";
        if (field === "radius-password" && /^(empty|same-as-user)$/i.test(secret))
          return "Error: Supply a fixed RADIUS password. The empty and same-as-user modes are reserved.";
        const path = cli(menu);
        const guard =
          field === "password"
            ? `:put ([${path} get enabled]=false && [:len [${path} get user]]>0 && [${path} get primary-server]!=:: && [${path} get primary-server]!=0.0.0.0)`
            : undefined;
        const unknown = "Error: Credential change unconfirmed. Verify state before retrying.";
        try {
          if (guard && (await executeMikrotikCommand(guard, ctx)).trim() !== "true")
            return "Error: Expected a disabled local update mirror with a username and primary server.";
          if ((await executeMikrotikCommand(cmd.set(field, secret).build(), ctx)).trim())
            return unknown;
          if (guard && (await executeMikrotikCommand(guard, ctx)).trim() !== "true") return unknown;
          return "Settings accepted without reading back the credential.";
        } catch {
          return unknown;
        }
      }
      if (cmr_identity_secret) {
        cmd.set("local-id", cmr_identity_secret);
        changes["local-id"] = cmrDigest(cmr_identity_secret);
      } else if (!trap_community_id || properties || unset) {
        const problem = await applyFields(ctx, menu, cmd, spec, changes, unset);
        if (problem) return problem;
        if (menu === "/ip/socks" || menu === "/snmp" || wifiControl(menu) || cmr) {
          const error =
            wirelessCertificateError(menu, changes) ??
            (await exactServiceNames(ctx, menu, changes));
          if (error) return error;
        }
      }
      if (trap_community_id && !(await exists("/snmp community", trap_community_id, ctx)))
        return "Error: Refresh /snmp/community and select an existing stable ID.";
      if (menu === databaseMenu) {
        if (!backup_verified) return `Error: ${databaseWarning}`;
        const current = await inactiveManagerPath(ctx);
        if (!current) return `Error: Cannot verify the inactive database. ${databaseWarning}`;
        return writeManagerPath(
          ctx,
          guardManagerDatabase(current, cmd.build()),
          String(changes["db-path"]),
        );
      }
      const verifySnmp = menu === "/snmp" && (await isRouterOS725OrLater(ctx));
      if (trap_community_id && !verifySnmp) {
        const path = "/snmp community";
        // RouterOS accepts a stable ID but returns a name. Compare on-device only.
        const get = new Cmd(`${path} get`)
          .set("number", trap_community_id)
          .set("value-name", "name")
          .build();
        const check = `:put ([/snmp get trap-community]=[${get}])`;
        const unknown = "Error: SNMP trap community unconfirmed. Verify settings before retrying.";
        try {
          if (
            (
              await executeMikrotikCommand(
                cmd.set("trap-community", trap_community_id).build(),
                ctx,
              )
            ).trim()
          )
            return unknown;
          return (await executeMikrotikCommand(check, ctx)).trim() === "true"
            ? "SNMP trap community verified. Read the other settings to verify effective values."
            : unknown;
        } catch {
          return unknown;
        }
      }
      if (menu === routerBootMenu) {
        const result = await writeRouterBoot(cmd, changes, confirm_routerboot, ctx);
        if (result) return result;
      }
      if (fieldChecks[menu] === buttonFields)
        return writeButton(menu, cmd, changes, confirm_scripts, ctx);
      if (menu === "/app/settings" && appSources.some((key) => changes[key] !== undefined)) {
        if (unset?.length) return "Error: Clear app overrides separately from source list changes.";
        return writeAppSources(cmd, changes, ctx);
      }
      if (menu === "/app/settings") return writeAppSettings(cmd, changes, unset ?? [], ctx);
      if (menu === "/system/health") {
        if ((await x86Health(ctx.device)) === false)
          return "Error: state-after-reboot is an x86 health setting.";
        return applyHealthBootState(cmd.build(), changes["state-after-reboot"], ctx);
      }
      if (menu === healthMenu) return writeThermalSettings(cmd, changes, ctx);
      if (
        menu === "/system/routerboard/sim" ||
        menu === "/system/routerboard/modem" ||
        menu === lteSettings
      )
        return writeLteSettings(menu, cmd, changes, ctx);
      if (trap_community_id) {
        cmd.set("trap-community", trap_community_id);
        changes["trap-community"] = trap_community_id;
      }
      if (
        menu === "/iot/wiliot" &&
        (changes.lat !== undefined || changes.long !== undefined) &&
        changes["spoof-gps"] === undefined
      ) {
        if (
          (await executeMikrotikCommand(":put [/iot wiliot get spoof-gps]", ctx)).trim() !== "true"
        )
          return "Error: Coordinates would be hidden. Supply spoof-gps=true with both lat and long.";
      }
      const actual =
        cmr && (cmr_identity_secret || unset?.includes("local-id"))
          ? disabledCmr(cli(menu), cmd.build())
          : cmd.build();
      const result =
        verifySnmp || cmr
          ? await executeMikrotikCommand(actual, ctx).catch(() => "failed")
          : await executeMikrotikCommand(actual, ctx);
      if ((menu === loraOptions || menu === wiliotOptions) && !looksLikeError(result))
        return verifyRadioSettings(ctx, menu, changes);
      if (menu === wifiRadioSettings && !looksLikeError(result)) {
        const keys = [...Object.keys(changes), ...(unset ?? [])];
        const state = await wifiRadioState(ctx, keys);
        const current = state && JSON.parse(state);
        return current && keys.every((key) => current[key] === String(changes[key] ?? ""))
          ? "Settings accepted. Radio overrides verified."
          : "Error: Radio settings unconfirmed. Check the saved overrides before retrying.";
      }
      if (menu === wirelessAlign && !looksLikeError(result))
        return (
          (await verifyLegacyWireless(ctx, changes)) ??
          "Settings accepted. Wireless alignment values verified."
        );
      if (systemSettingsMenu(menu) && !looksLikeError(result))
        return (await systemSettingsMatch(ctx, menu, changes))
          ? "Settings accepted. System settings verified."
          : "Error: System settings unconfirmed. Read them before retrying.";
      if (menu === "/system/clock/manual" && !looksLikeError(result))
        return (
          (await verifyTime(ctx, menu, changes)) ??
          "Settings accepted. Manual clock values verified. Check time-zone-name and the DST range."
        );
      if (menu === "/routing/settings" && !looksLikeError(result))
        return verifyRoutingSettings(ctx, changes);
      if (cmr && result.trim())
        return "Error: CMR settings unconfirmed. Verify state before retrying. Changing local-id requires a disabled role.";
      if (verifySnmp && result.trim())
        return "Error: SNMP settings unconfirmed. Read the settings before retrying.";
      if (
        (menu === "/ipv6/nd/settings" || menu === "/ipv6/nd/prefix/default") &&
        !looksLikeError(result)
      )
        return (await verifyNdSettings(ctx, menu, changes))
          ? "Settings accepted. IPv6 ND values verified."
          : "Error: ND settings unconfirmed. Check the stored values before retrying.";
      if (
        menu === "/iot/wiliot" &&
        !looksLikeError(result) &&
        (changes["spoof-gps"] !== undefined ||
          changes.lat !== undefined ||
          changes.long !== undefined)
      ) {
        const proof = new Cmd(":put");
        if (changes["spoof-gps"] === false)
          proof.raw('([:typeof [/iot wiliot get spoof-gps]]="nil")');
        else {
          proof.raw("(([/iot wiliot get spoof-gps]=true)");
          for (const k of ["lat", "long"])
            if (changes[k] !== undefined)
              proof.raw(`and ([/iot wiliot get ${k}]=${Math.round(Number(changes[k]) * 1000000)})`);
          proof.raw(")");
        }
        if ((await executeMikrotikCommand(proof.build(), ctx).catch(() => "")).trim() !== "true")
          return "Error: Wiliot coordinates unconfirmed. Verify the saved settings before retrying.";
        return "Settings accepted. Wiliot location settings verified.";
      }
      const verifyCrl = menu === "/certificate/settings" && (await isRouterOS725OrLater(ctx));
      if (
        verifySnmp ||
        cmr ||
        ((verifyCrl || wifiControl(menu) || menu === systemDashboard || menu === "/caps-man/aaa") &&
          !looksLikeError(result))
      ) {
        const label = cmr
          ? "CMR"
          : verifySnmp
            ? "SNMP"
            : verifyCrl
              ? "Certificate"
              : menu === systemDashboard
                ? "dashboard"
                : menu === "/caps-man/aaa"
                  ? "CAPsMAN AAA"
                  : "WiFi";
        const { values, switches } = fieldsOf(serviceResetFields[menu]!);
        if (verifyCrl) values.push("current-defaults");
        const state = await readServiceState(
          ctx,
          menu,
          cli(menu),
          new Set([...values, ...switches, ...Object.keys(resetCredentials[menu] ?? {})]),
        );
        const saved: Record<string, string> | undefined = state ? JSON.parse(state) : undefined;
        if (
          !saved ||
          unset?.some((k) => Object.hasOwn(saved, k)) ||
          Object.entries(changes).some(([k, v]) => !serviceMatches(k, saved[k], v))
        )
          return `Error: ${label} settings unconfirmed. Read the settings before retrying.`;
        return `Settings accepted. Requested ${label} settings verified.`;
      }
      if (menu === wirelessSniffer || menu === wirelessSnooper) {
        // JSON drops fractional seconds, including the default 200ms dwell time.
        const failed =
          "Error: Wireless diagnostic settings unconfirmed. Verify state before retrying.";
        if (result.trim()) return failed;
        const saved = parseKeyValues(
          await executeMikrotikCommand(new Cmd(`${cli(menu)} print`).build(), ctx).catch(() => ""),
        );
        for (const [key, value] of Object.entries(changes)) {
          const actual = saved[key];
          if (actual === undefined) return failed;
          if (key === "channel-time") {
            if (routerOSDurationNanos(actual) !== routerOSDurationNanos(String(value)))
              return failed;
          } else if (typeof value === "boolean") {
            if (actual !== yesno(value)) return failed;
          } else if (key === "file-name" || key === "streaming-server") {
            if (actual !== value) return failed;
          } else if (actual !== String(Number(value))) return failed;
        }
        return "Settings accepted. Wireless diagnostic settings verified.";
      }
      if (menu === "/tool/graphing" && !looksLikeError(result)) {
        const settings = parseKeyValues(
          await executeMikrotikCommand("/tool graphing print", ctx).catch(() => ""),
        );
        if (
          !Object.entries(changes).every(
            ([key, value]) => settings[key] === graphSetting(key, value),
          )
        )
          return "Error: Graphing settings unconfirmed. Read the settings before retrying.";
        return "Settings accepted. Graphing settings verified.";
      }
      if (menu === ipsecSettings && !looksLikeError(result)) {
        const settings = parseKeyValues(
          await executeMikrotikCommand("/ip ipsec settings print", ctx).catch(() => ""),
        );
        if (!Object.entries(changes).every(([key, v]) => ipsecMatches(settings, key, v)))
          return "Error: IPsec settings unconfirmed. Read the settings before retrying.";
        return "Settings accepted. Requested IPsec settings verified.";
      }
      return looksLikeError(result)
        ? "Error: RouterOS rejected the settings."
        : "Settings accepted. Read the menu again to verify effective values.";
    },
  }),
  defineTool({
    name: "edit_routeros_item",

    title: "Edit one existing RouterOS configuration row",
    annotations: DANGEROUS,
    description: `Edit only selected properties of one row in a supported menu. For a disabled PON interface, submit only operator-assigned equipment settings in properties and separate pon_* credentials via a trusted connection. Verify registration independently. For DHCP lease-script, DHCPv6 binding-script or DHCPv6 client script, use a reviewed saved script name with confirm_scripts=true or an empty string to clear it. On disabled Netinstall rules use reviewed .rsc files or comma-separated .dpk/.npk paths with confirm_files=true. Set keep-old-configuration=false with scripts. Clearing policy on /system/script removes all script grants. Use an empty string to clear a file field or return version to the update channel. Use unset=["ip-range"] for link-local addressing. To disable a rule, send disabled=true alone. Use app_definition alone to replace the services of a disabled custom /app created by prepare_routeros_app. Include additional_services, depends_on, the image, ordered non-secret environment, ports, volumes, required_devices, configs and service options in current and replacement. Use configs=[] to remove files. An empty array clears variables. Omitting service resources from replacement clears them. Edit extra_mounts separately with identical YAML and explicit current and replacement arrays. Use [] to detach all router directories before changing YAML. Use cmr_actions alone for script or HTTPS webhook changes on a disabled CMR alert. For CLI edit, use id for number and put the value-name and replacement in properties. For comment, use properties.comment (empty string clears it). For unset, list value-name entries in unset. Submit these separately on menus with dedicated setters. Clearing firewall matchers can broaden a rule. Supply only menu for supported fields. Check the router and stable .id, then confirm the exact pair. Can disrupt forwarding, services and management access. Use only the separate credential inputs listed by the preview. Rotate LoRa keys on TLS-enabled LNS or CUPS servers and SCEP challenges on disabled registration authorities. Use secret on disabled SMB or SOCKS users, RIP keys, Wi-Fi multi-passphrases, User Manager routers, static RoMON ports or RIP templates without a key chain. RIP template passwords travel unencrypted. Use secret alone for a disconnected TLS MQTT broker with auto-connect=no and a username, a non-default APN with PAP or CHAP and a username, or a non-default HotSpot profile with MAC login and mac-as-username. Supply secret alone for an NTP key, L2TP secret or local package source. These changes apply immediately. For disabled L2TP, SSTP or legacy PPTP clients with usernames, omit properties and supply ppp_password or (L2TP only) ipsec_secret. Keep L2TP IPsec on and FastPath off. Require both SSTP certificate checks. For disabled private read-only SNMPv3 rows supply authentication_password, encryption_password and both protocols in properties. You may include name, security=private and write-access=false. Use socks5_password separately on a disabled SOCKSify service with a username. Change RIP chain, key-id (0 to 254) or Wi-Fi passphrase group on disabled rows only. Enable separately. For non-default legacy wireless security profiles in dynamic-keys mode or shared CAPsMAN security or configuration profiles already set to WPA2-PSK, send wifi_passphrase alone. All users of that profile may disconnect. For Wi-Fi interface rotation supply disabled=true and authentication types. On access lists also match the current single client MAC and action=accept (authentication=true on legacy wireless). For PPP dialing or credentials, L2TP Ethernet secrets and OSPF keys, select a disabled interface and supply disabled=true. For disabled remote serial rows supply port with channel, or protocol, ip-port, local-address and remote-addresses together. Use one peer (host@port for tcp-client). Clear log-file with an empty string or supply a new .log or .txt destination with confirm_serial_logging=true. Edit sync destinations only on disabled rows. Use comma-separated peer IPs and supply sync_password when changing peers or user. An upload sends local data if enabled later. Never include a credential in properties or the reason. ${rowScriptHelp}`,
    inputSchema: rowInput,
    async handler(input, ctx) {
      const args = z.object(rowInput).parse(input);
      const {
        menu,
        id,
        properties,
        unset,
        confirm_target,
        scep_challenge_password,
        lora_auth_key,
        sync_password,
        wifi_passphrase,
        wifi_eap_password,
      } = args;
      const staged = stagedCredentials.get(menu);
      const secret = args[staged?.input ?? "secret"];
      const management = args.management_protection_key;
      const station = args.mschapv2_password;
      const wifi = !staged && !!(wifi_passphrase || wifi_eap_password || management);
      const supplied = (
        Object.keys(editCredentialInputs) as (keyof typeof editCredentialInputs)[]
      ).filter((key) => args[key] !== undefined);
      const rotating = supplied.length > 0;
      const allowed = Object.values(editableCredentials[menu] ?? {});
      if ((rotating && unset) || supplied.some((key) => !allowed.includes(key)))
        return "Error: Supply credentials for the selected menu separately from unset.";
      if (menu === "/certificate" && properties && Object.hasOwn(properties, "pem"))
        return certificatePemHelp;
      const spec = rowEditFields[menu]!;
      if (args.confirm_files && menu !== "/tool/netinstall")
        return "Error: confirm_files is for Netinstall rules only.";
      if (args.confirm_serial_logging && (menu !== serialRule || !properties?.["log-file"]))
        return "Error: Supply confirm_serial_logging only with a serial log-file.";
      if (
        !rotating &&
        properties === undefined &&
        !unset &&
        !args.cmr_actions &&
        !args.app_definition
      )
        return preview(menu, spec);
      const changes = properties ?? {};
      if (!id) return "Error: Confirm the exact menu and row ID.";
      if (unset) {
        const target = credentialClearTarget(menu, id, unset);
        if (target !== undefined) {
          if (
            !target ||
            target !== confirm_target ||
            properties ||
            args.app_definition ||
            args.cmr_actions
          )
            return `Error: ${credentialClearHint}`;
          return unsetRowCredentials(menu, id, unset, ctx);
        }
      }
      const legacyAccess = menu === "/interface/wireless/access-list";
      const address = changes["mac-address"];
      const mask = changes["mac-address-mask"];
      const groupAccess = legacyAccess
        ? address === legacyAnyMac
        : menu === "/interface/wifi/access-list" &&
          (unset?.includes("mac-address") ||
            (mask !== undefined && String(mask).toUpperCase() !== "FF:FF:FF:FF:FF:FF"));
      if (groupAccess) {
        const problem = wifiGroupError(address, mask, args.confirm_group);
        if (problem) return problem;
        if (changes.disabled === false || rotating) return `Error: ${accessGroupHint}`;
      } else if (args.confirm_group) return "Error: Use confirm_group only for a group MAC change.";
      const clearMac = menu === netinstallRule && unset?.includes("mac-address");
      const currentMac = clearMac ? confirm_target?.split(" ")[2] : undefined;
      if (clearMac) {
        if (
          !currentMac ||
          !adapterMac.safeParse(currentMac).success ||
          confirm_target !== `${menu} ${id} ${currentMac}`
        )
          return `Error: ${netinstallClearHint}`;
      } else if (confirm_target !== `${menu} ${id}`)
        return "Error: Confirm the exact menu and row ID.";
      if (args.mtik_key !== undefined) {
        const { address, "address-type": type } = changes;
        if (
          args.app_definition ||
          args.cmr_actions ||
          Object.keys(changes).length !== 2 ||
          typeof address !== "string" ||
          !z.mac().safeParse(address).success ||
          (type !== "public" && type !== "random")
        )
          return `Error: ${tagKeyHelp}`;
        // A non-persistent tag can age out between listing and editing.
        const path = cli(peripherals);
        const match = new Cmd(`${path} find where`)
          .set(".id", id)
          .raw("and")
          .set("address", address.toUpperCase())
          .raw("and")
          .set("address-type", type)
          .build();
        const set = new Cmd(`${path} set`).set("numbers", id).set("mtik-key", args.mtik_key);
        const write = new Cmd(`:if ([:len [${match}]] = 1) do={`)
          .raw(set.build())
          .raw(";")
          .raw(`:put ([:len [${match} and mtik-key~"."]] = 1)`)
          .raw('} else={ :put "missing" }');
        const result = (await executeMikrotikCommand(write.build(), ctx).catch(() => "")).trim();
        if (result === "missing")
          return "Error: Tag missing or address changed. Refresh the peripheral list.";
        return result === "true"
          ? "Edit accepted. Tag key presence verified without returning the key."
          : "Error: Tag key unconfirmed. Verify the peripheral before retrying.";
      }
      if (args.app_definition) {
        if (menu !== "/app" || properties || unset || rotating || args.cmr_actions)
          return "Error: Edit app_definition separately on one disabled /app.";
        return writeAppDefinition(ctx, id, args.app_definition);
      }
      if (args.cmr_actions) {
        if (menu !== "/cmr/alert" || properties || unset || rotating)
          return "Error: Edit cmr_actions separately on one disabled /cmr/alert.";
        return writeCmrActions(ctx, args.cmr_actions, { id });
      }
      if (menu === "/cmr/alert" && unset?.some((key) => Object.hasOwn(cmrActionFields, key))) {
        if (properties || rotating) return `Error: ${cmrUnsetHint}`;
        return writeCmrActions(ctx, {}, { id, unset });
      }
      if (menu === "/interface/ethernet" && Object.hasOwn(changes, "passthrough-interface")) {
        const peer = passthroughPeer.safeParse(changes["passthrough-interface"]);
        if (!peer.success || rotating || unset || Object.keys(changes).length !== 1)
          return `Error: ${passthroughPeer.description}`;
        return setEthernetPassthrough(ctx, id, peer.data);
      }
      if (isPonChange(menu, changes, rotating)) {
        if (unset) return "Error: Submit PON settings separately from unset.";
        return writePon(ctx, menu, id, changes, args);
      }
      if (unset && Object.hasOwn(dedicatedUnset, menu)) {
        if (Object.keys(changes).length)
          return "Error: Submit unset separately from properties on this menu.";
        return unsetRow(menu, id, unset, ctx);
      }
      if (!Object.hasOwn(rowSetFields, menu)) {
        if (
          !supportsRowEdit(menu, "comment") ||
          unset ||
          Object.keys(changes).length !== 1 ||
          typeof changes.comment !== "string"
        )
          return "Error: Select only an operation from the menu preview.";
        if (menu === "/system/script/environment") {
          const version = await routerOSVersion(ctx.device);
          if (
            version?.raw === "7.26rc4" ||
            (version?.major === 7 && version.minor === 25 && version.patch === 3)
          )
            return `Error: RouterOS ${version.raw ?? "7.25.3"} ignores script environment comments.`;
        }
        if (menu === "/ipv6/nd" || menu === "/ipv6/nd/prefix") {
          const issue = await checkNdProperties(ctx, menu, changes);
          if (issue) return issue;
        }
        return commentRow(cli(menu), id, changes.comment, ctx);
      }
      if (
        menu === "/system/ntp/key" &&
        changes.comment !== undefined &&
        (await isRouterOS7253(ctx))
      )
        return "Error: RouterOS 7.25.3 ignores NTP key comments. Omit comment.";
      if (menu === "/system/ntp/client/servers") {
        const error = await ntpSourceError(changes, false, ctx, id);
        if (error) return error;
      }
      const path = isTeMenu(menu) ? teCli(menu, await isRouterOS6(ctx)) : cli(menu);
      const cmd = new Cmd(`${path} set`);
      if (currentMac || groupAccess) cmd.raw("numbers=$hits");
      else cmd.set("numbers", id);
      let macGuard: Cmd | undefined;
      const netinstallChange =
        menu === "/tool/netinstall" &&
        (!!unset?.length || Object.keys(changes).some((key) => key !== "comment"));
      const disableRule =
        netinstallChange &&
        !unset?.length &&
        changes.disabled === true &&
        Object.keys(changes).length === 1;
      if (netinstallChange) {
        if (changes.disabled === false)
          return "Error: Enable Netinstall separately after reviewing the rule.";
        const problem = prepareNetinstallChanges(changes);
        if (problem) return problem;
      }
      if (wifi) {
        const problem = applyWifiCredentials(
          cmd,
          menu,
          changes,
          wifi_passphrase,
          wifi_eap_password,
          true,
          management,
        );
        if (problem) return problem;
      }
      const serialChange =
        menu === "/port/remote-access" &&
        Object.keys(changes).some((k) => k !== "comment" && k !== "disabled");
      if (serialChange) {
        const log = await serialLogError(ctx, changes["log-file"], args.confirm_serial_logging, id);
        if (log) return log;
        const error = prepareSerialChanges(changes);
        if (error) return error;
      }
      const syncChange =
        menu === "/file/sync" &&
        (!!sync_password || Object.keys(changes).some((k) => k !== "comment" && k !== "disabled"));
      if (syncChange) {
        const error = prepareSyncChanges(changes, sync_password);
        if (error) return error;
        if (sync_password) cmd.set("password", sync_password);
      }
      let profile = staged?.profile;
      if (menu === "/interface/wireless/security-profiles" && (station || management)) {
        profile = station
          ? {
              check:
                'and !default and mode=dynamic-keys and authentication-types=wpa2-eap and (eap-methods~"peap" or eap-methods~"eap-ttls-mschapv2") and mschapv2-username!=""',
              requirement:
                "a non-default dynamic-keys WPA2-EAP profile with an MSCHAPv2 username and PEAP or EAP-TTLS-MSCHAPv2",
            }
          : {
              check:
                "and !default and mode=dynamic-keys and (management-protection=allowed or management-protection=required)",
              requirement:
                "a non-default dynamic-keys profile with management protection allowed or required",
            };
        if (supplied.length !== 1 || Object.keys(changes).length)
          return "Error: Rotate one legacy profile credential at a time without properties.";
        cmd.opt("management-protection-key", management).opt("mschapv2-password", station);
      }
      if (staged && secret) {
        if (staged.profile && Object.keys(changes).length)
          return "Error: Rotate this password separately from other properties.";
        if (
          staged.profile &&
          (secret.includes("\0") || (menu === "/ip/hotspot/profile" && secret.length > 255))
        )
          return "Error: Omit NUL characters and limit HotSpot passwords to 255 characters.";
        if (changes.disabled === false)
          return "Error: Keep the record disabled during credential rotation.";
        if (
          menu === "/routing/rip/interface-template" &&
          (changes["key-chain"] !== undefined || !ripTemplatePassword.safeParse(secret).success)
        )
          return "Error: Plain-text RIP passwords require a template without a key chain and at most 16 bytes.";
        if (menu === "/tool/romon/port" && secret.split(",").some((part) => !part.trim()))
          return "Error: Supply nonempty RoMON secrets.";
        const problem = staged.kind && credentialSizeError(staged.kind, secret);
        if (problem) return problem;
        cmd.set(staged.field, secret);
      }
      const vpn =
        rotating &&
        (menu === "/interface/l2tp-client" ||
          menu === "/interface/sstp-client" ||
          menu === "/interface/pptp-client");
      if (vpn) {
        if (
          Object.keys(changes).length ||
          args.ppp_password?.includes("\0") ||
          args.ipsec_secret?.includes("\0")
        )
          return "Error: Rotate VPN credentials separately without NUL characters.";
        cmd.opt("password", args.ppp_password).opt("ipsec-secret", args.ipsec_secret);
      }
      if (args.socks5_password) {
        if (Object.keys(changes).length)
          return "Error: Rotate the SOCKSify password separately from other properties.";
        cmd.set("socks5-password", args.socks5_password);
      }
      if (scep_challenge_password) {
        if (changes.disabled === false)
          return "Error: Keep the registration authority disabled when replacing a challenge.";
        cmd.set("challenge-password", scep_challenge_password);
      }
      if (lora_auth_key) {
        if (changes.ssl === false || changes.protocol === "UDP")
          return "Error: LoRa keys require TLS with LNS or CUPS.";
        cmd.set("key", lora_auth_key);
      }
      const verifyScripts = await prepareRowScripts(ctx, menu, changes, args.confirm_scripts, id);
      if (typeof verifyScripts === "string") return verifyScripts;
      const problem =
        rotating && !Object.keys(changes).length
          ? undefined
          : await applyFields(ctx, menu, cmd, spec, changes, unset, id);
      if (problem) return problem;
      if (menu === loraChannels || menu === loraRadios) {
        const lora = await prepareLoraWrite(ctx, menu, id, cmd, changes);
        if (typeof lora === "string") return lora;
        return lora.verify(await executeMikrotikCommand(lora.command, ctx));
      }
      if (menu === serialConsole) {
        const issue = await consolePairError(ctx, changes, id);
        if (issue) return issue;
      }
      const verifyOverrides = await prepareWifiOverrides(ctx, path, "set", changes, unset);
      if (typeof verifyOverrides === "string") return verifyOverrides;
      const destinationInterface =
        dhcpPath(menu) ||
        menu === "/ipv6/dhcp-relay" ||
        menu === "/ip/dhcp-relay" ||
        menu === "/ip/address" ||
        menu === "/ipv6/address" ||
        menu === "/ipv6/neighbor" ||
        menu === "/ipv6/nd/prefix" ||
        menu === "/ipv6/nd/proxy"
          ? changes.interface
          : undefined;
      if (menu === "/user-manager/profile-limitation") {
        for (const key of ["profile", "limitation"] as const) {
          const value = changes[key];
          if (value === undefined) continue;
          if (typeof value !== "string" || !value.trim())
            return `Error: Supply the full ${key} name.`;
          const check = new Cmd(`/user-manager ${key} print count-only where`).set("name", value);
          if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
            return `Error: Expected an exact ${key} name. Refresh User Manager.`;
        }
      }
      if (destinationInterface !== undefined) {
        if (typeof destinationInterface !== "string")
          return "Error: Supply the complete interface name.";
        if (menu !== "/ipv6/neighbor" && !menu.startsWith("/ipv6/nd/")) {
          const issue = await interfaceNameError(ctx, destinationInterface);
          if (issue) return issue;
        }
      }
      if (verifiedIpRows.has(menu)) {
        const error = await ipRowError(ctx, menu, "set", changes, id);
        if (error) return error;
      }
      if (
        menu === keymat &&
        (args.hkdf_secret || Object.keys(changes).some((k) => k !== "disabled" && k !== "name"))
      )
        return writeKeymat(ctx, cmd, changes, args.hkdf_secret, id);
      if (menu === macsec || menu === macsecProfile)
        return writeMacsec(ctx, menu, cmd, changes, id);
      if (menu === isisTemplate) return editIsisTemplate(ctx, id, cmd, changes, unset);
      if (menu === "/user-manager/payment") {
        const message = changes["user-message"];
        if (typeof message !== "string") return "Error: Supply user-message as text.";
        const find = new Cmd("/user-manager payment find where").set(".id", id);
        const get = new Cmd("/user-manager payment get")
          .set("number", id)
          .set("value-name", "user-message");
        const query = new Cmd(
          `:if ([:len [${find.build()}]] = 1) do={ ${cmd.build()}; :put ([:tostr [${get.build()}]] = ${quoted(message)}) }`,
        ).build();
        const result = await executeMikrotikCommand(query, ctx).catch(() => "");
        return result.trim() === "true"
          ? "Payment message verified."
          : "Error: Payment message unconfirmed. Verify the record before retrying.";
      }
      const bgpFile =
        menu === "/routing/bgp/template" && typeof changes["save-to"] === "string"
          ? changes["save-to"]
          : undefined;
      if (bgpFile) {
        const issue = await bgpFileError(ctx, bgpFile);
        if (issue) return issue;
      }
      if (netinstallChange) {
        const problem = await netinstallInputError(ctx, args.confirm_files, changes);
        if (problem) return problem;
      }
      const snmpFields = [
        "name",
        "security",
        "write-access",
        "authentication-protocol",
        "encryption-protocol",
      ];
      const snmp =
        menu === "/snmp/community" &&
        (rotating || snmpFields.some((k) => Object.hasOwn(changes, k)));
      if (snmp) {
        const { authentication_password: auth, encryption_password: privacy } = args;
        if (
          !auth ||
          !privacy ||
          !changes["authentication-protocol"] ||
          !changes["encryption-protocol"] ||
          (changes.name !== undefined && !serviceLabel.safeParse(changes.name).success) ||
          (changes["write-access"] !== undefined && changes["write-access"] !== false) ||
          Object.keys(changes).some((k) => !snmpFields.includes(k))
        )
          return "Error: Supply both SNMPv3 passwords and protocols. Only name, security=private and write-access=false may accompany them.";
        const error = await snmpCredentialError(ctx, auth, privacy, changes["encryption-protocol"]);
        if (error) return error;
        cmd.set("authentication-password", auth).set("encryption-password", privacy);
      }
      if (syncChange || serialChange) return writeDisabledService(menu, id, cmd, changes, ctx);
      const dialChange = menu === "/interface/ppp-client" && changes["dial-command"] !== undefined;
      if (rotating || dialChange) {
        const linkError = await applyLinkCredentials(ctx, cmd, changes, args);
        if (linkError) return linkError;
      }
      if (menu === logActionMenu) {
        const error = await logActionError(ctx, changes, "set", args.confirm_scripts, id);
        if (error) return error;
      }
      if (menu === "/ip/firewall/address-list" || menu === "/ipv6/firewall/address-list") {
        const error = await listEntryError(ctx, path, changes, id);
        if (error) return error;
      }
      const appNetworkChange =
        menu === "/app" &&
        Object.keys(changes).some((key) => key === "network" || key.startsWith("network-"));
      const ripChange =
        staged?.kind === "rip" && (changes.chain !== undefined || changes["key-id"] !== undefined);
      const groupChange = staged?.kind === "wifi" && changes.group !== undefined;
      if ((ripChange || groupChange) && changes.disabled === false)
        return "Error: Keep the record disabled during this change.";
      const rotationCheck =
        rotating || dialChange || ripChange || groupChange
          ? new Cmd(`${path} print count-only where`)
              .set(".id", id)
              .raw(
                lora_auth_key
                  ? "and ssl=yes and (protocol=LNS or protocol=CUPS)"
                  : (profile?.check ?? "and disabled=yes"),
              )
          : undefined;
      if (rotationCheck) {
        if (staged?.guard) rotationCheck.raw(staged.guard);
        if (snmp)
          rotationCheck.raw(
            "and !default and security=private and read-access=yes and write-access=no",
          );
        if (vpn) {
          rotationCheck.raw('and user~"."');
          if (menu === "/interface/l2tp-client")
            rotationCheck.raw("and use-ipsec=yes and allow-fast-path=no");
          if (menu === "/interface/sstp-client")
            rotationCheck.raw(
              "and verify-server-certificate=yes and verify-server-address-from-certificate=yes",
            );
        }
        if (args.socks5_password) rotationCheck.raw('and !dynamic and socks5-user!=""');
        if (
          wifi &&
          (menu === "/caps-man/interface" || menu === "/caps-man/actual-interface-configuration")
        )
          rotationCheck.raw("and !dynamic");
        if (wifi && menu.endsWith("/access-list")) {
          const legacy = menu === "/interface/wireless/access-list";
          rotationCheck
            .raw(legacy ? "and authentication=yes and" : "and action=accept and")
            .set("mac-address", String(changes["mac-address"]));
          if (!legacy)
            rotationCheck.raw("and (!mac-address-mask or mac-address-mask=FF:FF:FF:FF:FF:FF)");
          if (menu === "/interface/wifi/access-list")
            rotationCheck.raw("and !multi-passphrase-group");
        }
        if ((await executeMikrotikCommand(rotationCheck.build(), ctx)).trim() !== "1")
          return snmp
            ? "Error: Expected a disabled non-default private read-only SNMPv3 row."
            : vpn
              ? "Error: Expected a disabled client with a username. Check IPsec and FastPath for L2TP or both certificate checks for SSTP."
              : wifi
                ? "Error: Expected a disabled Wi-Fi record. For access rules match one existing client without a passphrase group."
                : args.socks5_password
                  ? "Error: Expected a disabled static SOCKSify service with a username."
                  : profile
                    ? `Error: Expected ${profile.requirement}.`
                    : staged
                      ? "Error: Expected a disabled, non-default credential record. Check the menu-specific requirements."
                      : !lora_auth_key && !scep_challenge_password
                        ? "Error: Expected a disabled interface."
                        : "Error: Expected a disabled SCEP registration authority or a TLS-enabled LoRa LNS or CUPS server.";
        if (ripChange) {
          // RouterOS allows duplicate pairs. Use the existing half for a partial edit.
          const duplicate = new Cmd(`${path} print count-only where`).raw(`.id!=${quoted(id)}`);
          for (const key of ["chain", "key-id"]) {
            duplicate.raw("and");
            const value = changes[key];
            if (value !== undefined) duplicate.set(key, value);
            else {
              const current = new Cmd(`${path} get`).set("number", id).set("value-name", key);
              duplicate.raw(`${key}=[${current.build()}]`);
            }
          }
          if ((await executeMikrotikCommand(duplicate.build(), ctx)).trim() !== "0")
            return "Error: Duplicate or inaccessible RIP chain and key ID.";
        }
      } else if (groupAccess) {
        // Check the original disabled rule and its client keys in the same script as the edit.
        macGuard = new Cmd(`${path} find where`)
          .set(".id", id)
          .raw("and disabled=yes")
          .raw(
            legacyAccess
              ? 'and private-pre-shared-key="" and private-key="" and management-protection-key=""'
              : "and !passphrase",
          );
      } else if (appNetworkChange || (netinstallChange && !disableRule)) {
        const disabled = new Cmd(`${path} ${currentMac ? "find" : "print count-only"} where`)
          .set(".id", id)
          .raw("and disabled=yes");
        if (currentMac) macGuard = disabled.raw("and").set("mac-address", currentMac);
        if (
          netinstallChange &&
          changes["script-file"] &&
          changes["apply-default-configuration"] === undefined
        )
          disabled.raw("and apply-default-configuration=no");
        if (
          changes.disabled === false ||
          (!macGuard && (await executeMikrotikCommand(disabled.build(), ctx)).trim() !== "1")
        )
          return netinstallChange
            ? "Error: Edit only a disabled Netinstall rule. Turn off apply-default-configuration for script-file."
            : "Error: Change app network settings only on a disabled app. Activate separately.";
        if (netinstallChange && typeof changes["mac-address"] === "string") {
          const duplicate = new Cmd("/tool netinstall print count-only where")
            .set("mac-address", changes["mac-address"])
            .raw(`and .id!=${quoted(id)}`);
          if ((await executeMikrotikCommand(duplicate.build(), ctx)).trim() !== "0")
            return "Error: Duplicate or inaccessible Netinstall target.";
        }
      } else if (menu === "/cmr/device" && typeof changes.ids === "string") {
        // RouterOS advertises ids on set but rejects replacing an assigned pair.
        const match = new Cmd(`${path} print count-only where`)
          .set(".id", id)
          .raw("and (!ids or")
          .set("ids", changes.ids)
          .raw(")");
        if ((await executeMikrotikCommand(match.build(), ctx)).trim() !== "1")
          return "Error: Check the CMR row. Omit ids on an assigned device or repeat its exact identity pair.";
      } else if (
        menu === "/certificate/scep-server/ra" &&
        typeof changes["on-smart-card"] === "boolean" &&
        (await routerOSVersion(ctx.device))?.raw === "7.26rc4"
      ) {
        const match = new Cmd(`${path} print count-only where`)
          .set(".id", id)
          .raw("and")
          .bool("on-smart-card", changes["on-smart-card"]);
        if ((await executeMikrotikCommand(match.build(), ctx)).trim() !== "1")
          return "Error: Check the registration authority. RouterOS 7.26rc4 requires the original on-smart-card value.";
      } else if (
        !(await exists(
          path,
          id,
          ctx,
          mappingMenus.has(menu) ||
            menu === mfcMenu ||
            menu === "/interface/bridge/port" ||
            menu === "/interface/mesh/port" ||
            menu === kidDevice ||
            menu === garden ||
            menu === media ||
            menu === reverseProxy ||
            menu === smbShare
            ? "and !dynamic"
            : menu === irqMenu
              ? "and !read-only"
              : undefined,
        ))
      )
        return "Error: Expected a single accessible row.";
      if (
        menu === "/ip/hotspot/profile" &&
        changes["rate-limit"] &&
        changes["install-hotspot-queue"] !== true
      ) {
        const check = new Cmd("/ip hotspot profile print count-only where")
          .set(".id", id)
          .raw("and install-hotspot-queue=yes");
        if (
          changes["install-hotspot-queue"] === false ||
          (await executeMikrotikCommand(check.build(), ctx)).trim() !== "1"
        )
          return "Error: Set install-hotspot-queue=true to apply a server rate limit.";
      }
      const missingCircuit = (result: unknown) =>
        menu === "/interface/l2tp-ether" &&
        /circuit ID cannot be an empty value/i.test(String(result));
      const circuitError = "Error: Supply circuit-id for this L2TPv3 interface.";
      const macFailure = groupAccess
        ? `Error: Client scope change unconfirmed. ${accessGroupHint}`
        : "Error: Netinstall target change unconfirmed. Verify the disabled rule and its MAC.";
      let raw: string;
      try {
        raw = await executeMikrotikCommand(
          macGuard
            ? new Cmd(
                `:local hits [${macGuard.build()}]; :if ([:len $hits]=1) do={ ${cmd.build()}; :put "edited" }`,
              ).build()
            : menu === "/zerotier/peer/hint" && changes.addresses === undefined
              ? peerHintWrite(cmd, id)
              : cmd.build(),
          ctx,
        );
      } catch (error) {
        if (macGuard) return macFailure;
        if (missingCircuit(error)) return circuitError;
        if (rotating) return "Error: Credential change unconfirmed. Verify state before retrying.";
        if (menu === socksify)
          return "Error: SOCKSify edit unconfirmed. Check the row before retrying.";
        if (changes["will-message"] === undefined) throw error;
        return "Error: MQTT broker edit unconfirmed. Check the row before retrying.";
      }
      if (macGuard && raw.trim() !== "edited") return macFailure;
      if (groupAccess) {
        const check = new Cmd(`${path} print count-only where`)
          .set(".id", id)
          .raw("and disabled=yes");
        if (address === undefined) check.raw("and !mac-address");
        else check.raw("and").set("mac-address", String(address));
        if (mask !== undefined) check.raw("and").set("mac-address-mask", String(mask));
        if (unset?.includes("mac-address-mask")) check.raw("and !mac-address-mask");
        if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
          return macFailure;
        return "Edit accepted. Disabled client rule MAC scope verified.";
      }
      if (missingCircuit(raw)) return circuitError;
      if (looksLikeError(raw)) return "Error: RouterOS rejected the edit.";
      if (menu === irqMenu || menu === serialConsole)
        return (
          (await verifyDeviceRow(ctx, menu, id, changes)) ?? "Edit accepted. Row settings verified."
        );
      const overrideError = await verifyOverrides?.(id);
      if (overrideError) return overrideError;
      if (menu === "/routing/bgp/template" && (bgpFile || unset?.includes("save-to")))
        return (
          (await checkBgpOutput(ctx, "/routing bgp template", id, bgpFile)) ??
          "Edit accepted. BGP save-to verified."
        );
      if (destinationInterface !== undefined && !ndResets[menu]) {
        const check = new Cmd(`${path} print count-only where`)
          .set(".id", id)
          .raw("and")
          .raw(interfaceCondition(destinationInterface));
        if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
          return "Error: Interface update unconfirmed. Verify state before retrying.";
      }
      if (verifyScripts)
        return (await verifyScripts(id)) ?? "Edit accepted. Event scripts verified.";
      if (rotationCheck) {
        if (management) rotationCheck.raw('and management-protection-key!=""');
        if (station) rotationCheck.raw('and mschapv2-password!=""');
        matchSettings(rotationCheck, changes);
        return (await executeMikrotikCommand(rotationCheck.build(), ctx).catch(() => "")).trim() ===
          "1"
          ? "Edit accepted. Row settings verified without reading the credential."
          : "Error: Credential change unconfirmed. Verify state before retrying.";
      }
      if (menu === socksify)
        return (
          (await verifySocksify(ctx, id, changes)) ??
          "Edit accepted. Saved SOCKSify settings verified. Changes to a running service apply after you disable and re-enable it."
        );
      if (Object.hasOwn(dudeResetFields, menu))
        return (
          (await verifyRowSettings(ctx, path, id, changes)) ??
          `Edit accepted. The Dude object settings verified.${dudeServiceNote(menu)}`
        );
      if (menu === ntpSource)
        return (
          (await verifyTime(ctx, menu, changes, id)) ??
          "Edit accepted. NTP source settings verified."
        );
      if (menu === "/ip/dns/forwarders")
        return (
          (await verifyDns(ctx, menu, changes, id)) ??
          "Edit accepted. DNS forwarder changes verified."
        );
      if (isMplsRule(menu))
        return (
          (await verifyMpls(ctx, menu, id, changes, unset)) ??
          "Edit accepted. MPLS rule settings verified."
        );
      if (isTeMenu(menu))
        return (
          (await verifyTe(ctx, menu, id, changes, unset)) ??
          "Edit accepted. MPLS TE settings verified."
        );
      if (menu === "/interface/mesh" || menu === "/interface/mesh/port")
        return (
          (await verifyMesh(ctx, menu, id, changes)) ?? "Edit accepted. Mesh settings verified."
        );
      if (menu === "/interface/bridge/port")
        return (
          (await verifyBridgeSettings(ctx, menu, id, changes, unset)) ??
          "Edit accepted. Bridge port settings verified."
        );
      if (Object.hasOwn(ospfResetWarnings, menu))
        return (
          (await verifyOspfRow(ctx, path, id, changes, unset)) ??
          "Edit accepted. OSPF settings verified."
        );
      if (menu === "/routing/rip/static-neighbor")
        return (
          (await verifyRipRow(ctx, path, id, changes)) ??
          "Edit accepted. RIP static neighbor verified."
        );
      if (Object.hasOwn(bgpWarnings, menu) || menu === "/interface/vpls") {
        const note =
          menu === "/routing/bgp/vpls" &&
          (changes["local-pref"] !== undefined || unset?.includes("local-pref"))
            ? vplsPreferenceNote
            : "";
        return (
          (await verifyBgpRow(ctx, path, id, changes, unset)) ??
          `Edit accepted. Routing row verified.${note}`
        );
      }
      if (verifiedIpRows.has(menu))
        return (
          (await verifyRowSettings(ctx, path, id, changes, unset)) ??
          (filterLists.includes(menu)
            ? "Edit accepted. Routing filter list entry verified."
            : listResets[menu]
              ? "Edit accepted. Interface list settings verified."
              : "Edit accepted. Requested IP settings verified.")
        );
      if (menu === ipsecMode || menu === ipsecGroup)
        return (
          (await verifyIpsecRow(ctx, path, id, changes, unset)) ??
          "Edit accepted. Requested IPsec fields verified."
        );
      if (menu === openflow || menu === openflowPort)
        return (
          (await verifyRowSettings(ctx, path, id, changes, unset)) ??
          "Edit accepted. Requested OpenFlow settings verified."
        );
      if (iotRow(menu))
        return (
          (await verifyIotRow(ctx, menu, id, changes)) ??
          "Edit accepted. Requested settings verified."
        );
      if (legacyWirelessRow(menu))
        return (
          (await verifyLegacyWireless(ctx, changes, menu, id)) ??
          "Edit accepted. Wireless settings verified."
        );
      if (appNetworkChange || netinstallChange) {
        const check = new Cmd(`${path} print count-only where`)
          .set(".id", id)
          .raw(changes.disabled === undefined ? "and disabled=yes" : undefined);
        matchSettings(check, changes);
        if (netinstallChange && unset?.includes("ip-range")) check.raw("and !ip-range");
        if (currentMac) check.raw("and !mac-address");
        const label = netinstallChange ? "Netinstall rule" : "app network settings";
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return `Error: ${label} unconfirmed. Verify the row before enabling.`;
        if (currentMac)
          return "Edit accepted. Disabled Netinstall rule verified without a MAC restriction. Review all devices on the interface before enabling.";
        return `Edit accepted. Disabled ${label} verified.`;
      }
      if (menu === "/zerotier/peer/hint") {
        const check = new Cmd("/zerotier peer hint print count-only where").set(".id", id);
        matchSettings(check, changes);
        return (await executeMikrotikCommand(check.build(), ctx)).trim() === "1"
          ? "Edit accepted. ZeroTier peer hint verified."
          : "Error: Peer hint settings unconfirmed. Verify state before retrying.";
      }
      if (menu === logActionMenu)
        return (
          (await logActionMismatch(ctx, { id }, changes)) ??
          `Edit accepted. Requested logging action settings verified.${
            changes.target === "email" || changes["email-start-tls"] !== undefined
              ? logEmailNote
              : ""
          }`
        );
      if (!(await exists(path, id, ctx)))
        return "Error: Row unavailable after edit. Refresh before retrying.";
      if (fieldChecks[menu] === tunnelFields && changes.dscp !== undefined) {
        const error = await verifyTunnelDscp(ctx, path, { id }, TunnelDscp.parse(changes.dscp));
        if (error) return error;
      }
      if (
        menu === "/system/ntp/key" &&
        typeof changes.comment === "string" &&
        !(await ntpCommentMatches(id, changes.comment, ctx))
      )
        return "Error: NTP key comment unconfirmed. Other fields may have changed. Check the row before retrying.";
      return "Edit accepted. Row still present. Read the row to check effective values.";
    },
  }),
  defineTool({
    name: "add_routeros_item",

    title: "Create a single RouterOS configuration row",
    annotations: DANGEROUS,
    description: `Create one record in a supported menu such as a DNS forwarder, DHCP option, bridge VLAN or routing table entry. Supply only menu for the allowed fields and known creation requirements from RouterOS 7.26. Check required fields and avoid duplicates before confirming. Scope active HotSpot walled garden rules with a match condition. When listed in the preview, copy-from and place-before take stable .id strings in properties. Supply a new name for named copies, a distinct /scep/ path for SCEP, a new sni for reverse proxies, a free port/channel pair for consoles and an unused mac-address for VPLS. Review inherited settings and enabled state before confirming. For Btrfs subvolumes supply fs and name. Use parent for a snapshot. For a transfer supply type, fs and a relative file path or SSH destination. Send takes send-subvolumes. Transfers start immediately. Copies require a local file, the same direction and a new path. LTE creation requires RouterOS 7.26+, master and one apn-profile. Stage copies, SIM PIN and modem-init disabled. Copies clear omitted PIN and modem-init. LTE modem-init supports the documented AT%CLCMD and AT^SYSCFGEX settings. LoRa up-port, down-port, netid and joineui require UDP. Use port for LNS or CUPS and interval (600..4294967295 seconds) only for CUPS. LoRa server copies require the same protocol, a new name and address and a replacement key for LNS or CUPS. Supply the certificate again or it defaults to none. SCEP RA copies require a fresh challenge and a unique ra-path and start disabled. MQTT subscription copies require broker and topic. Copies clear omitted event scripts. Use cmr_actions for a disabled CMR alert. Alert copies require disabled=true and a new name. Omitted scripts and webhooks are cleared. Serial PPP copies require a port, start disabled and clear omitted passwords and PINs. L2TP Ethernet copies require a distinct MAC, connect-to and a replacement IPsec secret. HotSpot profile copies require a replacement for any MAC password. Stage Wi-Fi copies disabled where supported. For OSPF copies use disabled=true and supply the destination interface or virtual link neighbor. Copies can inherit secrets. Use only the separate credential inputs listed in the menu preview. Order is verified after insertion. ${rowScriptHelp}`,
    inputSchema: createInput,
    async handler(input, ctx) {
      const args = z.object(createInput).parse(input);
      const {
        menu,
        properties: changes,
        confirm_menu,
        wifi_passphrase,
        wifi_eap_password,
        ospf_auth_key,
        mac_auth_password,
        ipsec_secret,
        ppp_password,
        sim_pin,
        scep_challenge_password,
        lora_auth_key,
      } = args;
      const spec = rowAddFields[menu]!;
      if (args.hkdf_secret && (menu !== keymat || !changes))
        return "Error: Supply hkdf_secret only with /system/keymat-provider properties.";
      const ztIdentity = args.zerotier_identity_secret;
      if (ztIdentity && (menu !== "/zerotier" || !changes))
        return "Error: Supply a ZeroTier identity only with /zerotier properties.";
      if (args.cmr_actions && (menu !== "/cmr/alert" || !changes))
        return "Error: Supply cmr_actions with /cmr/alert properties.";
      if (changes === undefined) return preview(menu, spec, true);
      if (confirm_menu !== menu) return "Error: Confirm the exact menu before adding a row.";
      if (
        menu === "/certificate/scep-server/ra" &&
        String(changes["server-url"]).toLowerCase().startsWith("https:") &&
        (await routerOSVersion(ctx.device))?.raw === "7.26rc4"
      )
        return "Error: RouterOS 7.26rc4 rejects HTTPS on SCEP registration authority creation. No change made.";
      if (!changes["copy-from"]) {
        if (menu === "/routing/pimsm/igmp-interface-template" && !changes.instance)
          return "Error: Supply the PIM-SM instance.";
        if (
          (menu === "/routing/pimsm/bsr/candidate" || menu === "/routing/pimsm/bsr/rp-candidate") &&
          changes.disabled !== true &&
          (!changes.instance || !changes.address)
        )
          return "Error: An enabled PIM-SM candidate requires instance and address with %interface.";
      }
      if (menu === "/system/ntp/client/servers") {
        const error = await ntpSourceError(changes, true, ctx);
        if (error) return error;
      }
      const path = isTeMenu(menu) ? teCli(menu, await isRouterOS6(ctx)) : cli(menu);
      const cmd = new Cmd(`${path} add`);
      if (wifi_passphrase || wifi_eap_password || changes["copy-from"]) {
        const error = applyWifiCredentials(cmd, menu, changes, wifi_passphrase, wifi_eap_password);
        if (error) return error;
      }
      if (args.socks5_password) {
        if (
          menu !== "/ip/socksify" ||
          changes.disabled !== true ||
          typeof changes["socks5-user"] !== "string" ||
          !changes["socks5-user"].trim()
        )
          return "Error: Supply a disabled SOCKSify service with socks5-user.";
        cmd.set("socks5-password", args.socks5_password);
      }
      if (mac_auth_password) {
        if (
          menu !== "/ip/hotspot/profile" ||
          changes["mac-auth-mode"] !== "mac-as-username" ||
          !String(changes["login-by"]).split(",").includes("mac")
        )
          return "Error: Supply a HotSpot profile with mac-as-username and include mac in login-by.";
        cmd.set("mac-auth-password", mac_auth_password);
      }
      if (ppp_password && menu !== "/interface/ppp-client")
        return "Error: Serial credentials require /interface/ppp-client.";
      const missingIdentity = () =>
        requiredOnCreate[menu]!.split(" ").some(
          (k) => typeof changes[k] !== "string" || !changes[k].trim(),
        );
      if (menu === "/interface/lte") {
        if (changes["apn-profiles"] !== undefined) {
          if (changes["apn-profile"] !== undefined) return "Error: Supply only one APN parameter.";
          changes["apn-profile"] = changes["apn-profiles"];
          delete changes["apn-profiles"];
        }
        if (
          (changes["copy-from"] || changes["modem-init"] !== undefined || sim_pin) &&
          changes.disabled !== true
        )
          return "Error: Stage LTE copies, PINs and modem initialization with disabled=true.";
      }
      if (sim_pin && menu !== "/interface/ppp-client") {
        if (menu !== "/interface/lte")
          return "Error: Supply a disabled LTE interface with master and apn-profile or a disabled serial PPP client.";
        cmd.set("pin", sim_pin);
      }
      if (scep_challenge_password) {
        if (
          menu !== "/certificate/scep-server/ra" ||
          changes.disabled !== true ||
          missingIdentity()
        )
          return "Error: Supply a disabled SCEP registration authority with name, server-url and template.";
        cmd.set("challenge-password", scep_challenge_password);
      }
      if (lora_auth_key) {
        if (
          menu !== "/iot/lora/servers" ||
          changes.ssl !== true ||
          !["LNS", "CUPS"].includes(String(changes.protocol)) ||
          missingIdentity()
        )
          return "Error: Supply an LNS or CUPS server with name, address and ssl=true.";
        cmd.set("key", lora_auth_key);
      }
      if (ipsec_secret && menu !== "/interface/l2tp-ether")
        return "Error: ipsec_secret requires /interface/l2tp-ether.";
      if (ospf_auth_key && menu !== "/routing/ospf/interface")
        return "Error: ospf_auth_key requires /routing/ospf/interface.";
      const verifyScripts = await prepareRowScripts(ctx, menu, changes, args.confirm_scripts);
      if (typeof verifyScripts === "string") return verifyScripts;
      if (menu === media && changes["copy-from"]) {
        if (changes.disabled === false) return "Error: Stage media copies disabled.";
        changes.disabled = true;
      }
      const problem = await applyFields(ctx, menu, cmd, spec, changes);
      if (problem) return problem;
      if (menu === "/interface/mesh/port" && changes["copy-from"] && !changes.interface)
        return "Error: Supply a different interface for the mesh port copy.";
      if (
        (dhcpCodeFields[menu] ||
          dhcpAssignment(menu, "options") ||
          menu === "/interface/mesh/port" ||
          isTeMenu(menu)) &&
        !changes["copy-from"]
      ) {
        for (const field of requiredOnCreate[menu]?.split(" ") ?? []) {
          if (changes[field] === undefined) return `Error: Supply ${field} for ${menu}.`;
        }
      }
      const verifyOverrides = await prepareWifiOverrides(ctx, path, "add", changes);
      if (typeof verifyOverrides === "string") return verifyOverrides;
      if (Object.hasOwn(cmrResetWarnings, menu) && !changes["copy-from"]) {
        for (const key of requiredOnCreate[menu]?.split(" ") ?? [])
          if (!String(changes[key] ?? "").trim()) return `Error: Supply ${key} for ${menu}.`;
        if (menu === "/cmr/layout/node" && !changes.device && !changes["target-layout"])
          return "Error: Supply device or target-layout for the node.";
        if (menu === "/cmr/device" && !changes.ids)
          return "Error: Supply the remote device identity in ids.";
      }
      if (verifiedIpRows.has(menu)) {
        const error = await ipRowError(ctx, menu, "add", changes);
        if (error) return error;
      }
      if (menu.startsWith("/interface/wifi/")) {
        const required = requiredOnCreate[menu];
        if (
          required &&
          changes[required] === undefined &&
          !(required === "action" && changes["copy-from"])
        )
          return `Error: Supply ${required} for ${menu}.`;
      }
      if (menu === keymat) return writeKeymat(ctx, cmd, changes, args.hkdf_secret);
      if (menu === macsec || menu === macsecProfile) return writeMacsec(ctx, menu, cmd, changes);
      if (menu === "/user-manager/payment") {
        const caps = await getCapabilities(ctx.device);
        if (
          caps.version &&
          ["7.17.2", "7.25.3", "7.26rc4"].includes(caps.version.raw) &&
          /^CHR(?: |$)/.test(caps.board)
        )
          return `Error: CHR ${caps.version.raw} rejects manual User Manager payment creation. Read existing transactions with read_routeros_table.`;
      }
      if (
        menu === "/ip/hotspot/profile" &&
        changes["rate-limit"] &&
        changes["install-hotspot-queue"] !== true
      )
        return "Error: Set install-hotspot-queue=true to apply a server rate limit.";
      if (menu === "/ip/hotspot" && !String(changes.interface ?? "").trim())
        return "Error: Supply the HotSpot interface.";
      if (
        menu === "/ip/hotspot/walled-garden" &&
        changes.disabled !== true &&
        !["dst-host", "dst-port", "method", "path", "src-address"].some((key) =>
          String(changes[key] ?? "").trim(),
        )
      )
        return "Error: Supply a match condition or create the HotSpot rule disabled.";
      const source = changes["copy-from"];
      const before = changes["place-before"];
      if (source && spec.values?.split(" ").includes("name") && !String(changes.name ?? "").trim())
        return "Error: Supply a new name for the copy.";
      if (menu === "/zerotier") {
        const name = changes.name;
        const staged = !!(source || ztIdentity);
        if (staged && (changes.disabled !== true || typeof name !== "string" || !name.trim()))
          return "Error: Supply a new name and disabled=true for ZeroTier copies and identity restores.";
        if (name !== undefined) {
          if (typeof name !== "string" || !name.trim())
            return "Error: Supply a nonempty ZeroTier name.";
          const duplicate = new Cmd("/zerotier print count-only where").set("name", name);
          if (ztIdentity) duplicate.raw("or").raw(instanceAddressFilter(ztIdentity));
          if ((await executeMikrotikCommand(duplicate.build(), ctx)).trim() !== "0")
            return "Error: Duplicate or inaccessible ZeroTier name or address.";
        }
        if (staged && typeof name === "string") {
          // Native copy-from duplicates the private identity and listening port, even when disabled.
          cmd.set("identity", ztIdentity ?? "");
          if (source && changes.port === undefined) cmd.set("port", 0);
          return addVerifiedRow(
            path,
            cmd,
            ctx,
            { copy_from: typeof source === "string" ? source : undefined },
            async (id) => {
              const check = new Cmd("/zerotier print count-only where")
                .set(".id", id)
                .raw("and disabled=yes and")
                .set("name", name);
              if (Number(changes.port)) check.raw("and").set("port", Number(changes.port));
              else check.raw("and port>0");
              if (ztIdentity)
                check
                  .raw("and")
                  .set("identity.public", ztIdentity.slice(0, ztIdentity.lastIndexOf(":")));
              else check.raw('and !identity.public and identity=""');
              if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
                return "Error: ZeroTier instance unconfirmed. Verify state before enabling.";
            },
          ).catch(() => "Error: ZeroTier creation unconfirmed. Verify state before retrying.");
        }
      }
      if (menu === socksify) {
        if (missingIdentity()) return "Error: Supply a unique SOCKSify name.";
        const settings = { ...changes };
        if (source) {
          if (changes.disabled !== true || changes.port === undefined)
            return "Error: Supply a new local port and disabled=true for the SOCKSify copy.";
          // Native copy-from retains both credentials even when the upstream address changes.
          if (changes["socks5-user"] === undefined) {
            settings["socks5-user"] = "";
            cmd.set("socks5-user", "");
          }
          settings["socks5-password"] = args.socks5_password ?? "";
          if (!args.socks5_password) cmd.set("socks5-password", "");
        }
        return addVerifiedRow(
          path,
          cmd,
          ctx,
          { copy_from: typeof source === "string" ? source : undefined },
          (id) => verifySocksify(ctx, id, settings, true),
        ).catch(() => "Error: SOCKSify creation unconfirmed. Verify the record before retrying.");
      }
      if (menu === "/interface/lte") {
        if (missingIdentity())
          return "Error: Supply master and one apn-profile for an LTE interface.";
        if (await legacyLte(ctx.device))
          return "Error: Adding LTE APN interfaces requires RouterOS 7.26 or later.";
        if (source) {
          const check = new Cmd("/interface lte print count-only where")
            .set("name", changes.name!)
            .raw("or (")
            .set("master", changes.master!)
            .raw("and")
            .set("apn-profile", changes["apn-profile"]!)
            .raw(")");
          if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
            return "Error: Duplicate or inaccessible LTE interface or APN.";
          if (!sim_pin) cmd.set("pin", "");
          if (changes["modem-init"] === undefined) cmd.set("modem-init", "");
        }
      }
      if (menu === "/iot/lora/servers" && missingIdentity())
        return "Error: Supply LoRa server name, address and protocol.";
      if (
        typeof source === "string" &&
        (menu === "/iot/lora/servers" || menu === "/certificate/scep-server/ra")
      ) {
        const duplicate = new Cmd(`${path} print count-only where`).set("name", changes.name!);
        if (menu === "/iot/lora/servers") {
          if (changes.protocol !== "UDP") {
            if (!lora_auth_key)
              return "Error: Supply a replacement LoRa key and ssl=true for LNS or CUPS copies.";
            if (changes.certificate === undefined) cmd.set("certificate", "none");
          }
          const check = new Cmd(`${path} print count-only where`)
            .set(".id", source)
            .raw("and")
            .set("protocol", changes.protocol!);
          if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
            return "Error: Select a LoRa source with the same protocol.";
        } else {
          const endpoint = changes["ra-path"];
          if (!scep_challenge_password || typeof endpoint !== "string" || !endpoint.trim())
            return "Error: Supply a fresh challenge, disabled=true and a distinct ra-path for a registration authority copy.";
          duplicate.raw("or").set("ra-path", endpoint);
          if (changes["on-smart-card"] === undefined) cmd.bool("on-smart-card", false);
        }
        if ((await executeMikrotikCommand(duplicate.build(), ctx)).trim() !== "0")
          return "Error: Destination already exists or could not be verified.";
      }
      if (menu === "/disk/btrfs/transfer") return addBtrfsTransfer(cmd, changes, ctx);
      if (menu === "/disk/btrfs/subvolume") {
        if (typeof changes.name !== "string" || !changes.name.trim())
          return "Error: Supply the subvolume name or relative path.";
        const find = new Cmd(`${path} find where`);
        if (typeof changes.fs === "string" && changes.fs.trim()) find.set("fs", changes.fs);
        else if (typeof source === "string" && changes.fs === undefined) {
          const read = new Cmd(`${path} get`).set("number", source).set("value-name", "fs");
          find.raw(`fs=[${read.build()}]`);
        } else return "Error: Supply the Btrfs filesystem label in fs.";
        find.raw("and").set("fullname", changes.name);
        return addVerifiedRow(path, cmd, ctx, {
          copy_from: typeof source === "string" ? source : undefined,
          findCreated: find,
        });
      }
      if (menu === "/iot/mqtt/subscriptions" && (source || verifyScripts)) {
        const { broker, topic } = changes;
        if (
          typeof broker !== "string" ||
          !broker.trim() ||
          typeof topic !== "string" ||
          !topic.trim()
        )
          return "Error: Supply the MQTT broker and a distinct topic for the subscription.";
        const findCreated = new Cmd(`${path} find where`)
          .set("broker", broker)
          .raw("and")
          .set("topic", topic);
        return addVerifiedRow(
          path,
          cmd,
          ctx,
          { copy_from: typeof source === "string" ? source : undefined, findCreated },
          verifyScripts,
        );
      }
      if (source && menu.startsWith("/dude/ros/") && !String(changes.device ?? "").trim())
        return "Error: Supply the managed device for the copy.";
      if (source && menu === "/cmr/device" && !String(changes.ids ?? "").trim())
        return "Error: Supply the managed device identities in ids for the copy.";
      if (menu === "/cmr/device" && typeof changes.ids === "string" && !changes.ids.includes("/")) {
        // A single remote ID depends on the controller identity. Never transfer local-id.
        const check = ":put ([:len [:tostr [/cmr get local-id]]] = 128)";
        if ((await executeMikrotikCommand(check, ctx).catch(() => "")).trim() !== "true")
          return "Error: Cannot verify the controller local-id. Supply the remote/local pair of 64-digit public IDs in ids. Never supply the controller secret here.";
      }
      if (source && (menu === "/certificate/scep-server" || menu === "/ip/reverse-proxy")) {
        const key = menu === "/certificate/scep-server" ? "path" : "sni";
        const value = changes[key];
        if (typeof value !== "string" || !value.trim())
          return `Error: Supply a distinct ${key} for the copy.`;
        const check = new Cmd(`${path} print count-only where`).set(key, value);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
          return `Error: ${key} already in use or unavailable. Refresh the table.`;
      }
      if (source && menu === openflow && !String(changes["datapath-id"] ?? "").trim())
        return "Error: Supply a distinct datapath-id when copying an OpenFlow switch.";
      if (typeof source === "string" && (menu === "/system/console" || menu === openflowPort)) {
        // Check the effective pair, including values inherited from the source.
        const port = menu === openflowPort;
        const check = new Cmd(`${path} print count-only where`);
        if (port) {
          if (typeof changes.interface !== "string" || !changes.interface.trim())
            return "Error: Supply an unused interface for the OpenFlow port copy.";
          if (changes["port-id"] === undefined && !String(changes.switch ?? "").trim())
            return "Error: Supply a distinct port-id or another switch when copying an OpenFlow port.";
          check.set("interface", changes.interface).raw("or (");
        } else if (changes.port === undefined && changes.channel === undefined)
          return "Error: Supply a different port or channel for the console copy.";
        for (const key of port ? ["switch", "port-id"] : ["port", "channel"]) {
          if (key === "channel" || key === "port-id") check.raw("and");
          const value = changes[key];
          if (value !== undefined) check.set(key, value);
          else {
            const read = new Cmd(`${path} get`).set("number", source).set("value-name", key);
            check.raw(`${key}=[${read.build()}]`);
          }
        }
        if (port) check.raw(")");
        if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
          return port
            ? "Error: OpenFlow interface or switch port-id occupied, or source missing."
            : "Error: Console port and channel occupied or source missing.";
      }
      if (menu === serialConsole) {
        const issue = await consolePairError(ctx, changes);
        if (issue) return issue;
      }
      const linkError = await applyLinkCredentials(ctx, cmd, changes, args);
      if (linkError) return linkError;
      if (source && menu === "/ip/hotspot/profile" && !mac_auth_password) {
        const read = new Cmd("/ip hotspot profile get")
          .set("number", String(source))
          .set("value-name", "mac-auth-password");
        if (
          (
            await executeMikrotikCommand(`:put ([:len [${read.build()}]] = 0)`, ctx).catch(() => "")
          ).trim() !== "true"
        )
          return "Error: Source missing or protected. Supply a new MAC authentication password for a protected profile.";
        cmd.set("mac-auth-password", "");
      }

      if (source && menu === "/interface/vpls") {
        const error = await tunnelMacError(ctx, changes["mac-address"], "mac-address");
        if (error) return error;
      }
      if (before && Object.keys(changes).length === 1)
        return "Error: Supply properties or a copy source to insert.";
      const verifyTarget =
        source &&
        (menu === "/iot/lora/servers" ||
          menu === "/certificate/scep-server/ra" ||
          menu === "/interface/lte")
          ? async (id: string) => {
              const check = new Cmd(`${path} print count-only where`).set(".id", id);
              const { "copy-from": _source, "modem-init": _modem, ...settings } = changes;
              if (
                menu === "/iot/lora/servers" &&
                changes.protocol !== "UDP" &&
                changes.certificate === undefined
              )
                settings.certificate = "none";
              if (menu === "/certificate/scep-server/ra" && changes["on-smart-card"] === undefined)
                settings["on-smart-card"] = false;
              matchSettings(check, settings);
              if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
                return "Error: Copied settings unconfirmed. Verify state before retrying.";
            }
          : undefined;
      if (menu === "/cmr/alert" && (args.cmr_actions || source)) {
        if (changes.disabled !== true || typeof changes.name !== "string" || !changes.name.trim())
          return "Error: CMR alert actions and copies require a new name and disabled=true.";
        return writeCmrActions(ctx, args.cmr_actions ?? {}, {
          add: cmd,
          name: changes.name,
          source: typeof source === "string" ? source : undefined,
        });
      }
      const result = addVerifiedRow(
        path,
        cmd,
        ctx,
        {
          copy_from: typeof source === "string" ? source : undefined,
          place_before: typeof before === "string" ? before : undefined,
        },
        menu === serialConsole
          ? (id) => verifyDeviceRow(ctx, menu, id, changes)
          : menu === ntpSource
            ? (id) => verifyTime(ctx, menu, changes, id)
            : Object.hasOwn(bgpWarnings, menu) || menu === "/interface/vpls"
              ? (id) => verifyBgpRow(ctx, path, id, changes)
              : isMplsRule(menu)
                ? (id) => verifyMpls(ctx, menu, id, changes)
                : isTeMenu(menu)
                  ? (id) => verifyTe(ctx, menu, id, changes)
                  : menu === "/interface/mesh" || menu === "/interface/mesh/port"
                    ? (id) => verifyMesh(ctx, menu, id, changes)
                    : menu === "/ip/dns/forwarders"
                      ? (id) => verifyDns(ctx, menu, changes, id)
                      : menu === ipsecMode || menu === ipsecGroup
                        ? (id) => verifyIpsecRow(ctx, path, id, changes)
                        : menu === openflow ||
                            menu === openflowPort ||
                            verifiedIpRows.has(menu) ||
                            Object.hasOwn(dudeResetFields, menu)
                          ? (id) => verifyRowSettings(ctx, path, id, changes)
                          : menu === "/routing/ospf/static-neighbor"
                            ? (id) => verifyOspfRow(ctx, path, id, changes)
                            : legacyWirelessRow(menu)
                              ? (id) => verifyLegacyWireless(ctx, changes, menu, id)
                              : iotRow(menu)
                                ? (id) => verifyIotRow(ctx, menu, id, changes)
                                : (verifyScripts ?? verifyOverrides ?? verifyTarget),
      );
      if (menu === "/dude/service") return (await result) + dudeServiceNote(menu);
      if (menu === "/routing/bgp/vpls" && changes["local-pref"] !== undefined) {
        const receipt = await result;
        return receipt.startsWith("Error:") ? receipt : receipt + vplsPreferenceNote;
      }
      return wifi_passphrase ||
        wifi_eap_password ||
        ospf_auth_key ||
        mac_auth_password ||
        ppp_password ||
        sim_pin ||
        scep_challenge_password ||
        lora_auth_key ||
        ipsec_secret
        ? result.catch(() => "Error: Creation unconfirmed. Verify state before retrying.")
        : result;
    },
  }),
  defineTool({
    name: "provision_routeros_credential",

    title: "Provision one RouterOS credential record",
    annotations: DANGEROUS,
    description:
      "Add one explicit credential on a trusted router. Use confirm_menu /ip/ipsec/key/psk, /system/ntp/key, /routing/rip/keys, /ppp/l2tp-secret, /interface/wifi/security/multi-passphrase, /ip/smb/users, /ip/socks/users or /system/package/local-update/update-package-source. RIP, Wi-Fi, SMB and SOCKS entries start disabled. Other entries may take effect immediately. Secret passes through the MCP client. Do not copy it into the reason or a label. Never retries or prints it.",
    inputSchema: provisionInput,
    async handler(input, ctx) {
      const { target, secret, confirm_menu } = z.object(provisionInput).parse(input);
      const [menu, field] = provisionMenus[target.kind];
      if (confirm_menu !== menu) return "Error: Confirm the exact credential menu.";
      if (target.kind === "ipsec") {
        if (secret.length < 256 || secret.length % 2 || !/^[0-9a-f]+$/i.test(secret))
          return "Error: IPsec keys must be hexadecimal pairs encoding at least 128 bytes.";
      } else if (secret.length > 512) return "Error: Credential exceeds 512 characters.";
      const problem = credentialSizeError(target.kind, secret);
      if (problem) return problem;
      const path = cli(menu);
      const cmd = new Cmd(`${path} add`);
      const destination =
        target.copy_from && target.kind !== "wifi"
          ? new Cmd(`${path} print count-only where`)
          : undefined;
      switch (target.kind) {
        case "ipsec":
          destination?.set("peer", target.peer).raw("and").set("id", target.id);
          cmd.set("peer", target.peer).set("id", target.id);
          break;
        case "ntp":
          if (target.comment !== undefined && (await isRouterOS7253(ctx)))
            return "Error: RouterOS 7.25.3 ignores NTP key comments. Omit comment.";
          destination?.set("key-id", target.key_id);
          cmd.set("key-id", target.key_id);
          break;
        case "rip":
          if (target.valid_from && target.valid_till && target.valid_from >= target.valid_till)
            return "Error: valid_till must be after valid_from in router time.";
          destination?.set("chain", target.chain).raw("and").set("key-id", target.key_id);
          cmd
            .set("chain", target.chain)
            .set("key-id", target.key_id)
            .bool("disabled", true)
            .opt("valid-from", target.valid_from)
            .opt("valid-till", target.valid_till);
          break;
        case "l2tp":
          destination?.set("address", target.address);
          cmd.set("address", target.address);
          break;
        case "wifi":
          cmd
            .set("group", target.group)
            .bool("disabled", true)
            .opt("vlan-id", target.vlan_id === 0 ? "none" : target.vlan_id)
            .opt("expires", target.expires)
            .bool("isolation", target.isolation);
          break;
        case "smb":
          destination?.set("name", target.name);
          cmd
            .set("name", target.name)
            .bool("disabled", true)
            .bool("read-only", target.read_only ?? true);
          break;
        case "socks":
          destination?.set("name", target.name);
          cmd
            .set("name", target.name)
            .bool("disabled", true)
            .bool("only-one", target.only_one ?? true)
            .opt("rate-limit", target.rate_limit === "" ? "0" : target.rate_limit);
          break;
        case "package_source":
          destination?.set("address", target.address);
          cmd.set("address", target.address).set("user", target.user);
          break;
      }
      if ("comment" in target) cmd.opt("comment", target.comment);
      try {
        if (target.copy_from) {
          if (!(await exists(path, target.copy_from, ctx)))
            return "Error: Credential source missing. Refresh the table.";
          if (
            destination &&
            (await executeMikrotikCommand(destination.build(), ctx)).trim() !== "0"
          )
            return target.kind === "l2tp"
              ? "Error: L2TP address is in use or unavailable."
              : "Error: Credential destination in use or unavailable.";
          cmd.set("copy-from", target.copy_from);
        }
        const create = new Cmd(":put").raw(`[${cmd.set(field, secret).build()}]`);
        const raw = (await executeMikrotikCommand(create.build(), ctx)).trim();
        const id = stableId.safeParse(raw);
        if (!looksLikeError(raw) && id.success && (await exists(path, id.data, ctx))) {
          if (target.kind === "socks" && target.rate_limit !== undefined) {
            const error = await verifyRowSettings(ctx, path, id.data, {
              "rate-limit": target.rate_limit,
              "only-one": target.only_one ?? true,
              disabled: true,
              name: target.name,
            });
            if (error) return error;
          }
          if (
            target.kind === "ntp" &&
            target.comment !== undefined &&
            !(await ntpCommentMatches(id.data, target.comment, ctx))
          )
            return `Error: NTP key ${id.data} exists but the comment could not be verified. Do not repeat creation.`;
          return `Verified credential record ${id.data} in ${menu}.`;
        }
      } catch {
        // Transport errors may contain the full command. Suppress them for this operation.
      }
      return "Error: Credential creation unconfirmed. Verify state before retrying.";
    },
  }),
  defineTool({
    name: "configure_routeros_list_source",

    title: "Configure a DNS adlist or certificate revocation list source",
    annotations: DANGEROUS,
    description:
      "Configure a DNS adlist from a file already on the router or an HTTPS URL, or add or edit a CRL URL. Supply exactly one source. Use trusted URLs without credentials, query strings or fragments. Adlists start disabled. Replace a source only on a disabled row of the same kind. Review before enabling. No file contents or downloads are returned.",
    inputSchema: {
      action: z.enum([
        "/ip/dns/adlist/add",
        "/ip/dns/adlist/set",
        "/certificate/crl/add",
        "/certificate/crl/set",
      ]),
      copy_from: addSelectors.copy_from.describe(
        "For add only. Copy a stable .id and supply a new source. Adlists must be disabled and of the same source type.",
      ),
      ...sourceFields,
      id: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional(),
      confirm_target: z
        .string()
        .describe(
          "Repeat the action path, hostname or exact file path, and stable ID if editing or copying, separated by spaces.",
        ),
    },
    async handler(a, ctx) {
      const editing = a.action.endsWith("/set");
      const adlist = a.action.startsWith("/ip/dns/adlist/");
      if (!adlist && (a.file !== undefined || a.comment !== undefined))
        return "Error: CRL sources accept only HTTPS URLs.";
      const url = listURL(a);
      if (typeof url === "string") return url;
      if (
        (editing && a.copy_from !== undefined) ||
        editing !== (a.id !== undefined) ||
        a.confirm_target !==
          [a.action, url?.hostname ?? a.file, a.id ?? a.copy_from].filter(Boolean).join(" ")
      )
        return "Error: Confirm the exact action, hostname or file, and ID when editing or copying. Use copy_from only for add.";
      const menu = adlist ? "/ip dns adlist" : "/certificate crl";
      if (!adlist) {
        const version = await routerOSVersion(ctx.device);
        if (
          version?.raw === "7.26rc4" ||
          (version?.major === 7 && version.minor === 25 && version.patch === 3)
        )
          return "Error: This RouterOS build accepts only HTTP for CRLs. This tool requires HTTPS. No change made.";
      }
      const selected = a.id ?? a.copy_from;
      if (selected && !adlist && !(await exists(menu, selected, ctx)))
        return "Error: CRL ID unavailable.";
      const field = url ? "url" : "file";
      const source = url?.href ?? a.file;
      const check = new Cmd(`${menu} print count-only where`).set(field, source);
      if (!editing || adlist) {
        const problem = await checkListSource(ctx, check, a.file, editing ? a.id : undefined);
        if (problem) return problem;
      }
      const cmd = new Cmd(menu + (editing ? " set" : " add"))
        .opt("numbers", a.id)
        .opt("copy-from", a.copy_from)
        .set(field, source);
      if (adlist) {
        if (url) cmd.bool("ssl-verify", true);
        cmd.bool("disabled", true).opt("comment", a.comment);
        check.raw("and disabled=yes");
      }
      let raw: string;
      if (selected && adlist) {
        const update = guardAdlist(cmd, selected, !!url);
        raw = (await executeMikrotikCommand(update.build(), ctx)).trim();
        if (raw === "skipped") return "Error: Expected a disabled adlist of the same source type.";
        if (raw !== "changed") return "Error: Adlist change unconfirmed. Recheck before retrying.";
      } else raw = await executeMikrotikCommand(cmd.build(), ctx);
      if (editing) check.raw("and").set(".id", a.id);
      if (looksLikeError(raw) || (await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: List source unconfirmed. Recheck before retrying.";
      return adlist
        ? url
          ? "Disabled adlist URL verified. Check TLS verification and import status separately."
          : "Disabled adlist source verified. Check list import status separately."
        : "List URL verified. Check download and validation status separately.";
    },
  }),
  defineTool({
    name: "prepare_routeros_app",

    title: "Prepare native RouterOS app settings or a disabled app",
    annotations: DANGEROUS,
    description:
      "Set the app disk, LAN bridge and explicit or automatic IPv4 address through /app settings for the setup wizard, or add a disabled native app from reviewed tagged images. Use additional_services for other containers and depends_on for startup dependencies. Requires container package and /app support. Optional network, PVID, outgoing access, HTTPS and non-secret environment values. Use secrets for named references or files. Omit values for RouterOS generation. Disabling outgoing access can add a firewall rule on activation. Review ports, app-local volumes, required USB serial devices and any additional serial port bindings in devices. Activation may publish ports and grant hardware access. For extra_mounts review each existing router directory, absolute container target and read_only setting. Writable mounts allow changes to router files on activation. Review command, entrypoint, restart, user and healthcheck. Inline configs are files mounted into main. Auto-update stays off. Preview by omitting confirm_target. Does not enable device mode or install packages.",
    inputSchema: {
      request: appRequest,
      confirm_target: z
        .string()
        .optional()
        .describe(
          "Repeat the exact preview target after reviewing all settings, including redirects, storage and hardware access.",
        ),
    },
    async handler(a, ctx) {
      const r = appRequest.parse(a.request);
      const setup = r.action === "setup";
      const secretError = !setup && appDefinitionError(r);
      if (secretError) return secretError;
      let target = setup
        ? ["setup", r.disk, r.bridge, r.router_ip].join(" ")
        : ["add", r.name, r.image].join(" ");
      if (!setup && Object.keys(r).some((key) => !["action", "name", "image"].includes(key))) {
        target += ` ${createHash("sha256")
          .update(JSON.stringify([ctx.device, r]))
          .digest("hex")}`;
      }
      if (!a.confirm_target)
        return setup
          ? `Preview only. Review the app disk and LAN bridge. ${r.disk === "none" || r.bridge === "none" ? "Selecting none can disrupt installed apps. " : ""}Existing app URLs and forwarding can change. ${r.router_ip === "auto" ? "This clears the manual router IP. Check assumed-router-ip before enabling apps. " : ""}Confirm ${target}.`
          : `Preview only. Review the container package and confirm ${target}.`;
      if (a.confirm_target !== target) return "Error: App target changed.";
      const count = async (cmd: Cmd) => (await executeMikrotikCommand(cmd.build(), ctx)).trim();
      if (setup) {
        const disk = new Cmd("/disk print count-only where")
          .set("slot", r.disk)
          .raw("and mounted=yes and (fs=ext4 or fs=btrfs or fs=xfs)");
        const bridge = new Cmd("/interface bridge print count-only where").set("name", r.bridge);
        if (
          (r.disk !== "none" && (await count(disk)) !== "1") ||
          (r.bridge !== "none" && (await count(bridge)) !== "1")
        )
          return "Error: Verify the mounted ext4, btrfs or xfs app disk and LAN bridge.";
        const values = { disk: r.disk, "lan-bridge": r.bridge };
        const cmd = new Cmd("/app settings set").set("disk", r.disk).set("lan-bridge", r.bridge);
        if (r.router_ip === "auto")
          return writeAppSettings(cmd.switch("router-ip", false), values, ["router-ip"], ctx);
        return writeAppSettings(
          cmd.set("router-ip", r.router_ip),
          { ...values, "router-ip": r.router_ip },
          [],
          ctx,
        );
      }
      const { yaml, commands, lists, mounts, declarations, values, devices, bindings } = appService(
        r.name,
        r,
      );
      if (Buffer.byteLength(yaml) > 4096) return "Error: App YAML exceeds 4096 bytes.";
      const problem = await appResourceError(ctx, r);
      if (problem) return problem;
      const check = new Cmd("/app print count-only where").set("name", r.name);
      if ((await count(check)) !== "0") return "Error: App name already present or unsupported.";
      if (r.copy_from) {
        const source = new Cmd("/app print count-only where")
          .set(".id", r.copy_from)
          .raw(
            "and disabled=yes and custom=yes and !devices and !extra-mounts and !firewall-redirects and !environment and !secrets and !required-mounts and !required-hw-devices and !configs",
          );
        if ((await count(source)) !== "1")
          return "Error: Expected one disabled custom app without additional resources.";
      }
      const cmd = new Cmd("/app add")
        .set("yaml", yaml)
        .bool("disabled", true)
        .bool("auto-update", false)
        .opt("copy-from", r.copy_from)
        .opt("network", r.network)
        .opt("network-pvid", r.network_pvid)
        .bool("network-outgoing-access", r.network_outgoing_access)
        .bool("use-https", r.use_https)
        .opt("extra-mounts", mounts.length ? mounts.join(",") : undefined)
        .opt("devices", bindings)
        .opt("secrets", values?.join(","));
      // A copy can retain the old image even when RouterOS stores the new YAML.
      if (r.copy_from) cmd.set("container-command-lines", "");
      check
        .raw("and disabled=yes and auto-update=no and")
        .set("yaml", yaml)
        .raw("and")
        .set("container-command-lines", commands)
        .raw("and custom=yes and !running");
      matchAppList(check, "devices", devices);
      matchAppList(check, "secrets", values ?? declarations);
      matchEmptyAppLists(check, lists);
      matchAppList(check, "extra-mounts", mounts);
      if (r.network) check.raw("and").set("network", r.network);
      if (r.network_pvid !== undefined) check.raw("and").set("network-pvid", r.network_pvid);
      if (r.network_outgoing_access !== undefined)
        check.raw("and").bool("network-outgoing-access", r.network_outgoing_access);
      if (r.use_https !== undefined) check.raw("and").bool("use-https", r.use_https);
      const unknown = "Error: Creation unconfirmed. Check app inventory before retrying.";
      try {
        const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 });
        if (looksLikeError(result) || (await count(check)) !== "1") return unknown;
        const find = new Cmd("/app find where")
          .set("name", r.name)
          .raw("and disabled=yes and custom=yes and !running");
        if (!(await verifyAppLists(ctx, `[${find.build()}]`, lists))) return unknown;
      } catch {
        return unknown;
      }
      return "Disabled app verified. Review image, network, storage and hardware access before activation.";
    },
  }),
  defineTool({
    name: "stage_routeros_service",

    title: "Prepare a disabled service entry for review",
    annotations: DANGEROUS,
    description:
      "Add one disabled file sync download or upload, TCP, UDP or RFC 2217 serial service restricted to one peer (ip_port or tcp_port), read-only private SNMPv3 community for one manager, or Netinstall rule bound to an exact interface and MAC. Check the target service, path, authentication and local access policies separately before enabling anything. The rule defaults to a single installation with no automatic reboot. Omitted ip and version select link-local addressing and the update channel, including on copies. Review inherited extra packages and BOOTP settings before enabling. Staging does not start synchronization, activate a listener or install anything.",
    inputSchema: stageServiceInput,
    async handler(input, ctx) {
      const { request: r, confirm_menu } = z.object(stageServiceInput).parse(input);
      if (confirm_menu !== r.menu) return "Error: Confirm the exact service menu.";
      const menu = cli(r.menu);
      const cmd = new Cmd(`${menu} add`).bool("disabled", true);
      const check = new Cmd(`${menu} print count-only where`);
      const verify = new Cmd("and disabled=yes");
      try {
        switch (r.menu) {
          case "/file/sync": {
            const addresses = normalizePeers(Array.isArray(r.address) ? r.address : [r.address]);
            if (!addresses) return "Error: Supply distinct file sync peers.";
            const mode = r.mode ?? "download";
            if (r.copy_from) {
              if (!(await exists(menu, r.copy_from, ctx)))
                return "Error: File sync source missing. Refresh the table.";
              cmd.set("copy-from", r.copy_from);
            }
            check.set("local-path", r.local);
            verify
              .raw("and")
              .set("mode", mode)
              .raw("and")
              .set("remote-address", addresses)
              .raw("and")
              .set("remote-path", r.remote)
              .raw("and")
              .set("user", r.user);
            cmd
              .set("mode", mode)
              .set("remote-address", addresses)
              .set("local-path", r.local)
              .set("remote-path", r.remote)
              .set("user", r.user)
              .set("password", r.password)
              .opt("comment", r.comment);
            break;
          }
          case "/port/remote-access": {
            const port = r.ip_port ?? r.tcp_port;
            if (port === undefined || (r.ip_port !== undefined && r.tcp_port !== undefined))
              return "Error: Supply exactly one of ip_port or tcp_port.";
            const outbound = r.protocol === "tcp-client";
            if (outbound !== (r.remote_port !== undefined))
              return "Error: tcp-client requires remote_port. Omit it for other protocols.";
            const local = r.local_address === "unbound" ? undefined : ipaddr.parse(r.local_address),
              client = ipaddr.parse(r.client);
            if (local && local.kind() !== client.kind())
              return "Error: Client and local address must use the same IP family.";
            const dialect = await serialDialect(ctx, "add");
            if (dialect === undefined)
              return "Error: Unable to confirm the remote serial command dialect.";
            const modern = dialect === "modern";
            if ((dialect === "v6") !== !local)
              return "Error: RouterOS 6 discards local-address. Use local_address=unbound only on version 6 after reviewing access restrictions. Other versions require a local address.";
            if (!modern && client.kind() !== "ipv4")
              return "Error: IPv6 serial services require remote-addresses support.";
            if (!modern && (outbound || r.protocol === "udp" || r.comment !== undefined))
              return "Error: Serial comments, tcp-client and udp require the modern remote-addresses dialect.";
            const log = await serialLogError(ctx, r.log_file, r.confirm_serial_logging);
            if (log) return log;
            const portField = modern ? "ip-port" : "tcp-port";
            const clientField = modern ? "remote-addresses" : "allowed-addresses";
            const protocol = modern
              ? (r.protocol ?? "tcp-server")
              : r.protocol === "rfc2217"
                ? "rfc2217"
                : "raw";
            const peer = serialPeer(client, r.remote_port);
            if (r.copy_from) {
              if (!(await exists(menu, r.copy_from, ctx)))
                return "Error: Serial source missing. Refresh the table.";
              cmd.set("copy-from", r.copy_from);
            }
            if (r.copy_from || r.log_file !== undefined) cmd.set("log-file", r.log_file ?? "");
            if (r.channel !== undefined) {
              const problem = await serialChannelError(ctx, r.port, r.channel);
              if (problem) return problem;
            }
            check.set(portField, port);
            cmd
              .set("port", r.port)
              .opt("channel", r.channel ?? (r.copy_from ? 0 : undefined))
              .set("protocol", protocol)
              .set(portField, port)
              .opt("local-address", local?.toString())
              .set(clientField, peer)
              .opt("comment", r.comment);
            if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
              return "Error: Duplicate or inaccessible target.";
            const raw = (
              await executeMikrotikCommand(new Cmd(":put").raw(`[${cmd.build()}]`).build(), ctx)
            ).trim();
            const id = stableId.safeParse(raw);
            if (!id.success) return "Error: Creation unconfirmed. Verify state before retrying.";
            check
              .raw("and disabled=yes and")
              .set(".id", id.data)
              .raw("and")
              .set("port", r.port)
              .raw("and")
              .set("protocol", protocol)
              .raw("and")
              .set(clientField, modern ? peer : client.toString());
            if (local) check.raw("and").set("local-address", local.toString());
            check
              .raw("and")
              .set("channel", r.channel ?? 0)
              .raw("and !active and !logging-active and")
              .set("log-file", r.log_file ?? "");
            if (r.comment !== undefined) check.raw("and").set("comment", r.comment);
            return (await executeMikrotikCommand(check.build(), ctx)).trim() === "1"
              ? "Disabled service entry verified. Review configuration before any activation."
              : "Error: Serial service settings unconfirmed. Verify state before retrying.";
          }
          case "/snmp/community": {
            const auth = r.authentication_protocol ?? "SHA256",
              encryption = r.encryption_protocol ?? "AES";
            const error = await snmpCredentialError(
              ctx,
              r.authentication_password,
              r.encryption_password,
              encryption,
            );
            if (error) return error;
            if (r.copy_from) {
              if (!(await exists(menu, r.copy_from, ctx)))
                return "Error: SNMP source missing. Refresh the table.";
              cmd.set("copy-from", r.copy_from);
            }
            const manager = ipaddr.parse(r.manager);
            const prefix = manager.toString() + (manager.kind() === "ipv6" ? "/128" : "/32");
            check.set("name", r.name);
            verify
              .raw("and")
              .set("addresses", prefix)
              .raw("and security=private and")
              .set("authentication-protocol", auth)
              .raw("and")
              .set("encryption-protocol", encryption)
              .raw("and read-access=yes and write-access=no");
            if (r.denied_oids) verify.raw("and").set("denied-oids", r.denied_oids.join(","));
            cmd
              .set("name", r.name)
              .set("addresses", prefix)
              .set("security", "private")
              .set("authentication-protocol", auth)
              .set("authentication-password", r.authentication_password)
              .set("encryption-protocol", encryption)
              .set("encryption-password", r.encryption_password)
              .bool("read-access", true)
              .bool("write-access", false)
              .opt("denied-oids", r.denied_oids?.join(","))
              .opt("comment", r.comment);
            break;
          }
          case "/tool/netinstall": {
            const keep = r.keep_old_configuration ?? true;
            if (keep && r.apply_default_configuration)
              return "Error: Applying defaults requires keep_old_configuration=false.";
            if (!unicastMac(r.mac)) return "Error: Use one unicast hardware address.";
            const files = {
              "script-file": r.script_file,
              "mode-file": r.mode_file,
              "branding-and-custom-packages": r.branding_and_custom_packages?.join(","),
            };
            const problem = await netinstallInputError(ctx, r.confirm_files, {
              interface: r.interface,
              ...files,
              "keep-old-configuration": keep,
              "apply-default-configuration": r.apply_default_configuration,
            });
            if (problem) return problem;
            for (const [field, name] of Object.entries(files)) cmd.opt(field, name);
            matchSettings(verify, files);
            if (r.copy_from) {
              const source = new Cmd("/tool netinstall print count-only where")
                .set(".id", r.copy_from)
                .raw(
                  "and disabled=yes and !script-file and !mode-file and !branding-and-custom-packages",
                );
              if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
                return "Error: Expected one disabled Netinstall source without scripts or custom packages.";
            }
            const ip = r.ip === undefined ? undefined : netinstallIp(r.ip);
            check.set("mac-address", r.mac);
            if (r.extra_packages)
              verify.raw("and").set("extra-packages", r.extra_packages.join(","));
            cmd
              .set("interface", r.interface)
              .set("mac-address", r.mac)
              .opt("ip-range", ip)
              .opt("version", r.version)
              .opt("extra-packages", r.extra_packages?.join(","))
              .opt("comment", r.comment)
              .set("auto-reboot", r.auto_reboot ?? "none")
              .bool("install-once", r.install_once ?? true)
              .bool("keep-old-configuration", keep)
              .opt("copy-from", r.copy_from)
              .bool("allow-etherboot", r.allow_etherboot)
              .bool("allow-flashfig", r.allow_flashfig)
              .bool("wait", r.wait)
              .bool(
                "apply-default-configuration",
                r.apply_default_configuration ?? (r.copy_from ? false : undefined),
              )
              .bool("remove-branding", r.remove_branding ?? (r.copy_from ? false : undefined));
            // copy-from inherits both values. Explicitly restore the same defaults as a fresh rule.
            if (r.copy_from && !ip) cmd.switch("ip-range", false);
            if (r.copy_from && !r.version) cmd.set("version", "");
            matchSettings(verify, {
              interface: r.interface,
              "ip-range": ip ?? "",
              version: r.version ?? "",
              "auto-reboot": r.auto_reboot ?? "none",
              "install-once": r.install_once ?? true,
              "keep-old-configuration": keep,
              "apply-default-configuration": r.apply_default_configuration ?? false,
              "remove-branding": r.remove_branding ?? false,
              "allow-etherboot": r.allow_etherboot,
              "allow-flashfig": r.allow_flashfig,
              wait: r.wait,
            });
            break;
          }
        }
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
          return "Error: Duplicate or inaccessible target.";
        const before = r.menu === "/tool/netinstall" ? r.place_before : undefined;
        const needsId =
          before !== undefined ||
          (r.menu === "/tool/netinstall" &&
            (r.copy_from !== undefined || r.confirm_files === true)) ||
          r.menu === "/snmp/community" ||
          r.menu === "/file/sync";
        const raw = (
          needsId
            ? await executeRuleCreate(menu, cmd, ctx, before)
            : await executeMikrotikCommand(cmd.build(), ctx)
        ).trim();
        if (needsId) {
          if (!stableId.safeParse(raw).success)
            return "Error: Creation unconfirmed. Verify state before retrying.";
          verify.raw("and").set(".id", raw);
        }
        if (
          !looksLikeError(raw) &&
          (await executeMikrotikCommand(check.raw(verify.build()).build(), ctx)).trim() === "1"
        ) {
          const verified =
            "Disabled service entry verified. Review configuration before any activation.";
          if (!before) return verified;
          const position = await placement(menu, raw, ctx, before);
          return `${verified} ID: ${raw}. ${position?.text ?? "WARNING: Order unconfirmed. Inspect the table before retrying."}`;
        }
      } catch {
        /* Suppress sensitive arguments from device errors. */
      }
      return "Error: Creation unconfirmed. Verify state before retrying.";
    },
  }),
  defineTool({
    name: "describe_routeros_fields",
    title: "Discover permitted RouterOS fields",
    annotations: READ,
    description:
      "Read allowed properties and whether each supports unset for a menu and operation without write privileges. Use print for public fields or get for value_name choices. For runtime rows, executable=false separates console suggestions from writable fields. Use inspection to read the table. Set live=true to check console suggestions without reading any row. Use operation=setup for /app wizard choices mapped to /app/settings. Use telnet on /system or mac-telnet on /tool to inspect interactive client arguments without connecting to a target. For dedicated adds use add.tool, merge add.fixed_arguments and follow each input_key as a dotted path. Use monitor, monitor-traffic, monitor-slaves, cell-monitor, meshpoint-paths, show-capabilities, monitor-peers, check, test, cable-test, firmware-upgrade, align, traceroute, bandwidth-test, speed-test, ping-speed, push-button, pair, inspect, quick, discover, ping, check-installation, check-for-updates, upload-file, download-file, remove-file, download, install, update, renew, copy, import-ovpn-configuration, export-client-configuration, format, sign, create-certificate-request, enable-ssl-certificate, add-acme, add-scep, sign-certificate-request, head, tail, read, discourse, test-as-path-regexp, filter-wizard, rpki-query, rpki-check, profile, reg-info, info, scan, at-chat, esim-id, provision, frequency-scan, spectral-scan, flat-snoop, sniffer, sniff, show-clients, show-logs or show to list public output columns, the matching tool and its selector. Set live=true to check device completion for proplist. Choose edit or unset to list allowed value-name entries. For set and edit, the edit object identifies the dedicated tool when available. If edit.alternative or edit.additional_alternatives lists a field, query that field to get the alternate tool and inputs. Choose set for noninteractive arguments such as disabled. For dedicated tools, input_key maps the property to its replacement argument and selector_key identifies the current row. Optionally compare live argument names via /console inspect and enrich fields using an installed Rosetta reference. A missing version or constraint means unknown, not unrestricted.",
    inputSchema: {
      menu: menuOf({
        ...resetFields,
        ...globalSetFields,
        ...rowAddFields,
        ...rowEditFields,
        ...dedicatedEditFields,
        ...dedicatedAddFields,
        ...nestedAddFields,
        ...monitorFields,
        ...trafficMonitorFields,
        ...summaryFields,
        ...Object.fromEntries(
          Object.entries({ ...fixedReadFields, ...linkSampleFields }).map(([path, spec]) => [
            path.slice(0, path.lastIndexOf("/")),
            spec,
          ]),
        ),
        ...publicReadFields,
      }),
      operation: z.enum([
        "add",
        "setup",
        "telnet",
        "mac-telnet",
        "set",
        "comment",
        "unset",
        "edit",
        "reset",
        "monitor",
        "monitor-traffic",
        "monitor-slaves",
        "cell-monitor",
        "meshpoint-paths",
        "show-capabilities",
        "monitor-peers",
        "check",
        "inspect",
        "quick",
        "discover",
        "ping",
        "test",
        "cable-test",
        "firmware-upgrade",
        "align",
        "traceroute",
        "bandwidth-test",
        "speed-test",
        "ping-speed",
        "push-button",
        "pair",
        "check-installation",
        "check-for-updates",
        "upload-file",
        "download-file",
        "remove-file",
        "download",
        "install",
        "update",
        "renew",
        "copy",
        "import-ovpn-configuration",
        "export-client-configuration",
        "format",
        "sign",
        "create-certificate-request",
        "enable-ssl-certificate",
        "add-acme",
        "add-scep",
        "sign-certificate-request",
        "head",
        "tail",
        "show-clients",
        "show-logs",
        "frequency-scan",
        "spectral-scan",
        "flat-snoop",
        "sniffer",
        "sniff",
        "scan",
        "at-chat",
        "esim-id",
        "provision",
        "info",
        "reg-info",
        "read",
        "rpki-query",
        "discourse",
        "test-as-path-regexp",
        "filter-wizard",
        "rpki-check",
        "profile",
        "show",
        "print",
        "get",
      ]),
      field: z.string().optional(),
      live: z.boolean().default(false),
      reference: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const path = `${a.menu}/${a.operation}`;
      if (a.operation === "telnet" || a.operation === "mac-telnet") {
        const interactive_shell = shellCommandHint(path);
        if (!interactive_shell) return "Error: Unsupported menu and operation.";
        const names = a.operation === "telnet" ? ["address", "port", "vrf"] : ["host", "interface"];
        const fields = names.filter((name) => a.field === undefined || a.field === name);
        if (!fields.length) return "Error: Field is outside this operation's allowlist.";
        const available = a.live ? await inspectArguments(path, ctx, true) : undefined;
        if (a.live && !available?.size)
          return "Error: Could not verify interactive command support.";
        return JSON.stringify({
          path,
          tool: dedicatedOperations.get(path),
          interactive_shell,
          fields: fields.map((name) => ({ name, advertised: available?.has(name) })),
        });
      }
      if (a.operation === "setup") {
        if (path !== "/app/setup") return "Error: Unsupported menu and operation.";
        const fields = appSetupFields.filter((f) => a.field === undefined || f.name === a.field);
        if (!fields.length) return "Error: Field is outside this operation's allowlist.";
        const available = a.live
          ? await inspectArguments("/app/settings/set", ctx, true)
          : undefined;
        if (a.live && !available?.size) return "Error: Could not verify app settings support.";
        return JSON.stringify({
          path,
          setup: {
            tool: dedicatedOperations.get(path),
            fixed_arguments: { request: { action: "setup" } },
            settings_path: "/app/settings/set",
          },
          fields: fields.map((f) => ({ ...f, advertised: available?.has(f.setting) })),
          warning:
            "The wizard is interactive. Live results describe the equivalent settings. Preview the changes and review the exact confirmation target before applying.",
        });
      }
      const reading = a.operation === "print" || a.operation === "get";
      const health = reading && a.menu === "/system/health";
      const x86 =
        health &&
        ((a.live ? await x86Health(ctx.device) : undefined) ??
          (a.field !== undefined && x86HealthFields.split(",").includes(a.field)));
      const chip = reading && a.menu === chipMenu;
      const crsFields = chip ? settingsGetFields[chipMenu].split(",") : [];
      // Name and type are shared. Check the other completions before choosing a live layout.
      const shared = a.field === "name" || a.field === "type";
      const chipNames =
        chip && a.live && (!a.field || shared)
          ? await inspectFieldNames(
              `${cli(chipMenu)} get value-name=`,
              ctx,
              new Set(crsFields),
            ).catch(() => undefined)
          : undefined;
      const crs =
        chip &&
        (a.field && !shared
          ? crsFields.includes(a.field)
          : [...(chipNames ?? [])].some((name) => name !== "name" && name !== "type"));
      const table = !x86 && !crs && Object.hasOwn(tableQueryFields, a.menu);
      const columns = table
        ? tableQueryFields[a.menu as keyof typeof tableQueryFields]
        : publicReadFields[a.menu];
      const flags = a.operation === "get" ? statusOnlyFlags[a.menu] : undefined;
      const readNames =
        reading && columns ? lookupColumns(a.menu, columns).concat(flags ?? []) : undefined;
      if (reading && !readNames) {
        if (columns === "" && a.operation === "get")
          return "Error: No public value-name. Use read_routeros_settings with get_all=true.";
        return "Error: Unsupported menu and operation.";
      }
      const diagnostic = diagnosticFields[path];
      const fixed = fixedReadFields[path];
      const cloudBackup = a.menu === "/system/backup/cloud" && !!fixed;
      const certificateLog = a.menu === "/certificate" && fixed?.values === "progress";
      const renewal = path === "/system/license/renew";
      const ovpnTransfer = fixed?.action === "ovpn-import" || fixed?.action === "ovpn-export";
      const transfer =
        a.menu === "/system/package/update" &&
        (a.operation === "download" || a.operation === "install");
      const peerMenu: string = a.menu;
      const peerFields =
        a.operation === "pair" && (peerMenu === "/cmr/client" || peerMenu === "/cmr/device")
          ? cmrPairFields[peerMenu]
          : undefined;
      const throughput =
        a.menu === "/tool" && Object.hasOwn(throughputFields, a.operation)
          ? throughputFields[a.operation as keyof typeof throughputFields]
          : undefined;
      const summary = throughput
        ? { operation: a.operation, values: throughput.join(" ") }
        : peerFields
          ? { operation: a.operation, values: peerFields.join(" ") }
          : transfer
            ? { operation: a.operation, values: packageProgressFields }
            : summaryFields[a.menu]?.operation === a.operation
              ? summaryFields[a.menu]
              : undefined;
      const history = wifiHistoryFields[path];
      const scan = radioScanFields[path];
      const link = linkSampleFields[path];
      const radio = scan?.tool === "sample_routeros_radio";
      const provisioning = summary?.operation === "provision";
      const modemRead = a.operation === "at-chat" || a.operation === "esim-id";
      const dashboard = !!history || summary?.operation === "show";
      const wifiDashboard = dashboard && a.menu === "/interface/wifi/dashboard";
      const monitoring =
        a.operation === "monitor" ||
        a.operation === "monitor-traffic" ||
        !!diagnostic ||
        !!scan ||
        !!link ||
        !!history ||
        !!summary ||
        !!fixed;
      const monitor =
        a.operation === "monitor-traffic"
          ? trafficMonitorFields[a.menu]
          : a.operation === "monitor"
            ? monitorFields[a.menu]
            : undefined;
      const installation = summary?.operation === "check-installation";
      const hardware = dedicatedOperations.get(path) === "run_routeros_hardware_task" && !!summary;
      const mesh = summary?.operation === "traceroute";
      const pushButton = summary?.operation === "push-button";
      const pairing = !!peerFields || pushButton;
      const progressPrefix = fixed?.action === "create" || renewal || pushButton ? "request." : "";
      const fixedOutput = !!fixed || installation || (diagnostic && !diagnostic.durationMs);
      const dhcp = a.operation === "reset" ? dhcpPath(a.menu) : undefined;
      const definition = a.operation === "reset" ? dhcpDefinitionReset(a.menu) : undefined;
      const ndReset = a.operation === "reset" ? ndResets[a.menu] : undefined;
      const multicastReset = a.operation === "reset" ? multicastResets[a.menu] : undefined;
      const listReset = a.operation === "reset" ? listResets[a.menu] : undefined;
      const queue = a.operation === "reset" ? queueResets[a.menu] : undefined;
      const dnsReset = a.operation === "reset" ? dnsResets[a.menu] : undefined;
      const linkReset = a.operation === "reset" ? linkResets[a.menu] : undefined;
      const poolReset =
        a.operation === "reset" && a.menu === "/ipv6/pool"
          ? await ipv6PoolReset(ctx.device)
          : undefined;
      const member =
        a.menu === "/zerotier/controller/member" &&
        (a.operation === "edit" || a.operation === "set");
      if (a.menu === "/certificate" && a.operation === "reset" && a.field === "pem")
        return resetPemHelp;
      if (a.menu === "/certificate" && a.operation === "set" && a.field === "pem")
        return certificatePemHelp;
      if (a.menu === "/ip/cloud/back-to-home-file" && a.operation === "reset")
        return "Error: ARM64 CHR 7.26rc4 advertised reset but failed to generate a share key. Use manage_back_to_home_file with action=set to edit the same link, or create a disabled copy for a new link.";
      const alternatives = alternateEditors(a.menu, a.operation);
      const [alternate, ...additional] = alternatives;
      const selected = a.field
        ? alternatives.find((entry) => entry.fields.includes(a.field!))
        : undefined;
      const authorization = member && selected;
      const setter = selected
        ? selected.tool
        : Object.hasOwn(dedicatedEditFields, a.menu)
          ? a.operation === "edit" || a.operation === "set"
            ? dedicatedOperations.get(`${a.menu}/set`)
            : a.operation === "comment" || a.operation === "unset"
              ? dedicatedOperations.get(path)
              : undefined
          : undefined;
      const nested = a.operation === "add" ? nestedAddFields[a.menu] : undefined;
      const creator =
        a.operation === "add" && (nested || Object.hasOwn(dedicatedAddFields, a.menu))
          ? dedicatedOperations.get(path)
          : undefined;
      const fantasyReset = path === "/routing/fantasy/reset";
      const directReset =
        fantasyReset || path === "/file/reset" ? dedicatedOperations.get(path) : undefined;
      const variableReset =
        path === "/system/script/environment/reset" ? dedicatedOperations.get(path) : undefined;
      const tool = creator ?? setter ?? directReset ?? variableReset;
      const editor = setter && !selected ? dedicatedEditFields[a.menu] : undefined;
      let spec: FieldList | undefined;
      if (readNames) spec = {}; // Read columns are literal names and may contain spaces.
      else if (monitoring)
        spec = link ?? scan ?? fixed ?? history ?? summary ?? diagnostic ?? monitor;
      else if (selected) spec = { values: selected.fields.join(" ") };
      else if (a.operation === "add")
        spec = creator ? (nested ?? dedicatedAddFields[a.menu]) : rowAddFields[a.menu];
      else if (a.operation === "reset")
        spec = variableReset
          ? { values: "value" }
          : directReset
            ? fantasyReset
              ? dedicatedSetFields(a.menu)
              : dedicatedEditFields[a.menu]
            : resetFields[a.menu];
      else if (a.operation === "comment") {
        if (setter || supportsRowEdit(a.menu, "comment")) spec = { values: "comment" };
      } else if (a.operation === "unset") spec = editor ?? rowEditFields[a.menu];
      else if (a.operation === "edit" && editorFields.has(a.menu))
        spec = dedicatedEditFields[a.menu] ?? rowEditFields[a.menu] ?? globalSetFields[a.menu];
      else if (a.operation === "set")
        spec = setter
          ? dedicatedSetFields(a.menu)
          : (rowSetFields[a.menu] ?? globalSetFields[a.menu]);
      if (!spec) return runtimeRowHelp(a, ctx);
      const { values, switches, unset } = fieldsOf(
        spec,
        a.operation === "add" || a.operation === "reset",
      );
      const schema = tool ? ctx.tools?.schema(tool) : undefined;
      type Property = {
        type?: string;
        properties?: Record<string, Property>;
        const?: string;
        enum?: unknown[];
        oneOf?: { properties: Record<string, Property>; required?: string[] }[];
      };
      const inputs = schema?.properties as Record<string, Property> | undefined;
      const section = nested?.kind ? "target" : "request";
      const tag = nested?.action ? "action" : nested?.kind ? "kind" : "menu";
      const selector = nested?.action ?? nested?.kind ?? a.menu;
      const variant = nested
        ? inputs?.[section]?.oneOf?.find((v) => v.properties[tag]?.const === selector)
        : undefined;
      const credentials =
        a.operation === "add"
          ? creationCredentials[a.menu]
          : a.operation === "set"
            ? editableCredentials[a.menu]
            : a.operation === "reset"
              ? resetCredentials[a.menu]
              : undefined;
      const appFields =
        a.menu === "/app" && (a.operation === "edit" || a.operation === "set")
          ? Object.keys(appDefinitionFields)
          : [];
      const cmrFields =
        a.menu === "/cmr/alert" && (a.operation === "add" || a.operation === "set")
          ? Object.keys(cmrActionFields)
          : [];
      // Both CAPsMAN interface pages omit the datapath prefix in the CLI reference.
      const capsInterface =
        a.menu === "/caps-man/interface" || a.menu === "/caps-man/actual-interface-configuration";
      const names = (
        readNames ??
        (a.operation === "unset"
          ? unset
          : [...values, ...switches, ...Object.keys(credentials ?? {}), ...cmrFields, ...appFields])
      ).filter(
        (k) =>
          (a.field === undefined ||
            a.field === k ||
            (capsInterface && k === `datapath.${a.field}`)) &&
          (a.operation !== "edit" || selected || editorFields.get(a.menu)?.has(k)),
      );
      if (!names.length) return "Error: Field is outside this operation's allowlist.";
      const fileEdit =
        setter && a.menu === "/file" && (a.operation === "edit" || a.operation === "set");
      const fileAction = (name: string) => ({ action: name === "contents" ? "write" : "rename" });
      const legacyMdb =
        a.live &&
        a.menu === "/interface/bridge/mdb" &&
        mdbPortField(await routerOSVersion(ctx.device)) === "ports";
      const vxlanVrf =
        a.live && a.menu === "/interface/vxlan"
          ? vxlanVrfField(await routerOSVersion(ctx.device))
          : "vtep-vrf";
      const nativeField = (name: string) =>
        name === "vtep-vrf"
          ? vxlanVrf
          : legacyMdb && (name === "interface" || name === "on-interface")
            ? name.replace("interface", "ports")
            : name;
      let available: Set<string> | undefined;
      if (a.live && fixedOutput)
        return "Error: This diagnostic has no proplist completion. Use live=false for documented output fields.";
      // Singletons project print as-value on the device. Only get exposes individual names.
      const source = table && a.operation === "print" ? "print proplist" : "get value-name";
      if (a.live && readNames) {
        available =
          (crs && chipNames) ||
          (await inspectFieldNames(
            `${cli(a.menu)} ${source}=`,
            ctx,
            new Set(readNames.map(nativeField)),
          ).catch(() => undefined));
        if (!available?.size)
          return `Error: No public ${source} completions verified on this target. Use live=false for the static list.`;
      } else if (a.live && (a.operation === "unset" || a.operation === "edit" || monitoring)) {
        try {
          available = await inspectFieldNames(
            `${cli(a.menu)} ${a.operation} ${monitoring ? "proplist" : "value-name"}=`,
            ctx,
          );

          if (!available.size) return `Error: No ${a.operation} fields recognized on this target.`;
        } catch {
          return `Error: Could not inspect target ${a.operation} fields.`;
        }
      } else if (a.live) {
        available = await inspectArguments(path, ctx);
        if (!available) return "Error: Could not inspect target fields.";
        if (!available.size) return "Error: No argument names recognized on this target.";
      }
      const boardValues =
        !reading && a.menu === routerBootMenu && a.field && available?.has(a.field)
          ? await routerBootChoices(a.field, ctx, a.operation === "reset" ? "reset" : "set")
          : undefined;
      const details = new Map<string, { type: string; mandatory: number; since: string | null }>();
      let warning: string | undefined;
      if (a.reference) {
        try {
          const { withLibrary, libraryPath } = await import("../atlas/library");
          const dbPath = libraryPath();
          if (!dbPath) throw new Error("Missing library");
          await withLibrary((db) => {
            const rows = db
              .query(`SELECT f.name,f.raw_type AS type,f.mandatory,
 (SELECT ros_version FROM command_versions WHERE command_path=?||'/'||f.name AND ros_version NOT GLOB '*[a-z]*' ORDER BY CAST(substr(ros_version,3) AS INTEGER),length(ros_version),ros_version LIMIT 1) AS since
 FROM cliref_entries e JOIN cliref_pages p ON p.id=e.page_id JOIN cliref_fields f ON f.entry_id=e.id
 WHERE e.source_path=? AND p.manual_version='7.25' AND (f.field_kind=? OR (?=1 AND f.field_kind='Read-only Argument'))`)
              .all(
                path,
                monitoring ? path.slice(1) : a.menu.slice(1),
                monitoring ? "Read-only Argument" : "Argument",
                Number(reading),
              ) as {
              name: string;
              type: string;
              mandatory: number;
              since: string | null;
            }[];
            for (const r of rows) details.set(r.name, r);
            if (capsInterface) {
              for (const name of names) {
                if (!name.startsWith("datapath.") || details.has(name)) continue;
                const short = details.get(name.slice("datapath.".length));
                if (short) details.set(name, short);
              }
            }
          }, dbPath);
          if (!details.size) warning = "No matching CLI metadata in the installed reference.";
        } catch {
          warning = "Local Rosetta reference unavailable. Showing static field names.";
        }
      }
      if (readNames) {
        const get = a.operation === "get";
        return JSON.stringify({
          path,
          read: {
            tool: table ? "read_routeros_table" : "read_routeros_settings",
            fixed_arguments: { menu: a.menu },
            crs:
              chip && !a.live && !a.field
                ? { tool: "read_routeros_settings", fields: crsFields }
                : undefined,
            x86:
              health && !a.live && !a.field
                ? { tool: "read_routeros_settings", fields: x86HealthFields.split(",") }
                : undefined,
            input: get
              ? table
                ? "Select one public value_name and a stable row id. Status-only fields return a boolean."
                : "Select one public value_name."
              : "Pass up to 64 names in fields.",
          },
          completion: a.live ? source : undefined,
          warning,
          reference: a.reference ? "7.25" : undefined,
          fields: names.map((name) => ({
            name,
            input_key: get ? "value_name" : "fields",
            status_only: flags?.includes(name) || undefined,
            advertised: available?.has(nativeField(name)),
            type: flags?.includes(name) ? "boolean" : details.get(name)?.type,
          })),
        });
      }
      let guidance: string | undefined;
      if (link)
        guidance = `Set authorized_network=true only on an authorized local network. ${
          link.action === "romon-ping"
            ? "Supply the known peer in request.mac. Set request.as_value=true for structured timings."
            : link.action === "w60g-count"
              ? "Scanning drops the link. Verify independent management first. Supply request.id and optionally request.proplist for radio metrics."
              : "By default only the observation count is returned. Set request.proplist to explicitly include selected columns."
        }`;
      else if (mesh)
        guidance =
          "Verify the local network and set authorized_network=true. Supply a known destination in request.mac.";
      else if (throughput)
        guidance =
          "Use an authorized target. Measurements generate traffic and can saturate a link. Set as_value=true for a JSON snapshot. File output can end at setup or zero rates and returns only a sample receipt.";
      else if (peerFields)
        guidance =
          a.menu === "/cmr/client"
            ? "Pairing grants access. Confirm the exact active or sole pending controller address."
            : "Pairing grants access. Review one device ID or verify request.labels membership and omit credentials and ID.";
      else if (pairing)
        guidance =
          "Physical pairing can grant access. Review every selected interface and private log in the full preview. A discovery sample cannot confirm pairing.";
      else if (summary?.operation === "firmware-upgrade")
        guidance =
          "Keep upgrade=false for a version check. Review the source and verify backups before installing.";
      else if (summary?.operation === "align" || summary?.operation === "cable-test")
        guidance = "The link can drop. Verify independent management before confirming.";
      else if (fixed?.operation === "wizard")
        guidance =
          "The wizard creates a rule. Confirm an unused, unreferenced review chain and inspect the stored rule before attaching it.";
      else if (transfer)
        guidance =
          "A sample may precede download or reboot. Verify firmware_status after reconnecting. Scheduled installs do not return progress.";
      else if (path === "/system/device-mode/update")
        guidance =
          "Physical confirmation is required. A sample or file can end the request early and consume an attempt. Do not power cycle based on a sample or retry a pending request.";
      else if (cloudBackup)
        guidance =
          "Confirm the exact transfer and any progress_file and append mode. Download by id or secret_download_key_ref. For a key use duration, omit once, without_paging and append. Restore reboots the router. Verify recovery before replacing, restoring or removing.";
      else if (summary?.operation === "quick")
        guidance =
          "Select only authorized interfaces and set confirm=true. Addresses are opt-in. Frame contents are excluded.";
      else if (path === "/disk/copy")
        guidance =
          "Copy overwrites the destination. Confirm both idle slots, byte count and offsets. Logging progress can interrupt the copy and requires allow_partial=true. Check the destination before retrying.";
      else if (ovpnTransfer)
        guidance =
          "Use request.file for the private profile and request.progress_file for the separate text log. The tool returns a verified receipt. Keep both files private.";
      else if (path === "/disk/format")
        guidance =
          "Formatting erases data. Verify the slot and backup before confirming. Inspect the disk after any interrupted operation.";
      else if (fixed && a.menu === "/certificate")
        guidance =
          a.operation === "enable-ssl-certificate"
            ? "Legacy progress only. Modern add-acme returns a local .id. Verify issuance independently."
            : fixed.values === ".id"
              ? "Confirm the exact operation. Check the returned local record and its issuance status."
              : "Signing and CSR generation can continue after sampling ends. Check the certificate store or CSR files before retrying.";
      else if (renewal)
        guidance =
          "Confirm the current system ID and license level. Check the account before retrying.";
      else if (provisioning)
        guidance =
          "Carrier codes may be single-use. Confirm the modem and activation choices. Private files store selected identifiers unmasked. Never retry automatically.";
      else if (modemRead)
        guidance =
          a.operation === "esim-id"
            ? "Only eid_suffix is returned."
            : "Choose signal or firmware, or one allowed diagnostic input.";
      else if (a.operation === "info" && diagnostic)
        guidance = "Serial, IMSI and ICCID are masked. Select user-command only with user_command.";
      else if (
        (a.menu === wirelessSniffer || a.menu === wirelessSnooper) &&
        (a.operation === "set" || a.operation === "edit")
      )
        guidance = radioSettingsHelp;
      else if (a.operation === "sniff")
        guidance =
          "One aggregate sample only. Repeat the isolated radio id in confirm_test_radio. Requires headers only, single channel, no file or streaming and an empty buffer.";
      else if (a.operation === "flat-snoop" || a.operation === "sniffer")
        guidance = `Disruptive. Repeat the action and id in confirm_target for an authorized local radio. ${
          a.operation === "sniffer"
            ? "Only size and type are available. show_frame is fixed to no."
            : a.menu === "/interface/wifi"
              ? "filter_type defaults to frequency. Select bsss or stas for signal metrics."
              : "Use the legacy wireless interface id. Select channel and load metrics with proplist."
        }`;
      else if (scan)
        guidance =
          scan.tool === "scan_wireless_networks"
            ? "Scanning can interrupt service. Specify the interface name and confirm=true. A saved report can contain network identifiers."
            : path === "/caps-man/interface/scan"
              ? "Scanning can interrupt service. Repeat the action, id and any save_file in confirm_target. Only signal metrics are requested."
              : a.operation === "scan"
                ? "Scanning can interrupt service. Repeat the action and id in confirm_target. Carrier details are opt-in."
                : radio
                  ? "Disruptive. Specify range in MHz and confirm_target with the action and id."
                  : "Disruptive. Confirm with confirm=true and put channel first in proplist.";
      else if (history)
        guidance =
          "Wi-Fi history requires request.authorized_network=true. Client identifiers are opt-in.";
      if (guidance) warning = [warning, guidance].filter(Boolean).join(" ");
      return JSON.stringify({
        path,
        file_output: diagnosticFileActions.has(path)
          ? {
              tool: "save_routeros_diagnostic",
              action: path,
              once: true,
              ...(path === "/interface/ppp-client/info"
                ? {
                    selector_key: "id",
                    columns: diagnosticFileActions.get(path)!.values.split(" "),
                  }
                : {}),
            }
          : summary?.operation === "cable-test" || summary?.operation === "firmware-upgrade"
            ? {
                tool: "run_routeros_hardware_task",
                action: path,
                once: true,
                ...(summary.operation === "firmware-upgrade" ? { upgrade: false } : {}),
              }
            : transfer
              ? {
                  tool: dedicatedOperations.get(path),
                  once: true,
                  confirmation: "confirm_file",
                  immediate_only: true,
                }
              : certificateLog ||
                  throughput ||
                  renewal ||
                  pushButton ||
                  provisioning ||
                  path === "/system/device-mode/update"
                ? {
                    tool: dedicatedOperations.get(path),
                    input_key: `${progressPrefix}progress_file`,
                    append_key: `${progressPrefix}append`,
                    confirmation: pushButton ? "confirm_target" : `${progressPrefix}confirm_file`,
                    ...(certificateLog
                      ? { legacy_only: a.operation === "enable-ssl-certificate" }
                      : { sample_only: true }),
                  }
                : cloudBackup || ovpnTransfer || path === "/disk/copy"
                  ? {
                      tool: dedicatedOperations.get(path),
                      input_key: cloudBackup ? "progress_file" : "request.progress_file",
                      append_key: cloudBackup ? "append" : "request.append",
                      confirmation: "confirm_target",
                      ...(path === "/disk/copy" ? { allow_partial: true } : {}),
                    }
                  : undefined,
        monitor: monitoring
          ? {
              tool:
                scan?.tool ??
                dedicatedOperations.get(path) ??
                (diagnostic || a.operation === "monitor-traffic"
                  ? "diagnose_routeros_item"
                  : "monitor_routeros_item"),
              action:
                radio ||
                diagnostic ||
                dashboard ||
                installation ||
                hardware ||
                summary?.operation === "monitor-peers" ||
                path === "/disk/monitor-traffic"
                  ? path
                  : undefined,
              fixed_arguments:
                scan?.tool === "scan_wireless_networks"
                  ? { driver: a.menu === "/interface/wifi" ? "wifi" : "wireless" }
                  : link
                    ? { request: { action: link.action } }
                    : dashboard || pairing
                      ? { request: { action: path } }
                      : mesh
                        ? { request: { action: "mesh-status" } }
                        : installation || radio || hardware
                          ? {
                              action: path,
                              upgrade:
                                summary?.operation === "firmware-upgrade" ? false : undefined,
                            }
                          : fixed?.action
                            ? { request: { action: fixed.action, as_value: true } }
                            : modemRead
                              ? {
                                  as_value: true,
                                  interface_type:
                                    a.menu === "/interface/ppp-client" ? "ppp-client" : "lte",
                                  metric: a.operation === "esim-id" ? "eid_suffix" : undefined,
                                }
                              : fixed?.operation
                                ? { request: { operation: fixed.operation, as_value: true } }
                                : fixed
                                  ? {
                                      as_value: true,
                                      mode: fixed.mode,
                                      action: cloudBackup
                                        ? a.operation.replace("-file", "")
                                        : undefined,
                                    }
                                  : undefined,
              id_required: link
                ? !!link.selector
                : summary || history
                  ? wifiDashboard || hardware || mesh || provisioning
                  : scan
                    ? scan.selector === "id"
                    : modemRead ||
                      (cloudBackup && a.operation === "remove-file") ||
                      (!fixed && !monitor?.singleton && !monitor?.selector),
              selector_key: link
                ? link.selector
                : throughput
                  ? "address"
                  : peerFields
                    ? a.menu === "/cmr/client"
                      ? "request.controller_address"
                      : "request.id"
                    : wifiDashboard || mesh
                      ? "request.id"
                      : summary?.operation === "quick"
                        ? "interface"
                        : pairing
                          ? "request.interface"
                          : hardware || provisioning || a.operation === "info"
                            ? "id"
                            : summary?.operation === "check"
                              ? "dst_ip"
                              : (scan?.selector ?? fixed?.selector ?? monitor?.selector),
            }
          : undefined,
        alternative: !setter ? alternate : undefined,
        reset: variableReset
          ? {
              tool: variableReset,
              id_required: true,
              selector_key: "request.name",
              fixed_arguments: { request: { action: "variable", reset: true } },
              warning:
                "Confirm reset-variable, ID, exact name and new non-secret scalar separated by spaces. RouterOS infers the type. Comments are ignored.",
            }
          : directReset
            ? {
                tool: directReset,
                selector_key: fantasyReset ? "id" : "source",
                fixed_arguments: { action: "reset" },
                id_required: fantasyReset,
                warning: fantasyReset
                  ? "Use a disabled lab rule only. Reset forces disabled=true. Omitted settings can remain unchanged. CHR 7.26rc4 does not return offset. Preview before confirming."
                  : "Supply source and destination, contents or both. Omit contents to preserve them. Empty text truncates the file. Type changes are ignored by RouterOS. Preview before confirming.",
              }
            : a.operation === "reset"
              ? {
                  tool: "reset_routeros_properties",
                  id_required: !Object.hasOwn(resetSettingsFields, a.menu),
                  required:
                    definition?.required ??
                    poolReset?.required ??
                    multicastReset?.required ??
                    ndReset?.required ??
                    listReset?.required ??
                    dnsReset?.required ??
                    linkReset?.required ??
                    queue?.required,
                  warning:
                    definition?.warning ??
                    poolReset?.warning ??
                    multicastReset?.warning ??
                    (a.menu === "/routing/settings" ? routingResetWarning : undefined) ??
                    bgpWarnings[a.menu] ??
                    policyWarnings[a.menu] ??
                    ospfResetWarnings[a.menu] ??
                    (a.menu === "/routing/rip/instance" ? ripResetWarning : undefined) ??
                    (filterLists.includes(a.menu) ? filterListWarning : undefined) ??
                    ndReset?.warning ??
                    listReset?.warning ??
                    dnsReset?.warning ??
                    linkReset?.warning ??
                    queue?.warning ??
                    (a.menu === databaseMenu ? databaseWarning : undefined) ??
                    cmrResetWarnings[a.menu] ??
                    resetWarnings[a.menu] ??
                    hardwareResetWarning(a.menu) ??
                    accessWarnings[a.menu] ??
                    "Omitted properties can revert to device defaults.",
                }
              : undefined,
        add: creator
          ? {
              tool: creator,
              confirmation: nested?.action ? inputs?.confirm_target : undefined,
              fixed_arguments: nested?.action
                ? { request: { action: selector } }
                : nested
                  ? { confirm_menu: a.menu, [section]: { [tag]: selector } }
                  : dedicatedAddFields[a.menu]?.fixed,
              required_inputs:
                variant?.required?.filter((k) => k !== tag).map((k) => `${section}.${k}`) ??
                dedicatedAddFields[a.menu]?.requiredInputs,
              required: schema?.required,
              available: ctx.tools ? !!schema : undefined,
            }
          : undefined,
        edit: setter
          ? {
              tool: setter,
              menu: a.menu,
              selector_key: selected ? selected.selector : editor?.selector,
              alternative: selected ? undefined : alternate,
              additional_alternatives: !selected && additional.length ? additional : undefined,
              authorization_tool: member && !authorization ? "manage_zerotier_member" : undefined,
              fixed_arguments:
                fileEdit && names.length === 1
                  ? fileAction(names[0]!)
                  : (selected?.fixed_arguments ?? editor?.fixed),
              required: schema?.required,
              available: ctx.tools ? !!schema : undefined,
              input:
                setter === "configure_poe_settings"
                  ? "Supply the exact field in properties. Check the installed power supply and preview before repeating confirm_target. Long cable mode also requires acknowledge_reduced_protection when enabled."
                  : setter === "manage_poe_port"
                    ? "Use the same exact output name in port and confirm_port. Repeat voltage in confirm_voltage. Include the ping address when enabling the watchdog. Use fixed_arguments for the Ethernet menu."
                    : member
                      ? authorization
                        ? "Supply the 16-digit network ID, node address, authorized and confirm_target. Check the current controller first."
                        : "Supply id, the current network name and zt_address. Use new_network and new_zt_address only on disabled, unauthorized members. Query field=authorized for the separate authorization tool."
                      : a.menu === "/routing/route"
                        ? "Supply route_id and dst_address from the same static row with action=set. Pass names in unset to clear fields. Preview before confirming."
                        : a.menu === "/tool/netwatch"
                          ? "Supply the current host and the stable id for duplicate hosts. Set a replacement using input_key, or pass field names in unset. Supply type for type-specific options. Review saved scripts before setting confirm_scripts=true."
                          : a.operation === "unset"
                            ? "Supply the listed names in unset with the stable id and fixed_arguments. Review the change before confirming."
                            : selected?.selector || editor?.selector
                              ? "Use selector_key for the current target and input_key for its replacement value. Include fixed_arguments from the selected field or the editor when present. Check the tool schema for required inputs and confirmations."
                              : "Use the dedicated tool with the listed input_key. Check its schema for required inputs. Do not send menu or properties.",
            }
          : a.operation === "edit" || alternate
            ? {
                alternative: alternate,
                tool: rowEditFields[a.menu] ? "edit_routeros_item" : "configure_routeros_settings",
                menu: a.menu,
                selector: rowEditFields[a.menu]
                  ? "Use the stable .id as id and confirm_target as menu + space + id."
                  : "Repeat menu in confirm_menu.",
                input:
                  "Use one properties entry with the value-name as key and the replacement as value. This uses set or comment without opening an editor.",
              }
            : undefined,
        warning,
        reference: a.reference ? "7.25 (since is earliest observed stable release)" : undefined,
        fields: names.map((name) => {
          const r = details.get(name);
          if (monitoring)
            return {
              name,
              input_key: fixedOutput
                ? undefined
                : dashboard || mesh || pairing || link
                  ? "request.proplist"
                  : "proplist",
              advertised: available?.has(name),
              type: r?.type,
              since: r?.since,
            };
          if (appFields.includes(name))
            return {
              name,
              input_key: appDefinitionFields[name],
              type:
                name === "yaml"
                  ? "object"
                  : name === "container-command-lines"
                    ? "string"
                    : "array",
              input_hint:
                "Use app_definition alone with name, current and replacement. Include the tagged image, ordered non-secret environment, ports, volumes, required_devices, devices, secrets, configs and startup options in each. Use configs=[] to remove files. Supply both devices arrays for serial port edits with identical YAML. Explicitly supply secrets: [] to remove existing declarations. Use [] for no variables. Omitted service resources are cleared. Change extra_mounts separately with identical YAML and both arrays explicit. Use [] to detach all router directories. Include depends_on and additional_services for multi-service apps. Use [] to remove other services. Only disabled custom apps matching the generated YAML are supported.",
              advertised: available?.has(name),
              sensitive: true,
              can_unset: false,
              cli_type: r?.type,
            };
          if (
            cmrFields.includes(name) ||
            (a.menu === "/cmr/alert" &&
              a.operation === "unset" &&
              Object.hasOwn(cmrActionFields, name))
          )
            return {
              ...describeCmrAction(name, a.operation),
              cli_type: r?.type,
              advertised: available?.has(name),
            };
          const key = nested?.aliases?.[name] ?? name.replaceAll(/[./-]/g, "_");
          const credential = credentials?.[name];
          const rootInput =
            nested?.action && name === "version"
              ? "version"
              : nested?.secret === name
                ? "secret"
                : undefined;
          const inputKey = variableReset
            ? "request.value"
            : (credential ??
              (nested
                ? (rootInput ?? `${section}.${key}`)
                : creator
                  ? (dedicatedAddFields[a.menu]?.aliases?.[name] ??
                    (name === "blackhole" ? "type" : key))
                  : setter || directReset
                    ? a.operation === "unset"
                      ? "unset"
                      : editorInputName(a.menu, name)
                    : undefined));
          const profileField =
            a.menu === "/interface/wifi/configuration" &&
            (a.operation === "add" || a.operation === "set") &&
            Object.hasOwn(wifiDriverFields, name)
              ? wifiDriverFields[name as keyof typeof wifiDriverFields]
              : undefined;
          const inputSchema = profileField
            ? (z.toJSONSchema(profileField, { io: "input" }) as Property)
            : setter === "configure_poe_settings"
              ? inputs?.properties?.properties?.[name]
              : nested && !rootInput
                ? variant?.properties[key]
                : inputKey
                  ? inputs?.[inputKey]
                  : undefined;
          const validator =
            a.operation === "unset" ? undefined : propertyValidators[a.menu]?.[name];
          const bgpHint =
            a.operation === "unset"
              ? undefined
              : a.menu === "/routing/bgp/instance" && name === "as"
                ? bgpConfederationAs
                : a.menu === "/routing/bgp/connection" || a.menu === "/routing/bgp/template"
                  ? bgpHints[name]
                  : undefined;
          const choice =
            creator || a.operation === "unset" ? undefined : configChoices[a.menu]?.[name];
          const credentialClear =
            (a.operation === "set" || a.operation === "unset") &&
            rowCredentialUnsets.get(a.menu)?.includes(name);
          if (credentialClear && a.operation === "unset")
            return {
              name,
              type: "string",
              input_key: "unset",
              input_hint: credentialClearHint,
              sensitive: true,
              can_unset: true,
              advertised: available?.has(name),
              cli_type: r?.type,
            };
          const netinstallHint =
            a.menu === netinstallRule && name === "mac-address" && a.operation === "unset"
              ? netinstallClearHint
              : undefined;
          const shareHint =
            a.menu !== "/ip/cloud/back-to-home-file"
              ? undefined
              : name === "expires"
                ? "Use a future date in router time or a positive whole-second interval. For never supply confirm_no_expiry=true."
                : name === "path" || name === "allow-uploads"
                  ? "Setting path keeps the original link. Uploads default to false on add or when setting path. Set allow_uploads=true only for a directory."
                  : undefined;
          return {
            name,
            input_key: inputKey,
            input_hint:
              a.menu === "/app" && creator
                ? "Supply request.name and request.image. Optional configs, command, entrypoint, healthcheck, restart, expose and metadata are generated in YAML. The tool stages the app disabled with auto-update off and verifies effective values. Confirm the exact preview target."
                : a.menu === "/container" && name === "copy-from"
                  ? "Use a stopped, unprivileged source without custom resources. Supply a new name, disabled VETH, unused root_dir and reviewed local or remote source."
                  : a.menu === "/container" && name === "privileged"
                    ? "Only false is supported. Explicitly disable privileged mode."
                    : a.menu === "/container" &&
                        !creator &&
                        (name === "file" || name === "remote-image")
                      ? "Use one source with confirm_image_source=true on a stopped unprivileged container without automatic start or restart. This does not repull. A remote change can retain file."
                      : a.menu === routerBootMenu
                        ? routerBootHint(name, a.operation === "reset")
                        : fieldChecks[a.menu] === buttonFields && name === "on-event"
                          ? "Use a reviewed saved script name with confirm_scripts=true or an empty string to clear. Allowed policies are ftp, reboot, read, write, test and romon."
                          : fieldChecks[a.menu] === buttonFields && name === "hold-time"
                            ? "Use an ordered range within 0s..1m, e.g. 3..5."
                            : a.menu === "/app/settings" && name === "app-store-urls"
                              ? "Comma-separated trusted HTTPS catalog URLs without credentials, queries or fragments. An empty string clears all custom stores."
                              : a.menu === "/app/settings" && name === "registry-mirrors"
                                ? "Comma-separated source:destination pairs. *:mirror.example.com applies to all registries. An empty string clears all mirrors."
                                : a.menu === "/file/sync" && name === "remote-address" && !nested
                                  ? "Supply 1 to 32 comma-separated unicast IP addresses and a new sync_password. Keep this rule disabled."
                                  : a.menu === "/system/health/settings" &&
                                      name === "cpu-overtemp-check"
                                    ? "Supply true to enable monitoring. This tool cannot disable overtemperature protection."
                                    : inputKey === "type" && name === "blackhole"
                                      ? "Use type=blackhole to discard traffic or type=unicast for next-hop routing."
                                      : a.menu === "/ip/dhcp-server/lease" &&
                                          inputKey === "new_server"
                                        ? "Supply the current server and id. Set new_server to the replacement server or all."
                                        : a.menu === serialRule && name === "log-file"
                                          ? `Use an unused .log or .txt file with ${nested ? "request." : ""}confirm_serial_logging=true, or an empty string to disable logging.`
                                          : a.menu === "/port/remote-access" && nested
                                            ? name === "remote-addresses"
                                              ? "Supply request.remote_port only for tcp-client, where it is required."
                                              : name === "ip-port"
                                                ? "Supply request.ip_port or its legacy alias request.tcp_port."
                                                : undefined
                                            : a.menu === macsec && name === "copy-from"
                                              ? macsecHint
                                              : a.menu === socksify && name === "copy-from"
                                                ? socksifyHint
                                                : dhcp && name === dhcpHooks[dhcp]
                                                  ? "Use a reviewed saved script name with confirm_scripts=true. Reset clears an omitted hook."
                                                  : a.menu === logActionMenu &&
                                                      name === "email-start-tls"
                                                    ? logEmailNote.trim()
                                                    : a.menu === logActionMenu && name === "script"
                                                      ? "For target=script, use a reviewed saved script name with confirm_scripts=true."
                                                      : ((credentialClear
                                                          ? credentialClearHint
                                                          : undefined) ??
                                                        netinstallHint ??
                                                        shareHint ??
                                                        bgpHint?.description ??
                                                        (dhcpAssignment(a.menu, name)
                                                          ? name === "dhcp-option-set"
                                                            ? dhcpSetHint
                                                            : dhcpOptionHint
                                                          : validator?.description)),
            fixed_arguments: variableReset
              ? { request: { action: "variable", reset: true } }
              : directReset
                ? { action: "reset" }
                : fileEdit
                  ? fileAction(name)
                  : undefined,
            input_schema: inputSchema,
            type:
              credential ||
              (!tool && validator instanceof z.ZodString) ||
              (a.menu === openflow && ["name", "controllers", "datapath-id"].includes(name)) ||
              (a.menu === selectRule && name !== "do-take" && name !== "disabled") ||
              (a.menu === socksify && ["name", "socks5-user", "socks5-server"].includes(name)) ||
              (a.menu === macsec &&
                ["cak", "ckn", "interface", "name", "profile"].includes(name)) ||
              (a.menu === macsecProfile && ["name", "ciphers"].includes(name)) ||
              (bgpHint && ["save-to", "afi", "output.redistribute"].includes(name)) ||
              isPonChange(a.menu, { [name]: true }, false) ||
              name === "copy-from" ||
              name === "place-before" ||
              (a.menu === routerBootMenu &&
                [
                  "preboot-etherboot",
                  "preboot-etherboot-server",
                  "boot-device",
                  "reformat-hold-button",
                  "reformat-hold-button-max",
                  "boot-delay",
                  "init-delay",
                ].includes(name)) ||
              (fieldChecks[a.menu] === buttonFields && name !== "enabled") ||
              (a.menu === "/app/settings" && appSources.some((key) => key === name)) ||
              (a.menu === "/file/sync" && !nested && name !== "disabled")
                ? "string"
                : tool || profileField
                  ? inputSchema?.type
                  : a.operation === "comment" || a.operation === "unset"
                    ? "string"
                    : switches.includes(name)
                      ? "boolean"
                      : choice && !choice.some((v) => /^\d+(?:\.\d+)?$/.test(v))
                        ? "string"
                        : "string | number",
            can_unset: credentialClear
              ? !setter || setter === "update_bgp_connection" || name === "ipsec-secret"
              : editor
                ? ((editor.unset ?? rowEditFields[a.menu]?.unset)?.split(" ").includes(name) ??
                  false)
                : unset.includes(name),
            cli_type: r?.type,
            enum:
              validator && !profileField
                ? undefined
                : (boardValues ??
                  inputSchema?.enum ??
                  choice ??
                  r?.type.match(/^enum \(([^)]+)\)/)?.[1]?.split(" | ")),
            since: r?.since,
            required_if: a.operation === "add" && r?.mandatory ? "creation (manual)" : undefined,
            required_on_create_7_26:
              a.operation === "add" && requiredOnCreate[a.menu]?.split(" ").includes(name)
                ? true
                : undefined,
            advertised: available?.has(nativeField(name)),
            sensitive:
              !!credential ||
              inputKey === "secret" ||
              (a.menu === "/app" &&
                (name === "environment" || name === "extra-mounts" || name === "secrets")) ||
              name === "pin" ||
              (a.menu === macsec && (name === "cak" || name === "ckn")) ||
              inputKey === "zerotier_identity_secret" ||
              name === "nv2-preshared-key" ||
              name === "management-protection-key" ||
              name === "socks5-user" ||
              name === "tcp-md5-key" ||
              name === "encryption-key" ||
              name === "sim-pin" ||
              name === "preshared-key" ||
              (a.menu === "/file" && name === "contents") ||
              (a.menu === "/container/envs" && name === "value") ||
              (a.menu === "/container" &&
                ["env", "cmd", "entrypoint", "shell", "healthcheck-cmd"].includes(name)) ||
              name === "init-string" ||
              name === "on-event" ||
              (a.menu === "/system/script" && name === "source") ||
              (a.menu === "/tool/netwatch" && name.endsWith("-script")) ||
              (name !== "token-refresh-handicap" &&
                name !== "aaa.password-format" &&
                /password|secret|passphrase|private-key|token|key-material|will-message/i.test(
                  name,
                )),
          };
        }),
      });
    },
  }),
];
