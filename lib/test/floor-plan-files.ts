import { strToU8, zipSync } from "fflate";

/** Small stand-ins for the floor plan files a venue uploads, so tests need nothing on disk. */

/** The smallest real PNG: one white pixel. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
  "base64",
);

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n", "latin1");

export function floorPlanPng(): Buffer<ArrayBuffer> {
  return Buffer.from(PNG);
}

export function floorPlanPdf(): Buffer<ArrayBuffer> {
  return Buffer.from(PDF);
}

/** Four floor plans and one file that isn't one. */
export function floorPlansZip(): Uint8Array<ArrayBuffer> {
  return new Uint8Array(zipSync({
    "Barn-master-floorplan.png": new Uint8Array(PNG),
    "Barn-master.pdf": new Uint8Array(PDF),
    "Emma-Jordan-2026-10-17-reception.png": new Uint8Array(PNG),
    "ambiguous-hall-layout.png": new Uint8Array(PNG),
    "notes.txt": strToU8("Not a floor plan."),
  }));
}
