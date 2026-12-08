import React from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Sparkles, X } from 'lucide-react';
import type { ConflictItem, SolverMetrics } from '../types/aices';

interface ConflictAlertModalProps {
  isOpen: boolean;
  conflicts: ConflictItem[];
  isResolving: boolean;
  resolutionLog: string[];
  resolutionMetrics: SolverMetrics | null;
  onClose: () => void;
  onAutoResolve: () => Promise<void>;
}

export const ConflictAlertModal: React.FC<ConflictAlertModalProps> = ({
  isOpen,
  conflicts,
  isResolving,
  resolutionLog,
  resolutionMetrics,
  onClose,
  onAutoResolve,
}) => {
  if (!isOpen) return null;

  const hardConflicts = conflicts.filter(
    (c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'
  );
  const warnings = conflicts.filter((c) => c.severity === 'WARNING');

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-modal-title"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-2xl overflow-hidden">
        {/* Header */}
        <div
          className={`px-6 py-4 border-b flex items-center justify-between gap-4 ${
            hardConflicts.length > 0
              ? 'bg-rose-50 border-rose-200'
              : 'bg-emerald-50 border-emerald-200'
          }`}
        >
          <div className="flex items-center gap-3">
            {hardConflicts.length > 0 ? (
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            )}
            <div>
              <h3 id="conflict-modal-title" className="text-base font-bold text-slate-900">
                {hardConflicts.length > 0
                  ? `Schedule Conflict Alert (${hardConflicts.length} ${
                      hardConflicts.length === 1 ? 'Issue' : 'Issues'
                    })`
                  : 'All Hard Conflicts Resolved'}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {hardConflicts.length > 0
                  ? 'AI Auto-Resolve uses minimal perturbation: locked blocks stay immutable and non-conflicting classes stay in place.'
                  : 'Verified zero overlapping rooms, instructors, or sections across the active semester.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close conflict alert"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 max-h-[65vh] overflow-y-auto space-y-5">
          {hardConflicts.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">
                Hard Constraint Violations ({hardConflicts.length})
              </div>
              <div className="divide-y divide-rose-100 border border-rose-200 rounded-md bg-rose-50/40">
                {hardConflicts.map((c) => (
                  <div key={c.conflict_id} className="p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-rose-800">
                        {c.type.replace(/_/g, ' ')}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-rose-700">
                        {c.severity}
                      </span>
                    </div>
                    <p className="text-slate-800 mt-1 leading-relaxed">{c.message}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Advisory Warnings ({warnings.length})
              </div>
              <div className="divide-y divide-amber-100 border border-amber-200 rounded-md bg-amber-50/40">
                {warnings.map((w) => (
                  <div key={w.conflict_id} className="p-3 text-xs text-amber-950">
                    <span className="font-semibold mr-2">
                      {w.type === 'INSTRUCTOR_FORTE_MISMATCH'
                        ? 'Outside Forte ·'
                        : 'Extra Load ·'}
                    </span>
                    <span>{w.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {resolutionLog.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-teal-900">AI Resolution Log</span>
                {resolutionMetrics && (
                  <span className="font-mono tabular-nums text-slate-500">
                    {resolutionMetrics.blocks_moved} block(s) adjusted ·{' '}
                    {resolutionMetrics.solve_time_ms.toFixed(1)} ms
                  </span>
                )}
              </div>
              <ul className="p-3.5 rounded-md bg-teal-50/60 border border-teal-200 space-y-1.5 text-xs text-slate-800 list-disc list-inside">
                {resolutionLog.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            Close
          </button>

          {hardConflicts.length > 0 && (
            <button
              type="button"
              disabled={isResolving}
              onClick={onAutoResolve}
              className="px-5 py-2.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md flex items-center gap-2 transition-colors cursor-pointer"
            >
              {isResolving ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Resolving via CP-SAT...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Auto-Resolve with AI</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
