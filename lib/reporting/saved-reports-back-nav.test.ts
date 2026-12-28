import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";

describe("Saved Reports navigation", () => {
  it("keeps Reports as a top-level shell without a Templates back link", () => {
    const shell = readFileSync("components/reporting/reports-layout-shell.tsx", "utf8");
    assert.match(shell, /PageHeader/);
    assert.match(shell, /title="Reports"/);
    assert.doesNotMatch(shell, /Saved Reports/);
    assert.match(shell, /ReportTabs/);
    assert.doesNotMatch(shell, /CollectionBackLink/);
  });

  it("keeps Library Brochures Templates back link (library collection escape)", () => {
    const brochures = readFileSync("app/(app)/library/brochures/page.tsx", "utf8");
    assert.match(
      brochures,
      /CollectionBackLink[\s\S]*href="\/library"[\s\S]*label="Templates"/,
    );
  });

  it("keeps Saved Reports list content under the shell without a second Saved Reports header", () => {
    const page = readFileSync("app/(app)/reporting/saved/page.tsx", "utf8");
    const list = readFileSync("components/reporting/saved-report-list.tsx", "utf8");
    assert.doesNotMatch(page, /PageHeader/);
    assert.match(page, /ReportHeader/);
    assert.match(page, /title="Saved"/);
    assert.doesNotMatch(page, /About Saved Reports/);
    assert.match(page, /SavedReportList/);
    assert.doesNotMatch(page, /starters point at/);
    assert.doesNotMatch(list, /htc-report-saved-shell/);
    assert.match(list, /data-testid="saved-report-list"/);
    assert.match(list, /htc-surface-guidance[^"]*border-dashed/);
    assert.match(list, /className="htc-badge-active text-\[10px\]"/);
    assert.match(
      readFileSync("components/reporting/save-report-button.tsx", "utf8"),
      /className="htc-report-save-button"/,
    );
  });

  it("wires the reporting layout through ReportsLayoutShell", () => {
    const layout = readFileSync("app/(app)/reporting/layout.tsx", "utf8");
    assert.match(layout, /ReportsLayoutShell/);
  });

  it("manage mode keeps Saved Reports escape under the Templates shell link", () => {
    const detail = readFileSync("components/reporting/saved-report-detail.tsx", "utf8");
    assert.match(detail, /backHref="\/reporting\/saved"/);
    assert.match(detail, /backLabel="Saved Reports"/);
  });
});
