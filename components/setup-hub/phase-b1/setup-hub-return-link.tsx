"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";

import {
  isSafeSetupHubReturnPath,
  isSetupHubSection,
  SETUP_HUB_SECTION_RETURN,
} from "@/lib/setup-hub/phase-b1-routes";

/** Shown only when a destination was opened from Milestone 02. Ordinary nav is unchanged. */
export function SetupHubReturnLink({
  href,
  label,
  confirmLeave,
}: {
  href: string;
  label: string;
  confirmLeave?: () => boolean;
}) {
  return (
    <Suspense fallback={null}>
      <SetupHubReturnLinkInner href={href} label={label} confirmLeave={confirmLeave} />
    </Suspense>
  );
}

function SetupHubReturnLinkInner({
  href,
  label,
  confirmLeave,
}: {
  href: string;
  label: string;
  confirmLeave?: () => boolean;
}) {
  const params = useSearchParams();
  const router = useRouter();
  if (params.get("from") !== "setup-hub") return null;
  const customReturn = params.get("setupReturn");
  const customLabel = params.get("setupReturnLabel");
  const section = params.get("setupSection");
  const mapped = isSetupHubSection(section) ? SETUP_HUB_SECTION_RETURN[section] : null;
  const dest = isSafeSetupHubReturnPath(customReturn)
    ? customReturn!
    : (mapped?.href ?? href);
  const text = isSafeSetupHubReturnPath(customReturn)
    ? customLabel?.trim() || label
    : (mapped?.label ?? label);

  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-heading"
      data-testid="phase-b1-back-to-guided-setup"
      onClick={() => {
        if (confirmLeave && !confirmLeave()) return;
        router.push(dest);
      }}
    >
      <ChevronLeft className="size-4" aria-hidden />
      {text}
    </button>
  );
}
