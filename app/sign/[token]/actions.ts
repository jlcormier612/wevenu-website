"use server";

import { signContractByToken } from "@/lib/contracts/service";
import { createClient } from "@/integrations/supabase/server";

export async function signContractAction(
  token: string,
  signerName: string,
  consent: boolean,
  initials: { key: string; label?: string; text: string }[] = [],
): Promise<{ ok: boolean; message?: string; celebrated?: boolean }> {
  const { venueClosedForSignToken } = await import("@/lib/venue/closed-client-surface");
  const { CLOSED_SIGN_TITLE } = await import("@/lib/venue/closed-public-intake");
  if (await venueClosedForSignToken(token)) {
    return { ok: false, message: CLOSED_SIGN_TITLE };
  }
  const result = await signContractByToken(token, signerName, consent, initials);
  if (result.ok && result.clientId) {
    // Refresh the linked lead's commitment score — contract signed = milestone.
    // clientId comes from signContractByToken's own token-validated lookup
    // (TR-L6) rather than a second anonymous read by sign_token here.
    const clientId = result.clientId;
    void (async () => {
      try {
        const supabase = await createClient();
        const { data: client } = await supabase.from("clients")
          .select("lead_id").eq("id", clientId).maybeSingle<{ lead_id: string | null }>();
        if (!client?.lead_id) return;
        const { refreshLeadScore } = await import("@/lib/leads/scores");
        await refreshLeadScore(client.lead_id);
      } catch { /* non-blocking */ }
    })();
  }
  return result;
}
