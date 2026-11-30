/** Read an untrusted JSON object without accepting arrays or null. */
export function asJsonObject(
  value: unknown,
): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}
