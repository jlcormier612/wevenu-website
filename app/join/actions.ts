"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { createClient } from "@/integrations/supabase/server";
import { safeLoginEmailPrefill } from "@/lib/auth/login-email-prefill";
import { isSupabaseConfigured } from "@/lib/env";
import {
  clientRequestMeta,
  recordVenueSubscriptionLegalAcceptances,
} from "@/lib/legal/service";
import {
  parseLegalAcceptedFromFormData,
  requireSignupLegalAccepted,
} from "@/lib/legal/signup-consent";
import { createTeamAccountAndAccept } from "@/lib/team/service";

export type TeamJoinFormState = { error?: string };

function validateTeamSignupPassword(password: string, confirm: string): string | null {
  if (password.length < 8) return "Password must be at least 8 characters.";
  if (password !== confirm) return "Passwords do not match.";
  return null;
}

async function recordTeamSignupLegal(email: string): Promise<void> {
  try {
    const hdrs = await headers();
    const meta = clientRequestMeta(hdrs);
    await recordVenueSubscriptionLegalAcceptances({
      email,
      acceptanceMethod: "Team Invitation",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  } catch (error) {
    console.error("[join] legal acceptance record failed", error);
  }
}

export async function createTeamAccountAndAcceptAction(
  _prevState: TeamJoinFormState,
  formData: FormData,
): Promise<TeamJoinFormState> {
  const token = String(formData.get("token") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirmPassword") ?? "");
  const legalGate = requireSignupLegalAccepted(
    "venue",
    parseLegalAcceptedFromFormData(formData),
  );
  if (!legalGate.ok) return { error: legalGate.error };

  if (!token) return { error: "This invitation link is missing a token." };

  const passwordError = validateTeamSignupPassword(password, confirm);
  if (passwordError) return { error: passwordError };

  const result = await createTeamAccountAndAccept(token, email, password, {
    legalAccepted: true,
  });
  if (!result.ok) {
    if (result.signedIn) {
      await recordTeamSignupLegal(email);
      redirect(`/join?token=${encodeURIComponent(token)}`);
    }
    return { error: result.error };
  }

  await recordTeamSignupLegal(email);
  redirect("/setup-hub");
}

export async function signOutToAcceptInviteAction(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "").trim();
  if (!token) redirect("/login");
  if (isSupabaseConfigured) {
    const supabase = await createClient("venue");
    await supabase.auth.signOut();
  }
  const invitedEmail = safeLoginEmailPrefill(formData.get("invitedEmail"));
  const login = new URLSearchParams();
  login.set("next", `/join?token=${token}`);
  if (invitedEmail) login.set("email", invitedEmail);
  redirect(`/login?${login.toString()}`);
}
