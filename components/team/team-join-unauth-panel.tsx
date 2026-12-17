"use client";

import * as React from "react";

import { TeamJoinSignupForm } from "@/components/team/team-join-signup-form";

type Mode = "choose" | "create";

export function TeamJoinUnauthPanel({
  token,
  inviteEmail,
}: {
  token: string;
  inviteEmail: string | null;
}) {
  const [mode, setMode] = React.useState<Mode>("choose");
  const signInHref = `/login?next=${encodeURIComponent(`/join?token=${token}`)}${
    inviteEmail ? `&email=${encodeURIComponent(inviteEmail)}` : ""
  }`;

  if (mode === "create") {
    return (
      <div className="space-y-4" data-testid="team-join-create">
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">Create your account</p>
          <p className="text-sm text-muted-foreground">
            Set a password to join this venue. You&apos;ll use this email to sign in next time.
          </p>
        </div>
        <TeamJoinSignupForm
          token={token}
          email={inviteEmail ?? ""}
          emailLocked={Boolean(inviteEmail)}
        />
        <button
          type="button"
          onClick={() => setMode("choose")}
          className="w-full text-center text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          Back
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="team-join-choose">
      <p className="text-sm text-muted-foreground">
        Create a Hello to Cheers account with the invited email, or sign in if you already have one.
      </p>
      <button
        type="button"
        onClick={() => setMode("create")}
        className="block w-full text-center rounded-md bg-primary text-primary-foreground font-semibold py-3 text-sm hover:opacity-90 transition-opacity"
        data-testid="team-join-create-account"
      >
        Create account &amp; join
      </button>
      <a
        href={signInHref}
        className="block w-full text-center rounded-md border border-border bg-card font-semibold py-3 text-sm text-foreground hover:bg-muted/50 transition-colors"
        data-testid="team-join-sign-in"
      >
        Sign in to join
      </a>
    </div>
  );
}
