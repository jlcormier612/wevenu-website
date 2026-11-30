/**
 * Concise client seating picker labels — distinguish working vs alternative
 * without hardcoding ceremony/reception terminology.
 */

export function seatingPickerLabel(input: {
  name: string;
  isWorkingLayout?: boolean | null;
}): string {
  const name = input.name?.trim() || "Floor plan";
  if (input.isWorkingLayout === true) return `${name} — Current layout`;
  if (input.isWorkingLayout === false) return `${name} — Alternative`;
  return name;
}
