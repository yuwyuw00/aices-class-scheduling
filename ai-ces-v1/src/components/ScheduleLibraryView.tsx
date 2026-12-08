import React, { useState } from 'react';
import { ArrowRight, Download, Plus, X } from 'lucide-react';
import type { Semester, SemesterStatus, SemesterTerm } from '../types/aices';

interface ScheduleLibraryViewProps {
  semesters: Semester[];
  activeSemesterId: string;
  activeBlockCount: number;
  activeConflictCount: number;
  onSelectAndOpen: (semesterId: string) => void;
  onExportCsv: (semesterId: string) => Promise<void>;
  onUpdateStatus: (semesterId: string, status: SemesterStatus) => Promise<void>;
  onCreateSemester: (payload: {
    semester_id: string;
    academic_year: string;
    semester: SemesterTerm;
    status: SemesterStatus;
  }) => Promise<void>;
}

export const ScheduleLibraryView: React.FC<ScheduleLibraryViewProps> = ({
  semesters,
  activeSemesterId,
  activeBlockCount,
  activeConflictCount,
  onSelectAndOpen,
  onExportCsv,
  onUpdateStatus,
  onCreateSemester,
}) => {
  const [createOpen, setCreateOpen] = useState(false);
  const [ay, setAy] = useState('2026-2027');
  const [term, setTerm] = useState<SemesterTerm>('1st Sem');
  const [statusVal, setStatusVal] = useState<SemesterStatus>('Draft');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const termSlug = term === '1st Sem' ? '1ST' : term === '2nd Sem' ? '2ND' : 'SUM';
      const semId = `AY${ay.replace(/[^0-9-]/g, '')}-${termSlug}`;
      await onCreateSemester({
        semester_id: semId,
        academic_year: ay.trim(),
        semester: term,
        status: statusVal,
      });
      setCreateOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create semester.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExport = async (semesterId: string) => {
    setExportingId(semesterId);
    try {
      await onExportCsv(semesterId);
    } finally {
      setExportingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Semester Schedule Library</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Manage BSCS and BSIT academic terms, update publication status, or download official
            timetables in `.CSV` format.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Semester</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                <th className="py-3 px-5">Semester ID</th>
                <th className="py-3 px-5">Academic Year &amp; Term</th>
                <th className="py-3 px-5">Status</th>
                <th className="py-3 px-5">Last Updated</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {semesters.map((sem) => {
                const isActive = sem.semester_id === activeSemesterId;
                return (
                  <tr
                    key={sem.semester_id}
                    className={isActive ? 'bg-teal-50/35' : 'hover:bg-slate-50/70'}
                  >
                    <td className="py-4 px-5 font-mono font-semibold text-slate-900">
                      {sem.semester_id}
                      {isActive && (
                        <span className="ml-2 font-sans text-[11px] font-semibold text-teal-800">
                          · Active Workspace ({activeBlockCount} blocks, {activeConflictCount}{' '}
                          conflicts)
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-5 text-slate-800">
                      AY {sem.academic_year} · {sem.semester}
                    </td>
                    <td className="py-4 px-5">
                      <select
                        aria-label={`Status for ${sem.semester_id}`}
                        value={sem.status}
                        onChange={(e) =>
                          onUpdateStatus(sem.semester_id, e.target.value as SemesterStatus)
                        }
                        className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 rounded-md"
                      >
                        <option value="Draft">Draft</option>
                        <option value="Active">Active</option>
                        <option value="Finalized">Finalized</option>
                        <option value="Archived">Archived</option>
                      </select>
                    </td>
                    <td className="py-4 px-5 font-mono tabular-nums text-slate-500">
                      {sem.updated_at ? new Date(sem.updated_at).toLocaleDateString() : '—'}
                    </td>
                    <td className="py-4 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={exportingId === sem.semester_id}
                          onClick={() => handleExport(sem.semester_id)}
                          className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5 text-teal-700" />
                          <span>{exportingId === sem.semester_id ? 'Exporting...' : 'Export .CSV'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectAndOpen(sem.semester_id)}
                          className="px-3 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>Open Grid</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Create New Semester</h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-4 text-xs">
              {errorMsg && (
                <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-800">
                  {errorMsg}
                </div>
              )}
              <div>
                <label className="block font-medium text-slate-700 mb-1">Academic Year</label>
                <input
                  required
                  value={ay}
                  onChange={(e) => setAy(e.target.value)}
                  placeholder="e.g. 2026-2027"
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Term</label>
                  <select
                    value={term}
                    onChange={(e) => setTerm(e.target.value as SemesterTerm)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="1st Sem">1st Sem</option>
                    <option value="2nd Sem">2nd Sem</option>
                    <option value="Summer">Summer</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Initial Status</label>
                  <select
                    value={statusVal}
                    onChange={(e) => setStatusVal(e.target.value as SemesterStatus)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Draft">Draft</option>
                    <option value="Active">Active</option>
                  </select>
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Creating...' : 'Create Semester'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
