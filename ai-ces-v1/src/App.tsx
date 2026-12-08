/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CalendarRange,
  CheckCircle2,
  Database,
  Download,
  LayoutDashboard,
  Menu,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  API_BASE_URL,
  aicesApi,
  getBackendMode,
  probeBackendHealth,
  subscribeBackendMode,
  type BackendMode,
} from './api/client';
import { BlockEditorModal } from './components/BlockEditorModal';
import { ConflictAlertModal } from './components/ConflictAlertModal';
import { DashboardView } from './components/DashboardView';
import { MasterDataView } from './components/MasterDataView';
import { ScheduleLibraryView } from './components/ScheduleLibraryView';
import { ScheduleWorkspace } from './components/ScheduleWorkspace';
import type {
  ConflictItem,
  CsvImportResponse,
  DayPattern,
  Instructor,
  InstructorLoadSummary,
  MergeReason,
  Room,
  ScheduleBlock,
  SectionOffering,
  Semester,
  SemesterStatus,
  SemesterTerm,
  SolverMetrics,
  Subject,
} from './types/aices';

type ActiveView = 'dashboard' | 'schedule' | 'master' | 'library';

interface EditorModalState {
  mode: 'create' | 'edit';
  block?: ScheduleBlock | null;
  prefill?: { room_code?: string; day_pattern?: DayPattern; start_slot?: number } | null;
}

interface ToastMessage {
  id: number;
  tone: 'success' | 'error' | 'info';
  text: string;
}

const VIEW_META: Record<ActiveView, { label: string; breadcrumb: string }> = {
  dashboard: { label: 'Dashboard', breadcrumb: 'Dashboard & Hard-Lock Manager' },
  schedule: { label: 'Schedule Grid', breadcrumb: 'Interactive Schedule Workspace' },
  master: { label: 'Master Data', breadcrumb: 'Master Data Hub' },
  library: { label: 'Schedule Library', breadcrumb: 'Semester Archive & Export' },
};

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [activeSemesterId, setActiveSemesterId] = useState<string>('AY2026-2027-2ND');
  const [selectedDay, setSelectedDay] = useState<DayPattern | 'ALL'>('MTH');

  const [instructors, setInstructors] = useState<Instructor[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [offerings, setOfferings] = useState<SectionOffering[]>([]);
  const [blocks, setBlocks] = useState<ScheduleBlock[]>([]);
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [instructorLoads, setInstructorLoads] = useState<Record<string, InstructorLoadSummary>>({});

  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isResolving, setIsResolving] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);

  const [lastMetrics, setLastMetrics] = useState<SolverMetrics | null>(null);
  const [resolutionLog, setResolutionLog] = useState<string[]>([]);
  const [resolutionMetrics, setResolutionMetrics] = useState<SolverMetrics | null>(null);

  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [editorState, setEditorState] = useState<EditorModalState | null>(null);

  const [backendMode, setBackendMode] = useState<BackendMode>(getBackendMode());
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((tone: ToastMessage['tone'], text: string) => {
    setToast({ id: Date.now(), tone, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    return subscribeBackendMode((mode) => setBackendMode(mode));
  }, []);

  const refreshSemesterScopedData = useCallback(async (semesterId: string) => {
    const [insList, offList, schedRes] = await Promise.all([
      aicesApi.listInstructors(semesterId),
      aicesApi.listOfferings(semesterId),
      aicesApi.getSchedule(semesterId),
    ]);
    setInstructors(insList);
    setOfferings(offList);
    setBlocks(schedRes.blocks);
    setConflicts(schedRes.conflicts);
    setInstructorLoads(schedRes.instructor_loads);
  }, []);

  const loadAllData = useCallback(
    async (preferredSemesterId?: string) => {
      setIsInitialLoading(true);
      try {
        await probeBackendHealth();
        const [semList, roomList, subjList] = await Promise.all([
          aicesApi.listSemesters(),
          aicesApi.listRooms(),
          aicesApi.listSubjects(),
        ]);
        setSemesters(semList);
        setRooms(roomList);
        setSubjects(subjList);

        const chosenSemester =
          preferredSemesterId && semList.some((s) => s.semester_id === preferredSemesterId)
            ? preferredSemesterId
            : semList.find((s) => s.semester_id === 'AY2026-2027-2ND')?.semester_id ||
              semList[0]?.semester_id ||
              'AY2026-2027-2ND';

        setActiveSemesterId(chosenSemester);
        await refreshSemesterScopedData(chosenSemester);
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Failed to load AI-CES data.');
      } finally {
        setIsInitialLoading(false);
      }
    },
    [refreshSemesterScopedData, showToast]
  );

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  const handleSelectSemester = useCallback(
    async (semesterId: string) => {
      setActiveSemesterId(semesterId);
      setLastMetrics(null);
      setResolutionLog([]);
      setResolutionMetrics(null);
      try {
        await refreshSemesterScopedData(semesterId);
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Failed to switch semester.');
      }
    },
    [refreshSemesterScopedData, showToast]
  );

  const handleReconnectBackend = useCallback(async () => {
    setIsReconnecting(true);
    try {
      const ok = await probeBackendHealth();
      if (ok) {
        await loadAllData(activeSemesterId);
        showToast('success', `Connected to FastAPI backend at ${API_BASE_URL}.`);
      } else {
        showToast(
          'info',
          `FastAPI at ${API_BASE_URL} is not reachable yet. Continuing with local BSCS/BSIT mirror.`
        );
      }
    } finally {
      setIsReconnecting(false);
    }
  }, [activeSemesterId, loadAllData, showToast]);

  const hardConflictCount = useMemo(
    () => conflicts.filter((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH').length,
    [conflicts]
  );

  // ---- Optimizer & Conflict Resolution ----
  const handleRunOptimizer = useCallback(
    async (opts: { enable_auto_merge: boolean; low_enrollment_threshold: number }) => {
      setIsGenerating(true);
      try {
        const res = await aicesApi.generateSchedule(activeSemesterId, {
          enable_auto_merge: opts.enable_auto_merge,
          low_enrollment_threshold: opts.low_enrollment_threshold,
          max_time_seconds: 20,
        });
        setBlocks(res.blocks);
        setConflicts(res.conflicts);
        setLastMetrics(res.metrics);
        setResolutionLog(res.resolution_log);
        await refreshSemesterScopedData(activeSemesterId);

        const hardCount = res.conflicts.filter(
          (c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'
        ).length;

        if (hardCount > 0) {
          setConflictModalOpen(true);
          showToast(
            'info',
            `Schedule generated (${res.blocks.length} blocks) with ${hardCount} conflict(s) flagged.`
          );
        } else {
          showToast(
            'success',
            `Optimized ${res.blocks.length} schedule blocks in ${res.metrics.solve_time_ms.toFixed(0)} ms with 0 hard conflicts.`
          );
        }
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Optimizer execution failed.');
      } finally {
        setIsGenerating(false);
      }
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleAutoResolve = useCallback(async () => {
    setIsResolving(true);
    try {
      const res = await aicesApi.autoResolveConflicts(activeSemesterId);
      setBlocks(res.blocks);
      setConflicts(res.conflicts);
      setResolutionLog(res.resolution_log);
      setResolutionMetrics(res.metrics);
      setLastMetrics(res.metrics);
      await refreshSemesterScopedData(activeSemesterId);

      const remaining = res.conflicts.filter(
        (c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'
      ).length;
      if (remaining === 0) {
        showToast('success', 'AI Auto-Resolve eliminated all hard conflicts with minimal changes.');
      } else {
        showToast('info', `${remaining} conflict(s) remain — inspect locked assignments.`);
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Auto-resolve failed.');
    } finally {
      setIsResolving(false);
    }
  }, [activeSemesterId, refreshSemesterScopedData, showToast]);

  const handleSimulateConflict = useCallback(async () => {
    let workingBlocks = blocks;
    const candidatePool = (list: ScheduleBlock[]) =>
      list.filter(
        (b) =>
          !b.is_locked &&
          !b.is_merged &&
          (selectedDay === 'ALL' || b.day_pattern === selectedDay)
      );

    let candidates = candidatePool(workingBlocks);
    if (candidates.length < 2) {
      candidates = workingBlocks.filter((b) => !b.is_locked && !b.is_merged);
    }

    if (candidates.length < 2) {
      // Run optimizer first so there are unlocked blocks to demonstrate conflict resolution
      setIsGenerating(true);
      try {
        const gen = await aicesApi.generateSchedule(activeSemesterId, {
          enable_auto_merge: true,
          low_enrollment_threshold: 15,
          max_time_seconds: 15,
        });
        workingBlocks = gen.blocks;
        setBlocks(gen.blocks);
        setConflicts(gen.conflicts);
        setLastMetrics(gen.metrics);
      } finally {
        setIsGenerating(false);
      }
      candidates = candidatePool(workingBlocks);
      if (candidates.length < 2) {
        candidates = workingBlocks.filter((b) => !b.is_locked && !b.is_merged);
      }
    }

    if (candidates.length < 2) {
      showToast('error', 'Need at least two unlocked schedule blocks to simulate a conflict.');
      return;
    }

    const anchor = candidates[0];
    const mover =
      candidates.find(
        (b) =>
          b.block_id !== anchor.block_id &&
          b.day_pattern === anchor.day_pattern &&
          b.end_slot - b.start_slot === anchor.end_slot - anchor.start_slot
      ) || candidates.find((b) => b.block_id !== anchor.block_id)!;

    const moverDuration = mover.end_slot - mover.start_slot;
    const newStart = Math.min(anchor.start_slot, 28 - moverDuration);
    const newEnd = newStart + moverDuration;

    try {
      const res = await aicesApi.patchScheduleBlock(activeSemesterId, mover.block_id, {
        day_pattern: anchor.day_pattern,
        room_code: anchor.room_code,
        instructor_id: anchor.instructor_id,
        start_slot: newStart,
        end_slot: newEnd,
        source: 'MANUAL_OVERRIDE',
      });
      await refreshSemesterScopedData(activeSemesterId);
      setResolutionMetrics(null);
      if (res.has_conflicts) {
        setSelectedDay(anchor.day_pattern);
        setConflictModalOpen(true);
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not simulate conflict.');
    }
  }, [activeSemesterId, blocks, refreshSemesterScopedData, selectedDay, showToast]);

  // ---- Block CRUD & Locking & Merging ----
  const handleCreateBlock = useCallback(
    async (payload: {
      offering_ids: string[];
      subject_codes: string[];
      section_codes: string[];
      combined_enrollee_size: number;
      instructor_id: string;
      room_code: string;
      day_pattern: DayPattern;
      start_slot: number;
      end_slot: number;
      is_locked: boolean;
      is_merged: boolean;
      merge_reason: MergeReason | null;
      source: ScheduleBlock['source'];
    }) => {
      const res = await aicesApi.createScheduleBlock(activeSemesterId, payload);
      await refreshSemesterScopedData(activeSemesterId);
      setResolutionMetrics(null);
      if (res.has_conflicts) {
        setConflictModalOpen(true);
        showToast('info', 'Block saved with conflict alert — review or run AI Auto-Resolve.');
      } else {
        showToast(
          'success',
          `${payload.subject_codes.join(' + ')} scheduled in ${payload.room_code} (${payload.day_pattern}).`
        );
      }
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleUpdateBlock = useCallback(
    async (
      blockId: string,
      patch: Partial<{
        instructor_id: string;
        room_code: string;
        day_pattern: DayPattern;
        start_slot: number;
        end_slot: number;
        combined_enrollee_size: number;
        is_locked: boolean;
      }>
    ) => {
      const res = await aicesApi.patchScheduleBlock(activeSemesterId, blockId, patch);
      await refreshSemesterScopedData(activeSemesterId);
      setResolutionMetrics(null);
      if (res.has_conflicts) {
        setConflictModalOpen(true);
        showToast('info', 'Manual edit introduced a conflict — AI Auto-Resolve is ready.');
      } else {
        showToast('success', 'Schedule block updated cleanly.');
      }
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleUnlockBlock = useCallback(
    async (blockId: string) => {
      await aicesApi.patchScheduleBlock(activeSemesterId, blockId, { is_locked: false });
      await refreshSemesterScopedData(activeSemesterId);
      showToast('info', 'Block unlocked — AI Optimizer may now reposition it if needed.');
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleDeleteBlock = useCallback(
    async (blockId: string) => {
      await aicesApi.deleteScheduleBlock(activeSemesterId, blockId);
      await refreshSemesterScopedData(activeSemesterId);
      showToast('info', 'Schedule block removed.');
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleMergeBlocks = useCallback(
    async (payload: {
      block_ids: string[];
      merge_reason: MergeReason;
      room_code: string;
      instructor_id: string;
      day_pattern: DayPattern;
      start_slot: number;
      end_slot: number;
      is_locked: boolean;
    }) => {
      const res = await aicesApi.mergeScheduleBlocks(activeSemesterId, payload);
      await refreshSemesterScopedData(activeSemesterId);
      setResolutionMetrics(null);
      if (res.has_conflicts) {
        setConflictModalOpen(true);
        showToast('info', 'Blocks merged with a conflict warning — inspect or auto-resolve.');
      } else {
        showToast('success', `Merged into single block in ${payload.room_code} with zero conflict.`);
      }
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  // ---- CSV Import & Export ----
  const handleImportCsv = useCallback(
    async (file: File): Promise<CsvImportResponse> => {
      const res = await aicesApi.importOfferingsCsv(activeSemesterId, file);
      await refreshSemesterScopedData(activeSemesterId);
      showToast('success', `Imported ${res.inserted} offerings (${res.updated} updated).`);
      return res;
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleExportCsv = useCallback(
    async (semesterId: string) => {
      try {
        await aicesApi.exportScheduleCsv(semesterId);
        showToast('success', `Exported ${semesterId} schedule as .CSV.`);
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Export failed.');
      }
    },
    [showToast]
  );

  // ---- Master Data CRUD ----
  const handleCreateInstructor = useCallback(
    async (
      payload: Omit<
        Instructor,
        'id' | 'current_loads' | 'current_units' | 'is_extra_load' | 'max_regular_units'
      >
    ) => {
      await aicesApi.createInstructor(payload);
      await refreshSemesterScopedData(activeSemesterId);
      showToast('success', `Added instructor ${payload.name}.`);
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleUpdateInstructor = useCallback(
    async (instructorId: string, patch: Partial<Instructor>) => {
      await aicesApi.updateInstructor(instructorId, patch);
      await refreshSemesterScopedData(activeSemesterId);
      showToast('success', `Updated instructor ${patch.name || instructorId}.`);
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleDeleteInstructor = useCallback(
    async (instructorId: string) => {
      await aicesApi.deleteInstructor(instructorId);
      await refreshSemesterScopedData(activeSemesterId);
      showToast('info', `Removed instructor ${instructorId}.`);
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleCreateRoom = useCallback(
    async (payload: Omit<Room, 'id'>) => {
      await aicesApi.createRoom(payload);
      const updated = await aicesApi.listRooms();
      setRooms(updated);
      showToast('success', `Added room ${payload.room_code}.`);
    },
    [showToast]
  );

  const handleUpdateRoom = useCallback(
    async (roomCode: string, patch: Partial<Room>) => {
      await aicesApi.updateRoom(roomCode, patch);
      const updated = await aicesApi.listRooms();
      setRooms(updated);
      await refreshSemesterScopedData(activeSemesterId);
      showToast('success', `Updated room ${roomCode}.`);
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleDeleteRoom = useCallback(
    async (roomCode: string) => {
      await aicesApi.deleteRoom(roomCode);
      const updated = await aicesApi.listRooms();
      setRooms(updated);
      showToast('info', `Removed room ${roomCode}.`);
    },
    [showToast]
  );

  const handleCreateSubject = useCallback(
    async (payload: Omit<Subject, 'id'>) => {
      await aicesApi.createSubject(payload);
      const updated = await aicesApi.listSubjects();
      setSubjects(updated);
      showToast('success', `Added subject ${payload.subject_code}.`);
    },
    [showToast]
  );

  const handleUpdateSubject = useCallback(
    async (subjectCode: string, patch: Partial<Subject>) => {
      await aicesApi.updateSubject(subjectCode, patch);
      const updated = await aicesApi.listSubjects();
      setSubjects(updated);
      await refreshSemesterScopedData(activeSemesterId);
      showToast('success', `Updated subject ${subjectCode}.`);
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleDeleteSubject = useCallback(
    async (subjectCode: string) => {
      await aicesApi.deleteSubject(subjectCode);
      const updated = await aicesApi.listSubjects();
      setSubjects(updated);
      showToast('info', `Removed subject ${subjectCode}.`);
    },
    [showToast]
  );

  const handleCreateOffering = useCallback(
    async (payload: Omit<SectionOffering, 'id' | 'section_code'>) => {
      await aicesApi.createOffering(payload);
      await refreshSemesterScopedData(activeSemesterId);
      showToast('success', `Added offering ${payload.subject_code} (${payload.program} ${payload.year_level}-${payload.section}).`);
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handleDeleteOffering = useCallback(
    async (offeringId: string) => {
      await aicesApi.deleteOffering(offeringId);
      await refreshSemesterScopedData(activeSemesterId);
      showToast('info', 'Removed section offering.');
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  // ---- Schedule Library ----
  const handleCreateSemester = useCallback(
    async (payload: {
      semester_id: string;
      academic_year: string;
      semester: SemesterTerm;
      status: SemesterStatus;
    }) => {
      await aicesApi.createSemester(payload);
      const updated = await aicesApi.listSemesters();
      setSemesters(updated);
      showToast('success', `Created term ${payload.semester_id}.`);
    },
    [showToast]
  );

  const handleUpdateSemesterStatus = useCallback(
    async (semesterId: string, status: SemesterStatus) => {
      await aicesApi.updateSemester(semesterId, { status });
      const updated = await aicesApi.listSemesters();
      setSemesters(updated);
      showToast('success', `${semesterId} marked as ${status}.`);
    },
    [showToast]
  );

  const navItems: { id: ActiveView; label: string; icon: React.ReactNode; counter?: number }[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'schedule',
      label: 'Schedule Grid',
      icon: <CalendarRange className="w-4 h-4 shrink-0" />,
      counter: hardConflictCount > 0 ? hardConflictCount : undefined,
    },
    {
      id: 'master',
      label: 'Master Data',
      icon: <Database className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'library',
      label: 'Schedule Library',
      icon: <Archive className="w-4 h-4 shrink-0" />,
    },
  ];

  const scheduledOfferingCount = useMemo(() => {
    const ids = new Set<string>();
    blocks.forEach((b) => b.offering_ids.forEach((id) => ids.add(id)));
    return ids.size;
  }, [blocks]);

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Sidebar (240px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-60 bg-white border-r border-slate-200 flex flex-col transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="h-14 px-5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveView('dashboard');
              setMobileNavOpen(false);
            }}
            className="flex items-center gap-2.5 text-left min-w-0"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0 text-teal-700"
            >
              <rect x="2" y="2" width="20" height="20" rx="4" stroke="currentColor" strokeWidth="1.8" />
              <path d="M2 8.5H22" stroke="currentColor" strokeWidth="1.5" />
              <path d="M9.5 8.5V22" stroke="currentColor" strokeWidth="1.5" />
              <rect x="12" y="11" width="7.5" height="4" rx="1" fill="currentColor" />
              <rect x="4.5" y="11" width="3" height="8" rx="0.8" fill="currentColor" fillOpacity="0.35" />
            </svg>
            <div className="min-w-0">
              <div className="text-sm font-bold tracking-tight text-slate-900 leading-none whitespace-nowrap">
                AI-CES <span className="text-teal-700 font-semibold">v1</span>
              </div>
              <div className="text-[11px] text-slate-500 leading-none mt-1 truncate">
                CCS Schedule Engine
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-slate-700 rounded"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main navigation">
          {navItems.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveView(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-teal-50 text-teal-800 font-semibold border border-teal-200'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className={active ? 'text-teal-700' : 'text-slate-400'}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.counter !== undefined && (
                  <span className="text-[11px] font-bold font-mono tabular-nums text-rose-700 bg-rose-100 border border-rose-200 px-1.5 py-0.5 rounded">
                    {item.counter}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Compact Semester Snapshot Footer */}
        <div className="px-4 py-3.5 border-t border-slate-200 bg-slate-50/70 space-y-2 text-xs shrink-0">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Active Term Summary
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <span>Offerings Covered</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {scheduledOfferingCount}/{offerings.length}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <span>Faculty Roster</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {instructors.length}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <span>CCS Rooms</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {rooms.length}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header Bar */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-md"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400 font-medium whitespace-nowrap">
                College of Computer Studies
              </span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <h1 className="font-semibold text-slate-900 truncate">
                {VIEW_META[activeView].breadcrumb}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <select
              aria-label="Active semester"
              value={activeSemesterId}
              onChange={(e) => void handleSelectSemester(e.target.value)}
              className="h-9 px-2.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 max-w-[190px]"
            >
              {semesters.map((sem) => (
                <option key={sem.semester_id} value={sem.semester_id}>
                  AY {sem.academic_year} · {sem.semester}
                </option>
              ))}
            </select>

            {hardConflictCount > 0 && (
              <button
                type="button"
                onClick={() => setConflictModalOpen(true)}
                className="h-9 px-3 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-300 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                {hardConflictCount} Conflict{hardConflictCount === 1 ? '' : 's'}
              </button>
            )}

            {activeView === 'library' ? (
              <button
                type="button"
                onClick={() => void handleExportCsv(activeSemesterId)}
                className="h-9 px-3.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Export .CSV
              </button>
            ) : (
              <button
                type="button"
                disabled={isGenerating}
                onClick={() =>
                  void handleRunOptimizer({
                    enable_auto_merge: true,
                    low_enrollment_threshold: 15,
                  })
                }
                className="h-9 px-3.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {isGenerating ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                    Optimizing...
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 shrink-0" />
                    Run Optimizer
                  </>
                )}
              </button>
            )}
          </div>
        </header>

        {/* Subtle FastAPI Preview Fallback Notice (only shown if FastAPI server isn't reachable) */}
        {backendMode === 'fallback' && (
          <div className="bg-slate-100 border-b border-slate-200 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              FastAPI backend at <code className="font-mono text-slate-800">{API_BASE_URL}</code> is
              offline — running interactive BSCS/BSIT local solver mirror. Start FastAPI (`uvicorn
              backend.main:app --port 8000`) to sync with MongoDB Atlas &amp; OR-Tools CP-SAT.
            </span>
            <button
              type="button"
              disabled={isReconnecting}
              onClick={() => void handleReconnectBackend()}
              className="px-2.5 py-1 text-xs font-medium text-teal-800 bg-white hover:bg-teal-50 border border-slate-300 rounded inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${isReconnecting ? 'animate-spin' : ''}`} />
              Reconnect API
            </button>
          </div>
        )}

        {/* Active View Canvas */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {isInitialLoading ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse"
                  />
                ))}
              </div>
              <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : (
            <>
              {activeView === 'dashboard' && (
                <DashboardView
                  semesters={semesters}
                  activeSemesterId={activeSemesterId}
                  onSelectSemester={(id) => void handleSelectSemester(id)}
                  blocks={blocks}
                  conflicts={conflicts}
                  offerings={offerings}
                  instructors={instructors}
                  rooms={rooms}
                  subjects={subjects}
                  isGenerating={isGenerating}
                  lastMetrics={lastMetrics}
                  lastResolutionLog={resolutionLog}
                  onRunOptimizer={handleRunOptimizer}
                  onImportCsv={handleImportCsv}
                  onCreateLockedBlock={handleCreateBlock}
                  onUnlockBlock={handleUnlockBlock}
                  onNavigateWorkspace={(day) => {
                    if (day) setSelectedDay(day);
                    setActiveView('schedule');
                  }}
                  onOpenConflicts={() => setConflictModalOpen(true)}
                />
              )}

              {activeView === 'schedule' && (
                <ScheduleWorkspace
                  blocks={blocks}
                  conflicts={conflicts}
                  instructors={instructors}
                  rooms={rooms}
                  subjects={subjects}
                  selectedDay={selectedDay}
                  onSelectedDayChange={setSelectedDay}
                  resolutionLog={resolutionLog}
                  onDismissResolutionLog={() => setResolutionLog([])}
                  onSelectBlock={(block) => setEditorState({ mode: 'edit', block })}
                  onOpenCreateBlock={(prefill) =>
                    setEditorState({ mode: 'create', prefill: prefill || null })
                  }
                  onOpenConflictModal={() => setConflictModalOpen(true)}
                  onSimulateConflict={handleSimulateConflict}
                />
              )}

              {activeView === 'master' && (
                <MasterDataView
                  semesterId={activeSemesterId}
                  instructors={instructors}
                  instructorLoads={instructorLoads}
                  rooms={rooms}
                  subjects={subjects}
                  offerings={offerings}
                  onCreateInstructor={handleCreateInstructor}
                  onUpdateInstructor={handleUpdateInstructor}
                  onDeleteInstructor={handleDeleteInstructor}
                  onCreateRoom={handleCreateRoom}
                  onUpdateRoom={handleUpdateRoom}
                  onDeleteRoom={handleDeleteRoom}
                  onCreateSubject={handleCreateSubject}
                  onUpdateSubject={handleUpdateSubject}
                  onDeleteSubject={handleDeleteSubject}
                  onCreateOffering={handleCreateOffering}
                  onDeleteOffering={handleDeleteOffering}
                />
              )}

              {activeView === 'library' && (
                <ScheduleLibraryView
                  semesters={semesters}
                  activeSemesterId={activeSemesterId}
                  activeBlockCount={blocks.length}
                  activeConflictCount={hardConflictCount}
                  onSelectAndOpen={(semId) => {
                    void handleSelectSemester(semId);
                    setActiveView('schedule');
                  }}
                  onExportCsv={handleExportCsv}
                  onUpdateStatus={handleUpdateSemesterStatus}
                  onCreateSemester={handleCreateSemester}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Create / Edit / Merge Schedule Block Modal */}
      {editorState && (
        <BlockEditorModal
          mode={editorState.mode}
          semesterId={activeSemesterId}
          initialBlock={editorState.block}
          prefill={editorState.prefill}
          allBlocks={blocks}
          offerings={offerings}
          instructors={instructors}
          rooms={rooms}
          subjects={subjects}
          onClose={() => setEditorState(null)}
          onCreate={handleCreateBlock}
          onUpdate={handleUpdateBlock}
          onDelete={handleDeleteBlock}
          onMerge={handleMergeBlocks}
        />
      )}

      {/* Conflict Alert & AI Auto-Resolve Modal */}
      <ConflictAlertModal
        isOpen={conflictModalOpen}
        conflicts={conflicts}
        isResolving={isResolving}
        resolutionLog={resolutionLog}
        resolutionMetrics={resolutionMetrics}
        onClose={() => setConflictModalOpen(false)}
        onAutoResolve={handleAutoResolve}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-lg border shadow-lg flex items-center gap-3 text-xs font-medium ${
            toast.tone === 'success'
              ? 'bg-white border-emerald-300 text-slate-900'
              : toast.tone === 'error'
              ? 'bg-white border-rose-300 text-rose-900'
              : 'bg-white border-slate-300 text-slate-800'
          }`}
        >
          {toast.tone === 'success' && (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          {toast.tone === 'error' && (
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span className="leading-snug">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-slate-700 p-0.5 shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
