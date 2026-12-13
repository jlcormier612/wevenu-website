"use client";

/**
 * "From the venue" — browsable guest accordion for opt-in venue guide
 * sections + guest-marked planning tips. Hidden entirely when empty.
 */

import * as React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

type FromItem = {
  id: string;
  title: string;
  body: string;
  category?: string;
};

type FromGroup = {
  category: string;
  items: FromItem[];
};

type ConciergeThemeConfig = {
  dark: boolean;
  text: string;
  cardRadius: string | number;
  buttonRadius: string | number;
};

function AccordionRow({
  item,
  open,
  onToggle,
  tc,
}: {
  item: FromItem;
  open: boolean;
  onToggle: () => void;
  tc: ConciergeThemeConfig;
}) {
  return (
    <div
      className="overflow-hidden border"
      style={{
        borderColor: tc.dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)",
        borderRadius: tc.buttonRadius,
      }}
    >
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-start justify-between gap-3 px-3 py-3 text-left"
      >
        <p className="text-sm font-medium leading-snug">{item.title}</p>
        {open
          ? <ChevronUp className="h-4 w-4 shrink-0 mt-0.5 opacity-60" />
          : <ChevronDown className="h-4 w-4 shrink-0 mt-0.5 opacity-60" />}
      </button>
      {open && (
        <div className="px-3 pb-3 pt-0">
          <p className="text-sm leading-relaxed whitespace-pre-line opacity-90">
            {item.body}
          </p>
        </div>
      )}
    </div>
  );
}

export function FromTheVenueBlock({
  rsvpToken,
  accentColor,
  tc,
}: {
  rsvpToken: string;
  accentColor: string;
  tc: ConciergeThemeConfig;
}) {
  const [groups, setGroups] = React.useState<FromGroup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [openId, setOpenId] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/rsvp/from-the-venue?token=${encodeURIComponent(rsvpToken)}`)
      .then((r) => r.json())
      .then((d: { hasContent?: boolean; groups?: FromGroup[] }) => {
        if (cancelled) return;
        if (d?.hasContent && Array.isArray(d.groups) && d.groups.length > 0) {
          setGroups(d.groups);
        } else {
          setGroups([]);
        }
      })
      .catch(() => {
        if (!cancelled) setGroups([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rsvpToken]);

  if (loading || groups.length === 0) return null;

  const cardStyle: React.CSSProperties = {
    background: tc.dark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.85)",
    borderRadius: tc.cardRadius,
    color: tc.dark ? tc.text : "#333",
  };

  return (
    <div className="p-5 space-y-4" style={cardStyle} data-testid="from-the-venue">
      <div className="space-y-1">
        <p className="text-sm font-medium" style={{ color: accentColor }}>
          From the venue
        </p>
        <p className="text-xs opacity-70">
          Helpful info for your visit — open a topic to read more.
        </p>
      </div>

      {groups.map((group) => (
        <section key={group.category} className="space-y-2">
          {groups.length > 1 && (
            <p className="text-[11px] font-semibold uppercase tracking-wide opacity-60">
              {group.category}
            </p>
          )}
          <div className="space-y-2">
            {group.items.map((item) => (
              <AccordionRow
                key={item.id}
                item={item}
                open={openId === item.id}
                onToggle={() => setOpenId(openId === item.id ? null : item.id)}
                tc={tc}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
