export interface ServiceDeskRequestType {
  id: string;
  name: string;
}

export interface PreferredRequestType {
  requestTypeId?: string;
  requestTypeName?: string;
}

/**
 * Choose the default JSM request type for a service desk:
 * 1. Exact saved requestTypeName (case-insensitive) if present in the desk.
 * 2. Exact saved requestTypeId if present in the desk (preserves sites saved before requestTypeName was stored).
 * 3. First request type whose name matches /question/i (e.g. "Ask a question", "Questions for finance").
 * 4. First request type in the list.
 */
export function pickDefaultRequestType(
  types: readonly ServiceDeskRequestType[],
  preferred?: PreferredRequestType
): ServiceDeskRequestType | null {
  if (types.length === 0) {
    return null;
  }

  const preferredName = preferred?.requestTypeName?.trim().toLowerCase();
  if (preferredName) {
    const byName = types.find((t) => t.name.trim().toLowerCase() === preferredName);
    if (byName) {
      return byName;
    }
  }

  const preferredId = preferred?.requestTypeId?.trim();
  if (preferredId) {
    const byId = types.find((t) => t.id.trim() === preferredId);
    if (byId) {
      return byId;
    }
  }

  const questionMatch = types.find((t) => /question/i.test(t.name));
  return questionMatch ?? types[0];
}
