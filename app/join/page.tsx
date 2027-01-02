import { redirect } from "next/navigation";
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { signOutToAcceptInviteAction } from "@/app/join/actions";
import { ClosedPublicIntakeNotice } from "@/components/form/closed-public-intake";
import { peekPendingInvitationEmail } from "@/lib/team/invitation-peek";
import { venueClosedForTeamInviteToken } from "@/lib/venue/closed-client-surface";
import { CLOSED_TEAM_INVITE_BODY, CLOSED_TEAM_INVITE_TITLE } from "@/lib/venue/closed-public-intake";
import { acceptTeamInvitation } from "@/lib/team/service";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AuthBrandFrame } from "@/components/auth/auth-brand-shell";
import { TeamJoinUnauthPanel } from "@/components/team/team-join-unauth-panel";
import Link from "next/link";

interface Props {
  searchParams: Promise<{ token?: string }>;
}

export default async function JoinPage({ searchParams }: Props) {
  const { token } = await searchParams;

  if (!token) {
    return (
      <AuthBrandFrame>
        <Card>
          <CardHeader className="text-center">
            <CardTitle>Invalid Invitation</CardTitle>
            <CardDescription>This invitation link is missing a token.</CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <Link href="/login" className="text-sm text-primary hover:underline">Go to sign in</Link>
          </CardContent>
        </Card>
      </AuthBrandFrame>
    );
  }

  if (await venueClosedForTeamInviteToken(token)) {
    return (
      <ClosedPublicIntakeNotice
        title={CLOSED_TEAM_INVITE_TITLE}
        body={CLOSED_TEAM_INVITE_BODY}
      />
    );
  }

  if (isSupabaseConfigured) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const invitedEmail = await peekPendingInvitationEmail(token);

    if (!user) {
      // First-time invitees create an account here (product /login has no signup).
      // Existing accounts can still choose Sign in to join.
      return (
        <AuthBrandFrame>
          <Card data-testid="team-join-unauth">
            <CardHeader className="text-center">
              <CardTitle>Join your venue</CardTitle>
              <CardDescription>
                {invitedEmail
                  ? `You were invited at ${invitedEmail}. Create your account or sign in to continue.`
                  : "Create your account or sign in to accept this invitation."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TeamJoinUnauthPanel token={token} inviteEmail={invitedEmail} />
            </CardContent>
          </Card>
        </AuthBrandFrame>
      );
    }

    const result = await acceptTeamInvitation(token);

    if (result.ok) {
      redirect("/setup-hub");
    }

    if (result.error === "email_mismatch") {
      const currentEmail = user.email?.trim().toLowerCase() || "";
      return (
        <AuthBrandFrame>
          <Card data-invite-mismatch>
            <CardHeader className="text-center">
              <CardTitle>Wrong account</CardTitle>
              <CardDescription className="space-y-3 text-left">
                  {invitedEmail ? (
                    <p>
                      This invitation was sent to:
                      <br />
                      <span data-invited-email className="font-medium text-foreground">
                        {invitedEmail}
                      </span>
                    </p>
                  ) : (
                    <p>This invitation was sent to a different email address.</p>
                  )}
                  {currentEmail ? (
                    <p>
                      You&apos;re currently signed in as:
                      <br />
                      <span data-current-email className="font-medium text-foreground">
                        {currentEmail}
                      </span>
                    </p>
                  ) : null}
                  <p>
                    Sign out and sign in with the invited email address to
                    accept this invitation.
                  </p>
              </CardDescription>
            </CardHeader>
            <CardContent className="text-center">
              <form action={signOutToAcceptInviteAction}>
                <input type="hidden" name="token" value={token} />
                {invitedEmail ? (
                  <input type="hidden" name="invitedEmail" value={invitedEmail} />
                ) : null}
                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  Switch account
                </button>
              </form>
            </CardContent>
          </Card>
        </AuthBrandFrame>
      );
    }

    if (result.error === "already_a_member") {
      return (
        <AuthBrandFrame>
          <Card>
            <CardHeader className="text-center">
              <CardTitle>Already a Member</CardTitle>
              <CardDescription>
                You&apos;re already an active team member at this venue.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-center">
              <Link href="/" className="text-sm text-primary hover:underline">Go to workspace</Link>
            </CardContent>
          </Card>
        </AuthBrandFrame>
      );
    }

    return (
      <AuthBrandFrame>
        <Card>
          <CardHeader className="text-center">
            <CardTitle>Invitation Not Found</CardTitle>
            <CardDescription>
              This invitation link is invalid or has already been used.
              Please contact the venue owner to request a new invitation.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <Link href="/" className="text-sm text-primary hover:underline">Go to workspace</Link>
          </CardContent>
        </Card>
      </AuthBrandFrame>
    );
  }

  return null;
}
