import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  ChevronDown,
  Clock,
  Download,
  FileSpreadsheet,
  Plus,
  RotateCcw,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ExportView,
  Semester,
  SemesterStatus,
  SemesterTerm,
  TrashedSchedule,
} from '../types/aices';

interface ScheduleLibraryViewProps {
  semesters: Semester[];
  trashedSchedules: TrashedSchedule[];
  activeSemesterId: string;
  activeBlockCount: number;
  activeConflictCount: number;
  hasUnsavedChanges: boolean;
  onSelectAndOpen: (semesterId: string) => void;
  onExportCsv: (semesterId: string, view: ExportView, dayPattern?: string) => Promise<void>;
  onUpdateStatus: (semesterId: string, status: SemesterStatus) => Promise<void>;
  onCreateSemester: (payload: {
    semester_id: string;
    academic_year: string;
    semester: SemesterTerm;
    status: SemesterStatus;
  }) => Promise<void>;
  onDeleteSemesterToTrash: (semesterId: string) => Promise<void>;
  onRestoreTrashedSchedule: (trashId: string) => Promise<void>;
  onPermanentlyDeleteTrash: (trashId: string) => Promise<void>;
}

export const ScheduleLibraryView: React.FC<ScheduleLibraryViewProps> = ({
  semesters,
  trashedSchedules,
  activeSemesterId,
  activeBlockCount,
  activeConflictCount,
  hasUnsavedChanges,
  onSelectAndOpen,
  onExportCsv,
  onUpdateStatus,
  onCreateSemester,
  onDeleteSemesterToTrash,
  onRestoreTrashedSchedule,
  onPermanentlyDeleteTrash,
}) => {
  const [libraryTab, setLibraryTab] = useState<'active' | 'trash'>('active');

  // Create Semester Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [ay, setAy] = useState('2026-2027');
  const [term, setTerm] = useState<SemesterTerm>('1st Sem');
  const [statusVal, setStatusVal] = useState<SemesterStatus>('Draft');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [openExportMenuId, setOpenExportMenuId] = useState<string | null>(null);
  const exportMenuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openExportMenuId) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (
        exportMenuContainerRef.current &&
        !exportMenuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenExportMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenExportMenuId(null);
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openExportMenuId]);

  // Soft-Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<Semester | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Restore Warning & Confirmation Modal
  const [restoreTarget, setRestoreTarget] = useState<TrashedSchedule | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  // Permanent Delete Confirmation Modal
  const [permDeleteTarget, setPermDeleteTarget] = useState<TrashedSchedule | null>(null);
  const [permDeleteBusy, setPermDeleteBusy] = useState(false);
  const [permDeleteError, setPermDeleteError] = useState<string | null>(null);

  const activeSemester = useMemo(
    () => semesters.find((s) => s.semester_id === activeSemesterId) ?? null,
    [semesters, activeSemesterId]
  );

  const getSemesterBlockCount = (sem: Semester): number => {
    if (sem.semester_id === activeSemesterId) {
      return activeBlockCount;
    }
    return sem.block_count ?? 0;
  };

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

  const handleExport = async (semesterId: string, view: ExportView) => {
    setOpenExportMenuId(null);
    setExportingId(semesterId);
    try {
      await onExportCsv(semesterId, view, 'ALL');
    } finally {
      setExportingId(null);
    }
  };

  const handleConfirmMoveToTrash = async () => {
    if (!deleteTarget) return;
    setDeleteError(null);
    setDeleteBusy(true);
    try {
      await onDeleteSemesterToTrash(deleteTarget.semester_id);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to move schedule to Trash.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    setRestoreError(null);
    setRestoreBusy(true);
    try {
      await onRestoreTrashedSchedule(restoreTarget.trash_id);
      setRestoreTarget(null);
      setLibraryTab('active');
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Unable to restore schedule.');
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleConfirmPermanentDelete = async () => {
    if (!permDeleteTarget) return;
    setPermDeleteError(null);
    setPermDeleteBusy(true);
    try {
      await onPermanentlyDeleteTrash(permDeleteTarget.trash_id);
      setPermDeleteTarget(null);
    } catch (err) {
      setPermDeleteError(
        err instanceof Error ? err.message : 'Unable to permanently delete trashed schedule.'
      );
    } finally {
      setPermDeleteBusy(false);
    }
  };

  const formatExpiryLabel = (days: number) =>
    days === 1 ? 'Expires in 1 day' : `Expires in ${days} days`;

  return (
    <div className="space-y-5">
      {/* Header & Active / Trash Tab Switcher */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">Semester Schedule Library</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Manage BSCS and BSIT academic terms, export official `.CSV` timetables, or restore
              deleted schedules within the 7-day recovery window.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setCreateOpen(true);
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Semester</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setLibraryTab('active')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                libraryTab === 'active'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Active Schedules</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500">
                ({semesters.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setLibraryTab('trash')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                libraryTab === 'trash'
                  ? 'bg-white text-rose-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Trash</span>
              <span
                className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded ${
                  trashedSchedules.length > 0
                    ? 'bg-rose-100 text-rose-800 font-semibold'
                    : 'text-slate-500'
                }`}
              >
                {trashedSchedules.length}
              </span>
            </button>
          </div>

          {libraryTab === 'trash' && (
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>Deleted schedules are automatically purged after 7 days.</span>
            </div>
          )}
        </div>
      </div>

      {/* Active Schedules Table */}
      {libraryTab === 'active' ? (
        <div className="bg-white border border-slate-200 rounded-lg">
          {semesters.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-800">No active semester schedules.</p>
              <p className="text-xs text-slate-500">
                Create a new semester term above or restore a deleted schedule from the Trash tab.
              </p>
              {trashedSchedules.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLibraryTab('trash')}
                  className="px-3.5 py-2 text-xs font-semibold rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                  <span>View Trash ({trashedSchedules.length})</span>
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto md:overflow-visible">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-5 rounded-tl-lg">Semester ID</th>
                    <th className="py-3 px-5">Academic Year &amp; Term</th>
                    <th className="py-3 px-5 text-right">Blocks</th>
                    <th className="py-3 px-5">Status</th>
                    <th className="py-3 px-5">Last Updated</th>
                    <th className="py-3 px-5 text-right rounded-tr-lg">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {semesters.map((sem) => {
                    const isActive = sem.semester_id === activeSemesterId;
                    const blockCount = getSemesterBlockCount(sem);
                    const isExportOpen = openExportMenuId === sem.semester_id;
                    return (
                      <tr
                        key={sem.semester_id}
                        className={isActive ? 'bg-teal-50/35' : 'hover:bg-slate-50/70'}
                      >
                        <td className="py-4 px-5 font-mono font-semibold text-slate-900">
                          {sem.semester_id}
                          {isActive && (
                            <span className="ml-2 font-sans text-[11px] font-semibold text-teal-800">
                              · Active Workspace ({activeConflictCount}{' '}
                              {activeConflictCount === 1 ? 'conflict' : 'conflicts'})
                            </span>
                          )}
                        </td>
                        <td className="py-4 px-5 text-slate-800">
                          AY {sem.academic_year} · {sem.semester}
                        </td>
                        <td className="py-4 px-5 text-right font-mono tabular-nums text-slate-700">
                          {blockCount}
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
                            <div
                              className="relative"
                              ref={isExportOpen ? exportMenuContainerRef : undefined}
                            >
                              <button
                                type="button"
                                disabled={exportingId === sem.semester_id}
                                onClick={() =>
                                  setOpenExportMenuId((prev) =>
                                    prev === sem.semester_id ? null : sem.semester_id
                                  )
                                }
                                aria-haspopup="menu"
                                aria-expanded={isExportOpen}
                                className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5 text-teal-700" />
                                <span>
                                  {exportingId === sem.semester_id ? 'Exporting...' : 'Export'}
                                </span>
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                              </button>

                              {isExportOpen && (
                                <div
                                  role="menu"
                                  className="absolute right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-lg shadow-lg py-1.5 z-30 text-left whitespace-normal"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => void handleExport(sem.semester_id, 'class_list')}
                                    className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer"
                                  >
                                    <FileSpreadsheet className="w-4 h-4 text-teal-700 mt-0.5 shrink-0" />
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-slate-900">
                                        Export Class List (.CSV)
                                      </div>
                                      <div className="text-[11px] text-slate-500 leading-snug">
                                        Semestral class list format
                                      </div>
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => void handleExport(sem.semester_id, 'matrix')}
                                    className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer"
                                  >
                                    <Table2 className="w-4 h-4 text-teal-700 mt-0.5 shrink-0" />
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-slate-900">
                                        Export Schedule Matrix (.XLSX)
                                      </div>
                                      <div className="text-[11px] text-slate-500 leading-snug">
                                        Formatted multi-sheet Excel grid
                                      </div>
                                    </div>
                                  </button>
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => onSelectAndOpen(sem.semester_id)}
                              className="px-3 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>Open Grid</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget(sem);
                              }}
                              aria-label={`Delete ${sem.semester_id}`}
                              title="Move schedule to 7-day Trash"
                              className="px-2.5 py-1.5 rounded-md bg-white hover:bg-rose-50 border border-slate-300 hover:border-rose-300 text-slate-600 hover:text-rose-700 font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Trash Tab Table */
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {trashedSchedules.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Trash2 className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">Trash is empty</p>
              <p className="text-xs text-slate-500">
                Schedules deleted from the library are kept here for 7 days before permanent
                removal.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-5">Schedule (Semester &amp; AY)</th>
                    <th className="py-3 px-5 text-right">Blocks / Offerings</th>
                    <th className="py-3 px-5">Deleted Date</th>
                    <th className="py-3 px-5">Retention Window</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {trashedSchedules.map((item) => {
                    const urgent = item.days_remaining <= 2;
                    return (
                      <tr key={item.trash_id} className="hover:bg-slate-50/70">
                        <td className="py-4 px-5">
                          <div className="font-semibold text-slate-900">
                            AY {item.academic_year} · {item.semester}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                            {item.semester_id} · Previously {item.status}
                          </div>
                        </td>
                        <td className="py-4 px-5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {item.block_count} {item.block_count === 1 ? 'block' : 'blocks'} ·{' '}
                          {item.offering_count} {item.offering_count === 1 ? 'offering' : 'offerings'}
                        </td>
                        <td className="py-4 px-5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {new Date(item.deleted_at).toLocaleString()}
                        </td>
                        <td className="py-4 px-5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold font-mono tabular-nums ${
                              urgent
                                ? 'bg-rose-50 border-rose-200 text-rose-800'
                                : 'bg-amber-50 border-amber-200 text-amber-800'
                            }`}
                          >
                            <Clock className="w-3 h-3 shrink-0" />
                            <span>{formatExpiryLabel(item.days_remaining)}</span>
                          </span>
                        </td>
                        <td className="py-4 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setRestoreError(null);
                                setRestoreTarget(item);
                              }}
                              className="px-3 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Restore Schedule</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPermDeleteError(null);
                                setPermDeleteTarget(item);
                              }}
                              className="px-3 py-1.5 rounded-md bg-white hover:bg-rose-50 border border-slate-300 hover:border-rose-300 text-rose-700 font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete Permanently</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Create New Semester Modal */}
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

      {/* Soft-Delete Confirmation Modal (Move to 7-Day Trash) */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-trash-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 bg-rose-50/70 border-b border-rose-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-rose-600 shrink-0" />
                <h3 id="delete-trash-modal-title" className="text-sm font-bold text-slate-900">
                  Move Schedule to Trash?
                </h3>
              </div>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
                aria-label="Close delete confirmation"
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {deleteError && (
                <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-800">
                  {deleteError}
                </div>
              )}

              <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-semibold text-slate-900">
                  AY {deleteTarget.academic_year} · {deleteTarget.semester}
                </div>
                <div className="font-mono text-[11px] text-slate-600">
                  {deleteTarget.semester_id} · {getSemesterBlockCount(deleteTarget)} scheduled{' '}
                  {getSemesterBlockCount(deleteTarget) === 1 ? 'block' : 'blocks'}
                </div>
              </div>

              <p className="text-slate-700 leading-relaxed">
                This schedule and its section offerings will be{' '}
                <strong className="font-semibold text-slate-900">
                  moved to Trash for 7 days
                </strong>{' '}
                before permanent deletion. You can restore it from the{' '}
                <strong className="font-semibold text-slate-900">Trash</strong> tab at any time
                within that 7-day window.
              </p>

              {deleteTarget.semester_id === activeSemesterId && hasUnsavedChanges && (
                <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    You have unsaved draft edits on this active schedule. Only the last saved
                    snapshot will be moved to Trash.
                  </span>
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={handleConfirmMoveToTrash}
                  className="px-4 py-2 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{deleteBusy ? 'Moving to Trash...' : 'Move to Trash'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Restore Warning & Confirmation Modal */}
      {restoreTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-warning-modal-title"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <h3 id="restore-warning-modal-title" className="text-sm font-bold text-slate-900">
                  Restore Schedule &amp; Replace Current Schedule?
                </h3>
              </div>
              <button
                type="button"
                disabled={restoreBusy}
                onClick={() => setRestoreTarget(null)}
                aria-label="Close restore warning"
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {restoreError && (
                <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-800">
                  {restoreError}
                </div>
              )}

              {/* Prominent Amber/Red Warning Callout */}
              <div className="p-4 rounded-md bg-rose-50 border border-rose-300 space-y-2">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-1.5 text-rose-950 leading-relaxed">
                    <p className="font-bold text-rose-900">Important Warning</p>
                    {activeSemester ? (
                      <p>
                        Restoring{' '}
                        <strong className="font-semibold">
                          AY {restoreTarget.academic_year} · {restoreTarget.semester}
                        </strong>{' '}
                        ({restoreTarget.block_count}{' '}
                        {restoreTarget.block_count === 1 ? 'block' : 'blocks'}) will{' '}
                        <strong className="font-semibold underline decoration-rose-400">
                          overwrite and replace your current active class schedule
                        </strong>{' '}
                        —{' '}
                        <strong className="font-semibold">
                          AY {activeSemester.academic_year} · {activeSemester.semester} (
                          {activeSemester.semester_id})
                        </strong>
                        , which currently has{' '}
                        <strong className="font-mono tabular-nums font-semibold">
                          {activeBlockCount} scheduled{' '}
                          {activeBlockCount === 1 ? 'block' : 'blocks'}
                        </strong>
                        .
                      </p>
                    ) : (
                      <p>
                        Restoring{' '}
                        <strong className="font-semibold">
                          AY {restoreTarget.academic_year} · {restoreTarget.semester}
                        </strong>{' '}
                        ({restoreTarget.block_count}{' '}
                        {restoreTarget.block_count === 1 ? 'block' : 'blocks'}) will reinstate it as
                        your current active class schedule.
                      </p>
                    )}
                    <p className="text-rose-800">
                      <strong className="font-semibold">Note:</strong> Any current or unsaved
                      changes in the active schedule will be permanently lost once replaced.
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Restoring Snapshot</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    AY {restoreTarget.academic_year} · {restoreTarget.semester} (
                    {restoreTarget.semester_id})
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums text-slate-700">
                  <div>{restoreTarget.block_count} blocks</div>
                  <div className="text-[11px] text-slate-500">
                    {restoreTarget.offering_count} offerings
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={restoreBusy}
                  onClick={() => setRestoreTarget(null)}
                  className="px-4 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={restoreBusy}
                  onClick={handleConfirmRestore}
                  className="px-4 py-2 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    {restoreBusy ? 'Restoring Schedule...' : 'Confirm & Replace Current Schedule'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Permanent Delete Confirmation Modal */}
      {permDeleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="perm-delete-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <h3 id="perm-delete-modal-title" className="text-sm font-bold text-slate-900">
                  Permanently Delete Schedule?
                </h3>
              </div>
              <button
                type="button"
                disabled={permDeleteBusy}
                onClick={() => setPermDeleteTarget(null)}
                aria-label="Close permanent delete confirmation"
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {permDeleteError && (
                <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-800">
                  {permDeleteError}
                </div>
              )}

              <p className="text-slate-700 leading-relaxed">
                This will <strong className="font-semibold text-rose-800">permanently erase</strong>{' '}
                <strong className="font-semibold text-slate-900">
                  AY {permDeleteTarget.academic_year} · {permDeleteTarget.semester}
                </strong>{' '}
                ({permDeleteTarget.block_count}{' '}
                {permDeleteTarget.block_count === 1 ? 'block' : 'blocks'},{' '}
                {permDeleteTarget.offering_count}{' '}
                {permDeleteTarget.offering_count === 1 ? 'offering' : 'offerings'}) from Trash. This
                action cannot be undone.
              </p>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={permDeleteBusy}
                  onClick={() => setPermDeleteTarget(null)}
                  className="px-4 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={permDeleteBusy}
                  onClick={handleConfirmPermanentDelete}
                  className="px-4 py-2 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{permDeleteBusy ? 'Deleting...' : 'Delete Permanently'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
