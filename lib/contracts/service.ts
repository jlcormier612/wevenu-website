/**
 * Contracts application service. Server-only.
 */
import { createClient } from "@/integrations/supabase/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { isSupabaseConfigured, publicAppOrigin } from "@/lib/env";
import * as repo from "@/lib/contracts/repository";
import * as documentIntegration from "@/lib/contracts/document-integration";
import { buildMergeData, mergeContent, assertCustomerSafeContractContent } from "@/lib/contracts/merge";
import { CONTRACT_NOT_READY_FOR_CLIENT, findUntouchedPolicyPlaceholders } from "@/lib/contracts/starters";
import {
  formatBalanceRemaining,
  formatCeremonyOrReceptionSummary,
  formatContractTotalAmount,
  formatVenueAccessHours,
  MISSING_ADDITIONAL_ITEMS,
  MISSING_COORDINATOR_NAME,
  MISSING_INCLUDED_ITEMS,
  MISSING_PACKAGE_SECTION,
  MISSING_PAYMENT_SCHEDULE,
} from "@/lib/contracts/merge-extras";
import {
  EMPTY_EVENT_SPACES_LABEL,
  omitEmptyOptionalContactLines,
  omitEmptyOptionalEventScheduleSections,
  replaceEmptyEventSpacesLabel,
  resolveAdditionalEventSpacesLabel,
  resolveEventSpacesLabel,
} from "@/lib/contracts/event-spaces-merge";
import {
  resolveCeremonySpace,
  resolveReceptionSpace,
  type CeremonyReceptionPreferenceSource,
} from "@/lib/contracts/ceremony-reception-merge";
import { configuredPaymentTermsSummary } from "@/lib/contracts/configured-payment-terms";
import { schedulesForContractDocument } from "@/lib/contracts/payment-schedule-merge";
import {
  summarizeResendDeliveries,
  validateResendSelection,
  type ResendDeliveryOutcome,
} from "@/lib/contracts/resend-recipients";
import { getSpaces } from "@/lib/availability/service";
import { contractDocumentBalanceRemaining } from "@/lib/contracts/balance-remaining";
import { getEventIdForClient } from "@/lib/events/service";
import { getEventOrder } from "@/lib/event-orders/service";
import { getQuestionnaire } from "@/lib/events/questionnaire";
import { getPaymentSchedules, getPaymentSchedule } from "@/lib/payments/service";
import { computePortalScheduleTotals } from "@/lib/portal/payment-totals";
import { formatContractDate } from "@/lib/contracts/constants";
import { formatCurrency } from "@/lib/invoices/constants";
import { formatPhoneDisplay } from "@/lib/sms/phone";
import { labelForUseKey } from "@/lib/venue-spaces/uses";
import { recordEngagementEvent } from "@/lib/activation/service";
import type {
  Contract,
  ContractActionResult,
  ContractTemplate,
  ContractWithDetails,
  CreateContractResult,
  CreateTemplateResult,
  NewContractInput,
  TemplateInput,
} from "@/lib/contracts/types";
import {
  validateNewContractInput,
  validateTemplateInput,
} from "@/lib/contracts/validation";
import { getClient } from "@/lib/clients/service";
import { getClientContacts } from "@/lib/contacts/service";
import { getEvent } from "@/lib/events/service";
import { getCurrentVenue, getCurrentUserRole } from "@/lib/venue/service";
import { getCurrentStaffMember } from "@/lib/team/service";
import { sendEmail } from "@/lib/email/send";
import { emailBrandFromVenue } from "@/lib/email/venue-brand";
import {
  buildContractInviteHtml,
  buildContractInviteSubject,
  buildContractInviteText,
} from "@/lib/email/contract-invite";
import { recordExternalClientOutbound } from "@/lib/conversations/record-external-outbound";
import { findOrCreateVenueCoupleConversation } from "@/lib/conversations/venue-couple-conversation";
import { cancelRemindersForContract, createRemindersForContract, getReminderCadence } from "@/lib/notifications/obligations";
import { hashContractContent } from "@/lib/contracts/content-hash";
import { CONTRACT_SIGNATURE_CONSENT_TEXT } from "@/lib/contracts/signers";
import { applyRequiredSignerSignatureBlocks } from "@/lib/contracts/signature-blocks";
import { captureContractBrandingSnapshot } from "@/lib/contracts/branding";
import type { ClientSignerSeed } from "@/lib/contracts/repository";
import {
  rollupContractsToCurrentAgreements,
  type ContractWorkflowListRow,
} from "@/lib/contracts/list-filters";

export { hashContractContent } from "@/lib/contracts/content-hash";

async function withVenue<T>(
  fn: (supabase: Awaited<ReturnType<typeof createClient>>, venueId: string) => Promise<T>,
): Promise<T | ContractActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };
  return fn(supabase, venue.id);
}

async function currentActor(
  venueId: string,
): Promise<{ userId: string | null; label: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const staff = await getCurrentStaffMember(venueId);
  return { userId: user?.id ?? null, label: staff?.name ?? user?.email ?? null };
}

/** Resolve required client signers — never auto-assumes couple = 2. */
async function resolveClientSignerSeeds(
  clientId: string,
  selectedContactIds?: string[],
): Promise<{ ok: true; seeds: ClientSignerSeed[] } | { ok: false; message: string }> {
  const client = await getClient(clientId);
  if (!client) return { ok: false, message: "Client not found." };
  const contacts = await getClientContacts(clientId);
  const { resolveSignerSeedsFromSelection } = await import("@/lib/contracts/signer-candidates");
  return resolveSignerSeedsFromSelection(client, contacts, selectedContactIds);
}

/**
 * Rebuild the same signer-candidate ids Preview uses, from persisted signer rows.
 * client_contact_id is optional — relationship primary/partner rows use signer_ref_id / role / email.
 */
async function resolveSignerSelectionIdsFromContract(
  clientId: string,
  signers: Array<{
    signerType: string;
    isRequired: boolean;
    clientContactId: string | null;
    signerEmail: string | null;
    signerRole: string | null;
  }>,
): Promise<string[] | undefined> {
  const client = await getClient(clientId);
  if (!client) return undefined;
  const contacts = await getClientContacts(clientId);
  const { buildSignerCandidates, selectedIdsFromExistingSigners } =
    await import("@/lib/contracts/signer-candidates");
  const ids = selectedIdsFromExistingSigners(buildSignerCandidates(client, contacts), signers);
  return ids.length > 0 ? ids : undefined;
}

// ---- templates --------------------------------------------------------------

export async function getTemplates(includeArchived = false): Promise<ContractTemplate[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getTemplates(await createClient(), venue.id, includeArchived);
}

/** Metadata-only templates (no content). For Client Workspace Documents list. */
export async function getTemplatesMetadata(includeArchived = false): Promise<ContractTemplate[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getTemplatesMetadata(await createClient(), venue.id, includeArchived);
}

export async function getTemplate(id: string): Promise<ContractTemplate | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getTemplate(await createClient(), venue.id, id);
}

export async function createTemplate(input: TemplateInput): Promise<CreateTemplateResult> {
  const errors = validateTemplateInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const result = await withVenue(async (supabase, venueId) => {
    const templateId = await repo.insertTemplate(supabase, venueId, input);
    return { ok: true, templateId } as CreateTemplateResult;
  });
  return result as CreateTemplateResult;
}

export async function updateTemplate_(id: string, input: TemplateInput): Promise<ContractActionResult> {
  const errors = validateTemplateInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const result = await withVenue(async (supabase, venueId) => {
    const existing = await repo.getTemplate(supabase, venueId, id);
    if (!existing) return { ok: false, message: "Template not found." } as ContractActionResult;
    if (existing.sourceMasterKey) {
      return {
        ok: false,
        message:
          "Customize this Hello to Cheers starter to create your venue’s editable copy. The original starter stays unchanged.",
      } as ContractActionResult;
    }
    await repo.updateTemplate(supabase, venueId, id, input);
    return { ok: true } as ContractActionResult;
  });
  return result as ContractActionResult;
}

export async function deleteTemplate_(id: string): Promise<ContractActionResult> {
  const result = await withVenue(async (supabase, venueId) => repo.deleteTemplate(supabase, venueId, id));
  return result as ContractActionResult;
}

export async function setTemplateArchived_(id: string, isArchived: boolean): Promise<ContractActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    await repo.setTemplateArchived(supabase, venueId, id, isArchived);
    return { ok: true } as ContractActionResult;
  });
  return result as ContractActionResult;
}

export async function duplicateTemplate_(id: string, newName: string): Promise<CreateTemplateResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const templateId = await repo.duplicateTemplate(supabase, venueId, id, newName);
    return { ok: true, templateId } as CreateTemplateResult;
  });
  return result as CreateTemplateResult;
}

// ---- contracts --------------------------------------------------------------

export async function getContracts(): Promise<Contract[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getContracts(await createClient(), venue.id);
}

/**
 * Client Workspace contracts: client OR event scope, without full content.
 * Venue authorization remains via getCurrentVenue + RLS.
 */
export async function getContractsForClientOrEvent(
  clientId: string,
  eventId: string,
): Promise<Contract[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getContractsForClientOrEvent(await createClient(), venue.id, { clientId, eventId });
}

/** Lead journey: client exists, event may not — still avoid venue-wide contracts. */
export async function getContractsForClient(clientId: string): Promise<Contract[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getContractsForClient(await createClient(), venue.id, clientId);
}

/** Financials Contracts list — current agreement tip per amends_contract_id family. */
export async function getContractsForWorkflowList(): Promise<ContractWorkflowListRow[]> {
  const [contracts, templates] = await Promise.all([
    getContracts(),
    getTemplatesMetadata(true),
  ]);
  const templateNameById = new Map(templates.map((t) => [t.id, t.name]));
  return rollupContractsToCurrentAgreements(contracts).map((row) => ({
    ...row,
    templateName: row.templateId ? templateNameById.get(row.templateId) ?? null : null,
  }));
}

export async function getContractDetail(id: string): Promise<ContractWithDetails | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getContract(await createClient(), venue.id, id);
}

/** Version family for a contract (derived from amends_contract_id). */
export async function getContractVersionFamily(contractId: string): Promise<
  import("@/lib/contracts/version-lineage").ContractVersionEntry[]
> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();
  const nodes = await repo.listContractLineageNodes(supabase, venue.id, [contractId]);
  const { isContractFinalized } = await import("@/lib/contracts/document-integration");
  const ids = nodes.map((n) => n.id);
  const { data: signerRows } = ids.length
    ? await supabase
        .from("contract_signers")
        .select("contract_id, signer_type, signed_at, is_required")
        .eq("venue_id", venue.id)
        .in("contract_id", ids)
    : { data: [] as { contract_id: string; signer_type: string; signed_at: string | null; is_required: boolean }[] };

  type Progress = {
    venueSigned: boolean;
    requiredClientTotal: number;
    requiredClientSigned: number;
    anyClientSigned: boolean;
  };
  const progressByContract = new Map<string, Progress>();
  for (const row of (signerRows ?? []) as {
    contract_id: string; signer_type: string; signed_at: string | null; is_required: boolean;
  }[]) {
    const cur = progressByContract.get(row.contract_id) ?? {
      venueSigned: false,
      requiredClientTotal: 0,
      requiredClientSigned: 0,
      anyClientSigned: false,
    };
    if (row.signer_type === "venue") {
      cur.venueSigned = Boolean(row.signed_at);
    } else if (row.signer_type === "client") {
      if (row.is_required) {
        cur.requiredClientTotal += 1;
        if (row.signed_at) cur.requiredClientSigned += 1;
      }
      if (row.signed_at) cur.anyClientSigned = true;
    }
    progressByContract.set(row.contract_id, cur);
  }

  const withFinal = await Promise.all(
    nodes.map(async (n) => {
      const progress = progressByContract.get(n.id);
      return {
        ...n,
        venueSigned: progress?.venueSigned ?? false,
        anyClientSigned: progress?.anyClientSigned ?? false,
        requiredClientTotal: progress?.requiredClientTotal ?? 0,
        requiredClientSigned: progress?.requiredClientSigned ?? 0,
        finalized: n.status === "signed" ? await isContractFinalized(supabase, n.id) : false,
      };
    }),
  );
  const { buildContractVersionFamily } = await import("@/lib/contracts/version-lineage");
  return buildContractVersionFamily(contractId, withFinal);
}

/** Get a contract by its public sign_token (no auth required). */
export async function getContractByToken(token: string): Promise<(Contract & {
  tokenSigner?: {
    id: string | null;
    signerType: string;
    signerName: string | null;
    signerEmail: string | null;
    signedAt: string | null;
    legacy: boolean;
  } | null;
}) | null> {
  if (!isSupabaseConfigured) return null;
  const contract = await repo.getContractByToken(await createClient(), token);
  // Externally executed agreements are not opened for HTC e-sign.
  if (contract?.executionOrigin === "external") return null;
  return contract;
}

/**
 * Generate a draft contract from a template + client/event.
 * Stores authored content (Smart Fields intact). Tokens resolve at Send.
 */
export async function createContract(input: NewContractInput): Promise<CreateContractResult> {
  const errors = validateNewContractInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const result = await withVenue(async (supabase, venueId) => {
    if (input.templateId) {
      const tmpl = await repo.getTemplate(supabase, venueId, input.templateId);
      if (!tmpl) return { ok: false, message: "Template not found." } as CreateContractResult;
      if (tmpl.isArchived) {
        return { ok: false, message: "This template is archived. Restore it in the Library before creating a contract." } as CreateContractResult;
      }
    }

    // Contextual Event auto-link: when client is known and no event was
    // provided, attach their associated dated Event when one exists.
    let eventId = input.eventId?.trim() || "";
    if (!eventId && input.clientId) {
      const { data: datedEvent } = await supabase
        .from("events")
        .select("id")
        .eq("venue_id", venueId)
        .eq("client_id", input.clientId)
        .not("event_date", "is", null)
        .order("event_date", { ascending: true })
        .limit(1)
        .maybeSingle<{ id: string }>();
      if (datedEvent?.id) eventId = datedEvent.id;
    }

    const resolvedInput: NewContractInput = { ...input, eventId };

    const signerSeeds = await resolveClientSignerSeeds(resolvedInput.clientId, resolvedInput.clientSignerContactIds);
    if (!signerSeeds.ok) return { ok: false, message: signerSeeds.message } as CreateContractResult;

    const { resolveActiveCommercialSelection } = await import("@/lib/commercial-selections/service");
    const activeSelection = await resolveActiveCommercialSelection({
      selectionId: resolvedInput.selectionId,
      eventId: resolvedInput.eventId,
      clientId: resolvedInput.clientId,
    });
    const mergeSelectionId = activeSelection?.id ?? resolvedInput.selectionId;

    // Token-preserving draft: store authored content (Smart Fields intact).
    // Tokens resolve only at Send. Preview is display-only and never writes back.
    const contractId = await repo.insertContract(supabase, venueId, {
      ...resolvedInput,
      content: resolvedInput.content,
    });
    await repo.insertContractSigners(supabase, venueId, contractId, signerSeeds.seeds);
    const actor = await currentActor(venueId);
    await repo.insertContractActivity(
      supabase, venueId, contractId, "contract_created", "Contract created",
      undefined, actor.userId, actor.label,
    );
    if (mergeSelectionId) {
      const { linkSelectionContract } = await import("@/lib/commercial-selections/service");
      await linkSelectionContract(mergeSelectionId, contractId);
    }
    return { ok: true, contractId } as CreateContractResult;
  });
  return result as CreateContractResult;
}

/**
 * Resolve authored (tokenized) draft content into customer-facing text.
 * Used by Preview (display-only) and Send (the only persist path).
 * Never writes the draft.
 */
export async function materializeAuthoredContractContent(opts: {
  authoredContent: string;
  clientId: string;
  eventId: string;
  contractTitle: string;
  clientSignerContactIds?: string[];
  selectionId?: string;
}): Promise<{ ok: true; content: string } | { ok: false; message: string }> {
  try {
    const signerSeeds = await resolveClientSignerSeeds(opts.clientId, opts.clientSignerContactIds);
    if (!signerSeeds.ok) return { ok: false, message: signerSeeds.message };
    const { resolveActiveCommercialSelection } = await import("@/lib/commercial-selections/service");
    const activeSelection = await resolveActiveCommercialSelection({
      selectionId: opts.selectionId,
      eventId: opts.eventId,
      clientId: opts.clientId,
    });
    const requiredClientSignerNames = signerSeeds.seeds.map((s) => s.signerName);
    const mergeData = await buildContractMergeData({
      clientId: opts.clientId,
      eventId: opts.eventId,
      contractTitle: opts.contractTitle,
      selectionId: activeSelection?.id ?? opts.selectionId,
      requiredClientSignerNames,
    });
    const content = applyRequiredSignerSignatureBlocks(
      omitEmptyOptionalContactLines(
        omitEmptyOptionalEventScheduleSections(
          replaceEmptyEventSpacesLabel(
            mergeContent(opts.authoredContent, mergeData),
            mergeData.event_spaces ?? EMPTY_EVENT_SPACES_LABEL,
          ),
        ),
      ),
      requiredClientSignerNames,
    );
    return { ok: true, content };
  } catch {
    return { ok: false, message: "Could not resolve contract details." };
  }
}

/** Live preview of merged contract body, including per-signer signature blocks. */
export async function previewContractContent(opts: {
  templateContent: string;
  clientId: string;
  eventId: string;
  contractTitle: string;
  clientSignerContactIds?: string[];
  selectionId?: string;
}): Promise<{ ok: true; content: string } | { ok: false; message: string }> {
  const result = await materializeAuthoredContractContent({
    authoredContent: opts.templateContent,
    clientId: opts.clientId,
    eventId: opts.eventId,
    contractTitle: opts.contractTitle,
    clientSignerContactIds: opts.clientSignerContactIds,
    selectionId: opts.selectionId,
  });
  if (!result.ok) {
    return { ok: false, message: result.message === "Could not resolve contract details." ? "Could not preview contract." : result.message };
  }
  return result;
}

/**
 * Work Package D4, Step 33 — "Create Amendment," not "Edit Final
 * Contract." Only legal from a truly finalized contract (Document Domain
 * status='finalized', not merely Contract status='signed' — matches
 * Step 33's own framing: "A finalized Contract must be preservable").
 * Clones title/client/event/content into a brand-new draft `contracts`
 * row and a brand-new canonical Document — the original row, its
 * signature, and its finalized PDF are never touched. Lineage back to
 * the original is recorded immediately (recordAmendmentLineage); the
 * original doesn't actually become `superseded` until the amendment
 * itself is later finalized (see finalizeContractDocument).
 */
export async function createAmendmentFromContract(sourceContractId: string): Promise<CreateContractResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const source = await repo.getContract(supabase, venueId, sourceContractId);
    if (!source) return { ok: false, message: "Original contract not found." } as CreateContractResult;

    const finalized = await documentIntegration.isContractFinalized(supabase, sourceContractId);
    if (!finalized) {
      return { ok: false, message: "Only a finalized contract can be amended." } as CreateContractResult;
    }

    // Document Domain lineage isn't recorded yet — the amendment has no
    // canonical Document until it's actually sent (publishing happens in
    // sendContract, same as any other contract's first send). The
    // amends_contract_id column is what lets the UI show "this amends X"
    // immediately, before that Document exists; sendContract reads this
    // same column to record the Document Domain lineage once it can.
    if (!source.clientId) {
      return { ok: false, message: "This contract has no client — cannot create an amendment." } as CreateContractResult;
    }
    const signerSelectionIds = await resolveSignerSelectionIdsFromContract(
      source.clientId,
      source.signers ?? [],
    );
    const seeds = await resolveClientSignerSeeds(source.clientId, signerSelectionIds);
    if (!seeds.ok) return { ok: false, message: seeds.message } as CreateContractResult;

    const newContractId = await repo.insertContract(supabase, venueId, {
      templateId: source.templateId ?? "",
      clientId: source.clientId ?? "",
      eventId: source.eventId ?? "",
      title: `${source.title} — Amendment`,
      content: source.content,
      amendsContractId: sourceContractId,
    });
    // Fresh venue-then-client cycle — never inherit prior signers
    await repo.insertContractSigners(supabase, venueId, newContractId, seeds.seeds);
    const actor = await currentActor(venueId);
    await repo.insertContractActivity(
      supabase, venueId, newContractId, "contract_created",
      `Amendment of "${source.title}" created`,
      undefined, actor.userId, actor.label,
    );

    return { ok: true, contractId: newContractId } as CreateContractResult;
  });
  return result as CreateContractResult;
}

/** Build merge data from the current venue + client + event + booking domains. */
export async function buildContractMergeData(opts: {
  clientId?: string;
  eventId?: string;
  contractTitle?: string;
  selectionId?: string;
  /** Required client signer display names — drives {{client_name}} party wording. */
  requiredClientSignerNames?: string[];
}): Promise<Record<string, string>> {
  // Prefer an explicit eventId; otherwise use the client's canonical dated Event
  // so booked Event.space_id is visible even when the create URL omitted eventId.
  let resolvedEventId = opts.eventId?.trim() || "";
  if (!resolvedEventId && opts.clientId) {
    try {
      resolvedEventId = (await getEventIdForClient(opts.clientId)) ?? "";
    } catch { /* optional */ }
  }

  const [venue, client, event] = await Promise.all([
    getCurrentVenue(),
    opts.clientId ? getClient(opts.clientId) : Promise.resolve(null),
    resolvedEventId ? getEvent(resolvedEventId) : Promise.resolve(null),
  ]);

  const addressParts = [
    venue?.addressLine1,
    venue?.addressLine2,
    [venue?.city, venue?.stateRegion].filter(Boolean).join(", "),
    venue?.postalCode,
  ].filter((p) => p && String(p).trim());
  const venueAddress = addressParts.length > 0 ? addressParts.join("\n") : null;

  let eventSpaces = EMPTY_EVENT_SPACES_LABEL;
  // Package / payment / space fields — filled only from existing SoT at contract time.
  let packageSection = MISSING_PACKAGE_SECTION;
  let includedItemsSummary = MISSING_INCLUDED_ITEMS;
  let additionalItemsSummary = MISSING_ADDITIONAL_ITEMS;
  let paymentScheduleSummary = MISSING_PAYMENT_SCHEDULE;
  let contractTotal: string | null = null;
  let balanceRemaining: string | null = null;
  /** Numeric contracted total for balance math (selection wins over schedule total). */
  let contractedTotalAmount: number | null = null;
  let coordinatorName: string | null = null;
  let packageFromSelection = false;
  let selectionDepositAmount = 0;
  let ceremonySpaceLabel: string | null = null;
  let receptionSpaceLabel: string | null = null;
  let ceremonyAsgName: string | null = null;
  let receptionAsgName: string | null = null;
  let ceremonyPreference: CeremonyReceptionPreferenceSource | null = null;
  let receptionPreference: CeremonyReceptionPreferenceSource | null = null;
  let additionalEventSpacesLabel = "";
  let rehearsalDateIso: string | null = null;
  // Canonical Booked = events.booked_at. Pre-booking contracts use lead preferences.
  const relationshipBooked = Boolean(event?.bookedAt);

  // Prefer frozen Selected Package (Booking Journey) over Event Order for package merge fields.
  // Financial SoT for contracted total: commercial_selections.total_amount.
  // Balance remaining is contracted total minus actual qualifying payments — never a
  // configured depositAmount (that is a payment-plan allocation, not money received).
  try {
    const { resolveActiveCommercialSelection } =
      await import("@/lib/commercial-selections/service");
    const { formatPackageSection } = await import("@/lib/commercial-selections/constants");
    const selection = await resolveActiveCommercialSelection({
      selectionId: opts.selectionId,
      eventId: opts.eventId,
      clientId: opts.clientId,
    });
    if (selection) {
      packageFromSelection = true;
      const { packageSectionOptsFromSelection } = await import("@/lib/commercial-selections/constants");
      const bookingPrefs = venue?.commercialBookingPrefs;
      packageSection = formatPackageSection(
        selection.name,
        selection.totalAmount,
        selection.includedItems,
        packageSectionOptsFromSelection(selection, {
          initialPaymentAppliesToBalance: bookingPrefs?.initialPaymentAppliesToBalance,
          initialPaymentCopy: bookingPrefs?.initialPaymentCopy,
        }),
      );
      if (selection.includedItems.length > 0) {
        includedItemsSummary = selection.includedItems
          .map((l) => `• ${l.description}${l.quantity ? ` × ${l.quantity}` : ""}${l.unit ? ` ${l.unit}` : ""}`)
          .join("\n");
      }
      // Final agreed total (package − discount + exclusive tax), not package alone.
      contractedTotalAmount = selection.totalAmount;
      selectionDepositAmount = selection.depositAmount;
      contractTotal = formatContractTotalAmount(selection.totalAmount);
      // No qualifying payments yet on this path — full balance remains.
      // depositAmount must not reduce balance_remaining.
      balanceRemaining = formatBalanceRemaining(
        contractDocumentBalanceRemaining({
          contractedTotal: selection.totalAmount,
          paymentsReceived: 0,
        }),
      );
    }
  } catch { /* selection optional */ }

  if (venue) {
    try {
      const details = await (await import("@/lib/venue/repository")).getVenueFullDetails(await createClient());
      if (details?.ownerName?.trim()) coordinatorName = details.ownerName.trim();
    } catch { /* optional */ }
  }

  // Event Spaces: assignments (use → physical) win; else Event.space_id; else lead planned.
  // Same venue_spaces catalog — no second source of truth.
  try {
    let plannedEventSpaceId: string | null = null;
    const supabase = await createClient();
    if (client?.leadId) {
      const { data: lead } = await supabase
        .from("leads")
        .select("planned_event_space_id")
        .eq("id", client.leadId)
        .maybeSingle<{ planned_event_space_id: string | null }>();
      plannedEventSpaceId = lead?.planned_event_space_id ?? null;
    }
    const spaces = await getSpaces();
    let assignments: Array<{
      useKey: string;
      useLabel: string;
      spaceId: string;
      spaceName: string | null;
      scheduledDate?: string | null;
    }> = [];
    if (event?.id) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: rows } = await (supabase.from("event_space_assignments") as any)
        .select("use_key, use_label, space_id, venue_spaces(name)")
        .eq("event_id", event.id)
        .order("sort_order");
      assignments = ((rows ?? []) as Array<{
        use_key: string;
        use_label: string;
        space_id: string;
        venue_spaces?: { name: string } | null;
      }>).map((r) => ({
        useKey: r.use_key,
        useLabel: r.use_label,
        spaceId: r.space_id,
        spaceName: r.venue_spaces?.name ?? null,
      }));
    }

    let rehearsalDateFromPreference: string | null = null;

    // Pre-booking only: ceremony/reception Smart Fields + residual additional
    // components read lead preferences. Post-booking uses event assignments.
    if (!relationshipBooked && client?.leadId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: prefRows } = await (supabase.from("lead_event_space_preferences") as any)
        .select("id, use_key, preference_kind, space_id, external_location, scheduled_date")
        .eq("lead_id", client.leadId);
      const spaceNameById = new Map(spaces.map((s) => [s.id, s.name?.trim() || ""]));
      const prefAssignments: typeof assignments = [];
      const prefIds = ((prefRows ?? []) as Array<{ id: string }>).map((r) => r.id).filter(Boolean);
      const holdDateByPreferenceId = new Map<string, string>();
      if (prefIds.length > 0 && venue?.id) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: linkedHolds } = await (supabase.from("date_holds") as any)
          .select("preference_id, hold_date")
          .eq("venue_id", venue.id)
          .eq("status", "active")
          .in("preference_id", prefIds)
          .order("hold_date", { ascending: true });
        for (const h of (linkedHolds ?? []) as Array<{ preference_id: string | null; hold_date: string }>) {
          if (h.preference_id && h.hold_date && !holdDateByPreferenceId.has(h.preference_id)) {
            holdDateByPreferenceId.set(h.preference_id, h.hold_date);
          }
        }
      }
      for (const row of (prefRows ?? []) as Array<{
        id: string;
        use_key: string;
        preference_kind: string;
        space_id: string | null;
        external_location: string | null;
        scheduled_date: string | null;
      }>) {
        // Prefer persisted preference date; fall back to linked active hold start.
        if (!row.scheduled_date && row.id && holdDateByPreferenceId.has(row.id)) {
          row.scheduled_date = holdDateByPreferenceId.get(row.id) ?? null;
        }
        const kind = row.preference_kind;
        if (
          kind !== "venue_space"
          && kind !== "external"
          && kind !== "undecided"
          && kind !== "not_applicable"
        ) {
          continue;
        }
        const source: CeremonyReceptionPreferenceSource = {
          kind,
          spaceName: row.space_id ? spaceNameById.get(row.space_id) ?? null : null,
          externalLocation: row.external_location,
        };
        if (row.use_key === "ceremony") ceremonyPreference = source;
        if (row.use_key === "reception") receptionPreference = source;
        if (row.use_key === "rehearsal_dinner" && row.scheduled_date) {
          rehearsalDateFromPreference = row.scheduled_date;
        }
        // Residual components for {{additional_event_spaces}} — only agreed locations.
        if (kind === "venue_space" && row.space_id) {
          prefAssignments.push({
            useKey: row.use_key,
            useLabel: labelForUseKey(row.use_key),
            spaceId: row.space_id,
            spaceName: spaceNameById.get(row.space_id) ?? null,
            scheduledDate: row.scheduled_date,
          });
        } else if (kind === "external" && row.external_location?.trim()) {
          prefAssignments.push({
            useKey: row.use_key,
            useLabel: labelForUseKey(row.use_key),
            spaceId: "",
            spaceName: row.external_location.trim(),
            scheduledDate: row.scheduled_date,
          });
        }
      }
      if (assignments.length === 0 && prefAssignments.length > 0) {
        assignments = prefAssignments;
      }
    }

    // Post-booking: attach rehearsal date from client onto the rehearsal assignment line.
    if (relationshipBooked && client?.rehearsalDate) {
      assignments = assignments.map((a) =>
        a.useKey === "rehearsal_dinner"
          ? { ...a, scheduledDate: a.scheduledDate ?? client.rehearsalDate }
          : a,
      );
    } else if (!relationshipBooked && rehearsalDateFromPreference) {
      assignments = assignments.map((a) =>
        a.useKey === "rehearsal_dinner"
          ? { ...a, scheduledDate: a.scheduledDate ?? rehearsalDateFromPreference }
          : a,
      );
    }

    eventSpaces = resolveEventSpacesLabel({
      spaces,
      eventSpaceId: event?.spaceId ?? null,
      plannedEventSpaceId,
      assignments,
    });
    // Keep EMPTY_EVENT_SPACES_LABEL when unset — legacy {{event_spaces}} always resolves.
    additionalEventSpacesLabel = resolveAdditionalEventSpacesLabel({
      spaces,
      assignments,
    });

    const ceremonyAsg = assignments.find((a) => a.useKey === "ceremony");
    const receptionAsg = assignments.find((a) => a.useKey === "reception");
    if (ceremonyAsg?.spaceName?.trim()) {
      ceremonyAsgName = ceremonyAsg.spaceName.trim();
      ceremonySpaceLabel = `${labelForUseKey(ceremonyAsg.useKey, ceremonyAsg.useLabel)}: ${ceremonyAsgName}`;
    }
    if (receptionAsg?.spaceName?.trim()) {
      receptionAsgName = receptionAsg.spaceName.trim();
      receptionSpaceLabel = `${labelForUseKey(receptionAsg.useKey, receptionAsg.useLabel)}: ${receptionAsgName}`;
    }

    rehearsalDateIso =
      client?.rehearsalDate?.trim()
      || rehearsalDateFromPreference
      || null;
  } catch { /* optional */ }

  if (event) {
    try {
      const order = await getEventOrder(event.id);
      if (order?.lines?.length) {
        // Package-defined lines only — inventory/operational assignments are not contract-time SoT.
        const packageLines = order.lines.filter((l) => l.provenance === "package");
        const additional = order.lines.filter((l) => l.provenance === "custom");
        if (!packageFromSelection && packageLines.length > 0) {
          const names = [...new Set(packageLines.map((l) => l.description))];
          packageSection = `Selected package / services:\n${names.map((n) => `• ${n}`).join("\n")}`;
          includedItemsSummary = packageLines
            .map((l) => `• ${l.description}${l.quantity ? ` × ${l.quantity}` : ""}`)
            .join("\n");
        }
        if (additional.length > 0) {
          additionalItemsSummary = additional
            .map((l) => `• ${l.description}${l.quantity ? ` × ${l.quantity}` : ""}`)
            .join("\n");
        }
      }
    } catch { /* Event Order may be disabled */ }
  }

  try {
    const schedules = await getPaymentSchedules();
    const selected = schedulesForContractDocument(schedules, {
      eventId: event?.id ?? resolvedEventId ?? opts.eventId,
      clientId: opts.clientId,
      contractedTotal: packageFromSelection ? contractedTotalAmount : null,
    });
    if (selected.length > 0) {
      const blocks: string[] = [];
      let paymentsReceived = 0;
      let scheduleTotal = 0;
      let currency = "USD";
      for (const picked of selected) {
        const detail = await getPaymentSchedule(picked.id);
        if (!detail) continue;
        currency = detail.currency || currency;
        const fmt = (n: number) => formatCurrency(n, currency);
        const lines = detail.lineItems
          .map((li) => {
            const due = li.dueDate ? formatContractDate(li.dueDate) : "Date TBD";
            return `• ${li.label}: ${fmt(li.amount)} — due ${due}${li.status === "paid" ? " (paid)" : ""}`;
          })
          .join("\n");
        const label = detail.invoiceNumber?.trim() || detail.title?.trim();
        blocks.push(selected.length > 1 && label ? `${label}\n${lines}` : lines);
        paymentsReceived += computePortalScheduleTotals(detail.lineItems).paid;
        scheduleTotal += detail.invoiceTotal ?? detail.totalAmount;
      }
      if (blocks.length > 0) {
        paymentScheduleSummary = blocks.join("\n");
        const fmt = (n: number) => formatCurrency(n, currency);
        if (!packageFromSelection) {
          contractedTotalAmount = scheduleTotal;
          contractTotal = fmt(scheduleTotal);
        }
        // Authoritative balance: contracted total − net retained collections.
        // Planned / unpaid installments (including a configured deposit) do not reduce balance.
        const contracted = contractedTotalAmount ?? scheduleTotal;
        balanceRemaining = formatBalanceRemaining(
          contractDocumentBalanceRemaining({
            contractedTotal: contracted,
            paymentsReceived,
          }),
        );
      }
    }
  } catch { /* optional */ }

  // No schedule yet (the usual case before booking): state the venue's Settings payment plan.
  if (paymentScheduleSummary === MISSING_PAYMENT_SCHEDULE && venue && contractedTotalAmount != null) {
    paymentScheduleSummary = configuredPaymentTermsSummary({
      prefs: venue.commercialBookingPrefs,
      contractedTotal: contractedTotalAmount,
      depositAmount: selectionDepositAmount,
      formatAmount: (n) => formatCurrency(n),
    }) ?? MISSING_PAYMENT_SCHEDULE;
  }

  const venueAccessHours = formatVenueAccessHours({
    setupTime: event?.setupTime ?? null,
    startTime: event?.startTime ?? client?.ceremonyTime ?? null,
    endTime: event?.endTime ?? client?.receptionTime ?? null,
    teardownTime: event?.teardownTime ?? null,
  });

  let ceremonySummary: string | null = null;
  let receptionSummary: string | null = null;
  if (event?.id) {
    try {
      const questionnaire = await getQuestionnaire(event.id, "final_details");
      ceremonySummary = formatCeremonyOrReceptionSummary({
        label: "Ceremony",
        location: questionnaire?.ceremonyLocation,
        startTime: questionnaire?.ceremonyStartTime ?? client?.ceremonyTime ?? null,
        spaceAssignmentLabel: ceremonySpaceLabel,
      });
      receptionSummary = formatCeremonyOrReceptionSummary({
        label: "Reception",
        location: questionnaire?.receptionLocation,
        startTime: questionnaire?.receptionStartTime ?? client?.receptionTime ?? null,
        spaceAssignmentLabel: receptionSpaceLabel,
      });
    } catch { /* optional */ }
  }
  if (!ceremonySummary) {
    ceremonySummary = formatCeremonyOrReceptionSummary({
      label: "Ceremony",
      location: null,
      startTime: client?.ceremonyTime ?? null,
      spaceAssignmentLabel: ceremonySpaceLabel,
    });
  }
  if (!receptionSummary) {
    receptionSummary = formatCeremonyOrReceptionSummary({
      label: "Reception",
      location: null,
      startTime: client?.receptionTime ?? null,
      spaceAssignmentLabel: receptionSpaceLabel,
    });
  }

  const venuePhoneRaw = venue?.phone?.trim() || "";
  const clientPhoneRaw = client?.phone?.trim() || "";
  const venueEmailRaw = venue?.email?.trim() || "";
  const clientEmailRaw = client?.email?.trim() || "";
  // Optional contact fields: omit when empty (setIfPresent). Never inject
  // instructional fallback copy into customer-facing generated documents.
  return buildMergeData({
    venueName: venue?.name ?? "",
    venueAddress: venueAddress?.trim() || null,
    venuePhone: venuePhoneRaw ? formatPhoneDisplay(venuePhoneRaw) : null,
    venueEmail: venueEmailRaw || null,
    clientFirstName: client?.firstName ?? "",
    clientLastName: client?.lastName ?? "",
    clientEmail: clientEmailRaw || null,
    clientPhone: clientPhoneRaw ? formatPhoneDisplay(clientPhoneRaw) : null,
    requiredClientSignerNames: opts.requiredClientSignerNames ?? null,
    eventName: event?.name || "Your celebration",
    eventDate: event?.eventDate ?? client?.eventDate ?? null,
    eventType: event?.eventType ?? client?.eventType ?? null,
    guestCount: event?.guestCount ?? client?.guestCount ?? null,
    eventSpaces,
    coordinatorName: coordinatorName || MISSING_COORDINATOR_NAME,
    packageSection,
    includedItemsSummary,
    additionalItemsSummary,
    paymentScheduleSummary,
    contractTotal,
    contractTitle: opts.contractTitle ?? "",
    venueAccessHours,
    ceremonySummary,
    receptionSummary,
    ceremonySpace: resolveCeremonySpace({
      booked: relationshipBooked,
      assignmentName: ceremonyAsgName,
      externalCeremonyLocation: event?.externalCeremonyLocation ?? null,
      preference: ceremonyPreference,
    }),
    receptionSpace: resolveReceptionSpace({
      booked: relationshipBooked,
      assignmentName: receptionAsgName,
      externalReceptionLocation: event?.externalReceptionLocation ?? null,
      preference: receptionPreference,
    }),
    additionalEventSpaces: additionalEventSpacesLabel,
    rehearsalDate: rehearsalDateIso,
    balanceRemaining,
    venueTimezone: venue?.timezone ?? null,
  });
}

export async function updateContractContent_(
  id: string,
  title: string,
  content: string,
  expectedUpdatedAt: string,
  clientSignerContactIds?: string[],
): Promise<ContractActionResult> {
  if (!title.trim() || !content.trim()) return { ok: false, message: "Title and content are required." };
  const result = await withVenue(async (supabase, venueId) => {
    const outcome = await repo.updateContractContent(supabase, venueId, id, title, content, expectedUpdatedAt);
    if (!outcome.ok) return { ok: false, message: outcome.message, reason: outcome.reason } as ContractActionResult;

    if (clientSignerContactIds !== undefined) {
      const contract = await repo.getContract(supabase, venueId, id);
      if (!contract?.clientId) {
        return { ok: false, message: "This draft has no client — cannot update signers." } as ContractActionResult;
      }
      const seeds = await resolveClientSignerSeeds(contract.clientId, clientSignerContactIds);
      if (!seeds.ok) return { ok: false, message: seeds.message } as ContractActionResult;
      const replaced = await repo.replaceDraftClientSigners(supabase, venueId, id, seeds.seeds);
      if (!replaced.ok) return { ok: false, message: replaced.message } as ContractActionResult;
    }

    return { ok: true, updatedAt: outcome.updatedAt } as ContractActionResult;
  });
  return result as ContractActionResult;
}

/** Shared by sendContract (first send) and resendContract — per-signer invite emails. */
async function sendContractInviteEmails(
  contract: ContractWithDetails,
  customMessage?: string,
  /** When set, only these contract_signers.id values receive email (already validated). */
  onlySignerIds?: readonly string[],
): Promise<ResendDeliveryOutcome[]> {
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const baseUrl = publicAppOrigin();
  const brand = emailBrandFromVenue(venue);
  const supabase = await createClient();
  const outcomes: ResendDeliveryOutcome[] = [];

  // Same venue↔couple conversation the outbound recorder uses — pass as
  // threadId so sendEmail sets Reply-To to thread+{id}@inbound when configured.
  const admin = createAdminClient();
  let conversationId: string | null = null;
  if (contract.clientId) {
    const { data: clientRow } = await admin
      .from("clients")
      .select("relationship_id")
      .eq("id", contract.clientId)
      .maybeSingle<{ relationship_id: string | null }>();
    if (clientRow?.relationship_id) {
      conversationId = await findOrCreateVenueCoupleConversation(
        admin,
        venue.id,
        clientRow.relationship_id,
      );
    }
  }

  let clientSigners = (contract.signers ?? []).filter((s) => s.signerType === "client" && s.isRequired);
  if (onlySignerIds) {
    const allow = new Set(onlySignerIds);
    clientSigners = clientSigners.filter((s) => allow.has(s.id));
  }
  if (clientSigners.length > 0) {
    for (const signer of clientSigners) {
      const name = (signer.signerName ?? "").trim() || "Client";
      if (!signer.signerEmail) {
        outcomes.push({
          signerId: signer.id,
          name,
          email: null,
          status: "skipped_no_email",
          message: "No email on file",
        });
        continue;
      }
      const signUrl = `${baseUrl}/sign/${signer.signToken}`;
      const firstName = name.split(/\s+/)[0] || "there";
      const ctx = {
        brand,
        recipientFirstName: firstName,
        contractTitle: contract.title,
        signUrl,
        customMessage,
      };
      const text = buildContractInviteText(ctx);
      const result = await sendEmail({
        to: signer.signerEmail,
        subject: buildContractInviteSubject(ctx),
        text,
        html: buildContractInviteHtml(ctx),
        replyTo: venue.email ?? undefined,
        threadId: conversationId ?? undefined,
        venueName: venue.name,
        category: "contract_signature",
        priority: "critical",
      });
      if (result.ok) {
        if (contract.clientId) {
          await recordExternalClientOutbound(supabase, {
            venueId: venue.id,
            clientId: contract.clientId,
            channel: "email",
            body: text,
            providerId: result.method === "resend" ? result.providerId ?? null : null,
            status: "accepted",
            sourceType: "contract_invite",
            sourceId: contract.id,
          });
        }
        outcomes.push({
          signerId: signer.id,
          name,
          email: signer.signerEmail,
          status: result.method === "mailto" ? "mailto" : "accepted",
          message:
            result.method === "mailto"
              ? "Opened as a draft in your email client (not provider-accepted)."
              : "Accepted by the email provider for delivery (not proof of inbox delivery).",
        });
      } else {
        outcomes.push({
          signerId: signer.id,
          name,
          email: signer.signerEmail,
          status: "failed",
          message: result.message ?? "Could not send",
        });
      }
    }
    return outcomes;
  }

  // Legacy fallback — shared contracts.sign_token to client.email
  // Only when no per-signer rows and no explicit filter (first-send / legacy).
  if (onlySignerIds && onlySignerIds.length > 0) return outcomes;
  if (!contract.clientId) return outcomes;
  const client = await getClient(contract.clientId);
  const legacyName = [client?.firstName, client?.lastName].filter(Boolean).join(" ") || "Client";
  if (!client?.email) {
    outcomes.push({
      signerId: "legacy",
      name: legacyName,
      email: null,
      status: "skipped_no_email",
      message: "No email on file",
    });
    return outcomes;
  }
  const signUrl = `${baseUrl}/sign/${contract.signToken}`;
  const ctx = {
    brand,
    recipientFirstName: client.firstName,
    contractTitle: contract.title,
    signUrl,
    customMessage,
  };
  const text = buildContractInviteText(ctx);
  const result = await sendEmail({
    to: client.email,
    subject: buildContractInviteSubject(ctx),
    text,
    html: buildContractInviteHtml(ctx),
    replyTo: venue.email ?? undefined,
    threadId: conversationId ?? undefined,
    venueName: venue.name,
    category: "contract_signature",
    priority: "critical",
  });
  if (result.ok) {
    await recordExternalClientOutbound(supabase, {
      venueId: venue.id,
      clientId: contract.clientId,
      channel: "email",
      body: text,
      providerId: result.method === "resend" ? result.providerId ?? null : null,
      status: "accepted",
      sourceType: "contract_invite",
      sourceId: contract.id,
    });
    outcomes.push({
      signerId: "legacy",
      name: legacyName,
      email: client.email,
      status: result.method === "mailto" ? "mailto" : "accepted",
      message:
        result.method === "mailto"
          ? "Opened as a draft in your email client (not provider-accepted)."
          : "Accepted by the email provider for delivery (not proof of inbox delivery).",
    });
  } else {
    outcomes.push({
      signerId: "legacy",
      name: legacyName,
      email: client.email,
      status: "failed",
      message: result.message ?? "Could not send",
    });
  }
  return outcomes;
}

export async function venueSignContract(
  id: string,
  signerName: string,
  consent: boolean,
): Promise<ContractActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const role = await getCurrentUserRole();
    if (role !== "owner" && role !== "manager") {
      return { ok: false, message: "Only an Owner or Manager can sign for the venue." } as ContractActionResult;
    }
    if (!signerName.trim()) return { ok: false, message: "Please enter your full name." } as ContractActionResult;
    if (!consent) {
      return { ok: false, message: "Please confirm you agree this constitutes your legal signature." } as ContractActionResult;
    }

    const contract = await repo.getContract(supabase, venueId, id);
    if (!contract) return { ok: false, message: "Contract not found." } as ContractActionResult;

    if (contract.clientId) {
      const { data: practiceRow } = await supabase
        .from("clients")
        .select("practice_run_id")
        .eq("venue_id", venueId)
        .eq("id", contract.clientId)
        .maybeSingle();
      const practiceRunId = (practiceRow as { practice_run_id?: string | null } | null)?.practice_run_id;
      if (typeof practiceRunId === "string" && practiceRunId.trim()) {
        return {
          ok: false,
          message:
            "Practice Runs simulate venue countersignature inside the guided journey. Genuine electronic signatures are not created.",
        } as ContractActionResult;
      }
    }

    const safety = assertCustomerSafeContractContent(contract.content, { allowPlaceholders: true });
    if (!safety.ok) return { ok: false, message: safety.message } as ContractActionResult;

    const { headers } = await import("next/headers");
    const headerList = await headers();
    const forwardedFor = headerList.get("x-forwarded-for");
    const ip = forwardedFor ? forwardedFor.split(",")[0].trim() : null;
    const userAgent = headerList.get("user-agent");
    const actor = await currentActor(venueId);
    const venue = await getCurrentVenue();
    const staff = await getCurrentStaffMember(venueId);

    const outcome = await repo.venueSignContract(supabase, venueId, id, {
      signerName: signerName.trim(),
      signerEmail: venue?.email ?? staff?.email ?? null,
      signerRole: role,
      signerRefId: actor.userId ?? "",
      consent,
      consentText: CONTRACT_SIGNATURE_CONSENT_TEXT,
      contentHash: hashContractContent(contract.content),
      ip,
      userAgent,
      actorId: actor.userId,
      actorLabel: actor.label,
    });
    if (!outcome.ok) return { ok: false, message: outcome.message } as ContractActionResult;

    // Fully executed side-effects fire when the venue countersigns (client-first).
    void recordEngagementEvent({
      venueId,
      eventType: "contract.signed",
      actorType: "venue_user",
      entityType: "contract",
      entityId: id,
    });
    if (contract.eventId) {
      const { triggerAutoComplete } = await import("@/lib/playbooks/service");
      await triggerAutoComplete(supabase, venueId, contract.eventId, "contract_signed");
    }
    if (contract.clientId) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase.from("luv_celebrations") as any).insert({
          venue_id: venueId,
          client_id: contract.clientId,
          event_id: contract.eventId,
          celebration_type: "contract_signed",
          entity_id: id,
        });
      } catch {
        // Unique conflict is fine — celebration already recorded.
      }
    }

    return {
      ok: true,
      newlyBooked: false,
      clientId: contract.clientId,
      eventId: contract.eventId,
    } as ContractActionResult;
  });
  return result as ContractActionResult;
}

export async function withdrawVenueSignature(id: string): Promise<ContractActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const role = await getCurrentUserRole();
    if (role !== "owner" && role !== "manager") {
      return { ok: false, message: "Only an Owner or Manager can withdraw the venue signature." } as ContractActionResult;
    }
    const actor = await currentActor(venueId);
    const outcome = await repo.clearVenueSignature(supabase, venueId, id, actor.userId, actor.label);
    if (!outcome.ok) return { ok: false, message: outcome.message } as ContractActionResult;
    return { ok: true } as ContractActionResult;
  });
  return result as ContractActionResult;
}

export async function sendContract(
  id: string,
  customMessage?: string,
  _options?: { acknowledgePlaceholders?: boolean },
): Promise<ContractActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const contract = await repo.getContract(supabase, venueId, id);
    if (!contract) return { ok: false, message: "Contract not found." } as ContractActionResult;
    if (contract.executionOrigin === "external") {
      return {
        ok: false,
        message: "This agreement was executed outside Hello to Cheers. It cannot be sent for HTC e-signature — attach the original signed file as a document instead.",
      } as ContractActionResult;
    }

    if (contract.clientId) {
      const { data: practiceRow } = await supabase
        .from("clients")
        .select("practice_run_id")
        .eq("venue_id", venueId)
        .eq("id", contract.clientId)
        .maybeSingle();
      const practiceRunId = (practiceRow as { practice_run_id?: string | null } | null)?.practice_run_id;
      const { practiceSideEffectBlockResult } = await import("@/lib/practice-run/isolation");
      const blocked = practiceSideEffectBlockResult({
        practiceRunId,
        kind: "client_invitation",
      });
      if (blocked) {
        return {
          ok: false,
          message:
            "Practice Runs simulate sending agreements inside the guided journey. Real signing invitations are not sent.",
        } as ContractActionResult;
      }
    }

    // Client-first: venue signature is not required to issue the contract.

    const signerSelectionIds = contract.clientId
      ? await resolveSignerSelectionIdsFromContract(contract.clientId, contract.signers ?? [])
      : undefined;
    const materialized = await materializeAuthoredContractContent({
      authoredContent: contract.content,
      clientId: contract.clientId ?? "",
      eventId: contract.eventId ?? "",
      contractTitle: contract.title,
      clientSignerContactIds: signerSelectionIds,
    });
    if (!materialized.ok) {
      return { ok: false, message: materialized.message } as ContractActionResult;
    }
    // A client agreement cannot go out while starter policy placeholders remain.
    const safety = assertCustomerSafeContractContent(materialized.content, {
      allowPlaceholders: false,
    });
    if (!safety.ok) {
      return {
        ok: false,
        message: safety.message,
        ...(safety.code ? { code: safety.code } : {}),
      } as ContractActionResult;
    }
    await repo.forceResolveContractContent(supabase, venueId, id, materialized.content);
    const customerFacing = { ...contract, content: materialized.content };

    const venue = await getCurrentVenue();
    const brandingSnapshot = venue ? captureContractBrandingSnapshot(venue) : undefined;
    const outcome = await repo.updateContractStatus(supabase, venueId, id, "sent", {
      sentAt: true,
      brandingSnapshot,
    });
    if (!outcome.ok) return { ok: false, message: outcome.message } as ContractActionResult;
    const actor = await currentActor(venueId);
    await repo.insertContractActivity(
      supabase, venueId, id, "sent", "Contract sent to client for review",
      undefined, actor.userId, actor.label,
    );

    // Work Package D4 — Document Domain integration.
    {
      const existingDocumentId = await documentIntegration.getContractDocumentId(supabase, id);
      if (!existingDocumentId) {
        const { documentId: newDocumentId } = await documentIntegration.publishContractDocument(supabase, customerFacing);
        if (contract.amendsContractId) {
          const priorDocumentId = await documentIntegration.getContractDocumentId(supabase, contract.amendsContractId);
          if (priorDocumentId) {
            await documentIntegration.recordAmendmentLineage(supabase, newDocumentId, priorDocumentId);
          }
        }
      } else {
        await documentIntegration.versionContractDocument(supabase, existingDocumentId, materialized.content, { type: "venue", id: venueId });
      }
    }

    const refreshed = await repo.getContract(supabase, venueId, id);
    await sendContractInviteEmails(refreshed ?? contract, customMessage);

    const cadence = await getReminderCadence();
    await createRemindersForContract(supabase, venueId, id, (refreshed ?? contract).expiresAt, cadence);

    return { ok: true } as ContractActionResult;
  });
  return result as ContractActionResult;
}

export type ContractResendResult =
  | {
      ok: true;
      deliveries: ResendDeliveryOutcome[];
      message: string;
      /** Snapshot proof that resend did not mutate signing state. */
      signatureSnapshot: { signerId: string; signedAt: string | null }[];
      status: string;
      contentHashUnchanged: true;
    }
  | {
      ok: false;
      message?: string;
      reason?: "stale" | "not_editable" | "not_found";
      deliveries?: ResendDeliveryOutcome[];
    };

/**
 * Work Package D5E — "Resend" for a contract already `sent` and still
 * awaiting signature. Selected signer ids control delivery; missing selection
 * defaults to every required client signatory (backward-compatible).
 */
export async function resendContract(
  id: string,
  customMessage?: string,
  selectedSignerIds?: string[],
): Promise<ContractResendResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const contract = await repo.getContract(supabase, venueId, id);
    if (!contract) return { ok: false, message: "Contract not found." } as ContractResendResult;
    if (contract.status !== "sent") {
      return {
        ok: false,
        message: "Only a contract that's already been sent and is still awaiting signature can be resent.",
      } as ContractResendResult;
    }

    const required = (contract.signers ?? []).filter((s) => s.signerType === "client" && s.isRequired);
    const beforeSignatures = (contract.signers ?? []).map((s) => ({
      signerId: s.id,
      signedAt: s.signedAt,
    }));
    const beforeContent = contract.content;
    const beforeStatus = contract.status;

    let deliveries: ResendDeliveryOutcome[];
    if (required.length === 0) {
      // Legacy single-token contracts — no per-signer rows to select.
      if (selectedSignerIds !== undefined && selectedSignerIds.length > 0) {
        return {
          ok: false,
          message: "Recipients must be selected from this contract's signatories.",
        } as ContractResendResult;
      }
      deliveries = await sendContractInviteEmails(contract, customMessage);
    } else {
      const idsToSend =
        selectedSignerIds !== undefined
          ? selectedSignerIds
          : required.map((s) => s.id);
      const validated = validateResendSelection(contract.signers ?? [], idsToSend);
      if (!validated.ok) {
        return { ok: false, message: validated.message } as ContractResendResult;
      }
      deliveries = await sendContractInviteEmails(contract, customMessage, validated.signerIds);
    }
    const summary = summarizeResendDeliveries(deliveries);

    const actor = await currentActor(venueId);
    const recipientNames = deliveries.map((d) => d.name).join(", ");
    await repo.insertContractActivity(
      supabase,
      venueId,
      id,
      "resent",
      "Contract resent for signing",
      recipientNames
        ? `Recipients: ${recipientNames}. ${summary.message}`
        : summary.message,
      actor.userId,
      actor.label,
    );

    const refreshed = await repo.getContract(supabase, venueId, id);
    const afterSignatures = (refreshed?.signers ?? contract.signers ?? []).map((s) => ({
      signerId: s.id,
      signedAt: s.signedAt,
    }));
    // Resend must not change terms, version, status, or signatures.
    if (refreshed && (refreshed.content !== beforeContent || refreshed.status !== beforeStatus)) {
      return {
        ok: false,
        message: "Resend aborted: contract state changed unexpectedly.",
        deliveries,
      } as ContractResendResult;
    }

    if (!summary.ok) {
      return { ok: false, message: summary.message, deliveries } as ContractResendResult;
    }

    return {
      ok: true,
      deliveries,
      message: summary.message,
      signatureSnapshot: afterSignatures.length ? afterSignatures : beforeSignatures,
      status: beforeStatus,
      contentHashUnchanged: true as const,
    } as ContractResendResult;
  });
  return result as ContractResendResult;
}

export async function cancelContract(id: string): Promise<ContractActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const outcome = await repo.updateContractStatus(supabase, venueId, id, "cancelled");
    if (!outcome.ok) return { ok: false, message: outcome.message } as ContractActionResult;
    const actor = await currentActor(venueId);
    await repo.insertContractActivity(
      supabase, venueId, id, "cancelled", "Contract cancelled",
      undefined, actor.userId, actor.label,
    );
    return { ok: true } as ContractActionResult;
  });
  return result as ContractActionResult;
}

/**
 * Reopen-for-editing is retired after venue signature (content immutable).
 * Owner/Manager gate retained; repository always fails closed → Clone & Resend.
 */
export async function reopenContractForEditing(id: string): Promise<ContractActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const role = await getCurrentUserRole();
    if (role !== "owner" && role !== "manager") {
      return { ok: false, message: "Only an Owner or Manager can reopen a contract for editing." } as ContractActionResult;
    }
    const actor = await currentActor(venueId);
    const outcome = await repo.reopenForEditing(supabase, venueId, id, actor.userId, actor.label);
    if (!outcome.ok) return { ok: false, message: outcome.message } as ContractActionResult;
    return { ok: true } as ContractActionResult;
  });
  return result as ContractActionResult;
}

/**
 * Create New Version — product entry point for locked contracts.
 * Reuses cloneAndResendContract (new contract id, fresh signers, amends_contract_id).
 * Does not mutate the source. Does not copy signing evidence.
 */
export async function createNewVersionFromContract(sourceContractId: string): Promise<CreateContractResult> {
  return cloneAndResendContract(sourceContractId);
}

/**
 * Clone engine used by Create New Version.
 * Creates a NEW draft with copied content/client/event; fresh signers/tokens;
 * original remains completely unchanged. Uses amends_contract_id for lineage.
 */
export async function cloneAndResendContract(sourceContractId: string): Promise<CreateContractResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const source = await repo.getContract(supabase, venueId, sourceContractId);
    if (!source) return { ok: false, message: "Original contract not found." } as CreateContractResult;
    if (source.executionOrigin === "external") {
      return {
        ok: false,
        message: "Externally executed agreements cannot start a new Hello to Cheers signing version. Attach a revised signed file as a document instead.",
      } as CreateContractResult;
    }

    const anyClientSigned = (source.signers ?? []).some(
      (s) => s.signerType === "client" && s.signedAt != null,
    );
    const venueSigned = (source.signers ?? []).some(
      (s) => s.signerType === "venue" && s.signedAt != null,
    );
    if (!venueSigned && !anyClientSigned && source.status !== "signed") {
      return {
        ok: false,
        message: "Create New Version is available after the client has signed (so the signed version is preserved).",
      } as CreateContractResult;
    }

    if (!source.clientId) {
      return { ok: false, message: "This contract has no client — cannot create a new version." } as CreateContractResult;
    }

    const signerSelectionIds = await resolveSignerSelectionIdsFromContract(
      source.clientId,
      source.signers ?? [],
    );
    const seeds = await resolveClientSignerSeeds(source.clientId, signerSelectionIds);
    if (!seeds.ok) return { ok: false, message: seeds.message } as CreateContractResult;

    const newContractId = await repo.insertContract(supabase, venueId, {
      templateId: source.templateId ?? "",
      clientId: source.clientId,
      eventId: source.eventId ?? "",
      title: source.title,
      content: source.content,
      amendsContractId: sourceContractId,
    });
    await repo.insertContractSigners(supabase, venueId, newContractId, seeds.seeds);
    const actor = await currentActor(venueId);
    await repo.insertContractActivity(
      supabase, venueId, newContractId, "contract_created",
      `New version of "${source.title}"`,
      "New draft for a revised signing cycle. The original contract remains unchanged.",
      actor.userId, actor.label,
    );

    return { ok: true, contractId: newContractId } as CreateContractResult;
  });
  return result as CreateContractResult;
}

export async function deleteContract_(id: string): Promise<ContractActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const role = await getCurrentUserRole();
    if (role !== "owner" && role !== "manager") {
      return { ok: false, message: "Only an Owner or Manager can delete a contract." } as ContractActionResult;
    }
    const outcome = await repo.deleteContract(supabase, venueId, id);
    if (!outcome.ok) return { ok: false, message: outcome.message } as ContractActionResult;
    return { ok: true } as ContractActionResult;
  });
  return result as ContractActionResult;
}

/** Public action — signs via SECURITY DEFINER RPC (per-signer or legacy). */
export async function signContractByToken(
  token: string,
  signerName: string,
  consent: boolean,
  initials: { key: string; label?: string; text: string }[] = [],
): Promise<{ ok: boolean; message?: string; clientId?: string | null; celebrated?: boolean; fullyExecuted?: boolean }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  if (!signerName.trim()) return { ok: false, message: "Please enter your full name." };
  if (!consent) return { ok: false, message: "Please confirm you agree this constitutes your legal signature." };
  const supabase = await createClient();

  const { headers } = await import("next/headers");
  const headerList = await headers();
  const forwardedFor = headerList.get("x-forwarded-for");
  const ip = forwardedFor ? forwardedFor.split(",")[0].trim() : null;
  const userAgent = headerList.get("user-agent");

  const contractRow = await repo.getContractByToken(supabase, token);
  if (!contractRow) return { ok: false, message: "This contract is not available for signing." };

  // Expiration (also enforced in RPC — defense in depth)
  if (contractRow.expiresAt && contractRow.expiresAt < new Date().toISOString().slice(0, 10)) {
    return { ok: false, message: "This signing link has expired." };
  }

  if (contractRow.status !== "sent") {
    return { ok: false, message: "This contract is not available for signing." };
  }
  if (findUntouchedPolicyPlaceholders(contractRow.content).length > 0) {
    return { ok: false, message: CONTRACT_NOT_READY_FOR_CLIENT };
  }

  const { validateInitialsCompletions } = await import("@/lib/contracts/initials-anchors");
  const initialsGate = validateInitialsCompletions(contractRow.content, initials);
  if (!initialsGate.ok) return { ok: false, message: initialsGate.message };

  const contentHash = hashContractContent(contractRow.content);
  const isLegacy = contractRow.tokenSigner?.legacy === true || !contractRow.tokenSigner?.id;

  // Initials evidence is stored only on the per-signer RPC path.
  if (isLegacy && initialsGate.normalized.length > 0) {
    return {
      ok: false,
      message:
        "This agreement uses an older signing link that cannot record initials. Please ask the venue for a new signing link.",
    };
  }

  if (!isLegacy) {
    if (contractRow.tokenSigner?.signerType === "venue") {
      return { ok: false, message: "This contract is not available for signing." };
    }
    if (contractRow.tokenSigner?.signedAt) {
      return { ok: false, message: "This contract is not available for signing." };
    }

    const { data, error } = await supabase.rpc("sign_contract_signer", {
      p_token: token,
      p_signer: signerName.trim(),
      p_ip: ip,
      p_user_agent: userAgent,
      p_consent: consent,
      p_consent_text: CONTRACT_SIGNATURE_CONSENT_TEXT,
      p_content_hash: contentHash,
      p_initials: initialsGate.normalized.map((n) => ({
        key: n.key,
        label: n.label,
        text: n.text,
      })),
    });
    if (error) return { ok: false, message: error.message };
    const result = data as { ok: boolean; celebrated?: boolean; fully_executed?: boolean; reason?: string } | null;
    if (!result?.ok) {
      if (result?.reason === "content_hash_mismatch") {
        return { ok: false, message: "This agreement could not be completed because its content no longer matches what was signed. Please contact the venue." };
      }
      if (result?.reason === "initials_required" || result?.reason === "initials_invalid") {
        return { ok: false, message: "Please complete every required initials field before signing." };
      }
      return { ok: false, message: "This contract is not available for signing." };
    }

    if (result.fully_executed && contractRow.venueId) {
      const adminForReminders = createAdminClient();
      await cancelRemindersForContract(adminForReminders as never, contractRow.venueId, contractRow.id);
      void recordEngagementEvent({
        venueId: contractRow.venueId,
        eventType: "contract.signed",
        actorType: "couple",
        entityType: "contract",
        entityId: contractRow.id,
      });
      if (contractRow.eventId) {
        const { triggerAutoComplete } = await import("@/lib/playbooks/service");
        const admin = createAdminClient();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await triggerAutoComplete(admin as any, contractRow.venueId, contractRow.eventId, "contract_signed");
      }
    }

    return {
      ok: true,
      clientId: contractRow.clientId ?? null,
      celebrated: result.celebrated === true,
      fullyExecuted: result.fully_executed === true,
    };
  }

  // Legacy shared-token path for in-flight contracts
  const { data, error } = await supabase.rpc("sign_contract", {
    p_token: token,
    p_signer: signerName.trim(),
    p_ip: ip,
    p_user_agent: userAgent,
    p_consent: consent,
  });
  if (error) return { ok: false, message: error.message };
  const result = data as { ok: boolean; celebrated?: boolean } | null;
  if (!result?.ok) return { ok: false, message: "This contract is not available for signing." };

  if (contractRow.venueId) {
    const adminForReminders = createAdminClient();
    await cancelRemindersForContract(adminForReminders as never, contractRow.venueId, contractRow.id);
    void recordEngagementEvent({
      venueId: contractRow.venueId,
      eventType: "contract.signed",
      actorType: "couple",
      entityType: "contract",
      entityId: contractRow.id,
    });
    if (contractRow.eventId) {
      const { triggerAutoComplete } = await import("@/lib/playbooks/service");
      const admin = createAdminClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await triggerAutoComplete(admin as any, contractRow.venueId, contractRow.eventId, "contract_signed");
    }
  }

  return { ok: true, clientId: contractRow.clientId ?? null, celebrated: result.celebrated === true, fullyExecuted: true };
}

export { mergeContent };
