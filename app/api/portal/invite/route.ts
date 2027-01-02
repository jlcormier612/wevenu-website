/**
 * POST /api/portal/invite
 *
 * Sends personalized invitation emails to selected guests.
 * Each email contains the guest's unique rsvp_token link.
 *
 * Body: { token, guestIds: string[], emailType: 'invitation' | 'reminder' | 'update' }
 * Returns: { ok, sent, failed, errors }
 */

import { NextResponse } from "next/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { isEmailConfigured, sendEmail } from "@/lib/email/send";
import {
  backfillProviderIds,
  buildInviteSuccessMessage,
  buildPersistenceFailureResponse,
  confirmInvitationLog,
  findProviderReceipt,
  guestRsvpIdempotencyKey,
  persistAcceptedInvitationsDirectly,
  type AcceptedDelivery,
  type LogInvitationsResult,
} from "./persistence";

type InvitePayload = {
  token: string;
  guestIds: string[];
  emailType?: string;
  message?: string;
};

export async function POST(request: Request) {
  try {
    const { token, guestIds, emailType = "invitation", message } = (await request.json()) as InvitePayload;
    if (!token || !guestIds?.length) {
      return NextResponse.json({ ok: false, error: "Missing required fields." }, { status: 400 });
    }

    // Portal couple sessions are not readable under anon RLS. Resolve the
    // access_token with the service role (same pattern as resolvePortalContext),
    // then scope every subsequent read to that session's venue/client.
    const admin = createAdminClient();

    const { data: session } = await admin
      .from("client_portal_sessions")
      .select("venue_id, client_id, expires_at")
      .eq("access_token", token)
      .maybeSingle<{ venue_id: string; client_id: string; expires_at: string | null }>();
    if (!session) return NextResponse.json({ ok: false, error: "Invalid token." }, { status: 401 });
    if (session.expires_at && new Date(session.expires_at).getTime() <= Date.now()) {
      return NextResponse.json({ ok: false, error: "Invalid token." }, { status: 401 });
    }

    // Load context for the email
    const { data: client } = await admin
      .from("clients")
      .select("first_name, partner_first_name")
      .eq("id", session.client_id)
      .maybeSingle<{ first_name: string; partner_first_name: string | null }>();

    const { data: venue } = await admin
      .from("venues")
      .select("name, email, primary_color, logo_url")
      .eq("id", session.venue_id)
      .maybeSingle<{ name: string; email: string | null; primary_color: string; logo_url: string | null }>();

    const { data: event } = await admin
      .from("events")
      .select("event_date, name")
      .eq("client_id", session.client_id)
      .eq("venue_id", session.venue_id)
      .order("event_date")
      .limit(1)
      .maybeSingle<{ event_date: string; name: string }>();

    const { data: website } = await admin
      .from("couple_websites")
      .select("slug")
      .eq("client_id", session.client_id)
      .eq("venue_id", session.venue_id)
      .eq("is_published", true)
      .maybeSingle<{ slug: string }>();

    // Fetch selected guests with email + rsvp_token
    const { data: guests } = await admin
      .from("couple_guests")
      .select("id, first_name, last_name, email, rsvp_token")
      .in("id", guestIds)
      .eq("client_id", session.client_id)
      .eq("venue_id", session.venue_id)
      .not("email", "is", null)
      .not("rsvp_token", "is", null);

    if (!guests?.length) {
      return NextResponse.json({ ok: true, sent: 0, failed: 0, errors: ["No guests with email addresses found."] });
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    const coupleName = [client?.first_name, client?.partner_first_name].filter(Boolean).join(" & ");
    const eventDate = event?.event_date
      ? new Date(event.event_date + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
      : null;

    const results = {
      sent: 0,
      deferred: 0,
      failed: 0,
      errors: [] as string[],
      deferredGuestIds: [] as string[],
      sentGuestIds: [] as string[],
    };
    const acceptedDeliveries: AcceptedDelivery[] = [];
    const configured = isEmailConfigured();

    for (const guest of guests as { id: string; first_name: string; email: string; rsvp_token: string }[]) {
      const rsvpUrl = `${appUrl}/rsvp/${guest.rsvp_token}`;
      const websiteUrl = website?.slug ? `${appUrl}/w/${website.slug}` : null;
      const subject = emailType === "reminder"
        ? `Reminder: RSVP for ${coupleName}'s Wedding`
        : emailType === "update"
        ? `An update from ${coupleName}'s Wedding`
        : `You're invited! ${coupleName}'s Wedding`;

      const html = buildInvitationHtml({
        guestName: guest.first_name,
        coupleName,
        eventDate,
        venueName: venue?.name ?? "",
        venueColor: venue?.primary_color ?? "#5D6F5D",
        venueLogoUrl: venue?.logo_url ?? null,
        rsvpUrl,
        websiteUrl,
        emailType,
        message,
      });

      if (!configured) {
        console.log(`[invite] DEV: would send to ${guest.email}: ${rsvpUrl}`);
        results.sent++;
        results.sentGuestIds.push(guest.id);
        acceptedDeliveries.push({ guestId: guest.id, email: guest.email, providerId: null });
        continue;
      }

      // Durable no-resend recovery for THIS delivery attempt only
      // (invitation = lifetime; reminder/update = UTC day). Fail closed on
      // lookup errors — never treat a failed lookup as "absent" and resend.
      const priorReceipt = await findProviderReceipt(admin, {
        guestId: guest.id,
        emailType,
        venueId: session.venue_id,
        clientId: session.client_id,
      });
      if (priorReceipt.status === "error") {
        results.failed++;
        results.errors.push(`${guest.email}: receipt lookup failed — ${priorReceipt.detail}`);
        continue;
      }
      if (priorReceipt.status === "found") {
        results.sent++;
        results.sentGuestIds.push(guest.id);
        acceptedDeliveries.push({
          guestId: guest.id,
          email: guest.email,
          providerId: priorReceipt.providerId,
          historyRowId: priorReceipt.id,
        });
        continue;
      }

      const sendResult = await sendEmail({
        to: guest.email,
        subject,
        html,
        text: `${subject}\n\nRSVP: ${rsvpUrl}`,
        venueName: venue?.name ?? "Your venue",
        replyTo: venue?.email ?? undefined,
        category: "guest_rsvp_invite",
        priority: "bulk",
        venueId: session.venue_id,
        // invitation: stable key (24h provider dedupe for persistence retry).
        // reminder/update: day-bucketed so legitimate next-day sends are not suppressed.
        idempotencyKey: guestRsvpIdempotencyKey(guest.id, emailType),
        pacingMaxWaitMs: 0,
      });

      if (sendResult.ok && sendResult.method === "resend") {
        // Provider accepted — only then count as sent (never before acceptance).
        results.sent++;
        results.sentGuestIds.push(guest.id);
        acceptedDeliveries.push({
          guestId: guest.id,
          email: guest.email,
          providerId: sendResult.providerId ?? null,
        });
        continue;
      }

      if (!sendResult.ok && (sendResult.code === "capacity" || sendResult.code === "pacing_unavailable" || sendResult.code === "rate_limit" || sendResult.code === "quota" || sendResult.code === "temporary")) {
        // Not discarded: guest remains unsent; venue can retry. No automatic outbox
        // for guest RSVP (would be a larger architectural addition — see Phase B report).
        // Deferred must never be passed to log_invitations_sent.
        results.deferred++;
        results.deferredGuestIds.push(guest.id);
        results.errors.push(`${guest.email}: deferred — ${sendResult.message}`);
        continue;
      }

      results.failed++;
      results.errors.push(
        `${guest.email}: ${sendResult.ok ? "unsupported delivery method" : sendResult.message}`,
      );
    }

    // Log only guests whose send was accepted by the provider (or DEV simulated).
    // SECURITY DEFINER RPC — validates token again server-side.
    // Must await: fire-and-forget is dropped when the App Router finishes the
    // response, leaving invitation_status stuck at ready despite sent>0.
    if (results.sentGuestIds.length > 0) {
      const expected = results.sentGuestIds.length;
      const { data: logData, error: logError } = await admin.rpc("log_invitations_sent", {
        p_token: token,
        p_guest_ids: results.sentGuestIds,
        p_email_type: emailType,
      });
      const confirmed = confirmInvitationLog(logError, logData as LogInvitationsResult, expected);
      if (confirmed.confirmed) {
        await backfillProviderIds(admin, {
          venueId: session.venue_id,
          clientId: session.client_id,
          emailType,
          accepted: acceptedDeliveries,
        });
      } else {
        console.error("[invite] log_invitations_sent not confirmed:", confirmed.detail);
        const recovery = await persistAcceptedInvitationsDirectly(admin, {
          venueId: session.venue_id,
          clientId: session.client_id,
          emailType,
          coupleFirstName: client?.first_name,
          accepted: acceptedDeliveries,
        });
        if (!recovery.ok || recovery.persisted < expected) {
          // Only claim no-resend safety when receipts are actually on disk.
          let receiptsOnDisk = 0;
          for (const d of acceptedDeliveries) {
            const receipt = await findProviderReceipt(admin, {
              guestId: d.guestId,
              emailType,
              venueId: session.venue_id,
              clientId: session.client_id,
            });
            if (receipt.status === "found") receiptsOnDisk += 1;
          }
          return NextResponse.json(
            buildPersistenceFailureResponse(results, confirmed.detail, {
              durableRecoveryAttempted: true,
              retrySafeWithoutResend: receiptsOnDisk === expected,
            }),
            { status: 503 },
          );
        }
        // Direct recovery persisted guest status + provider_id receipts.
      }
    }

    return NextResponse.json({
      ok: true,
      sent: results.sent,
      deferred: results.deferred,
      failed: results.failed,
      errors: results.errors,
      deferredGuestIds: results.deferredGuestIds,
      sentGuestIds: results.sentGuestIds,
      message: buildInviteSuccessMessage(results),
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Unknown error." }, { status: 500 });
  }
}

function buildInvitationHtml({ guestName, coupleName, eventDate, venueName, venueColor, venueLogoUrl, rsvpUrl, websiteUrl, emailType, message }: {
  guestName: string; coupleName: string; eventDate: string | null;
  venueName: string; venueColor: string; venueLogoUrl: string | null;
  rsvpUrl: string; websiteUrl: string | null; emailType: string; message?: string;
}): string {
  const LINEN = "#F7F5F1";
  const isReminder = emailType === "reminder";
  const isUpdate = emailType === "update";
  const logoHtml = venueLogoUrl
    ? `<img src="${venueLogoUrl}" alt="${venueName}" style="height:32px;width:32px;border-radius:999px;object-fit:cover;margin-bottom:8px;">`
    : "";

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:${LINEN};font-family:Georgia,'Times New Roman',serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:${LINEN};padding:32px 16px;">
    <tr><td>
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #DED6CA;">
        <tr><td style="background:${venueColor};padding:28px;text-align:center;">
          ${logoHtml}
          <p style="margin:0;color:rgba(255,255,255,0.7);font-size:13px;">${venueName}</p>
          <p style="margin:8px 0 0;color:#fff;font-size:28px;font-weight:600;letter-spacing:-0.5px;">${coupleName}</p>
          ${eventDate ? `<p style="margin:6px 0 0;color:rgba(255,255,255,0.85);font-size:15px;">${eventDate}</p>` : ""}
        </td></tr>
        <tr><td style="padding:32px 28px;">
          <p style="margin:0 0 16px;font-size:18px;color:#1a1a1a;">Dear ${guestName},</p>
          <p style="margin:0 0 24px;font-size:15px;color:#555;line-height:1.7;">
            ${isUpdate
              ? (message?.trim() || `We wanted to let you know that some details have changed since you RSVP'd — please check the latest on our website below.`)
              : isReminder
              ? `Just a friendly reminder — we'd love to know if you can join us! Please take a moment to RSVP using your personal link below.`
              : `We are so excited to share our special day with you and would love for you to celebrate with us.`}
          </p>
          <div style="text-align:center;margin:32px 0;">
            <a href="${isUpdate && websiteUrl ? websiteUrl : rsvpUrl}" style="display:inline-block;background:${venueColor};color:#fff;text-decoration:none;padding:14px 32px;border-radius:10px;font-size:16px;font-weight:600;letter-spacing:0.3px;">
              ${isUpdate ? "See What's Changed →" : isReminder ? "Submit Your RSVP" : "RSVP Now →"}
            </a>
          </div>
          ${websiteUrl ? `
          <p style="margin:0;font-size:13px;color:#888;text-align:center;">
            Visit our website for event details, schedule, travel info, and more:<br>
            <a href="${websiteUrl}" style="color:${venueColor};text-decoration:none;">${websiteUrl}</a>
          </p>` : ""}
        </td></tr>
        <tr><td style="padding:16px 28px;border-top:1px solid #F0EDE9;text-align:center;">
          <p style="margin:0;font-size:11px;color:#B8AEA1;">
            With love, ${coupleName}
            <br>${venueName}
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
