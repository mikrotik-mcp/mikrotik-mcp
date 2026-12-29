import { useState } from "react";
import { SecretInput, MultiSelect, Field, NumberInput, Select, TextInput } from "../kit";

export interface Parameter {
  not?: Record<string, unknown>;
  type?: string;
  const?: string | boolean;
  items?: Parameter;
  oneOf?: FormSchema[];
  description?: string;
  enum?: string[];
  anyOf?: Parameter[];
  minimum?: number;
  maximum?: number;
  default?: string | boolean | number;
  format?: string;
  maxLength?: number;
}
export interface FormSchema {
  properties: Record<string, Parameter>;
  required?: string[];
  credentialMenus?: Record<string, string[]>;
  menuFields?: Record<string, { values?: string; switches?: string; unset?: string }>;
}
export type Values = Record<string, unknown>;

function Control({
  name,
  field,
  value,
  change,
}: {
  name: string;
  field: Parameter;
  value: unknown;
  change: (v: unknown) => void;
}) {
  const hint = field.default === undefined ? "Choose…" : `Default · ${field.default}`;
  if (field.items) {
    const fixed = field.items.const;
    const entries = Array.isArray(value) ? value : [];
    if (field.items.type === "integer")
      return (
        <TextInput
          label={name}
          value={entries.join(",")}
          placeholder="Comma-separated numbers"
          onChange={(v) =>
            change(v ? v.split(",").map((n) => (n.trim() ? Number(n) : "")) : undefined)
          }
        />
      );
    return (
      <MultiSelect
        label={name}
        placeholder="Add a value"
        options={typeof fixed === "string" ? [{ value: fixed, label: fixed }] : []}
        allowCustom={fixed === undefined}
        value={entries}
        onChange={(v) => change(v.length ? v : undefined)}
      />
    );
  }
  if (
    field.type === "string" &&
    /password|secret|passphrase|dpp[-_]uri|mtik[-_]key|nv2[-_]preshared[-_]key|management[-_]protection[-_]key|^socks5-user$|^cak$|^ckn$|^paypal_signature$|^value$|^data_hex$|^url$/i.test(
      name,
    )
  )
    return (
      <SecretInput
        label={name}
        value={typeof value === "string" ? value : ""}
        onChange={(v) => change(v || undefined)}
      />
    );
  if (field.enum || field.type === "boolean") {
    const choices = field.enum ?? (field.const === true ? ["true"] : ["true", "false"]);
    return (
      <Select
        label={name}
        value={typeof value === "boolean" || typeof value === "string" ? String(value) : ""}
        placeholder={hint}
        size="md"
        options={[
          { value: "", label: hint },
          ...choices.map((v) => ({
            value: v,
            label: field.type === "boolean" ? (v === "true" ? "Yes" : "No") : v,
          })),
        ]}
        onChange={(v) => change(v === "" ? undefined : field.type === "boolean" ? v === "true" : v)}
      />
    );
  }
  if (field.type === "integer")
    return (
      <NumberInput
        allowEmpty
        label={name}
        value={typeof value === "number" ? value : null}
        min={field.minimum}
        max={field.maximum}
        placeholder={field.default === undefined ? undefined : hint}
        onChange={(v) => change(v ?? undefined)}
      />
    );
  const numeric = field.anyOf?.some((v) => v.type === "integer");
  return (
    <TextInput
      mono
      label={name}
      value={typeof value === "string" || typeof value === "number" ? String(value) : ""}
      autoComplete="off"
      maxLength={field.maxLength}
      placeholder={
        typeof field.const === "string"
          ? field.const
          : (field.format ?? (name === "path" ? "/ip/dns" : undefined))
      }
      onChange={(v) => change(!v ? undefined : numeric && /^\d+$/.test(v) ? Number(v) : v)}
    />
  );
}

/** RouterOS requests use a discriminator (action, menu, metric or kind) to select a field set. */
function Variant({
  variants,
  value,
  onChange,
}: {
  variants: FormSchema[];
  value: Values;
  onChange: (next: Values) => void;
}) {
  const key = Object.keys(variants[0]!.properties)[0]!;
  const options = variants.flatMap((v) => {
    const f = v.properties[key]!;
    return (f.enum ?? [String(f.const)]).map((option) => ({
      label: option,
      value: option,
      schema: v,
    }));
  });
  const active = options.find((o) => o.value === value[key]);
  const fields = Object.fromEntries(
    Object.entries(active?.schema.properties ?? {}).filter(([k]) => k !== key),
  );
  return (
    <div className="grid gap-3">
      <Select
        label={key}
        placeholder={`Choose ${key}`}
        options={options}
        value={active?.value}
        onChange={(v) => onChange({ [key]: v })}
      />
      {active && (
        <RouterosFields
          key={active.value}
          schema={{ ...active.schema, properties: fields }}
          values={value}
          onChange={onChange}
        />
      )}
    </div>
  );
}

/** Only show properties allowed for this menu and distinguish switches from text values. */
function Properties({
  spec,
  values,
  onChange,
}: {
  spec: NonNullable<FormSchema["menuFields"]>[string];
  values: Values;
  onChange: (next: Values | undefined) => void;
}) {
  const switches = spec.switches?.split(" ") ?? [];
  const names = [...(spec.values?.split(" ") ?? []), ...switches].sort();
  const [chosen, setChosen] = useState(Object.keys(values));
  return (
    <div className="grid gap-3">
      <MultiSelect
        label="Properties"
        placeholder="Choose properties"
        value={chosen}
        options={names.map((value) => ({ value, label: value }))}
        onChange={(next) => {
          setChosen(next);
          const kept = Object.fromEntries(next.map((k) => [k, values[k]]));
          onChange(next.length ? kept : undefined);
        }}
      />
      {chosen.map((name) => (
        <Field key={name} label={name}>
          <Control
            name={name}
            field={{ type: switches.includes(name) ? "boolean" : "string" }}
            value={values[name]}
            change={(value) => onChange({ ...values, [name]: value })}
          />
        </Field>
      ))}
    </div>
  );
}

export function RouterosFields({
  schema,
  values,
  onChange,
}: {
  schema: FormSchema;
  values: Values;
  onChange: (v: Values) => void;
}) {
  const names = Object.keys(schema.properties).filter((name) => {
    const excluded = schema.properties[name]?.not;
    if (excluded && Object.keys(excluded).length === 0) return false;
    const menus = schema.credentialMenus?.[name];
    return name !== "device" && (!menus || menus.includes(String(values.menu)));
  });
  return (
    <div className="grid min-w-0 gap-4">
      {names.map((name) => {
        const field = schema.properties[name]!;
        const update = (value: unknown) => {
          const next = { ...values, [name]: value };
          if (value === undefined) delete next[name];
          if (name === "menu") {
            delete next.properties;
            delete next.unset;
            delete next.id;
            delete next.confirm_target;
            delete next.confirm_menu;
            for (const key of Object.keys(schema.credentialMenus ?? {})) delete next[key];
          }
          onChange(next);
        };
        const spec = typeof values.menu === "string" ? schema.menuFields?.[values.menu] : undefined;
        if (name === "unset" && schema.menuFields) {
          return spec?.unset ? (
            <Field key={name} label="Clear fields" help={field.description}>
              <MultiSelect
                label="Clear fields"
                placeholder="Choose fields to reset"
                value={(values.unset ?? []) as string[]}
                options={spec.unset
                  .split(" ")
                  .sort()
                  .map((value) => ({ value, label: value }))}
                onChange={(next) => update(next.length ? next : undefined)}
              />
            </Field>
          ) : null;
        }
        if (name === "properties" && schema.menuFields) {
          if (!spec?.values && !spec?.switches) return null;
          return spec ? (
            <Field key={name} label="Properties" help={field.description}>
              <Properties
                key={String(values.menu)}
                spec={spec}
                values={(values[name] ?? {}) as Values}
                onChange={update}
              />
            </Field>
          ) : null;
        }
        if (field.oneOf)
          return (
            <Field key={name} label={name}>
              <Variant
                variants={field.oneOf}
                value={(values[name] ?? {}) as Values}
                onChange={update}
              />
            </Field>
          );
        return (
          <Field
            key={name}
            label={name.replaceAll("_", " ")}
            optional={schema.required?.includes(name) ? undefined : "Optional"}
            help={field.description}
          >
            <Control name={name} field={field} value={values[name]} change={update} />
          </Field>
        );
      })}
    </div>
  );
}
