/**
 * Google Calendar OAuth tokens at rest — same AES-256-GCM seal as QuickBooks.
 */
import {
  decryptSensitiveField,
  encryptSensitiveField,
} from "@/lib/texting-registration/sensitive-field";

export class GoogleCalendarTokenDecryptError extends Error {
  readonly code = "google_calendar_token_decrypt_failed";

  constructor() {
    super(
      "Google Calendar credentials could not be read. The stored connection was left unchanged. Reconnect Google Calendar if this persists.",
    );
    this.name = "GoogleCalendarTokenDecryptError";
  }
}

export function isSealedGoogleCalendarToken(stored: string): boolean {
  return stored.startsWith("v1:");
}

export function sealGoogleCalendarToken(plaintext: string): string {
  const value = plaintext.trim();
  if (!value) {
    throw new Error("Refusing to store an empty Google Calendar token.");
  }
  const sealed = encryptSensitiveField(value);
  if (sealed === value || !isSealedGoogleCalendarToken(sealed)) {
    throw new Error("Google Calendar token sealing failed.");
  }
  return sealed;
}

export function openGoogleCalendarToken(stored: string): string {
  if (!stored.trim()) {
    throw new GoogleCalendarTokenDecryptError();
  }
  if (!isSealedGoogleCalendarToken(stored)) {
    return stored;
  }
  try {
    const plain = decryptSensitiveField(stored);
    if (!plain.trim()) throw new GoogleCalendarTokenDecryptError();
    return plain;
  } catch (err) {
    if (err instanceof GoogleCalendarTokenDecryptError) throw err;
    throw new GoogleCalendarTokenDecryptError();
  }
}
