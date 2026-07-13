export function isPopulatedFieldValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "number" || typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.some(isPopulatedFieldValue);
  if (typeof value === "object") {
    return Object.values(value).some(isPopulatedFieldValue);
  }
  return false;
}
