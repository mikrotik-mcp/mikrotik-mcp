import type { ToolModule } from "../../core/registry";
import { auditRouterosCoverage } from "./audit-routeros-coverage";
import { diffRouterosCapabilities } from "./diff-routeros-capabilities";
import { auditVlanPath } from "./audit-vlan-path";
import { preflightManagementAccess } from "./preflight-management-access";
import { explainRouteSelection } from "./explain-route-selection";
import { diagnoseClientAccess } from "./diagnose-client-access";
import { diagnoseDualStack } from "./diagnose-dual-stack";
import { measurePathMtu } from "./measure-path-mtu";
import { diagnoseLinkDegradation } from "./diagnose-link-degradation";
import { detectL2Instability } from "./detect-l2-instability";
import { forecastDhcpExhaustion } from "./forecast-dhcp-exhaustion";
import { auditHardwareOffload } from "./audit-hardware-offload";
import { explainBgpPrefix } from "./explain-bgp-prefix";
import { diagnoseOspfAdjacency } from "./diagnose-ospf-adjacency";
import { auditVrrpPair } from "./audit-vrrp-pair";
import { auditEvpnVxlan } from "./audit-evpn-vxlan";
import { verifyWanRecovery } from "./verify-wan-recovery";
import { diagnoseVpnPeer } from "./diagnose-vpn-peer";
import { traceSubscriberSession } from "./trace-subscriber-session";
import { explainWifiProvisioning } from "./explain-wifi-provisioning";
import { traceWifiRoaming } from "./trace-wifi-roaming";
import { verifyIpv6FilterPolicy } from "./verify-ipv6-filter-policy";
import { managePtpClock } from "./manage-ptp-clock";
import { managePtpPort } from "./manage-ptp-port";
import { manageSwitchQosMap } from "./manage-switch-qos-map";
import { manageZerotierMembership } from "./manage-zerotier-membership";
import { manageSwitchTxQueue } from "./manage-switch-tx-queue";
import { inspectSwitchAcl } from "./inspect-switch-acl";
import { readGpioState } from "./read-gpio-state";
import { getRouterboardUsbMode } from "./get-routerboard-usb-mode";
import { inspectSnmpConfiguration } from "./inspect-snmp-configuration";
import { analyzeLteHandover } from "./analyze-lte-handover";
export const operations: ToolModule = [
  auditRouterosCoverage,
  diffRouterosCapabilities,
  auditVlanPath,
  preflightManagementAccess,
  explainRouteSelection,
  diagnoseClientAccess,
  diagnoseDualStack,
  measurePathMtu,
  diagnoseLinkDegradation,
  detectL2Instability,
  forecastDhcpExhaustion,
  auditHardwareOffload,
  explainBgpPrefix,
  diagnoseOspfAdjacency,
  auditVrrpPair,
  auditEvpnVxlan,
  verifyWanRecovery,
  diagnoseVpnPeer,
  traceSubscriberSession,
  explainWifiProvisioning,
  traceWifiRoaming,
  verifyIpv6FilterPolicy,
  managePtpClock,
  managePtpPort,
  manageSwitchQosMap,
  manageZerotierMembership,
  manageSwitchTxQueue,
  inspectSwitchAcl,
  readGpioState,
  getRouterboardUsbMode,
  inspectSnmpConfiguration,
  analyzeLteHandover,
];
