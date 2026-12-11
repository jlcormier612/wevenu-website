import { endOperatorConfigureAction } from "@/app/admin/onboarding/actions";
import { Button } from "@/components/ui/button";

/**
 * Visible HQ operator configuration banner for the authorized target venue.
 */
export function OperatorConfigureBanner({
  venueId,
  venueName,
  managing = false,
  ordinaryCustomer = false,
}: {
  venueId: string;
  venueName: string;
  managing?: boolean;
  ordinaryCustomer?: boolean;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-3 border-b border-amber-700/30 bg-amber-50 px-4 py-2 text-sm text-amber-950"
      data-testid="hq-operator-configure-banner"
      data-venue-id={venueId}
      role="status"
    >
      <p className="min-w-0 flex-1">
        <span className="font-semibold">
          {managing ? "Managing venue: " : "Configuring venue: "}
          {venueName}
        </span>
        <span className="mx-1.5 text-amber-800/70">·</span>
        <span>
          {managing || ordinaryCustomer
            ? "Hello to Cheers workspace for this customer venue"
            : "White Glove setup for this customer venue"}
        </span>
      </p>
      <form action={endOperatorConfigureAction}>
        <input type="hidden" name="venueId" value={venueId} />
        <Button type="submit" variant="outline" size="sm" data-testid="hq-operator-configure-exit">
          {managing || ordinaryCustomer ? "Return to HQ" : "Return to White Glove workspace"}
        </Button>
      </form>
    </div>
  );
}
