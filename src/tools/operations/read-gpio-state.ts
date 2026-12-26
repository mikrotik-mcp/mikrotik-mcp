import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label, table, report } from "./read";

const input = z.object({
  channel: label,
  kind: z.enum(["analog", "digital"]),
  samples: z.number().int().min(1).max(10).default(1),
  interval_ms: z.number().int().min(100).max(1000).default(250),
});
export const readGpioState = defineTool({
  name: "read_gpio_state",
  title: "Read GPIO state",
  description:
    "Read one analog or digital channel by name. At most ten timestamped samples. Only signal and direction fields are projected. No scripts, switching outputs or changing sensor calibration.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const samples = [];
    for (let i = 0; i < a.samples; i++) {
      if (i) await new Promise((r) => setTimeout(r, a.interval_ms));
      const values = await table(
        ctx,
        a.kind === "analog" ? "/iot gpio analog" : "/iot gpio digital",
        a.kind === "analog" ? "name,value,offset" : "name,direction,input,output",
        { name: a.channel },
        1,
      );
      samples.push({ at: Date.now(), state: values?.[0] ?? null });
      if (!values?.length) break;
    }
    return report(ctx, { kind: a.kind, samples });
  },
});
