import { CopyButton } from "../../kit";
import { JsonEditor } from "../config/config-studio";
import { Braces } from "lucide-react";

export function JsonDraft({
  label,
  text,
  edit,
  keys,
  maxLength,
  disabled,
}: {
  label: string;
  text: string;
  edit: (s: string) => void;
  keys: string[];
  maxLength: number;
  disabled?: boolean;
}) {
  let pretty: string | undefined;
  try {
    pretty = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    /* Preserve unfinished input. */
  }
  return (
    <div className="studio-json" dir="ltr">
      <div className="studio-line">
        <b>
          <Braces size={15} />
          {label}
        </b>
        <div className="studio-actions">
          <button
            disabled={disabled || !pretty || pretty === text || pretty.length > maxLength}
            onClick={() => pretty && edit(pretty)}
          >
            Format
          </button>
          <CopyButton text={text} label={`Copy ${label}`} />
        </div>
      </div>
      <div inert={disabled}>
        <JsonEditor
          text={text}
          label={label}
          hints={{ keys, enums: [] }}
          maxLength={maxLength}
          onTextChange={edit}
        />
      </div>
    </div>
  );
}
