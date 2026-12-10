import type { ReactNode } from "react";

import { Wordmark } from "@/components/brand/wordmark";
import {
  NavigationPendingMainOverlay,
  NavigationPendingProvider,
} from "@/components/shell/navigation-pending";
import { SidebarNav } from "@/components/shell/sidebar-nav";
import { WorkspaceMainScrollBridge } from "@/components/shell/workspace-main-scroll-bridge";
import { WorkspaceShellHeader } from "@/components/shell/workspace-shell-header";
import type { VenueMembershipSummary } from "@/lib/venue/active-context";
import { isReferralProgramReady } from "@shared/pricing";
import { cn } from "@/lib/utils";

/**
 * Responsive workspace shell: a fixed left sidebar on desktop, a top navigation
 * bar, and a slide-out navigation sheet on mobile. Renders the active module
 * page as `children`.
 *
 * This file is a Server Component. The App Router page slot (`children`) must
 * stay here — not inside a Client Component. Wrapping the slot in a client
 * shell plus `app/(app)/loading.tsx` left Lead HTML in a hidden `#S:0` node
 * (`<!--$~-->` / React `$RC` queue) so the skeleton stayed `aria-busy` and
 * the tree never hydrated.
 *
 * The shell is `fixed inset-0` so it always covers the browser viewport. That
 * prevents the short-shell failure mode where `h-svh` alone still left a cream
 * band of document background below the app.
 *
 * `main` is the module scroll surface for every route: the sidebar and global
 * header stay put while page content scrolls inside it. Document scroll stays
 * locked (globals.css), so main always uses a dedicated vertical scrollport
 * with a stable gutter (see globals.css) — overlay-only scrollbars made tall
 * pages like Migration Center look cut off with no apparent way to continue.
 * `overflow-x-clip` keeps a long line from opening a horizontal scrollport.
 * Inbox only differs in content width (`max-w-[90rem]`).
 */
export function WorkspaceShell({
  email,
  venueName,
  venueLogo,
  staffRole = null,
  pathname,
  activeVenueId,
  memberships = [],
  banner = null,
  children,
}: {
  email: string;
  venueName?: string;
  venueLogo?: string | null;
  staffRole?: string | null;
  pathname: string;
  activeVenueId?: string;
  memberships?: VenueMembershipSummary[];
  banner?: ReactNode;
  children: ReactNode;
}) {
  const isInboxWorkspace = pathname === "/messaging";

  return (
    <NavigationPendingProvider>
      <div className="htc-staff fixed inset-0 flex min-h-0 w-full flex-col overflow-hidden bg-background font-sans text-foreground">
        {banner}
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <aside className="hidden h-full min-h-0 w-[15.5rem] shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex">
          <div className="flex h-20 shrink-0 items-center border-b border-sidebar-border px-5">
            <Wordmark sizeClassName="h-[66.8px] w-auto" />
          </div>
          {/* Giving feedback lives in the nav with everything else, under Your
              Venue → Give feedback. A second trigger pinned down here opened the
              form directly and bypassed the four choices, so staff met two
              different feedback experiences depending on which one they found. */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            <SidebarNav staffRole={staffRole} />
          </div>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <WorkspaceShellHeader
            email={email}
            venueName={venueName}
            venueLogo={venueLogo}
            staffRole={staffRole}
            activeVenueId={activeVenueId}
            memberships={memberships}
            showReferEarn={isReferralProgramReady()}
          />

          <main
            data-workspace-main=""
            className="relative min-h-0 min-w-0 flex-1 overflow-x-clip overflow-y-scroll overscroll-y-contain bg-background"
          >
            <div
              className={cn(
                "mx-auto w-full min-w-0",
                isInboxWorkspace
                  ? "max-w-[90rem] px-3 py-3 sm:px-4 sm:py-4 lg:px-6 lg:py-4"
                  : "max-w-6xl p-4 sm:p-6 lg:p-10",
              )}
            >
              {children}
            </div>
            {/* Sibling overlay only — must not wrap `children` (see #S:0 note above). */}
            <NavigationPendingMainOverlay />
          </main>
          <WorkspaceMainScrollBridge />
        </div>
        </div>
      </div>
    </NavigationPendingProvider>
  );
}
