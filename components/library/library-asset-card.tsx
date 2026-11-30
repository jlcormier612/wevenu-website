"use client";

import * as React from "react";
import Link from "next/link";

import {
  LibraryOverflowMenu,
  type LibraryOverflowItem,
} from "@/components/library/library-overflow-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export type LibraryPrimaryAction = {
  id: string;
  label: string;
  onClick?: () => void;
  href?: string;
  /** ghost = Preview, outline = Edit, default = Use */
  emphasis?: "preview" | "edit" | "use";
  disabled?: boolean;
  hint?: string;
};

function starterHintForAction(
  isStarter: boolean | undefined,
  action: LibraryPrimaryAction,
): string | null {
  // Per-action hints only when callers set them — starter Customize/Edit
  // distinction is one shared card note (avoids crowded starter rows).
  if (action.hint) return action.hint;
  void isStarter;
  return null;
}

function starterCardNote(
  isStarter: boolean | undefined,
  primaryActions: LibraryPrimaryAction[],
): string | null {
  if (!isStarter) return null;
  const hasCustomize = primaryActions.some((a) => a.id === "customize");
  const hasEdit = primaryActions.some((a) => a.id === "edit");
  if (hasCustomize && hasEdit) {
    return "Customize makes your own copy (starter stays unchanged). Edit changes this starter directly.";
  }
  if (hasCustomize) {
    return "Customize makes your own copy and keeps this starter unchanged.";
  }
  return null;
}

export type LibraryAssetCardProps = {
  title: string;
  description?: React.ReactNode;
  meta?: React.ReactNode;
  /** Domain-specific body (price, thumbnail, inclusion preview, etc.) */
  children?: React.ReactNode;
  badges?: React.ReactNode;
  isStarter?: boolean;
  isArchived?: boolean;
  primaryActions?: LibraryPrimaryAction[];
  overflowItems?: LibraryOverflowItem[];
  overflowPending?: boolean;
  /** Canonical full-width row presentation; grid remains accepted for compatibility. */
  layout?: "grid" | "row";
  className?: string;
  /** Optional whole-card navigation (prefer primary Edit when possible) */
  href?: string;
};

function PrimaryButton({
  action,
  hint,
}: {
  action: LibraryPrimaryAction;
  hint?: string | null;
}) {
  const variant =
    action.emphasis === "use"
      ? "default"
      : action.emphasis === "edit"
        ? "outline"
        : "ghost";

  const button = action.href ? (
    <Button
      size="sm"
      variant={variant}
      disabled={action.disabled}
      render={<Link href={action.href} />}
    >
      {action.label}
    </Button>
  ) : (
    <Button
      type="button"
      size="sm"
      variant={variant}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      {action.label}
    </Button>
  );

  if (!hint) return button;
  return (
    <div className="flex max-w-[16rem] flex-col items-start gap-0.5">
      {button}
      <span className="text-[11px] leading-snug text-muted-foreground">{hint}</span>
    </div>
  );
}

export function LibraryAssetCard({
  title,
  description,
  meta,
  children,
  badges,
  isStarter,
  isArchived,
  primaryActions = [],
  overflowItems = [],
  overflowPending,
  className,
  href,
}: LibraryAssetCardProps) {
  const titleBlock = (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium text-heading">{title}</p>
        {isStarter && !isArchived && (
          <Badge variant="outline" className="bg-card text-[10px]">Starter</Badge>
        )}
        {isArchived && (
          <Badge variant="muted" className="text-[10px]">Archived</Badge>
        )}
        {badges}
      </div>
      {description && (
        <p className="max-w-3xl truncate text-sm text-muted-foreground">{description}</p>
      )}
      {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
    </div>
  );

  const headerTrailing = (
    <div
      className="flex shrink-0 items-center gap-1"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <LibraryOverflowMenu items={overflowItems} pending={overflowPending} />
    </div>
  );

  const cardNote = starterCardNote(isStarter, primaryActions);
  const actionsRow =
    primaryActions.length > 0 ? (
      <div
        className="flex max-w-xl flex-col items-stretch gap-1.5 sm:items-end"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {cardNote ? (
          <p className="text-[11px] leading-snug text-muted-foreground sm:text-right" data-testid="library-starter-action-note">
            {cardNote}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {primaryActions.map((action) => (
            <PrimaryButton
              key={action.id}
              action={action}
              hint={starterHintForAction(isStarter, action)}
            />
          ))}
        </div>
      </div>
    ) : null;

  return (
    <Card className={cn("col-span-full", isArchived && "opacity-60", className)}>
      <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-1 items-start justify-between gap-2 sm:items-center">
          {href ? (
            <Link href={href} className="min-w-0 flex-1">
              {titleBlock}
              {children}
            </Link>
          ) : (
            <div className="min-w-0 flex-1">
              {titleBlock}
              {children}
            </div>
          )}
          <div className="sm:hidden">{headerTrailing}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
          {actionsRow}
          <div className="hidden sm:block">{headerTrailing}</div>
        </div>
      </CardContent>
    </Card>
  );
}
