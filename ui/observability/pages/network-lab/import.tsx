import { useRef } from "react";
import { FileUp } from "lucide-react";
import { MonitorButton } from "../../components/monitoring-ui";
export function LocalFile({
  label,
  accept,
  read,
  warn,
}: {
  label: string;
  accept: string;
  read: (value: string) => void;
  warn: (error: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        hidden
        ref={ref}
        type="file"
        accept={accept}
        aria-label={label}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          warn("");
          try {
            if (file.size > 500000) throw new Error("Choose an excerpt under 500 KB.");
            const text = await file.text();
            if (ref.current) read(text);
          } catch (error) {
            warn(error instanceof Error ? error.message : "Could not read the file.");
          }
        }}
      />
      <MonitorButton icon={<FileUp />} onClick={() => ref.current?.click()}>
        {label}
      </MonitorButton>
    </>
  );
}
