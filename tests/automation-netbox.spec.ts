import { it, expect } from "vite-plus/test";
import { readNetBox } from "../src/automation/netbox";
it("rebuilds pagination from the configured origin and rejects incomplete selections", async () => {
  const url = "https://netbox.example/api/ipam/ip-addresses/?family=4";
  let i = 0;
  const result = await readNetBox(url, "Token test", async (endpoint, options) => {
    expect(new URL(endpoint).origin).toBe("https://netbox.example");
    expect(options.redirect).toBe("error");
    return Response.json({
      count: 2,
      next: i++ ? null : "https://other.invalid",
      results: [{ address: `10.0.0.${i}/24`, comment: "ignored" }],
    });
  });
  expect(result).toEqual([{ address: "10.0.0.1/24" }, { address: "10.0.0.2/24" }]);
  await expect(
    readNetBox(url, "Token test", async () => Response.json({ count: 2, next: null, results: [] })),
  ).rejects.toThrow();
});
