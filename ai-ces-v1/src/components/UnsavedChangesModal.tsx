import React from 'react';
import { AlertTriangle, Save, Trash2, X } from 'lucide-react';

interface UnsavedChangesModalProps {
  isOpen: boolean;
  actionLabel: string;
  pendingChangeCount: number;
  onStay: () => void;
  onDiscardAndProceed: () => void;
  onReviewAndSave: () => void;
}

export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  isOpen,
  actionLabel,
  pendingChangeCount,
  onStay,
  onDiscardAndProceed,
  onReviewAndSave,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsaved-changes-modal-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-amber-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="unsaved-changes-modal-title"
                className="text-sm font-semibold text-slate-900"
              >
                Unsaved Schedule Changes
              </h2>
              <p className="text-xs text-slate-500">
                <span className="font-semibold text-amber-800 tabular-nums">
                  {pendingChangeCount}
                </span>{' '}
                {pendingChangeCount === 1 ? 'pending change' : 'pending changes'} in workspace draft
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onStay}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-white/70 transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <p className="text-sm text-slate-700 leading-relaxed">
            You have unsaved edits in the schedule workspace. Before{' '}
            <span className="font-semibold text-slate-900">{actionLabel}</span>, choose whether to
            review and save your draft, stay on this page, or discard your unsaved edits.
          </p>
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3.5 py-2.5 text-xs text-amber-900">
            Discarding will revert the workspace to the last confirmed database snapshot.
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onStay}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            Stay Here
          </button>
          <button
            type="button"
            onClick={onDiscardAndProceed}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Discard &amp; Continue
          </button>
          <button
            type="button"
            onClick={onReviewAndSave}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            Review &amp; Save
          </button>
        </div>
      </div>
    </div>
  );
};
