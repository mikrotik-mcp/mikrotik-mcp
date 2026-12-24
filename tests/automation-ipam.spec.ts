import { expect, it } from "vite-plus/test";
import { planAddresses } from "../src/automation/ipam";
it("merges intersections, reserves NetBox hosts and skips network and broadcast", () => {
  const a = {
    pool: "192.168.1.0/24",
    hosts: 50,
    occupied: ["192.168.1.0/26", "192.168.1.5"],
    netbox: [{ address: "192.168.1.70/24" }],
  };
  expect(planAddresses(a)).toMatchObject({
    used: 65,
    candidates: ["192.168.1.128/26", "192.168.1.192/26"],
  });
  expect(planAddresses({ ...a, pool: "10.0.0.0/30", hosts: 1 }).candidates).toEqual([
    "10.0.0.1/32",
    "10.0.0.2/32",
  ]);
  expect(() => planAddresses({ ...a, pool: "bad" })).toThrow();
});
