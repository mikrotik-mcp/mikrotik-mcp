import { useState } from "react";
import type { PortalProtocol } from "../../../../src/observability/portal-access";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "../../components/ui/alert-dialog";
import { matrixProtocolLabels } from "./portal-matrix-model";
import type { MatrixColumn } from "./portal-matrix-model";

type Rule = "allow" | "block";
export type ColumnChange = {
  protocol: PortalProtocol;
  rule: Rule;
  revision: number;
  inventoryRevision: string;
  enableIfOff: boolean;
};

export function PortalColumnAction({
  protocol,
  column,
  rule,
  busy,
  onApply,
}: {
  protocol: PortalProtocol;
  column: MatrixColumn;
  rule: Rule;
  busy: boolean;
  onApply: (change: ColumnChange) => void;
}) {
  const [review, setReview] = useState<{
    change: ColumnChange;
    count: number;
    skipped: number;
    defaultAllow: boolean;
    adopted: boolean;
  } | null>(null);
  const { accounts, view, inventoryRevision } = column;
  const granting = rule === "allow";
  const label = matrixProtocolLabels[protocol];
  const action = granting ? "Grant" : "Revoke";
  const subject = `${action} ${label} access ${granting ? "to" : "from"} all accounts`;
  const count = accounts.filter(
    (a) => !a.identityChanged && (!granting || !a.globalDisabled),
  ).length;
  const available = !!view?.canEdit && !column.error && !!inventoryRevision && count > 0;
  const stale =
    review &&
    (!available ||
      review.change.revision !== view?.revision ||
      review.change.inventoryRevision !== inventoryRevision);
  return (
    <AlertDialog
      open={!!review}
      onOpenChange={(open) => {
        if (!open) return setReview(null);
        if (busy || !available || !view || !inventoryRevision) return;
        setReview({
          change: {
            protocol,
            rule,
            revision: view.revision,
            inventoryRevision,
            enableIfOff: granting && !view.enabled,
          },
          count,
          skipped: accounts.length - count,
          adopted: view.adopted,
          defaultAllow: view.defaultAllow,
        });
      }}
    >
      <AlertDialogTrigger asChild>
        <button
          type="button"
          className="pam-bulk-button"
          data-rule={rule}
          aria-label={subject}
          title={available ? subject : "No editable roster is available for this action"}
          disabled={busy || !available}
        >
          {action} all
        </button>
      </AlertDialogTrigger>
      {review && (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{subject}?</AlertDialogTitle>
            <AlertDialogDescription>
              This sets an explicit {granting ? "allow" : "block"} rule for {review.count} current
              RADIUS {review.count === 1 ? "account" : "accounts"}, including accounts outside the
              current filter and page.
              {review.skipped > 0 &&
                ` ${review.skipped} ${review.skipped === 1 ? "account is" : "accounts are"} excluded because ${granting ? "the account is disabled or its identity changed" : "the RADIUS identity changed"}.`}
              {review.change.enableIfOff && ` This also turns on ${label} in the portal.`}
              {` Future accounts keep the ${review.adopted ? (review.defaultAllow ? "default allow" : "default block") : "native gateway"} policy.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {stale && (
            <p role="alert" className="text-sm text-destructive">
              The account list or policy changed. Close this review and check the new scope.
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy || !!stale} onClick={() => onApply(review.change)}>
              {action} access
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
