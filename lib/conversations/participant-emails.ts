/**
 * Resolve outbound email addresses from active conversation participants.
 * Selected threads email only authorized participants — never the whole portal.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

export type ActiveParticipantAudience = {
  label: string;
  email: string | null;
};

function personLabel(row: {
  first_name?: string | null;
  last_name?: string | null;
  name?: string | null;
} | null): string | null {
  if (!row) return null;
  if (row.name?.trim()) return row.name.trim();
  const parts = [row.first_name, row.last_name].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

/**
 * Active selected-thread audience with display names for staff compose UI.
 * Emails remain the delivery addresses; labels are for human recognition.
 */
export async function resolveActiveParticipantAudience(
  client: AnyDb,
  conversationId: string,
): Promise<ActiveParticipantAudience[]> {
  const { data: parts, error } = await client
    .from("conversation_participants")
    .select("participant_type, participant_id")
    .eq("conversation_id", conversationId)
    .is("removed_at", null);

  if (error) throw error;
  const rows = (parts ?? []) as Array<{ participant_type: string; participant_id: string }>;
  const out: ActiveParticipantAudience[] = [];
  const seen = new Set<string>();

  for (const p of rows) {
    let label: string | null = null;
    let email: string | null = null;

    if (p.participant_type === "lead_or_client") {
      const { data: clientRow } = await client
        .from("clients")
        .select("email, first_name, last_name")
        .eq("id", p.participant_id)
        .maybeSingle();
      if (clientRow) {
        label = personLabel(clientRow);
        email = clientRow.email ? String(clientRow.email).trim() : null;
      } else {
        const { data: leadRow } = await client
          .from("leads")
          .select("email, first_name, last_name")
          .eq("id", p.participant_id)
          .maybeSingle();
        if (leadRow) {
          label = personLabel(leadRow);
          email = leadRow.email ? String(leadRow.email).trim() : null;
        }
      }
    } else if (p.participant_type === "contact") {
      const { data: contact } = await client
        .from("client_contacts")
        .select("email, first_name, last_name, role_label")
        .eq("id", p.participant_id)
        .maybeSingle();
      if (contact) {
        const base = personLabel(contact);
        label = contact.role_label?.trim()
          ? `${base ?? "Contact"} (${contact.role_label.trim()})`
          : base;
        email = contact.email ? String(contact.email).trim() : null;
      }
    }

    const key = `${label ?? ""}|${(email ?? "").toLowerCase()}|${p.participant_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      label: label || email || "Participant",
      email: email && email.includes("@") ? email : null,
    });
  }

  return out;
}

export async function resolveActiveParticipantEmails(
  client: AnyDb,
  conversationId: string,
): Promise<string[]> {
  const audience = await resolveActiveParticipantAudience(client, conversationId);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of audience) {
    if (!row.email) continue;
    const e = row.email.toLowerCase();
    if (seen.has(e)) continue;
    seen.add(e);
    out.push(row.email);
  }
  return out;
}
