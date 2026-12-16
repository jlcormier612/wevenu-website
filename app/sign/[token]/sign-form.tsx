"use client";

import * as React from "react";

import { Loader2, PenLine } from "lucide-react";

import { signContractAction } from "@/app/sign/[token]/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  isValidInitialsText,
  type ContractInitialsAnchor,
} from "@/lib/contracts/initials-anchors";
import { celebrateLuv } from "@/lib/luv/celebrate";
import { coupleCelebrationMessage } from "@/lib/luv/celebrations";
import { greetingFirstName } from "@shared/relationships/normalize";

export function SignForm({
  token,
  expectedName,
  preview = false,
  initialsAnchors = [],
}: {
  token?: string;
  expectedName?: string | null;
  preview?: boolean;
  /** Required initials spots parsed from the frozen contract body. */
  initialsAnchors?: ContractInitialsAnchor[];
}) {
  const [name, setName] = React.useState(expectedName ?? "");
  const [consent, setConsent] = React.useState(false);
  const [initialsByKey, setInitialsByKey] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  function handleSign() {
    if (preview || !token) return;
    if (!name.trim()) { setError("Please enter your full name."); return; }
    for (const a of initialsAnchors) {
      if (!isValidInitialsText(initialsByKey[a.key] ?? "")) {
        setError(`Please enter your initials for “${a.label}”.`);
        return;
      }
    }
    if (!consent) { setError("Please confirm you agree this constitutes your legal signature."); return; }
    setError("");
    const initials = initialsAnchors.map((a) => ({
      key: a.key,
      label: a.label,
      text: initialsByKey[a.key] ?? "",
    }));
    startTransition(async () => {
      const result = await signContractAction(token, name, consent, initials);
      if (result.ok) {
        setDone(true);
        if (result.celebrated) celebrateLuv(coupleCelebrationMessage("contract_signed"));
      } else {
        setError(result.message ?? "Could not record your signature. Please try again.");
      }
    });
  }

  if (done) {
    const thankYouName = greetingFirstName({ fullName: name });
    return (
      <div className="rounded-xl border border-green-200 bg-green-50 p-6 text-center space-y-2">
        <p className="text-lg font-semibold text-green-800">✓ Agreement signed</p>
        <p className="text-sm text-green-700">
          Thank you, {thankYouName}. Your signature has been recorded.
          The venue will receive a notification and may follow up with next steps.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-6 space-y-4">
      <div className="flex items-center gap-2">
        <PenLine className="h-5 w-5 text-gray-500" />
        <p className="text-sm font-semibold text-gray-800">Sign this agreement</p>
      </div>
      <p className="text-sm text-gray-600">
        By completing any required initials, entering your full name, and clicking &quot;Sign Agreement,&quot;
        you agree to all terms and conditions set forth in this document.
        {expectedName ? " Please confirm your name below." : null}
      </p>

      {initialsAnchors.length > 0 ? (
        <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4" data-testid="sign-initials-section">
          <p className="text-sm font-semibold text-gray-800">Required initials</p>
          <p className="text-xs text-gray-600">
            Initial each marked section in the agreement before signing.
          </p>
          {initialsAnchors.map((a) => (
            <div key={a.key} className="space-y-1.5">
              <Label htmlFor={`initials-${a.key}`} className="text-sm text-gray-700">
                Initials — {a.label} *
              </Label>
              <Input
                id={`initials-${a.key}`}
                value={initialsByKey[a.key] ?? ""}
                onChange={(e) =>
                  setInitialsByKey((prev) => ({ ...prev, [a.key]: e.target.value }))
                }
                placeholder="Your initials"
                disabled={preview}
                className="bg-white max-w-[10rem] uppercase"
                autoComplete="off"
                maxLength={10}
                aria-invalid={error && !isValidInitialsText(initialsByKey[a.key] ?? "") ? true : undefined}
              />
            </div>
          ))}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="signer-name" className="text-sm text-gray-700">Full legal name *</Label>
        <Input
          id="signer-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Enter your full name"
          disabled={preview}
          className="bg-white"
          onKeyDown={(e) => e.key === "Enter" && handleSign()}
          aria-invalid={error ? true : undefined}
        />
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
      <div className="flex items-start gap-2">
        <Checkbox
          id="signer-consent"
          checked={consent}
          onCheckedChange={(checked) => setConsent(checked === true)}
          disabled={preview}
          className="mt-0.5 bg-white data-[checked]:!border-[var(--venue-accent)] data-[checked]:!bg-[var(--venue-accent)]"
        />
        <Label htmlFor="signer-consent" className="text-xs font-normal text-gray-700 leading-snug">
          I agree this constitutes my legal signature on this agreement.
        </Label>
      </div>
      <div className="flex items-center gap-2 text-xs text-gray-500">
        <span>Today&apos;s date:</span>
        <span className="font-medium">
          {new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
        </span>
      </div>
      <Button
        type="button"
        onClick={handleSign}
        disabled={pending || preview}
        className="w-full text-white hover:opacity-90"
        style={{ backgroundColor: "var(--venue-primary)", borderColor: "var(--venue-primary)" }}
      >
        {pending
          ? <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />Signing…</>
          : <><PenLine className="mr-1.5 h-4 w-4" />Sign Agreement</>}
      </Button>
    </div>
  );
}
