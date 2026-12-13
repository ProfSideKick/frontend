/** The assessment the publisher last selected on /publisher/sae (kept per browser tab). */
const SAE_ASSESSMENT_KEY = "sae_selected_assessment_id";

export function readStoredAssessmentId(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem(SAE_ASSESSMENT_KEY);
}

export function writeStoredAssessmentId(id: string | null) {
  if (typeof window === "undefined") return;
  if (id) sessionStorage.setItem(SAE_ASSESSMENT_KEY, id);
  else sessionStorage.removeItem(SAE_ASSESSMENT_KEY);
}
