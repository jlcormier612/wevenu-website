import { startOrdinaryCustomerConfigureAction } from "@/app/admin/onboarding/actions";
import { Button } from "@/components/ui/button";

/** Explicit HQ entry into an ordinary customer venue workspace. */
export function OrdinaryCustomerOperatorButton({ venueId }: { venueId: string }) {
  return (
    <form action={startOrdinaryCustomerConfigureAction}>
      <input type="hidden" name="venueId" value={venueId} />
      <Button type="submit" variant="outline" size="sm" data-testid="hq-open-ordinary-customer-workspace">
        Open Venue Workspace
      </Button>
    </form>
  );
}
