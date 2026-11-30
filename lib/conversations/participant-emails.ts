/**
 * Resolve outbound email addresses from active conversation participants.
 * Selected threads email only authorized participants — never the whole portal.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

export async function resolveActiveParticipantEmails(
  client: AnyDb,
  conversationId: string,
): Promise<string[]> {
  const { data: parts, error } = await client
    .from("conversation_participants")
    .select("participant_type, participant_id")
    .eq("conversation_id", conversationId)
    .is("removed_at", null);

  if (error) throw error;
  const rows = (parts ?? []) as Array<{ participant_type: string; participant_id: string }>;
  const emails: string[] = [];

  for (const p of rows) {
    if (p.participant_type === "lead_or_client") {
      const { data: clientRow } = await client
        .from("clients")
        .select("email")
        .eq("id", p.participant_id)
        .maybeSingle();
      if (clientRow?.email) {
        emails.push(String(clientRow.email).trim());
        continue;
      }
      const { data: leadRow } = await client
        .from("leads")
        .select("email")
        .eq("id", p.participant_id)
        .maybeSingle();
      if (leadRow?.email) emails.push(String(leadRow.email).trim());
    } else if (p.participant_type === "contact") {
      const { data: contact } = await client
        .from("client_contacts")
        .select("email")
        .eq("id", p.participant_id)
        .maybeSingle();
      if (contact?.email) emails.push(String(contact.email).trim());
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const e = raw.toLowerCase();
    if (!e.includes("@") || seen.has(e)) continue;
    seen.add(e);
    out.push(raw);
  }
  return out;
}
