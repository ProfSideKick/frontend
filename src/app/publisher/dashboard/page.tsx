"use client";

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { listAssessments, listStudents } from '@/lib/sae-api';
import { writeStoredAssessmentId } from '@/lib/sae-selection';
import type { SAEAssessmentRow, SAEStudentRow } from '@/types/sae';
import {
  ClipboardList, Library, Users, UserCheck, FileCheck2,
  AlertCircle, RefreshCw, ArrowRight, Plus,
} from 'lucide-react';

interface AssessmentStats {
  students: number;
  activated: number;
  submitted: number;
}

function countStudents(students: SAEStudentRow[]): AssessmentStats {
  return {
    students: students.length,
    activated: students.filter((s) => s.is_activated).length,
    submitted: students.filter((s) => s.submission_count > 0).length,
  };
}

export default function PublisherDashboard() {
  const { user } = useAuth();
  const [assessments, setAssessments] = useState<SAEAssessmentRow[]>([]);
  const [students, setStudents] = useState<SAEStudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([listAssessments(), listStudents()])
      .then(([a, s]) => {
        setAssessments(a);
        setStudents(s);
      })
      .catch((e: Error) => setError(e.message ?? 'Failed to load assessments'))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const totals = useMemo(() => countStudents(students), [students]);
  const perAssessment = useMemo(() => {
    const map = new Map<string, SAEStudentRow[]>();
    for (const s of students) {
      const list = map.get(s.assessment_id) ?? [];
      list.push(s);
      map.set(s.assessment_id, list);
    }
    return map;
  }, [students]);

  const stats = [
    { label: 'Assessments', value: assessments.length, icon: <ClipboardList size={22} />, tint: 'bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300' },
    { label: 'Students', value: totals.students, icon: <Users size={22} />, tint: 'bg-violet-50 text-violet-600 dark:bg-violet-900/40 dark:text-violet-300' },
    { label: 'Joined', value: totals.activated, icon: <UserCheck size={22} />, tint: 'bg-amber-50 text-amber-600 dark:bg-amber-900/40 dark:text-amber-300' },
    { label: 'Submitted', value: totals.submitted, icon: <FileCheck2 size={22} />, tint: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300' },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-8">

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Welcome back, {user?.firstName}!</h1>
          <p className="text-gray-600 dark:text-gray-400 mt-1">
            Your Self Assessment Exams at a glance.
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          aria-busy={loading}
          className="self-start sm:self-auto flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {/* Main actions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Link
          href="/publisher/sae"
          className="group flex items-center gap-5 p-6 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-colors"
        >
          <span className="flex items-center justify-center w-14 h-14 rounded-xl bg-white/20 flex-shrink-0">
            <ClipboardList size={28} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-lg font-semibold">Self Assessment Exam</span>
            <span className="block text-sm text-blue-100 mt-0.5">Create assessments, invite students, grade submissions</span>
          </span>
          <ArrowRight size={22} className="flex-shrink-0 transition-transform group-hover:translate-x-1" />
        </Link>
        <Link
          href="/publisher/sae/library"
          className="group flex items-center gap-5 p-6 rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-blue-400 dark:hover:border-blue-500 shadow-sm transition-colors"
        >
          <span className="flex items-center justify-center w-14 h-14 rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300 flex-shrink-0">
            <Library size={28} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-lg font-semibold text-gray-900 dark:text-gray-100">Reference Library</span>
            <span className="block text-sm text-gray-600 dark:text-gray-400 mt-0.5">Answer keys, rubrics and worked solutions</span>
          </span>
          <ArrowRight size={22} className="flex-shrink-0 text-gray-400 transition-transform group-hover:translate-x-1" />
        </Link>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s) => (
          <div key={s.label} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 flex items-center gap-4">
            <span className={`flex items-center justify-center w-11 h-11 rounded-lg flex-shrink-0 ${s.tint}`}>{s.icon}</span>
            <div>
              <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">{loading ? '–' : s.value}</p>
              <p className="text-sm text-gray-600 dark:text-gray-400">{s.label}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Assessments */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Your assessments</h2>

        {error ? (
          <div className="flex items-center gap-3 p-4 rounded-xl bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300">
            <AlertCircle size={20} className="flex-shrink-0" />
            <span className="flex-1 text-sm">{error}</span>
            <button onClick={load} className="text-sm font-medium underline">Retry</button>
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="h-36 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 animate-pulse" />
            ))}
          </div>
        ) : assessments.length === 0 ? (
          <div className="text-center py-14 px-6 rounded-xl bg-white dark:bg-gray-800 border border-dashed border-gray-300 dark:border-gray-600">
            <ClipboardList size={36} className="mx-auto text-gray-400 mb-3" />
            <p className="font-medium text-gray-900 dark:text-gray-100">No assessments yet</p>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1 mb-5">Create your first assessment to start inviting students.</p>
            <Link
              href="/publisher/sae"
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
            >
              <Plus size={16} /> Create assessment
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {assessments.map((a) => {
              const c = countStudents(perAssessment.get(a.id) ?? []);
              const pct = c.students ? Math.round((c.submitted / c.students) * 100) : 0;
              return (
                <Link
                  key={a.id}
                  href="/publisher/sae"
                  onClick={() => writeStoredAssessmentId(a.id)}
                  className="group block p-5 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900 dark:text-gray-100 truncate">{a.name}</p>
                      {a.description && (
                        <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-1 mt-0.5">{a.description}</p>
                      )}
                    </div>
                    <span className="flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400 flex-shrink-0">
                      Open <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-gray-600 dark:text-gray-400">
                    <span><strong className="text-gray-900 dark:text-gray-100">{c.students}</strong> students</span>
                    <span><strong className="text-gray-900 dark:text-gray-100">{c.activated}</strong> joined</span>
                    <span><strong className="text-gray-900 dark:text-gray-100">{c.submitted}</strong> submitted</span>
                  </div>

                  <div className="mt-3 h-2 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden" aria-label={`${pct}% submitted`}>
                    <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
