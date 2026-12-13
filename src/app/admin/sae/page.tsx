"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  GraduationCap, Users, UserCheck, ClipboardList, Search,
  ChevronDown, ChevronRight, CheckCircle, Clock, AlertCircle,
} from "lucide-react";
import { adminListSAEAssessments, adminListSAEStudents } from "@/lib/sae-api";
import { adminUserApi } from "@/lib/avatarApi";
import type { SAEAdminAssessmentRow, SAEAdminStudentRow } from "@/types/sae";
import type { UserRecord } from "@/types/avatar";
import { buildProfessorGroups, type ProfessorGroup } from "@/lib/saeAdminGroups";

/**
 * Admin view of the Self Assessment Exam: who gives exams (professors) and who
 * takes them (students), grouped per professor. Deliberately shows no exam
 * content, scores or feedback — the admin endpoints don't return any either.
 */

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleDateString() : "—";
}

export default function AdminSAEPage() {
  const [professors, setProfessors] = useState<UserRecord[]>([]);
  const [assessments, setAssessments] = useState<SAEAdminAssessmentRow[]>([]);
  const [students, setStudents] = useState<SAEAdminStudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  useEffect(() => {
    Promise.all([adminUserApi.list("publisher"), adminListSAEAssessments(), adminListSAEStudents()])
      .then(([p, a, s]) => {
        setProfessors(p);
        setAssessments(a);
        setStudents(s);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const groups = useMemo(() => buildProfessorGroups(professors, assessments, students), [professors, assessments, students]);

  const q = query.trim().toLowerCase();
  const visibleGroups = useMemo(() => {
    if (!q) return groups;
    return groups
      .map((g) => {
        const profMatch = [g.name, g.username, g.email ?? ""].some((v) => v.toLowerCase().includes(q));
        if (profMatch) return g;
        const matched = g.students.filter((s) =>
          [s.student_code, s.user_username ?? "", s.assessment_name].some((v) => v.toLowerCase().includes(q)),
        );
        return matched.length ? { ...g, students: matched } : null;
      })
      .filter((g): g is ProfessorGroup => g !== null);
  }, [groups, q]);

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const stats = [
    { label: "Professors", value: groups.length, icon: <GraduationCap size={22} /> },
    { label: "Assessments", value: assessments.length, icon: <ClipboardList size={22} /> },
    { label: "Students", value: students.length, icon: <Users size={22} /> },
    { label: "Joined", value: students.filter((s) => s.is_activated).length, icon: <UserCheck size={22} /> },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Self Assessment Exams</h1>
        <p className="text-gray-600 dark:text-gray-400 mt-1">
          Professors giving exams and the students taking them. Exam content and results are not shown here.
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-300 text-sm">
          <AlertCircle size={16} /> {error}
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s) => (
          <div key={s.label} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 flex items-center gap-4">
            <span className="flex items-center justify-center w-11 h-11 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300 flex-shrink-0">
              {s.icon}
            </span>
            <div>
              <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">{loading ? "–" : s.value}</p>
              <p className="text-sm text-gray-600 dark:text-gray-400">{s.label}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full pl-10 pr-4 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          placeholder="Search professor, student code or username…"
        />
      </div>

      {/* Professors */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-20 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 animate-pulse" />
          ))}
        </div>
      ) : visibleGroups.length === 0 ? (
        <div className="text-center py-14 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400">
          <GraduationCap size={32} className="mx-auto mb-2" />
          {q ? "No professors or students match your search." : "No professors yet."}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleGroups.map((g) => {
            const open = expanded.has(g.key) || q.length > 0;
            const joined = g.students.filter((s) => s.is_activated).length;
            return (
              <div key={g.key} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                <button
                  onClick={() => toggle(g.key)}
                  aria-expanded={open}
                  className="w-full flex items-center gap-4 p-4 sm:p-5 text-left hover:bg-gray-50 dark:hover:bg-gray-900/40 transition-colors"
                >
                  <span className="flex items-center justify-center w-11 h-11 rounded-full bg-blue-600 text-white font-semibold flex-shrink-0">
                    {g.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-gray-900 dark:text-gray-100 truncate">{g.name}</span>
                    <span className="block text-sm text-gray-600 dark:text-gray-400 truncate">
                      @{g.username}{g.email ? ` · ${g.email}` : ""}
                    </span>
                  </span>
                  <span className="hidden sm:flex gap-5 text-sm text-gray-600 dark:text-gray-400 flex-shrink-0">
                    <span><strong className="text-gray-900 dark:text-gray-100">{g.assessments.length}</strong> assessments</span>
                    <span><strong className="text-gray-900 dark:text-gray-100">{g.students.length}</strong> students</span>
                    <span><strong className="text-gray-900 dark:text-gray-100">{joined}</strong> joined</span>
                  </span>
                  {open ? <ChevronDown size={20} className="text-gray-400 flex-shrink-0" /> : <ChevronRight size={20} className="text-gray-400 flex-shrink-0" />}
                </button>

                {open && (
                  <div className="border-t border-gray-200 dark:border-gray-700">
                    {g.students.length === 0 ? (
                      <p className="px-5 py-6 text-sm text-gray-500 dark:text-gray-400">
                        {g.assessments.length === 0 ? "No assessments yet." : "No students yet."}
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-gray-50 dark:bg-gray-900 text-gray-600 dark:text-gray-400">
                            <tr>
                              <th className="text-left px-5 py-3 font-medium">Student code</th>
                              <th className="text-left px-5 py-3 font-medium">Account</th>
                              <th className="text-left px-5 py-3 font-medium">Assessment</th>
                              <th className="text-left px-5 py-3 font-medium">Joined on</th>
                              <th className="text-left px-5 py-3 font-medium">Exam taken</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                            {g.students.map((s) => (
                              <tr key={s.id}>
                                <td className="px-5 py-3 font-mono text-gray-900 dark:text-gray-100 whitespace-nowrap">{s.student_code}</td>
                                <td className="px-5 py-3 whitespace-nowrap">
                                  {s.user_username ? (
                                    <span className="text-gray-700 dark:text-gray-300">@{s.user_username}</span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-gray-400"><Clock size={13} /> Not joined yet</span>
                                  )}
                                </td>
                                <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{s.assessment_name}</td>
                                <td className="px-5 py-3 text-gray-600 dark:text-gray-400 whitespace-nowrap">{formatDate(s.activation_date)}</td>
                                <td className="px-5 py-3 whitespace-nowrap">
                                  {s.submission_count > 0 ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium"><CheckCircle size={14} /> Yes</span>
                                  ) : (
                                    <span className="text-gray-400">Not yet</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
