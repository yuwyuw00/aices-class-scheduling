import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  GitMerge,
  Lock,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Table2,
  Undo2,
  Wrench,
} from 'lucide-react';
import type {
  ConflictItem,
  DayPattern,
  ExportView,
  Instructor,
  Room,
  RoomType,
  ScheduleBlock,
  Subject,
} from '../types/aices';
import {
  DAY_PATTERNS,
  DAY_PATTERN_LABELS,
  LUNCH_END_SLOT,
  LUNCH_START_SLOT,
  MAX_SLOT,
  slotToTimeStr,
} from '../utils/slots';

interface ScheduleWorkspaceProps {
  blocks: ScheduleBlock[];
  conflicts: ConflictItem[];
  instructors: Instructor[];
  rooms: Room[];
  subjects: Subject[];
  selectedDay: DayPattern | 'ALL';
  onSelectedDayChange: (day: DayPattern | 'ALL') => void;
  resolutionLog: string[];
  onDismissResolutionLog: () => void;
  onSelectBlock: (block: ScheduleBlock) => void;
  onOpenCreateBlock: (prefill?: { room_code?: string; day_pattern?: DayPattern; start_slot?: number }) => void;
  onOpenConflictModal: () => void;
  onSimulateConflict: () => Promise<void>;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  hasUnsavedChanges: boolean;
  pendingChangeCount: number;
  isValidating: boolean;
  isSaving: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onDiscard: () => void;
  onRequestSave: () => void;
  onExportCsv: (view: ExportView, dayPattern?: string) => Promise<void>;
}

const SLOT_ROW_HEIGHT = 34; // px per 30-min slot (28 slots = 952px vertical canvas)

export const ScheduleWorkspace: React.FC<ScheduleWorkspaceProps> = ({
  blocks,
  conflicts,
  instructors,
  rooms,
  subjects,
  selectedDay,
  onSelectedDayChange,
  resolutionLog,
  onDismissResolutionLog,
  onSelectBlock,
  onOpenCreateBlock,
  onOpenConflictModal,
  onSimulateConflict,
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  hasUnsavedChanges,
  pendingChangeCount,
  isValidating,
  isSaving,
  onUndo,
  onRedo,
  onDiscard,
  onRequestSave,
  onExportCsv,
}) => {
  const [programFilter, setProgramFilter] = useState<'ALL' | 'BSCS' | 'BSIT'>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');
  const [instructorFilter, setInstructorFilter] = useState<string>('ALL');
  const [roomGroupFilter, setRoomGroupFilter] = useState<'ALL' | RoomType>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [simulating, setSimulating] = useState(false);
  const [warningsExpanded, setWarningsExpanded] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingView, setExportingView] = useState<ExportView | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

  const handleTriggerExport = async (view: ExportView) => {
    setExportMenuOpen(false);
    setExportingView(view);
    try {
      await onExportCsv(view, view === 'matrix' ? selectedDay : 'ALL');
    } finally {
      setExportingView(null);
    }
  };

  const instructorsById = useMemo(
    () => new Map(instructors.map((i) => [i.instructor_id, i])),
    [instructors]
  );
  const subjectsByCode = useMemo(
    () => new Map(subjects.map((s) => [s.subject_code.toUpperCase(), s])),
    [subjects]
  );

  const hardConflicts = useMemo(
    () => conflicts.filter((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'),
    [conflicts]
  );

  const softWarnings = useMemo(
    () => conflicts.filter((c) => c.severity === 'WARNING'),
    [conflicts]
  );

  const forteWarningsByBlockId = useMemo(() => {
    const map = new Map<string, ConflictItem[]>();
    softWarnings
      .filter((w) => w.type === 'INSTRUCTOR_FORTE_MISMATCH')
      .forEach((w) => {
        w.affected_block_ids.forEach((id) => {
          const list = map.get(id) ?? [];
          list.push(w);
          map.set(id, list);
        });
      });
    return map;
  }, [softWarnings]);

  const blocksById = useMemo(
    () => new Map(blocks.map((b) => [b.block_id, b])),
    [blocks]
  );

  const conflictedBlockIds = useMemo(() => {
    const set = new Set<string>();
    hardConflicts.forEach((c) => c.affected_block_ids.forEach((id) => set.add(id)));
    return set;
  }, [hardConflicts]);

  const filteredBlocks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return blocks.filter((blk) => {
      if (selectedDay !== 'ALL' && blk.day_pattern !== selectedDay) return false;
      if (instructorFilter !== 'ALL' && blk.instructor_id !== instructorFilter) return false;

      if (programFilter !== 'ALL' || yearFilter !== 'ALL' || sectionFilter !== 'ALL') {
        const matchesSec = blk.section_codes.some((sc) => {
          const [prog, yrSec] = sc.split(' ');
          if (!yrSec || !yrSec.includes('-')) return false;
          const [yr, sec] = yrSec.split('-');
          if (programFilter !== 'ALL' && prog !== programFilter) return false;
          if (yearFilter !== 'ALL' && yr !== yearFilter) return false;
          if (sectionFilter !== 'ALL' && sec !== sectionFilter) return false;
          return true;
        });
        if (!matchesSec) return false;
      }

      if (q) {
        const insName = instructorsById.get(blk.instructor_id)?.name.toLowerCase() ?? '';
        const subjMatch = blk.subject_codes.some((c) => {
          const title = subjectsByCode.get(c)?.subject_name.toLowerCase() ?? '';
          return c.toLowerCase().includes(q) || title.includes(q);
        });
        const secMatch = blk.section_codes.some((s) => s.toLowerCase().includes(q));
        const roomMatch = blk.room_code.toLowerCase().includes(q);
        if (!subjMatch && !secMatch && !roomMatch && !insName.includes(q)) return false;
      }
      return true;
    });
  }, [
    blocks,
    selectedDay,
    instructorFilter,
    programFilter,
    yearFilter,
    sectionFilter,
    searchQuery,
    instructorsById,
    subjectsByCode,
  ]);

  const visibleRooms = useMemo(() => {
    const order: Record<RoomType, number> = {
      Lecture: 0,
      Laboratory: 1,
      Gymnasium: 2,
      Special: 3,
    };
    return rooms
      .filter((r) => roomGroupFilter === 'ALL' || r.room_type === roomGroupFilter)
      .sort((a, b) => order[a.room_type] - order[b.room_type] || a.room_code.localeCompare(b.room_code));
  }, [rooms, roomGroupFilter]);

  const getBlockVisualStyle = (blk: ScheduleBlock) => {
    const isConflicting = conflictedBlockIds.has(blk.block_id);
    if (isConflicting) {
      return {
        container: 'bg-rose-50 border-rose-500 ring-1 ring-rose-500/30 hover:bg-rose-100/80',
        labelText: 'Conflict',
        labelColor: 'text-rose-700',
        icon: <AlertTriangle className="w-3 h-3 text-rose-600 shrink-0" />,
      };
    }
    if (blk.is_locked) {
      return {
        container: 'bg-amber-50/90 border-amber-300 hover:border-amber-500',
        labelText: blk.is_merged ? 'Locked · Merged' : 'Locked',
        labelColor: 'text-amber-800',
        icon: <Lock className="w-3 h-3 text-amber-700 shrink-0" />,
      };
    }
    if (blk.is_merged) {
      return {
        container: 'bg-violet-50/85 border-violet-300 hover:border-violet-500',
        labelText: blk.merge_reason === 'PATHFIT_SHARED' ? 'Merged · PE' : 'Merged',
        labelColor: 'text-violet-800',
        icon: <GitMerge className="w-3 h-3 text-violet-700 shrink-0" />,
      };
    }
    if (blk.source === 'MANUAL_OVERRIDE') {
      return {
        container: 'bg-slate-50 border-slate-300 hover:border-slate-500',
        labelText: 'Manual',
        labelColor: 'text-slate-700',
        icon: <Wrench className="w-3 h-3 text-slate-600 shrink-0" />,
      };
    }
    return {
      container: 'bg-teal-50/60 border-teal-200 hover:border-teal-500',
      labelText: blk.source === 'AI_OPTIMIZED' ? 'AI Optimized' : 'AI Generated',
      labelColor: 'text-teal-800',
      icon: <Sparkles className="w-3 h-3 text-teal-700 shrink-0" />,
    };
  };

  const handleSimulate = async () => {
    setSimulating(true);
    try {
      await onSimulateConflict();
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sticky Save & History Bar */}
      <div className="sticky top-14 z-20 -mx-1 px-1 py-1 bg-[#F7F8FA]/95 backdrop-blur-xs">
        <div
          className={`rounded-lg border px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${
            hasUnsavedChanges
              ? 'bg-amber-50/95 border-amber-300 shadow-xs'
              : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-md border border-slate-300 bg-white overflow-hidden">
              <button
                type="button"
                disabled={!canUndo || isSaving}
                onClick={onUndo}
                title="Undo (Ctrl+Z)"
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 border-r border-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Undo</span>
                {undoCount > 0 && (
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    ({undoCount})
                  </span>
                )}
                <kbd className="hidden md:inline font-mono text-[10px] text-slate-400 bg-slate-100 border border-slate-200 rounded px-1 py-0.2">
                  Ctrl+Z
                </kbd>
              </button>
              <button
                type="button"
                disabled={!canRedo || isSaving}
                onClick={onRedo}
                title="Redo (Ctrl+Y or Ctrl+Shift+Z)"
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
                <span>Redo</span>
                {redoCount > 0 && (
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    ({redoCount})
                  </span>
                )}
                <kbd className="hidden md:inline font-mono text-[10px] text-slate-400 bg-slate-100 border border-slate-200 rounded px-1 py-0.2">
                  Ctrl+Y
                </kbd>
              </button>
            </div>

            <span className="h-5 w-px bg-slate-200 hidden sm:inline-block" aria-hidden="true" />

            {hasUnsavedChanges ? (
              <div className="inline-flex items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Unsaved Changes</span>
                </span>
                <span className="font-mono text-[11px] font-semibold text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded tabular-nums">
                  {pendingChangeCount} pending
                </span>
                {isValidating && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    <span>Validating…</span>
                  </span>
                )}
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 text-xs text-slate-600">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="font-medium text-slate-800">All changes saved</span>
                <span className="hidden sm:inline text-slate-400">·</span>
                <span className="hidden sm:inline text-[11px] text-slate-500">
                  Edits remain local until confirmed
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {hasUnsavedChanges && (
              <button
                type="button"
                disabled={isSaving}
                onClick={onDiscard}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Discard</span>
              </button>
            )}
            <button
              type="button"
              disabled={!hasUnsavedChanges || isSaving}
              onClick={onRequestSave}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                hasUnsavedChanges
                  ? 'bg-teal-700 hover:bg-teal-800 text-white cursor-pointer disabled:opacity-60'
                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
              }`}
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving…</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Schedule</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Status Banner: Conflict Alert or Nominal Bar */}
      {hardConflicts.length > 0 ? (
        <div className="bg-rose-50 border border-rose-300 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-rose-900">
                {hardConflicts.length} Scheduling{' '}
                {hardConflicts.length === 1 ? 'Conflict' : 'Conflicts'} Detected
              </div>
              <p className="text-xs text-rose-800 mt-0.5">{hardConflicts[0].message}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenConflictModal}
            className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            Open Conflict Resolver ({hardConflicts.length})
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-semibold text-slate-900">0 Hard Conflicts</span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-slate-600">
              Click any schedule block to edit, lock, or merge — or click an empty room slot to
              create a manual block.
            </span>
          </div>
          <button
            type="button"
            disabled={simulating || blocks.length < 2}
            onClick={handleSimulate}
            className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
            <span>{simulating ? 'Injecting...' : 'Test Conflict & Auto-Resolve'}</span>
          </button>
        </div>
      )}

      {/* Collapsible Non-Blocking Advisory Warnings Bar (Outside Forte & Extra Load) */}
      {softWarnings.length > 0 && (
        <div className="bg-amber-50/75 border border-amber-200 rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => setWarningsExpanded((prev) => !prev)}
            aria-expanded={warningsExpanded}
            className="w-full px-5 py-2.5 flex items-center justify-between gap-3 text-xs text-left hover:bg-amber-100/50 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              {warningsExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              )}
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="font-semibold text-amber-900">
                {softWarnings.length} Advisory{' '}
                {softWarnings.length === 1 ? 'Warning' : 'Warnings'}
              </span>
              <span className="text-amber-800/80 hidden sm:inline truncate">
                — Non-blocking notices (outside instructor forte / extra load). Assignments can still
                be kept and saved.
              </span>
            </span>
            <span className="text-[11px] font-medium text-amber-800 whitespace-nowrap shrink-0">
              {warningsExpanded ? 'Hide' : 'Review'}
            </span>
          </button>

          {warningsExpanded && (
            <div className="px-5 pb-3 pt-1 border-t border-amber-200/70 space-y-1.5">
              {softWarnings.map((w) => {
                const targetBlock =
                  w.affected_block_ids.length === 1
                    ? blocksById.get(w.affected_block_ids[0])
                    : undefined;
                const tagLabel =
                  w.type === 'INSTRUCTOR_FORTE_MISMATCH' ? 'Outside Forte' : 'Extra Load';
                return (
                  <div
                    key={w.conflict_id}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white/85 border border-amber-200/80 rounded px-3 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10px] font-semibold uppercase text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded shrink-0">
                        {tagLabel}
                      </span>
                      <span className="text-slate-700 leading-snug">{w.message}</span>
                    </div>
                    {targetBlock && (
                      <button
                        type="button"
                        onClick={() => onSelectBlock(targetBlock)}
                        className="text-[11px] font-semibold text-teal-800 hover:text-teal-950 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Inspect Block
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Resolution Log Banner */}
      {resolutionLog.length > 0 && (
        <div className="bg-teal-50/70 border border-teal-200 rounded-lg px-5 py-3.5 text-xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="font-semibold text-teal-900">AI Auto-Resolve Summary</span>
            <button
              type="button"
              onClick={onDismissResolutionLog}
              className="text-teal-700 hover:text-teal-950 font-medium cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <ul className="space-y-1 text-slate-700 list-disc list-inside">
            {resolutionLog.map((entry, idx) => (
              <li key={idx}>{entry}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Filter & Control Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Day Pattern Segmented Control */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            {DAY_PATTERNS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => onSelectedDayChange(d)}
                className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedDay === d
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d} · {DAY_PATTERN_LABELS[d]}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onSelectedDayChange('ALL')}
              className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedDay === 'ALL'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Days
            </button>
          </div>

          {/* Primary Workspace Actions */}
          <div className="flex items-center gap-2">
            {/* Export Dropdown Menu */}
            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                disabled={exportingView !== null || blocks.length === 0}
                onClick={() => setExportMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={exportMenuOpen}
                className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-teal-700" />
                <span>{exportingView ? 'Exporting...' : 'Export'}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {exportMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-64 bg-white border border-slate-200 rounded-lg shadow-lg py-1.5 z-30"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleTriggerExport('class_list')}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 flex items-start gap-2.5 transition-colors cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-teal-700 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">
                        Export Class List (.CSV)
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                        Columban College semestral class list with expanded merged sections
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleTriggerExport('matrix')}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 flex items-start gap-2.5 transition-colors cursor-pointer"
                  >
                    <Table2 className="w-4 h-4 text-teal-700 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">
                        Export Schedule Matrix (.XLSX)
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                        Formatted multi-sheet Excel grid (
                        {selectedDay === 'ALL'
                          ? 'All Days'
                          : `${selectedDay} · ${DAY_PATTERN_LABELS[selectedDay]}`}
                        )
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                onOpenCreateBlock({
                  day_pattern: selectedDay === 'ALL' ? 'MTH' : selectedDay,
                })
              }
              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create Block</span>
            </button>
          </div>
        </div>

        {/* Secondary Filters Row */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search subject, room, section..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <select
            aria-label="Filter by Program"
            value={programFilter}
            onChange={(e) => setProgramFilter(e.target.value as 'ALL' | 'BSCS' | 'BSIT')}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Programs</option>
            <option value="BSCS">BSCS</option>
            <option value="BSIT">BSIT</option>
          </select>

          <select
            aria-label="Filter by Year Level"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Years</option>
            <option value="1">1st Year</option>
            <option value="2">2nd Year</option>
            <option value="3">3rd Year</option>
            <option value="4">4th Year</option>
          </select>

          <select
            aria-label="Filter by Section"
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Sections</option>
            <option value="A">Section A</option>
            <option value="B">Section B</option>
            <option value="C">Section C</option>
          </select>

          <select
            aria-label="Filter by Instructor"
            value={instructorFilter}
            onChange={(e) => setInstructorFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md max-w-[210px]"
          >
            <option value="ALL">All Instructors</option>
            {instructors.map((ins) => (
              <option key={ins.instructor_id} value={ins.instructor_id}>
                {ins.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Room Type"
            value={roomGroupFilter}
            onChange={(e) => setRoomGroupFilter(e.target.value as 'ALL' | RoomType)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Rooms ({rooms.length})</option>
            <option value="Lecture">Lecture Rooms</option>
            <option value="Laboratory">Laboratories</option>
            <option value="Gymnasium">Gymnasium</option>
            <option value="Special">Special Rooms</option>
          </select>
        </div>

        {/* Visual State Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-teal-50 border border-teal-300 inline-block" />
              <span>AI-Generated</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-amber-50 border border-amber-400 inline-block" />
              <span>Locked</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-violet-50 border border-violet-400 inline-block" />
              <span>Merged</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-rose-50 border border-rose-500 inline-block" />
              <span>Conflicting</span>
            </span>
          </div>
          <span className="font-mono tabular-nums text-slate-500">
            Showing {filteredBlocks.length} of {blocks.length} blocks
          </span>
        </div>
      </div>

      {/* Timetable Grid */}
      {selectedDay !== 'ALL' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <div style={{ minWidth: `${104 + visibleRooms.length * 168}px` }}>
              {/* Sticky Room Column Headers */}
              <div className="flex border-b border-slate-200 bg-slate-50 sticky top-0 z-10">
                <div className="w-[104px] shrink-0 px-3 py-3 text-xs font-semibold text-slate-600 border-r border-slate-200">
                  Time ({selectedDay})
                </div>
                {visibleRooms.map((room) => (
                  <div
                    key={room.room_code}
                    className="w-[168px] shrink-0 px-3 py-2.5 border-r border-slate-200 last:border-r-0"
                  >
                    <div className="font-mono text-xs font-bold text-slate-900">
                      {room.room_code}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {room.room_type} · Cap {room.student_capacity}
                    </div>
                  </div>
                ))}
              </div>

              {/* 28-Slot Vertical Matrix (07:00 AM - 09:00 PM) */}
              <div className="flex relative" style={{ height: `${MAX_SLOT * SLOT_ROW_HEIGHT}px` }}>
                {/* Left Time Axis */}
                <div className="w-[104px] shrink-0 border-r border-slate-200 bg-slate-50/50 relative">
                  {Array.from({ length: MAX_SLOT }, (_, slot) => {
                    const isLunchSlot = slot >= LUNCH_START_SLOT && slot < LUNCH_END_SLOT;
                    return (
                      <div
                        key={slot}
                        style={{ height: `${SLOT_ROW_HEIGHT}px` }}
                        className={`px-3 flex items-start pt-1 text-[11px] font-mono tabular-nums border-b ${
                          isLunchSlot
                            ? 'bg-slate-100/95 border-slate-200 text-slate-500 font-semibold'
                            : slot % 2 === 0
                              ? 'border-slate-200 text-slate-700 font-medium'
                              : slot === MAX_SLOT - 1
                                ? 'border-slate-200 text-slate-400'
                                : 'border-slate-100 text-slate-400'
                        }`}
                      >
                        {slotToTimeStr(slot)}
                      </div>
                    );
                  })}
                </div>

                {/* Fixed Lunch Break Shaded Band (12:00 PM – 01:00 PM, slots 10–11) */}
                <div
                  aria-label="Fixed lunch break from 12:00 PM to 1:00 PM"
                  style={{
                    top: `${LUNCH_START_SLOT * SLOT_ROW_HEIGHT}px`,
                    height: `${(LUNCH_END_SLOT - LUNCH_START_SLOT) * SLOT_ROW_HEIGHT}px`,
                    left: '104px',
                    right: '0px',
                  }}
                  className="pointer-events-none absolute z-[5] bg-slate-100/85 border-y border-slate-300/90 flex items-center"
                >
                  <div className="sticky left-[120px] px-4 py-1 rounded bg-white/90 border border-slate-300 text-[11px] font-mono font-semibold tracking-wider uppercase text-slate-600 shadow-2xs whitespace-nowrap">
                    LUNCH BREAK • 12:00 PM – 1:00 PM
                  </div>
                </div>

                {/* Room Columns */}
                {visibleRooms.map((room) => {
                  const roomBlocks = filteredBlocks.filter((b) => b.room_code === room.room_code);
                  return (
                    <div
                      key={room.room_code}
                      className="w-[168px] shrink-0 border-r border-slate-200 last:border-r-0 relative"
                    >
                      {/* Background Clickable Empty Slots (Lunch Break Blocked) */}
                      {Array.from({ length: MAX_SLOT }, (_, slot) => {
                        const isLunchSlot = slot >= LUNCH_START_SLOT && slot < LUNCH_END_SLOT;
                        if (isLunchSlot) {
                          return (
                            <div
                              key={slot}
                              style={{ height: `${SLOT_ROW_HEIGHT}px` }}
                              className="w-full border-b border-slate-200 bg-slate-100/60"
                            />
                          );
                        }
                        return (
                          <button
                            key={slot}
                            type="button"
                            aria-label={`Create block in ${room.room_code} at ${slotToTimeStr(slot)}`}
                            onClick={() =>
                              onOpenCreateBlock({
                                room_code: room.room_code,
                                day_pattern: selectedDay,
                                start_slot: slot,
                              })
                            }
                            style={{ height: `${SLOT_ROW_HEIGHT}px` }}
                            className={`block w-full border-b text-left hover:bg-teal-50/40 transition-colors cursor-pointer ${
                              slot % 2 === 0 || slot === MAX_SLOT - 1
                                ? 'border-slate-200'
                                : 'border-slate-100'
                            }`}
                          />
                        );
                      })}

                      {/* Positioned Schedule Blocks */}
                      {roomBlocks.map((blk) => {
                        const style = getBlockVisualStyle(blk);
                        const clampedStart = Math.max(0, Math.min(MAX_SLOT - 1, blk.start_slot));
                        const clampedEnd = Math.max(clampedStart + 1, Math.min(MAX_SLOT, blk.end_slot));
                        const topPx = clampedStart * SLOT_ROW_HEIGHT + 2;
                        const heightPx = Math.max(
                          (clampedEnd - clampedStart) * SLOT_ROW_HEIGHT - 4,
                          28
                        );
                        const insName =
                          instructorsById.get(blk.instructor_id)?.name ?? blk.instructor_id;
                        const forteWarnings = forteWarningsByBlockId.get(blk.block_id) ?? [];
                        const hasForteWarning = forteWarnings.length > 0;
                        const forteTooltip = hasForteWarning
                          ? `Outside instructor forte — ${forteWarnings.map((w) => w.message).join(' ')}`
                          : undefined;

                        // Slight horizontal offset if two blocks overlap in the exact same room (conflict!)
                        const overlappingSiblings = roomBlocks.filter(
                          (other) =>
                            other.block_id !== blk.block_id &&
                            other.start_slot < blk.end_slot &&
                            blk.start_slot < other.end_slot
                        );
                        const overlapIdx = overlappingSiblings.some(
                          (o) => o.block_id < blk.block_id
                        )
                          ? 1
                          : 0;
                        const hasOverlap = overlappingSiblings.length > 0;

                        return (
                          <button
                            key={blk.block_id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectBlock(blk);
                            }}
                            style={{
                              top: `${topPx}px`,
                              height: `${heightPx}px`,
                              left: hasOverlap ? (overlapIdx === 0 ? '3px' : '22px') : '4px',
                              right: hasOverlap ? (overlapIdx === 0 ? '20px' : '3px') : '4px',
                            }}
                            className={`absolute z-10 p-2 rounded-md border text-left overflow-hidden flex flex-col justify-between transition-colors cursor-pointer ${style.container}`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-mono text-[11px] font-bold text-slate-900 truncate">
                                  {blk.subject_codes.join(' / ')}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-0.5 text-[10px] font-semibold shrink-0 ${style.labelColor}`}
                                >
                                  {style.icon}
                                  <span>{style.labelText}</span>
                                </span>
                              </div>
                              <div className="text-[11px] font-medium text-slate-700 truncate mt-0.5">
                                {blk.section_codes.join(', ')}
                              </div>
                              <div className="flex items-center gap-1 text-[10px] text-slate-600 mt-0.5">
                                <span className="truncate">{insName}</span>
                                {hasForteWarning && (
                                  <span
                                    title={forteTooltip}
                                    aria-label="Outside instructor forte"
                                    className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-amber-800 bg-amber-100/90 border border-amber-300 px-1 rounded shrink-0"
                                  >
                                    <AlertTriangle className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                                    <span>Forte</span>
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 pt-1 border-t border-black/5">
                              <span>
                                {blk.start_time.replace(' AM', 'a').replace(' PM', 'p')}–
                                {blk.end_time.replace(' AM', 'a').replace(' PM', 'p')}
                              </span>
                              {blk.combined_enrollee_size != null && (
                                <span>
                                  {blk.combined_enrollee_size}/{room.student_capacity}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>

              {/* Closing 09:00 PM Tick Row (MAX_SLOT = 28) */}
              <div className="flex bg-slate-50/60">
                <div className="w-[104px] shrink-0 px-3 py-1.5 text-[11px] font-mono font-semibold tabular-nums text-slate-700 border-r border-slate-200">
                  {slotToTimeStr(MAX_SLOT)}
                </div>
                <div className="flex-1 px-3 py-1.5 text-[11px] text-slate-400 font-mono">
                  Operational close · Latest class end time ({slotToTimeStr(MAX_SLOT)})
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* All-Days Structured Schedule Table View */
        <div className="space-y-4">
          {DAY_PATTERNS.map((day) => {
            const dayBlocks = filteredBlocks.filter((b) => b.day_pattern === day);
            return (
              <div key={day} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <div className="text-xs font-bold text-slate-900">
                    {day} · {DAY_PATTERN_LABELS[day]}
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-500">
                    {dayBlocks.length} blocks
                  </div>
                </div>
                {dayBlocks.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-slate-500">
                    No blocks match the active filters on {day}.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                          <th className="py-2.5 px-4">Time</th>
                          <th className="py-2.5 px-4">Room</th>
                          <th className="py-2.5 px-4">Subject(s)</th>
                          <th className="py-2.5 px-4">Section(s)</th>
                          <th className="py-2.5 px-4">Instructor</th>
                          <th className="py-2.5 px-4 text-right">Size</th>
                          <th className="py-2.5 px-4">State</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {dayBlocks.map((blk) => {
                          const st = getBlockVisualStyle(blk);
                          return (
                            <tr
                              key={blk.block_id}
                              onClick={() => onSelectBlock(blk)}
                              className="hover:bg-slate-50 cursor-pointer"
                            >
                              <td className="py-2.5 px-4 font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                {blk.start_time} – {blk.end_time}
                              </td>
                              <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                                {blk.room_code}
                              </td>
                              <td className="py-2.5 px-4">
                                <span className="font-mono font-semibold text-slate-900">
                                  {blk.subject_codes.join(' / ')}
                                </span>
                                <span className="text-slate-500 ml-2">
                                  {subjectsByCode.get(blk.subject_codes[0])?.subject_name ?? ''}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-slate-700">
                                {blk.section_codes.join(', ')}
                              </td>
                              <td className="py-2.5 px-4 text-slate-700">
                                <span>
                                  {instructorsById.get(blk.instructor_id)?.name ?? blk.instructor_id}
                                </span>
                                {forteWarningsByBlockId.has(blk.block_id) && (
                                  <span
                                    title={`Outside instructor forte — ${forteWarningsByBlockId
                                      .get(blk.block_id)!
                                      .map((w) => w.message)
                                      .join(' ')}`}
                                    className="ml-2 inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded"
                                  >
                                    <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                                    <span>Outside forte</span>
                                  </span>
                                )}
                                {blk.is_extra_load && (
                                  <span className="ml-2 text-[11px] font-semibold text-amber-700">
                                    · Extra Load
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                                {blk.combined_enrollee_size ?? '—'}
                              </td>
                              <td className="py-2.5 px-4 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1 font-semibold ${st.labelColor}`}
                                >
                                  {st.icon}
                                  <span>{st.labelText}</span>
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
