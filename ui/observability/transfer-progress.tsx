/** Transfer indicator shared by file operations and database downloads. */
export function TransferProgress({
  part,
  label,
  active,
}: {
  part: number;
  label: string;
  active: boolean;
}) {
  const percent = Math.max(0, Math.min(1, part)) * 100;
  return (
    <span className="pb" role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)}>
      <i style={{ width: `${percent}%` }} data-run={active || undefined} />
    </span>
  );
}
