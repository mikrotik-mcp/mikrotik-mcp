import { Field, NumberInput, Select, TextInput } from "./kit";

export interface Parameter {
  type?: string;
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
  if (field.enum || field.type === "boolean") {
    const choices = field.enum ?? ["true", "false"];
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
      placeholder={field.format ?? (name === "path" ? "/ip/dns" : undefined)}
      onChange={(v) => change(!v ? undefined : numeric && /^\d+$/.test(v) ? Number(v) : v)}
    />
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
  const names = Object.keys(schema.properties).filter((name) => name !== "device");
  return (
    <div className="grid min-w-0 gap-4">
      {names.map((name) => {
        const field = schema.properties[name]!;
        return (
          <Field
            key={name}
            label={name.replaceAll("_", " ")}
            optional={schema.required?.includes(name) ? undefined : "Optional"}
            help={field.description}
          >
            <Control
              name={name}
              field={field}
              value={values[name]}
              change={(value) => {
                const next = { ...values, [name]: value };
                if (value === undefined) delete next[name];
                onChange(next);
              }}
            />
          </Field>
        );
      })}
    </div>
  );
}
