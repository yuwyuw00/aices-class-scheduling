import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitMerge,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ConflictItem, DraftChangeSummary } from '../types/aices';

interface SaveScheduleModalProps {
  isOpen: boolean;
  semesterId: string;
  changeSummary: DraftChangeSummary;
  conflicts: ConflictItem[];
  totalBlocks: number;
  isSaving: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export const SaveScheduleModal: React.FC<SaveScheduleModalProps> = ({
  isOpen,
  semesterId,
  changeSummary,
  conflicts,
  totalBlocks,
  isSaving,
  onCancel,
  onConfirm,
}) => {
  const [warningsExpanded, setWarningsExpanded] = useState(false);

  if (!isOpen) return null;

  const hardConflicts = conflicts.filter(
    (c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'
  );
  const warnings = conflicts.filter((c) => c.severity === 'WARNING');

  const summaryItems = [
    {
      label: 'Added Blocks',
      value: changeSummary.added,
      icon: <Plus className="w-3.5 h-3.5 text-emerald-700" />,
      activeClass: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    },
    {
      label: 'Edited Blocks',
      value: changeSummary.edited,
      icon: <Pencil className="w-3.5 h-3.5 text-teal-700" />,
      activeClass: 'bg-teal-50 border-teal-200 text-teal-900',
    },
    {
      label: 'Deleted Blocks',
      value: changeSummary.deleted,
      icon: <Trash2 className="w-3.5 h-3.5 text-rose-700" />,
      activeClass: 'bg-rose-50 border-rose-200 text-rose-900',
    },
    {
      label: 'Lock / Unlock',
      value: changeSummary.lockChanged,
      icon: <Lock className="w-3.5 h-3.5 text-amber-700" />,
      activeClass: 'bg-amber-50 border-amber-200 text-amber-900',
    },
    {
      label: 'Merged Blocks',
      value: changeSummary.merged,
      icon: <GitMerge className="w-3.5 h-3.5 text-violet-700" />,
      activeClass: 'bg-violet-50 border-violet-200 text-violet-900',
    },
    {
      label: 'AI Auto-Resolved',
      value: changeSummary.autoResolved,
      icon: <Sparkles className="w-3.5 h-3.5 text-sky-700" />,
      activeClass: 'bg-sky-50 border-sky-200 text-sky-900',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-schedule-modal-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
              <Save className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="save-schedule-modal-title"
                className="text-sm font-semibold text-slate-900"
              >
                Confirm &amp; Save Schedule
              </h2>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                {semesterId} · {totalBlocks} total schedule blocks
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 disabled:opacity-50 transition-colors"
            aria-label="Close confirmation modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Pending Changes Breakdown */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Pending Changes Summary
              </span>
              <span className="text-xs font-mono font-semibold text-slate-800 tabular-nums">
                {changeSummary.totalChanges}{' '}
                {changeSummary.totalChanges === 1 ? 'change' : 'changes'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {summaryItems.map((item) => {
                const isActive = item.value > 0;
                return (
                  <div
                    key={item.label}
                    className={`rounded-lg border px-3 py-2.5 flex flex-col justify-between ${
                      isActive
                        ? item.activeClass
                        : 'bg-slate-50/70 border-slate-200 text-slate-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className={isActive ? '' : 'opacity-40'}>{item.icon}</span>
                      <span className="text-base font-bold font-mono tabular-nums">
                        {item.value}
                      </span>
                    </div>
                    <div className="text-[11px] font-medium mt-1 truncate">{item.label}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Conflict Verification Status */}
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Validation Status
            </div>

            {hardConflicts.length === 0 ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-4 py-3 flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-emerald-900">
                    0 Hard Conflicts — Ready to Commit
                  </div>
                  <p className="text-xs text-emerald-800/90 leading-relaxed">
                    No room, instructor, section, availability, or capacity violations were detected
                    in this draft.
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-bold text-rose-900">
                      {hardConflicts.length} Hard{' '}
                      {hardConflicts.length === 1 ? 'Conflict' : 'Conflicts'} Remaining
                    </div>
                    <p className="text-xs text-rose-800 mt-0.5">
                      Saving now will persist these unresolved conflicts to the database. You can
                      cancel to fix them or run AI Auto-Resolve first.
                    </p>
                  </div>
                </div>
                <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {hardConflicts.slice(0, 6).map((conflict) => (
                    <li
                      key={conflict.conflict_id}
                      className="text-[11px] text-rose-900 bg-white/80 border border-rose-200 rounded px-2.5 py-1.5"
                    >
                      <span className="font-mono font-semibold text-rose-700 mr-1.5">
                        [{conflict.type}]
                      </span>
                      <span>{conflict.message}</span>
                    </li>
                  ))}
                  {hardConflicts.length > 6 && (
                    <li className="text-[11px] font-medium text-rose-700 pl-1">
                      + {hardConflicts.length - 6} additional conflict
                      {hardConflicts.length - 6 === 1 ? '' : 's'}
                    </li>
                  )}
                </ul>
              </div>
            )}

            {/* Collapsible Non-Blocking Advisory Warnings (Outside Forte / Extra Load) */}
            {warnings.length > 0 && (
              <div className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50/75 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setWarningsExpanded((prev) => !prev)}
                  aria-expanded={warningsExpanded}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-left hover:bg-amber-100/50 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    {warningsExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    )}
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span className="font-semibold text-amber-900">
                      {warnings.length} Advisory {warnings.length === 1 ? 'Warning' : 'Warnings'}{' '}
                      (non-blocking)
                    </span>
                  </span>
                  <span className="text-[11px] font-medium text-amber-800 whitespace-nowrap shrink-0">
                    {warningsExpanded ? 'Hide' : 'Details'}
                  </span>
                </button>
                {warningsExpanded && (
                  <ul className="px-3.5 pb-3 pt-1 border-t border-amber-200/70 space-y-1.5 max-h-36 overflow-y-auto">
                    {warnings.map((w) => (
                      <li
                        key={w.conflict_id}
                        className="text-[11px] text-amber-950 bg-white/85 border border-amber-200/80 rounded px-2.5 py-1.5"
                      >
                        <span className="font-mono font-semibold text-amber-800 mr-1.5">
                          [{w.type === 'INSTRUCTOR_FORTE_MISMATCH' ? 'Outside Forte' : 'Extra Load'}]
                        </span>
                        <span>{w.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Confirming will atomically replace the saved schedule for{' '}
            <span className="font-mono font-semibold text-slate-700">{semesterId}</span> and clear
            the local undo/redo draft history.
          </p>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void onConfirm()}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              hardConflicts.length > 0
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-teal-700 hover:bg-teal-800'
            }`}
          >
            {isSaving ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" />
                <span>Confirm &amp; Save</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
