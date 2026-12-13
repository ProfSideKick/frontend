import type { SAEAdminAssessmentRow, SAEAdminStudentRow } from "@/types/sae";
import type { UserRecord } from "@/types/avatar";

/** One professor (exam giver) with their assessments and the students taking them. */
export interface ProfessorGroup {
  key: string;
  name: string;
  username: string;
  email: string | null;
  assessments: SAEAdminAssessmentRow[];
  students: SAEAdminStudentRow[];
}

/**
 * Group students under the professor who owns their assessment. Every publisher
 * appears, even with no assessments; owners missing from the publisher list
 * (e.g. admins who created an assessment) get a group of their own.
 * Sorted by student count, then name.
 */
export function buildProfessorGroups(
  professors: UserRecord[],
  assessments: SAEAdminAssessmentRow[],
  students: SAEAdminStudentRow[],
): ProfessorGroup[] {
  const groups = new Map<string, ProfessorGroup>();

  for (const p of professors) {
    groups.set(p.id, {
      key: p.id,
      name: `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim() || p.username,
      username: p.username,
      email: p.email ?? null,
      assessments: [],
      students: [],
    });
  }

  // Assessments can also belong to accounts not listed as publishers (e.g. admins).
  const ownerOfAssessment = new Map<string, string>();
  for (const a of assessments) {
    if (!groups.has(a.publisher_id)) {
      groups.set(a.publisher_id, {
        key: a.publisher_id,
        name: a.publisher_username,
        username: a.publisher_username,
        email: null,
        assessments: [],
        students: [],
      });
    }
    groups.get(a.publisher_id)!.assessments.push(a);
    ownerOfAssessment.set(a.id, a.publisher_id);
  }

  for (const s of students) {
    const owner = ownerOfAssessment.get(s.assessment_id);
    if (owner) groups.get(owner)!.students.push(s);
  }

  return Array.from(groups.values()).sort(
    (a, b) => b.students.length - a.students.length || a.name.localeCompare(b.name),
  );
}
