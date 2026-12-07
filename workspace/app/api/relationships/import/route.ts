import { NextResponse } from "next/server";

import {
  PROSPECT_IMPORT_MAX_BYTES,
  PROSPECT_IMPORT_MAX_ROWS,
  ProspectImportError,
  commitProspectImport,
  previewProspectImportFromStore,
  type ProspectCommitRow,
  type ProspectMapping,
} from "@shared/relationships/prospect-import";

import { parseProspectTable } from "@/lib/relationships/parse-prospect-file";
import { prospectImportDecision } from "@/lib/relationships/prospect-import-access";
import { actorCan, getActingMember, getSessionMember } from "@/lib/program4/session";
import { ensureProgram4Data } from "@/lib/program4/store";

export const runtime = "nodejs";

/**
 * Staff-only Sales prospect import.
 * Permission: signed-in workspace staff with edit_relationships.
 */
async function requireWorkspaceStaff(): Promise<Response | null> {
  await ensureProgram4Data();
  const member = await getSessionMember();
  if (!member || prospectImportDecision(member.role) === "unauthorized") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (
    prospectImportDecision(member.role) !== "ok" ||
    !(await actorCan("edit_relationships"))
  ) {
    return NextResponse.json(
      { error: "You do not have permission to import prospects" },
      { status: 403 },
    );
  }
  return null;
}

function errorResponse(error: unknown): Response {
  if (error instanceof ProspectImportError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  const message = error instanceof Error ? error.message : "Import failed";
  return NextResponse.json({ error: message }, { status: 400 });
}

export async function POST(request: Request) {
  const denied = await requireWorkspaceStaff();
  if (denied) return denied;

  const contentType = request.headers.get("content-type") || "";
  try {
    if (contentType.includes("application/json")) {
      const body = (await request.json()) as { rows?: ProspectCommitRow[] };
      const rows = Array.isArray(body.rows) ? body.rows.slice(0, PROSPECT_IMPORT_MAX_ROWS + 1) : [];
      const actor = await getActingMember();
      if (!actor) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      const summary = await commitProspectImport({ rows, actorId: actor.id });
      return NextResponse.json({ ok: true, summary });
    }

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "file required" }, { status: 400 });
    }
    if (file.size > PROSPECT_IMPORT_MAX_BYTES) {
      return NextResponse.json({ error: "File is too large." }, { status: 413 });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const table = await parseProspectTable(file.name || "upload.csv", bytes);
    let mapping: ProspectMapping | null = null;
    const mappingRaw = form.get("mapping");
    if (typeof mappingRaw === "string" && mappingRaw.trim()) {
      mapping = JSON.parse(mappingRaw) as ProspectMapping;
    }
    const preview = await previewProspectImportFromStore({
      headers: table.headers,
      rows: table.rows,
      mapping,
    });
    return NextResponse.json({ ok: true, preview });
  } catch (error) {
    return errorResponse(error);
  }
}
