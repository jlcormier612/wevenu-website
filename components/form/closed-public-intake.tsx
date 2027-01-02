import { HtcPlatformMark } from "@/components/brand/htc-platform-mark";

export function ClosedPublicIntakeNotice({
  title,
  body,
  venueName,
  exportHref,
}: {
  title: string;
  body: string;
  venueName?: string | null;
  exportHref?: string | null;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F5F1] px-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-8 text-center">
        {venueName ? (
          <p className="text-sm font-semibold text-[#4F5F4F]">{venueName}</p>
        ) : null}
        <h1 className="font-heading text-xl font-medium text-heading">{title}</h1>
        <p className="text-sm text-muted-foreground">{body}</p>
        {exportHref ? (
          <a
            href={exportHref}
            download
            className="inline-flex text-sm font-medium text-[#4F5F4F] underline underline-offset-2"
          >
            Export my data
          </a>
        ) : null}
        <div className="flex justify-center pt-2">
          <HtcPlatformMark />
        </div>
      </div>
    </div>
  );
}
