import type { z } from "zod";
import type { Cmd } from "../core/routeros";

type InputName<K extends string> = K extends `${infer A}.${infer B}`
  ? `${InputName<A>}_${InputName<B>}`
  : K extends `${infer A}-${infer B}`
    ? `${InputName<A>}_${InputName<B>}`
    : K extends `${infer A}/${infer B}`
      ? `${InputName<A>}_${InputName<B>}`
      : K;

/** Derive optional MCP inputs from literal CLI names. Only these keys can reach Cmd. */
export function cliOptions<
  T extends Record<string, z.ZodType<string | number | boolean>>,
  const A extends Partial<Record<keyof T, string>> = {},
>(fields: T, aliases?: A) {
  const keys = Object.keys(fields).map(
    (key) => [key, aliases?.[key] ?? key.replaceAll(/[./-]/g, "_")] as const,
  );
  const schema = Object.fromEntries(keys.map(([key, name]) => [name, fields[key]!.optional()])) as {
    [K in keyof T & string as A[K] extends string ? A[K] : InputName<K>]: z.ZodOptional<T[K]>;
  };
  if (Object.keys(schema).length !== keys.length) throw new Error("Ambiguous CLI option names.");
  return {
    schema,
    names: new Map(keys.map(([key, name]) => [name, key])),
    supplied(input: Record<string, unknown>) {
      return keys.some(([, name]) => input[name] !== undefined);
    },
    append(cmd: Cmd, input: Record<string, unknown>) {
      for (const [key, name] of keys) {
        const value = input[name];
        if (typeof value === "boolean") cmd.bool(key, value);
        else if (typeof value === "string" || typeof value === "number") cmd.opt(key, value);
        else if (value !== undefined) throw new Error(`Invalid value for ${key}.`);
      }
      return cmd;
    },
  };
}
