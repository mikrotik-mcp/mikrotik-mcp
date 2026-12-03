import { verifyManagedWhatsAppImage, verifyWhatsAppReady } from "./access";
import { readWhatsAppUsage } from "./usage";
import { ProxyFileError } from "../core/proxy-files";
import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { permitted, readProxyContainer } from "../observability/proxy-service";
export interface WhatsAppService {
  configured: boolean;
  accessConfigured: boolean;
  portalUrl?: string;
  leaseSeconds?: number;
  metricsConfigured: boolean;
  capabilities: { start: boolean; stop: boolean };
  endpoint?: { host: string; chatPort: number; mediaPort: number };
  container?: { name: string; state: string; interface: string };
}

export async function readWhatsAppService(device: string): Promise<WhatsAppService> {
  function guard() {
    try {
      assertDeviceAccess([device], "get_whatsapp_proxy_service", "READ");
      assertDeviceAccess([device], "get_container", "READ");
    } catch {
      throw new ProxyFileError(403, "WhatsApp service is outside the current device scope.");
    }
  }
  guard();
  const config = getDevice(device).whatsapp;
  const service: WhatsAppService = {
    configured: !!config,
    accessConfigured: false,
    metricsConfigured: !!config?.usageDirectory,
    capabilities: {
      start: false,
      stop: !!config && permitted(device, "stop_container"),
    },
  };
  if (config) {
    const container = await readProxyContainer(device, config.containerName);
    service.container = {
      name: container.name,
      state: container.state,
      interface: container.interface,
    };
    if (
      config.accessDirectory &&
      container.state.split(", ").includes("stopped") &&
      permitted(device, "start_container")
    ) {
      try {
        await verifyManagedWhatsAppImage(device);
        service.capabilities.start = true;
      } catch {
        /* Missing positive evidence must disable the managed start control. */
      }
    }
    if (config.accessDirectory && container.state.split(", ").includes("running")) {
      try {
        const [reading, root] = await Promise.all([
          readWhatsAppUsage(device, container),
          verifyManagedWhatsAppImage(device),
        ]);
        if (
          reading.portalLeaseSeconds !== null &&
          (await verifyWhatsAppReady(device, root, reading.live.sampledAt))
        ) {
          const host = config.publicHost.includes(":")
            ? `[${config.publicHost}]`
            : config.publicHost;
          service.accessConfigured = true;
          service.portalUrl = new URL(`https://${host}:${config.portalPort}/`).href;
          service.leaseSeconds = reading.portalLeaseSeconds;
        }
      } catch {
        // A missing mount, legacy image or unavailable snapshot cannot attest a working access portal.
      }
    }
    service.endpoint = {
      host: config.publicHost,
      chatPort: config.chatPort,
      mediaPort: config.mediaPort,
    };
  }
  guard();
  if (config !== getDevice(device).whatsapp)
    throw new ProxyFileError(409, "The WhatsApp device configuration changed.");
  return service;
}
