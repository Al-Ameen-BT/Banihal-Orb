/**
 * True only for absolute http(s) URLs. Links built from model output (the chat
 * assistant) can be steered by prompt injection, and a `javascript:`/`data:` href
 * would run in this origin — so anything else must render as plain text.
 */
export function safeLinkHref(raw: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}
