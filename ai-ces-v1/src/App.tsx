/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  Database,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Play,
  RefreshCw,
  Save,
  Shield,
  Table2,
  Users,
  X,
} from 'lucide-react';
import {
  API_BASE_URL,
  aicesApi,
  clearStoredAuthToken,
  getBackendMode,
  getStoredAuthToken,
  probeBackendHealth,
  subscribeAuthExpired,
  subscribeBackendMode,
  type BackendMode,
} from './api/client';
import { BlockEditorModal } from './components/BlockEditorModal';
import { ConflictAlertModal } from './components/ConflictAlertModal';
import { DashboardView } from './components/DashboardView';
import { InstructorScheduleView } from './components/InstructorScheduleView';
import { LoginView } from './components/LoginView';
import { MasterDataView } from './components/MasterDataView';
import { SaveScheduleModal } from './components/SaveScheduleModal';
import { ScheduleLibraryView } from './components/ScheduleLibraryView';
import { ScheduleWorkspace } from './components/ScheduleWorkspace';
import { UnsavedChangesModal } from './components/UnsavedChangesModal';
import { UserManagementView } from './components/UserManagementView';
import type {
  AuthUser,
  ConflictItem,
  CsvImportResponse,
  DayPattern,
  DraftChangeSummary,
  ExportView,
  Instructor,
  InstructorLoadSummary,
  MergeReason,
  Room,
  ScheduleBlock,
  ScheduleValidateResponse,
  SectionOffering,
  Semester,
  SemesterStatus,
  SemesterTerm,
  SolverMetrics,
  Subject,
  TrashedSchedule,
  UserCreatePayload,
  UserRole,
  UserUpdatePayload,
} from './types/aices';
import { slotToTimeStr } from './utils/slots';

type ActiveView =
  | 'dashboard'
  | 'schedule'
  | 'master'
  | 'library'
  | 'users'
  | 'instructor_schedule';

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

interface PendingNavigationGuard {
  actionLabel: string;
  onProceed: () => void;
}

const MAX_HISTORY_STEPS = 30;

const VIEW_META: Record<ActiveView, { label: string; breadcrumb: string }> = {
  dashboard: { label: 'Dashboard', breadcrumb: 'Dashboard & Hard-Lock Manager' },
  schedule: { label: 'Schedule Grid', breadcrumb: 'Interactive Schedule Workspace' },
  master: { label: 'Master Data', breadcrumb: 'Master Data Hub' },
  library: { label: 'Schedule Library', breadcrumb: 'Semester Archive & Export' },
  users: { label: 'User Management', breadcrumb: 'User Accounts & Roles' },
  instructor_schedule: {
    label: 'Final Schedules',
    breadcrumb: 'Finalized Teaching Schedule',
  },
};

const ROLE_DISPLAY: Record<UserRole, string> = {
  ADMIN: 'Admin',
  MAIN_SCHEDULER: 'Main Scheduler',
  INSTRUCTOR: 'Instructor',
};

function getAllowedViews(role: UserRole): ActiveView[] {
  if (role === 'ADMIN') {
    return ['dashboard', 'schedule', 'master', 'library', 'users'];
  }
  if (role === 'MAIN_SCHEDULER') {
    return ['dashboard', 'schedule', 'master', 'library'];
  }
  return ['instructor_schedule'];
}

function getDefaultViewForRole(role: UserRole): ActiveView {
  return role === 'INSTRUCTOR' ? 'instructor_schedule' : 'dashboard';
}

function cloneBlocks(list: ScheduleBlock[]): ScheduleBlock[] {
  return list.map((b) => ({
    ...b,
    offering_ids: [...b.offering_ids],
    subject_codes: [...b.subject_codes],
    section_codes: [...b.section_codes],
  }));
}

function canonicalBlockSnapshot(b: ScheduleBlock): string {
  return JSON.stringify({
    block_id: b.block_id,
    semester_id: b.semester_id,
    offering_ids: [...b.offering_ids].sort(),
    subject_codes: [...b.subject_codes].sort(),
    section_codes: [...b.section_codes].sort(),
    combined_enrollee_size: b.combined_enrollee_size,
    instructor_id: b.instructor_id,
    room_code: b.room_code,
    day_pattern: b.day_pattern,
    start_slot: b.start_slot,
    end_slot: b.end_slot,
    is_locked: b.is_locked,
    is_merged: b.is_merged,
    merge_reason: b.merge_reason,
    source: b.source,
  });
}

function areBlockListsEqual(a: ScheduleBlock[], b: ScheduleBlock[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort((x, y) => x.block_id.localeCompare(y.block_id));
  const sortedB = [...b].sort((x, y) => x.block_id.localeCompare(y.block_id));
  for (let i = 0; i < sortedA.length; i += 1) {
    if (canonicalBlockSnapshot(sortedA[i]) !== canonicalBlockSnapshot(sortedB[i])) {
      return false;
    }
  }
  return true;
}

function computeDraftChangeSummary(
  saved: ScheduleBlock[],
  draft: ScheduleBlock[]
): DraftChangeSummary {
  const savedMap = new Map(saved.map((b) => [b.block_id, b]));
  const draftMap = new Map(draft.map((b) => [b.block_id, b]));

  let added = 0;
  let edited = 0;
  let deleted = 0;
  let lockChanged = 0;
  let merged = 0;
  let autoResolved = 0;

  const newlyMergedOfferingIds = new Set<string>();

  for (const curr of draft) {
    if (!savedMap.has(curr.block_id)) {
      if (curr.is_merged) {
        merged += 1;
        curr.offering_ids.forEach((oid) => newlyMergedOfferingIds.add(oid));
      } else {
        added += 1;
      }
    }
  }

  for (const prev of saved) {
    if (!draftMap.has(prev.block_id)) {
      const absorbedByMerge =
        prev.offering_ids.length > 0 &&
        prev.offering_ids.every((oid) => newlyMergedOfferingIds.has(oid));
      if (!absorbedByMerge) {
        deleted += 1;
      }
    }
  }

  for (const curr of draft) {
    const prev = savedMap.get(curr.block_id);
    if (!prev) continue;
    if (canonicalBlockSnapshot(prev) === canonicalBlockSnapshot(curr)) continue;

    const lockDiff = prev.is_locked !== curr.is_locked;
    const scheduleDiff =
      prev.instructor_id !== curr.instructor_id ||
      prev.room_code !== curr.room_code ||
      prev.day_pattern !== curr.day_pattern ||
      prev.start_slot !== curr.start_slot ||
      prev.end_slot !== curr.end_slot ||
      prev.combined_enrollee_size !== curr.combined_enrollee_size;

    if (lockDiff) {
      lockChanged += 1;
    }
    if (scheduleDiff) {
      if (curr.source === 'AI_OPTIMIZED') {
        autoResolved += 1;
      } else {
        edited += 1;
      }
    } else if (!lockDiff) {
      if (curr.is_merged && !prev.is_merged) {
        merged += 1;
      } else if (curr.source === 'AI_OPTIMIZED' && prev.source !== 'AI_OPTIMIZED') {
        autoResolved += 1;
      } else {
        edited += 1;
      }
    }
  }

  let totalChanges = added + edited + deleted + lockChanged + merged + autoResolved;
  if (totalChanges === 0 && !areBlockListsEqual(saved, draft)) {
    edited = 1;
    totalChanges = 1;
  }

  return {
    added,
    edited,
    deleted,
    lockChanged,
    merged,
    autoResolved,
    totalChanges,
  };
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [usersList, setUsersList] = useState<AuthUser[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);

  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [trashedSchedules, setTrashedSchedules] = useState<TrashedSchedule[]>([]);
  const [activeSemesterId, setActiveSemesterId] = useState<string>('');
  const [selectedDay, setSelectedDay] = useState<DayPattern | 'ALL'>('MTH');

  const [instructors, setInstructors] = useState<Instructor[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [offerings, setOfferings] = useState<SectionOffering[]>([]);

  // Draft-first schedule state & Undo/Redo history (max 30 steps)
  const [savedBlocks, setSavedBlocks] = useState<ScheduleBlock[]>([]);
  const [draftBlocks, setDraftBlocks] = useState<ScheduleBlock[]>([]);
  const [past, setPast] = useState<ScheduleBlock[][]>([]);
  const [future, setFuture] = useState<ScheduleBlock[][]>([]);

  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [instructorLoads, setInstructorLoads] = useState<Record<string, InstructorLoadSummary>>({});

  const [isInitialLoading, setIsInitialLoading] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isResolving, setIsResolving] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);

  const [lastMetrics, setLastMetrics] = useState<SolverMetrics | null>(null);
  const [resolutionLog, setResolutionLog] = useState<string[]>([]);
  const [resolutionMetrics, setResolutionMetrics] = useState<SolverMetrics | null>(null);

  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [pendingNavGuard, setPendingNavGuard] = useState<PendingNavigationGuard | null>(null);
  const [editorState, setEditorState] = useState<EditorModalState | null>(null);

  const [backendMode, setBackendMode] = useState<BackendMode>(getBackendMode());
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Refs to avoid stale closures during async mutations & queued post-save actions
  const draftBlocksRef = useRef<ScheduleBlock[]>(draftBlocks);
  draftBlocksRef.current = draftBlocks;

  const savedBlocksRef = useRef<ScheduleBlock[]>(savedBlocks);
  savedBlocksRef.current = savedBlocks;

  const validationReqIdRef = useRef(0);
  const afterSaveActionRef = useRef<(() => void) | null>(null);

  const hasUnsavedChanges = useMemo(
    () => !areBlockListsEqual(savedBlocks, draftBlocks),
    [savedBlocks, draftBlocks]
  );

  const changeSummary = useMemo(
    () => computeDraftChangeSummary(savedBlocks, draftBlocks),
    [savedBlocks, draftBlocks]
  );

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

  // Warn user before closing or refreshing the browser tab while unsaved changes exist
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const validateDraftBlocks = useCallback(
    async (
      semesterId: string,
      blocksToValidate: ScheduleBlock[]
    ): Promise<ScheduleValidateResponse | null> => {
      const reqId = ++validationReqIdRef.current;
      setIsValidating(true);
      try {
        const res = await aicesApi.validateSchedule(semesterId, blocksToValidate);
        if (reqId !== validationReqIdRef.current) return null;
        setConflicts(res.conflicts);
        setInstructorLoads(res.instructor_loads);
        const flagMap = new Map(res.blocks.map((b) => [b.block_id, b.is_extra_load]));
        setDraftBlocks((curr) =>
          curr.map((b) =>
            flagMap.has(b.block_id) ? { ...b, is_extra_load: flagMap.get(b.block_id)! } : b
          )
        );
        return res;
      } catch (err) {
        if (reqId === validationReqIdRef.current) {
          showToast('error', err instanceof Error ? err.message : 'Live draft validation failed.');
        }
        return null;
      } finally {
        if (reqId === validationReqIdRef.current) {
          setIsValidating(false);
        }
      }
    },
    [showToast]
  );

  const applyDraftMutation = useCallback(
    async (nextBlocks: ScheduleBlock[]): Promise<ScheduleValidateResponse | null> => {
      const prevSnapshot = cloneBlocks(draftBlocksRef.current);
      const nextSnapshot = cloneBlocks(nextBlocks);
      setPast((prev) => [...prev.slice(-(MAX_HISTORY_STEPS - 1)), prevSnapshot]);
      setFuture([]);
      setDraftBlocks(nextSnapshot);
      draftBlocksRef.current = nextSnapshot;
      return validateDraftBlocks(activeSemesterId, nextSnapshot);
    },
    [activeSemesterId, validateDraftBlocks]
  );

  const resetHistoryWithSnapshot = useCallback((blocksSnapshot: ScheduleBlock[]) => {
    const clean = cloneBlocks(blocksSnapshot);
    setSavedBlocks(clean);
    setDraftBlocks(cloneBlocks(clean));
    savedBlocksRef.current = clean;
    draftBlocksRef.current = cloneBlocks(clean);
    setPast([]);
    setFuture([]);
  }, []);

  const clearWorkspaceState = useCallback(() => {
    setSemesters([]);
    setTrashedSchedules([]);
    setActiveSemesterId('');
    setInstructors([]);
    setRooms([]);
    setSubjects([]);
    setOfferings([]);
    setUsersList([]);
    setConflicts([]);
    setInstructorLoads({});
    setSavedBlocks([]);
    setDraftBlocks([]);
    savedBlocksRef.current = [];
    draftBlocksRef.current = [];
    setPast([]);
    setFuture([]);
    setLastMetrics(null);
    setResolutionLog([]);
    setResolutionMetrics(null);
    setEditorState(null);
    setConflictModalOpen(false);
    setSaveModalOpen(false);
    setPendingNavGuard(null);
  }, []);

  // Listen for 401 Unauthorized responses and return cleanly to LoginView
  useEffect(() => {
    return subscribeAuthExpired(() => {
      setCurrentUser(null);
      clearWorkspaceState();
      setAuthNotice('Your session has expired. Please sign in again.');
    });
  }, [clearWorkspaceState]);

  // Restore existing authenticated session on app startup
  useEffect(() => {
    let active = true;
    const bootstrapAuth = async () => {
      try {
        await probeBackendHealth();
        const storedToken = getStoredAuthToken();
        if (!storedToken) {
          return;
        }
        const user = await aicesApi.getCurrentUser();
        if (!active) return;
        setCurrentUser(user);
        setActiveView(getDefaultViewForRole(user.role));
      } catch {
        clearStoredAuthToken();
        if (active) setCurrentUser(null);
      } finally {
        if (active) setIsCheckingAuth(false);
      }
    };
    void bootstrapAuth();
    return () => {
      active = false;
    };
  }, []);

  const refreshSemesterScopedData = useCallback(
    async (semesterId: string, roleOverride?: UserRole) => {
      const effectiveRole = roleOverride ?? currentUser?.role;
      if (effectiveRole === 'INSTRUCTOR') {
        const schedRes = await aicesApi.getSchedule(semesterId);
        resetHistoryWithSnapshot(schedRes.blocks);
        setConflicts([]);
        setInstructorLoads(schedRes.instructor_loads);
        return;
      }

      const [insList, offList, schedRes] = await Promise.all([
        aicesApi.listInstructors(semesterId),
        aicesApi.listOfferings(semesterId),
        aicesApi.getSchedule(semesterId),
      ]);
      setInstructors(insList);
      setOfferings(offList);
      resetHistoryWithSnapshot(schedRes.blocks);
      setConflicts(schedRes.conflicts);
      setInstructorLoads(schedRes.instructor_loads);
    },
    [currentUser?.role, resetHistoryWithSnapshot]
  );

  const refreshMetadataAndRevalidate = useCallback(
    async (semesterId: string) => {
      const [insList, offList] = await Promise.all([
        aicesApi.listInstructors(semesterId),
        aicesApi.listOfferings(semesterId),
      ]);
      setInstructors(insList);
      setOfferings(offList);
      await validateDraftBlocks(semesterId, draftBlocksRef.current);
    },
    [validateDraftBlocks]
  );

  const loadAllData = useCallback(
    async (user: AuthUser, preferredSemesterId?: string) => {
      setIsInitialLoading(true);
      try {
        await probeBackendHealth();

        if (user.role === 'INSTRUCTOR') {
          const [rawSemList, roomList, subjList, insList] = await Promise.all([
            aicesApi.listSemesters(),
            aicesApi.listRooms(),
            aicesApi.listSubjects(),
            aicesApi.listInstructors(),
          ]);
          const finalizedSems = rawSemList.filter((s) => s.status === 'Finalized');
          setSemesters(finalizedSems);
          setRooms(roomList);
          setSubjects(subjList);
          setInstructors(insList);
          setTrashedSchedules([]);
          setOfferings([]);

          const chosenSemester =
            preferredSemesterId &&
            finalizedSems.some((s) => s.semester_id === preferredSemesterId)
              ? preferredSemesterId
              : finalizedSems[0]?.semester_id || '';

          setActiveSemesterId(chosenSemester);
          if (chosenSemester) {
            await refreshSemesterScopedData(chosenSemester, 'INSTRUCTOR');
          } else {
            setConflicts([]);
            setInstructorLoads({});
            resetHistoryWithSnapshot([]);
          }
          return;
        }

        const [semList, roomList, subjList, trashList, maybeUsers] = await Promise.all([
          aicesApi.listSemesters(),
          aicesApi.listRooms(),
          aicesApi.listSubjects(),
          aicesApi.getTrashedSchedules(),
          user.role === 'ADMIN' ? aicesApi.listUsers() : Promise.resolve<AuthUser[]>([]),
        ]);
        setSemesters(semList);
        setRooms(roomList);
        setSubjects(subjList);
        setTrashedSchedules(trashList);
        if (user.role === 'ADMIN') {
          setUsersList(maybeUsers);
        }

        const chosenSemester =
          preferredSemesterId && semList.some((s) => s.semester_id === preferredSemesterId)
            ? preferredSemesterId
            : semList.find((s) => s.semester_id === 'AY2026-2027-2ND')?.semester_id ||
              semList[0]?.semester_id ||
              '';

        setActiveSemesterId(chosenSemester);
        if (chosenSemester) {
          await refreshSemesterScopedData(chosenSemester, user.role);
        } else {
          setOfferings([]);
          setConflicts([]);
          setInstructorLoads({});
          resetHistoryWithSnapshot([]);
        }
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Failed to load AI-CES data.');
      } finally {
        setIsInitialLoading(false);
      }
    },
    [refreshSemesterScopedData, resetHistoryWithSnapshot, showToast]
  );

  useEffect(() => {
    if (!currentUser) return;
    void loadAllData(currentUser);
  }, [currentUser, loadAllData]);

  // ---- Authentication Actions ----
  const handleLogin = useCallback(async (username: string, password: string) => {
    const res = await aicesApi.login(username, password);
    setAuthNotice(null);
    setActiveView(getDefaultViewForRole(res.user.role));
    setCurrentUser(res.user);
  }, []);

  const performLogout = useCallback(async () => {
    await aicesApi.logout();
    setCurrentUser(null);
    clearWorkspaceState();
    setAuthNotice(null);
  }, [clearWorkspaceState]);

  // ---- Navigation Guard Helper ----
  const guardUnsavedNavigation = useCallback(
    (actionLabel: string, onProceed: () => void) => {
      if (!hasUnsavedChanges || currentUser?.role === 'INSTRUCTOR') {
        onProceed();
        return;
      }
      setPendingNavGuard({ actionLabel, onProceed });
    },
    [currentUser?.role, hasUnsavedChanges]
  );

  const handleRequestLogout = useCallback(() => {
    guardUnsavedNavigation('signing out', () => {
      void performLogout();
    });
  }, [guardUnsavedNavigation, performLogout]);

  const performSemesterSwitch = useCallback(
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

  const handleSelectSemester = useCallback(
    (semesterId: string) => {
      if (semesterId === activeSemesterId) return;
      guardUnsavedNavigation(`switching to ${semesterId}`, () => {
        void performSemesterSwitch(semesterId);
      });
    },
    [activeSemesterId, guardUnsavedNavigation, performSemesterSwitch]
  );

  const handleSwitchView = useCallback(
    (nextView: ActiveView, extraAction?: () => void) => {
      if (!currentUser || !getAllowedViews(currentUser.role).includes(nextView)) {
        return;
      }
      if (nextView === activeView) {
        extraAction?.();
        setMobileNavOpen(false);
        return;
      }
      guardUnsavedNavigation(`navigating to ${VIEW_META[nextView].label}`, () => {
        extraAction?.();
        setActiveView(nextView);
        setMobileNavOpen(false);
      });
    },
    [activeView, currentUser, guardUnsavedNavigation]
  );

  const handleReconnectBackend = useCallback(async () => {
    if (!currentUser) return;
    setIsReconnecting(true);
    try {
      const ok = await probeBackendHealth();
      if (ok) {
        await loadAllData(currentUser, activeSemesterId);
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
  }, [activeSemesterId, currentUser, loadAllData, showToast]);

  const hardConflictCount = useMemo(
    () => conflicts.filter((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH').length,
    [conflicts]
  );

  // ---- Undo / Redo / Discard / Confirm Save ----
  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previousSnapshot = prevPast[prevPast.length - 1];
      const currentSnapshot = cloneBlocks(draftBlocksRef.current);
      setFuture((prevFuture) => [currentSnapshot, ...prevFuture].slice(0, MAX_HISTORY_STEPS));
      const restored = cloneBlocks(previousSnapshot);
      setDraftBlocks(restored);
      draftBlocksRef.current = restored;
      void validateDraftBlocks(activeSemesterId, restored);
      return prevPast.slice(0, -1);
    });
  }, [activeSemesterId, validateDraftBlocks]);

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const [nextSnapshot, ...rest] = prevFuture;
      const currentSnapshot = cloneBlocks(draftBlocksRef.current);
      setPast((prevPast) => [...prevPast.slice(-(MAX_HISTORY_STEPS - 1)), currentSnapshot]);
      const restored = cloneBlocks(nextSnapshot);
      setDraftBlocks(restored);
      draftBlocksRef.current = restored;
      void validateDraftBlocks(activeSemesterId, restored);
      return rest;
    });
  }, [activeSemesterId, validateDraftBlocks]);

  const handleDiscardChanges = useCallback(
    (silent = false) => {
      const restored = cloneBlocks(savedBlocksRef.current);
      setDraftBlocks(restored);
      draftBlocksRef.current = restored;
      setPast([]);
      setFuture([]);
      setResolutionLog([]);
      setResolutionMetrics(null);
      void validateDraftBlocks(activeSemesterId, restored);
      if (!silent) {
        showToast('info', 'Unsaved draft changes discarded.');
      }
    },
    [activeSemesterId, showToast, validateDraftBlocks]
  );

  const handleConfirmSave = useCallback(async () => {
    setIsSaving(true);
    try {
      const res = await aicesApi.saveSchedule(activeSemesterId, draftBlocksRef.current);
      resetHistoryWithSnapshot(res.blocks);
      setConflicts(res.conflicts);
      setInstructorLoads(res.instructor_loads);
      setSaveModalOpen(false);

      const [semList, insList] = await Promise.all([
        aicesApi.listSemesters(),
        aicesApi.listInstructors(activeSemesterId),
      ]);
      setSemesters(semList);
      setInstructors(insList);

      showToast(
        'success',
        `Schedule saved (${res.saved_count} block${res.saved_count === 1 ? '' : 's'} persisted).`
      );

      if (afterSaveActionRef.current) {
        const queued = afterSaveActionRef.current;
        afterSaveActionRef.current = null;
        queued();
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to save schedule.');
    } finally {
      setIsSaving(false);
    }
  }, [activeSemesterId, resetHistoryWithSnapshot, showToast]);

  // Keyboard shortcuts for Undo (Ctrl+Z) & Redo (Ctrl+Y / Ctrl+Shift+Z)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (activeView !== 'schedule') return;
      if (editorState || conflictModalOpen || saveModalOpen || pendingNavGuard) return;

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();

      if (key === 'z' && !event.shiftKey) {
        if (past.length > 0 && !isSaving) {
          event.preventDefault();
          handleUndo();
        }
      } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
        if (future.length > 0 && !isSaving) {
          event.preventDefault();
          handleRedo();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeView,
    conflictModalOpen,
    editorState,
    future.length,
    handleRedo,
    handleUndo,
    isSaving,
    past.length,
    pendingNavGuard,
    saveModalOpen,
  ]);

  // ---- Optimizer & In-Memory Auto-Resolve ----
  const executeOptimizer = useCallback(
    async (opts: { enable_auto_merge: boolean; low_enrollment_threshold: number }) => {
      setIsGenerating(true);
      try {
        const res = await aicesApi.generateSchedule(activeSemesterId, {
          enable_auto_merge: opts.enable_auto_merge,
          low_enrollment_threshold: opts.low_enrollment_threshold,
          max_time_seconds: 20,
        });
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

  const handleRunOptimizer = useCallback(
    async (opts: { enable_auto_merge: boolean; low_enrollment_threshold: number }) => {
      if (hasUnsavedChanges) {
        setPendingNavGuard({
          actionLabel: 'running the AI Schedule Optimizer',
          onProceed: () => {
            void executeOptimizer(opts);
          },
        });
        return;
      }
      await executeOptimizer(opts);
    },
    [executeOptimizer, hasUnsavedChanges]
  );

  const handleAutoResolve = useCallback(async () => {
    setIsResolving(true);
    try {
      const res = await aicesApi.autoResolveConflicts(activeSemesterId, draftBlocksRef.current);
      const prevSnapshot = cloneBlocks(draftBlocksRef.current);
      const resolvedSnapshot = cloneBlocks(res.blocks);

      setPast((prev) => [...prev.slice(-(MAX_HISTORY_STEPS - 1)), prevSnapshot]);
      setFuture([]);
      setDraftBlocks(resolvedSnapshot);
      draftBlocksRef.current = resolvedSnapshot;

      setConflicts(res.conflicts);
      setResolutionLog(res.resolution_log);
      setResolutionMetrics(res.metrics);
      setLastMetrics(res.metrics);

      // Recompute instructor loads strictly in memory (zero DB writes)
      await validateDraftBlocks(activeSemesterId, resolvedSnapshot);

      const remaining = res.conflicts.filter(
        (c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'
      ).length;
      if (remaining === 0) {
        showToast(
          'success',
          'AI Auto-Resolve resolved all conflicts in your draft — click Save Schedule to persist.'
        );
      } else {
        showToast('info', `${remaining} conflict(s) remain in draft — inspect locked assignments.`);
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Auto-resolve failed.');
    } finally {
      setIsResolving(false);
    }
  }, [activeSemesterId, showToast, validateDraftBlocks]);

  const handleSimulateConflict = useCallback(async () => {
    const workingBlocks = draftBlocksRef.current;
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
      showToast(
        'info',
        'Need at least two unlocked schedule blocks to simulate a conflict. Run the AI Optimizer first.'
      );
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

    const nextBlocks = workingBlocks.map((b) =>
      b.block_id === mover.block_id
        ? {
            ...b,
            day_pattern: anchor.day_pattern,
            room_code: anchor.room_code,
            instructor_id: anchor.instructor_id,
            start_slot: newStart,
            end_slot: newEnd,
            start_time: slotToTimeStr(newStart),
            end_time: slotToTimeStr(newEnd),
            source: 'MANUAL_OVERRIDE' as const,
          }
        : b
    );

    const res = await applyDraftMutation(nextBlocks);
    setResolutionMetrics(null);
    if (res?.has_conflicts) {
      setSelectedDay(anchor.day_pattern);
      setConflictModalOpen(true);
    }
  }, [applyDraftMutation, selectedDay, showToast]);

  // ---- Draft-Only Block Mutations (Zero Immediate DB Writes) ----
  const handleCreateBlock = useCallback(
    async (payload: {
      offering_ids: string[];
      subject_codes: string[];
      section_codes: string[];
      combined_enrollee_size: number | null;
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
      const randId = Math.random().toString(16).slice(2, 8).toUpperCase();
      const newBlock: ScheduleBlock = {
        block_id: `BLK-${activeSemesterId}-MAN-${randId}`,
        semester_id: activeSemesterId,
        offering_ids: [...payload.offering_ids],
        subject_codes: [...payload.subject_codes],
        section_codes: [...payload.section_codes],
        combined_enrollee_size: payload.combined_enrollee_size,
        instructor_id: payload.instructor_id,
        room_code: payload.room_code,
        day_pattern: payload.day_pattern,
        start_slot: payload.start_slot,
        end_slot: payload.end_slot,
        start_time: slotToTimeStr(payload.start_slot),
        end_time: slotToTimeStr(payload.end_slot),
        is_locked: payload.is_locked,
        is_merged: payload.is_merged,
        merge_reason: payload.merge_reason,
        source: payload.is_locked ? 'LOCKED' : payload.source,
        is_extra_load: false,
      };

      const res = await applyDraftMutation([...draftBlocksRef.current, newBlock]);
      setResolutionMetrics(null);
      if (res?.has_conflicts) {
        setConflictModalOpen(true);
        showToast(
          'info',
          'Added to draft with conflict alert — review, Auto-Resolve, or Undo before saving.'
        );
      } else {
        showToast(
          'success',
          `Added ${payload.subject_codes.join(' + ')} (${payload.room_code}) to draft — click Save Schedule to persist.`
        );
      }
    },
    [activeSemesterId, applyDraftMutation, showToast]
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
        combined_enrollee_size: number | null;
        is_locked: boolean;
      }>
    ) => {
      const current = draftBlocksRef.current;
      const existing = current.find((b) => b.block_id === blockId);
      if (!existing) {
        throw new Error('Schedule block not found in draft.');
      }

      const modifyingFields =
        patch.instructor_id !== undefined ||
        patch.room_code !== undefined ||
        patch.day_pattern !== undefined ||
        patch.start_slot !== undefined ||
        patch.end_slot !== undefined ||
        patch.combined_enrollee_size !== undefined;

      if (existing.is_locked && patch.is_locked !== false && modifyingFields) {
        throw new Error('Block is Hard-Locked. Unlock it before editing.');
      }

      const nextStart = patch.start_slot ?? existing.start_slot;
      const nextEnd = patch.end_slot ?? existing.end_slot;
      if (nextEnd <= nextStart) {
        throw new Error('End time must be strictly after start time.');
      }

      const nextLocked = patch.is_locked ?? existing.is_locked;
      let nextSource = existing.source;
      if (patch.is_locked === true) {
        nextSource = 'LOCKED';
      } else if (patch.is_locked === false && existing.source === 'LOCKED') {
        nextSource = 'MANUAL_OVERRIDE';
      } else if (modifyingFields) {
        nextSource = 'MANUAL_OVERRIDE';
      }

      const nextBlocks = current.map((b) =>
        b.block_id === blockId
          ? {
              ...b,
              instructor_id: patch.instructor_id ?? b.instructor_id,
              room_code: patch.room_code ?? b.room_code,
              day_pattern: patch.day_pattern ?? b.day_pattern,
              start_slot: nextStart,
              end_slot: nextEnd,
              start_time: slotToTimeStr(nextStart),
              end_time: slotToTimeStr(nextEnd),
              combined_enrollee_size:
                patch.combined_enrollee_size !== undefined
                  ? patch.combined_enrollee_size
                  : b.combined_enrollee_size,
              is_locked: nextLocked,
              source: nextSource,
            }
          : b
      );

      const res = await applyDraftMutation(nextBlocks);
      setResolutionMetrics(null);
      if (res?.has_conflicts) {
        setConflictModalOpen(true);
        showToast('info', 'Draft edit introduced a conflict — AI Auto-Resolve or Undo is ready.');
      } else {
        showToast('success', 'Schedule block updated in draft (unsaved).');
      }
    },
    [applyDraftMutation, showToast]
  );

  const handleUnlockBlock = useCallback(
    async (blockId: string) => {
      const nextBlocks = draftBlocksRef.current.map((b) =>
        b.block_id === blockId
          ? {
              ...b,
              is_locked: false,
              source: b.source === 'LOCKED' ? ('MANUAL_OVERRIDE' as const) : b.source,
            }
          : b
      );
      await applyDraftMutation(nextBlocks);
      showToast('info', 'Block unlocked in draft — click Save Schedule to persist.');
    },
    [applyDraftMutation, showToast]
  );

  const handleDeleteBlock = useCallback(
    async (blockId: string) => {
      const current = draftBlocksRef.current;
      const existing = current.find((b) => b.block_id === blockId);
      if (!existing) return;
      if (existing.is_locked) {
        throw new Error('Cannot delete a Hard-Locked block. Unlock it first.');
      }
      const nextBlocks = current.filter((b) => b.block_id !== blockId);
      await applyDraftMutation(nextBlocks);
      showToast('info', 'Schedule block removed from draft (Ctrl+Z to Undo).');
    },
    [applyDraftMutation, showToast]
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
      const current = draftBlocksRef.current;
      const targets = current.filter((b) => payload.block_ids.includes(b.block_id));
      if (targets.length < 2) {
        throw new Error('Select at least two schedule blocks to merge.');
      }
      if (targets.some((t) => t.is_locked)) {
        throw new Error('Cannot merge Hard-Locked blocks. Unlock them first.');
      }

      const knownSizes = targets
        .map((t) => t.combined_enrollee_size)
        .filter((sz): sz is number => sz != null);
      const combinedSize: number | null =
        knownSizes.length > 0 ? knownSizes.reduce((acc, sz) => acc + sz, 0) : null;
      const targetRoom = rooms.find((r) => r.room_code === payload.room_code);
      if (targetRoom && combinedSize != null && combinedSize > targetRoom.student_capacity) {
        throw new Error(
          `Combined enrollees (${combinedSize}) exceed room ${targetRoom.room_code} capacity (${targetRoom.student_capacity}).`
        );
      }

      const offeringIds = Array.from(new Set(targets.flatMap((t) => t.offering_ids)));
      const subjectCodes = Array.from(new Set(targets.flatMap((t) => t.subject_codes)));
      const sectionCodes = Array.from(new Set(targets.flatMap((t) => t.section_codes)));

      const randId = Math.random().toString(16).slice(2, 8).toUpperCase();
      const mergedBlock: ScheduleBlock = {
        block_id: `BLK-${activeSemesterId}-MRG-${randId}`,
        semester_id: activeSemesterId,
        offering_ids: offeringIds,
        subject_codes: subjectCodes,
        section_codes: sectionCodes,
        combined_enrollee_size: combinedSize,
        instructor_id: payload.instructor_id,
        room_code: payload.room_code,
        day_pattern: payload.day_pattern,
        start_slot: payload.start_slot,
        end_slot: payload.end_slot,
        start_time: slotToTimeStr(payload.start_slot),
        end_time: slotToTimeStr(payload.end_slot),
        is_locked: payload.is_locked,
        is_merged: true,
        merge_reason: payload.merge_reason,
        source: payload.is_locked ? 'LOCKED' : 'MANUAL_OVERRIDE',
        is_extra_load: false,
      };

      const remaining = current.filter((b) => !payload.block_ids.includes(b.block_id));
      const res = await applyDraftMutation([...remaining, mergedBlock]);
      setResolutionMetrics(null);
      if (res?.has_conflicts) {
        setConflictModalOpen(true);
        showToast('info', 'Merged in draft with conflict warning — inspect or auto-resolve.');
      } else {
        showToast(
          'success',
          `Merged into ${payload.room_code} in draft — click Save Schedule to persist.`
        );
      }
    },
    [activeSemesterId, applyDraftMutation, rooms, showToast]
  );

  // ---- CSV Import & Export ----
  const handleImportCsv = useCallback(
    async (file: File): Promise<CsvImportResponse> => {
      const res = await aicesApi.importOfferingsCsv(activeSemesterId, file);
      const [subjList] = await Promise.all([
        aicesApi.listSubjects(),
        refreshMetadataAndRevalidate(activeSemesterId),
      ]);
      setSubjects(subjList);
      showToast(
        'success',
        `Imported ${res.inserted} offerings (${res.updated} updated${
          res.subjects_upserted ? `, ${res.subjects_upserted} subjects synced` : ''
        }).`
      );
      return res;
    },
    [activeSemesterId, refreshMetadataAndRevalidate, showToast]
  );

  const [headerExportOpen, setHeaderExportOpen] = useState(false);
  const headerExportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!headerExportOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (headerExportRef.current && !headerExportRef.current.contains(e.target as Node)) {
        setHeaderExportOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHeaderExportOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [headerExportOpen]);

  const handleExportCsv = useCallback(
    async (
      semesterId: string,
      view: ExportView = 'class_list',
      dayPattern = 'ALL',
      instructorId?: string
    ) => {
      try {
        if (view === 'matrix') {
          await aicesApi.exportScheduleMatrix(semesterId, dayPattern, instructorId);
          showToast('success', `Exported ${semesterId} Schedule Matrix as .XLSX.`);
        } else {
          await aicesApi.exportScheduleCsv(semesterId, 'class_list', 'ALL', instructorId);
          showToast('success', `Exported ${semesterId} Class List as .CSV.`);
        }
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
      await refreshMetadataAndRevalidate(activeSemesterId);
      showToast('success', `Added instructor ${payload.name}.`);
    },
    [activeSemesterId, refreshMetadataAndRevalidate, showToast]
  );

  const handleUpdateInstructor = useCallback(
    async (instructorId: string, patch: Partial<Instructor>) => {
      await aicesApi.updateInstructor(instructorId, patch);
      await refreshMetadataAndRevalidate(activeSemesterId);
      showToast('success', `Updated instructor ${patch.name || instructorId}.`);
    },
    [activeSemesterId, refreshMetadataAndRevalidate, showToast]
  );

  const handleDeleteInstructor = useCallback(
    async (instructorId: string) => {
      await aicesApi.deleteInstructor(instructorId);
      await refreshMetadataAndRevalidate(activeSemesterId);
      showToast('info', `Removed instructor ${instructorId}.`);
    },
    [activeSemesterId, refreshMetadataAndRevalidate, showToast]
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
      await validateDraftBlocks(activeSemesterId, draftBlocksRef.current);
      showToast('success', `Updated room ${roomCode}.`);
    },
    [activeSemesterId, showToast, validateDraftBlocks]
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
      await validateDraftBlocks(activeSemesterId, draftBlocksRef.current);
      showToast('success', `Updated subject ${subjectCode}.`);
    },
    [activeSemesterId, showToast, validateDraftBlocks]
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
      await refreshMetadataAndRevalidate(activeSemesterId);
      showToast(
        'success',
        `Added offering ${payload.subject_code} (${payload.program} ${payload.year_level}-${payload.section}).`
      );
    },
    [activeSemesterId, refreshMetadataAndRevalidate, showToast]
  );

  const handleDeleteOffering = useCallback(
    async (offeringId: string) => {
      await aicesApi.deleteOffering(offeringId);
      await refreshMetadataAndRevalidate(activeSemesterId);
      showToast('info', 'Removed section offering.');
    },
    [activeSemesterId, refreshMetadataAndRevalidate, showToast]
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

  const handleDeleteSemesterToTrash = useCallback(
    async (semesterId: string) => {
      const res = await aicesApi.deleteSemesterToTrash(semesterId);
      const [semList, trashList] = await Promise.all([
        aicesApi.listSemesters(),
        aicesApi.getTrashedSchedules(),
      ]);
      setSemesters(semList);
      setTrashedSchedules(trashList);

      if (semesterId === activeSemesterId) {
        setLastMetrics(null);
        setResolutionLog([]);
        setResolutionMetrics(null);
        const nextSem = semList[0];
        if (nextSem) {
          setActiveSemesterId(nextSem.semester_id);
          await refreshSemesterScopedData(nextSem.semester_id);
        } else {
          setActiveSemesterId('');
          setOfferings([]);
          setConflicts([]);
          setInstructorLoads({});
          resetHistoryWithSnapshot([]);
        }
      }

      showToast('info', res.message);
    },
    [activeSemesterId, refreshSemesterScopedData, resetHistoryWithSnapshot, showToast]
  );

  const handleRestoreTrashedSchedule = useCallback(
    async (trashId: string) => {
      const res = await aicesApi.restoreTrashedSchedule(
        trashId,
        activeSemesterId || undefined
      );
      const [semList, trashList] = await Promise.all([
        aicesApi.listSemesters(),
        aicesApi.getTrashedSchedules(),
      ]);
      setSemesters(semList);
      setTrashedSchedules(trashList);
      setActiveSemesterId(res.semester.semester_id);
      setLastMetrics(null);
      setResolutionLog([]);
      setResolutionMetrics(null);
      // Reload active schedule and cleanly discard any prior dirty draft state
      await refreshSemesterScopedData(res.semester.semester_id);
      showToast('success', res.message);
    },
    [activeSemesterId, refreshSemesterScopedData, showToast]
  );

  const handlePermanentlyDeleteTrash = useCallback(
    async (trashId: string) => {
      await aicesApi.permanentlyDeleteTrash(trashId);
      const trashList = await aicesApi.getTrashedSchedules();
      setTrashedSchedules(trashList);
      showToast('info', 'Trashed schedule permanently deleted.');
    },
    [showToast]
  );

  // ---- Admin User Management CRUD ----
  const refreshUsersList = useCallback(async () => {
    setIsLoadingUsers(true);
    try {
      const list = await aicesApi.listUsers();
      setUsersList(list);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to load user accounts.');
    } finally {
      setIsLoadingUsers(false);
    }
  }, [showToast]);

  const handleCreateUser = useCallback(
    async (payload: UserCreatePayload) => {
      const created = await aicesApi.createUser(payload);
      await refreshUsersList();
      showToast('success', `Created user account '${created.username}'.`);
    },
    [refreshUsersList, showToast]
  );

  const handleUpdateUser = useCallback(
    async (userId: string, payload: UserUpdatePayload) => {
      const updated = await aicesApi.updateUser(userId, payload);
      await refreshUsersList();
      if (currentUser && updated.user_id === currentUser.user_id) {
        setCurrentUser(updated);
      }
      showToast('success', `Updated user account '${updated.username}'.`);
    },
    [currentUser, refreshUsersList, showToast]
  );

  const handleDeleteUser = useCallback(
    async (userId: string) => {
      await aicesApi.deleteUser(userId);
      await refreshUsersList();
      showToast('info', 'User account deleted.');
    },
    [refreshUsersList, showToast]
  );

  // Refresh trash counts when entering Schedule Library; refresh users when entering User Management
  useEffect(() => {
    if (!currentUser) return;
    if (activeView === 'library' && currentUser.role !== 'INSTRUCTOR') {
      void Promise.all([aicesApi.listSemesters(), aicesApi.getTrashedSchedules()])
        .then(([semList, trashList]) => {
          setSemesters(semList);
          setTrashedSchedules(trashList);
        })
        .catch(() => {
          // ignore transient refresh failure
        });
    } else if (activeView === 'users' && currentUser.role === 'ADMIN') {
      void refreshUsersList();
    }
  }, [activeView, currentUser, refreshUsersList]);

  const navItems = useMemo(() => {
    if (!currentUser) return [];
    const items: {
      id: ActiveView;
      label: string;
      icon: React.ReactNode;
      counter?: number;
      hasDraftBadge?: boolean;
    }[] = [];

    if (currentUser.role === 'INSTRUCTOR') {
      items.push({
        id: 'instructor_schedule',
        label: 'Final Schedules',
        icon: <CalendarRange className="w-4 h-4 shrink-0" />,
      });
      return items;
    }

    items.push(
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
        hasDraftBadge: hasUnsavedChanges,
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
      }
    );

    if (currentUser.role === 'ADMIN') {
      items.push({
        id: 'users',
        label: 'User Management',
        icon: <Users className="w-4 h-4 shrink-0" />,
      });
    }

    return items;
  }, [currentUser, hardConflictCount, hasUnsavedChanges]);

  const scheduledOfferingCount = useMemo(() => {
    const ids = new Set<string>();
    draftBlocks.forEach((b) => b.offering_ids.forEach((id) => ids.add(id)));
    return ids.size;
  }, [draftBlocks]);

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-slate-600 bg-white border border-slate-200 rounded-lg px-5 py-3.5">
          <RefreshCw className="w-4 h-4 animate-spin text-teal-700" />
          <span>Verifying AI-CES session...</span>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginView onLogin={handleLogin} sessionMessage={authNotice} />;
  }

  const isInstructor = currentUser.role === 'INSTRUCTOR';
  const isAdmin = currentUser.role === 'ADMIN';
  const canEditSchedules = currentUser.role === 'ADMIN' || currentUser.role === 'MAIN_SCHEDULER';
  const safeActiveView: ActiveView = getAllowedViews(currentUser.role).includes(activeView)
    ? activeView
    : getDefaultViewForRole(currentUser.role);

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
            onClick={() => handleSwitchView(getDefaultViewForRole(currentUser.role))}
            className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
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
            const active = safeActiveView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSwitchView(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-teal-50 text-teal-800 font-semibold border border-teal-200'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className={active ? 'text-teal-700' : 'text-slate-400'}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  {item.hasDraftBadge && (
                    <span className="text-[10px] font-semibold text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded">
                      Draft
                    </span>
                  )}
                  {item.counter !== undefined && (
                    <span className="text-[11px] font-bold font-mono tabular-nums text-rose-700 bg-rose-100 border border-rose-200 px-1.5 py-0.5 rounded">
                      {item.counter}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Compact Semester Snapshot Footer (Schedulers & Admin) */}
        {canEditSchedules && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 space-y-1.5 text-xs shrink-0">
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
        )}

        {/* Signed-In Account & Logout Footer */}
        <div className="px-4 py-3 border-t border-slate-200 bg-white shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">
                {currentUser.full_name}
              </div>
              <div className="mt-1 flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border bg-slate-50 text-slate-700 border-slate-200">
                  {isAdmin && <Shield className="w-2.5 h-2.5 text-teal-700" />}
                  {ROLE_DISPLAY[currentUser.role]}
                </span>
                <span className="text-[11px] font-mono text-slate-400 truncate">
                  @{currentUser.username}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleRequestLogout}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-md shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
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
                {VIEW_META[safeActiveView].breadcrumb}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {canEditSchedules && safeActiveView !== 'users' && (
              <select
                aria-label="Active semester"
                value={activeSemesterId}
                onChange={(e) => handleSelectSemester(e.target.value)}
                className="h-9 px-2.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 max-w-[190px]"
              >
                {semesters.map((sem) => (
                  <option key={sem.semester_id} value={sem.semester_id}>
                    AY {sem.academic_year} · {sem.semester}
                  </option>
                ))}
              </select>
            )}

            {canEditSchedules && hasUnsavedChanges && safeActiveView !== 'schedule' && (
              <button
                type="button"
                onClick={() => setSaveModalOpen(true)}
                className="h-9 px-3 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                <span>Save Draft ({changeSummary.totalChanges})</span>
              </button>
            )}

            {canEditSchedules && hardConflictCount > 0 && safeActiveView !== 'users' && (
              <button
                type="button"
                onClick={() => setConflictModalOpen(true)}
                className="h-9 px-3 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-300 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                {hardConflictCount} Conflict{hardConflictCount === 1 ? '' : 's'}
              </button>
            )}

            {canEditSchedules && safeActiveView === 'library' ? (
              <div className="relative" ref={headerExportRef}>
                <button
                  type="button"
                  disabled={!activeSemesterId}
                  onClick={() => setHeaderExportOpen((prev) => !prev)}
                  aria-haspopup="menu"
                  aria-expanded={headerExportOpen}
                  className="h-9 px-3.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>Export</span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-85" />
                </button>
                {headerExportOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-lg shadow-lg py-1.5 z-40"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHeaderExportOpen(false);
                        void handleExportCsv(activeSemesterId, 'class_list', 'ALL');
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-teal-700 mt-0.5 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900">
                          Export Class List (.CSV)
                        </div>
                        <div className="text-[11px] text-slate-500 leading-snug">
                          Columban College class list
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHeaderExportOpen(false);
                        void handleExportCsv(activeSemesterId, 'matrix', 'ALL');
                      }}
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
            ) : canEditSchedules && safeActiveView !== 'users' ? (
              <button
                type="button"
                disabled={isGenerating}
                onClick={() =>
                  void handleRunOptimizer({
                    enable_auto_merge: true,
                    low_enrollment_threshold: 15,
                  })
                }
                className="h-9 px-3.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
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
            ) : null}

            {/* Top Header User Badge & Logout */}
            <div className="hidden md:flex items-center gap-2 pl-2 ml-1 border-l border-slate-200">
              <div className="text-right leading-tight">
                <div className="text-xs font-semibold text-slate-800 max-w-[150px] truncate">
                  {currentUser.full_name}
                </div>
                <div className="text-[10px] font-medium text-slate-500">
                  {ROLE_DISPLAY[currentUser.role]}
                </div>
              </div>
              <button
                type="button"
                onClick={handleRequestLogout}
                className="h-8 px-2.5 text-xs font-medium text-slate-600 hover:text-rose-700 hover:bg-rose-50 border border-slate-200 rounded-md inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>Logout</span>
              </button>
            </div>
          </div>
        </header>

        {/* Subtle FastAPI Preview Fallback Notice */}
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
              className="px-2.5 py-1 text-xs font-medium text-teal-800 bg-white hover:bg-teal-50 border border-slate-300 rounded inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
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
              {isInstructor && safeActiveView === 'instructor_schedule' && (
                <InstructorScheduleView
                  currentUser={currentUser}
                  finalizedSemesters={semesters}
                  activeSemesterId={activeSemesterId}
                  onSelectSemester={handleSelectSemester}
                  blocks={draftBlocks}
                  instructors={instructors}
                  rooms={rooms}
                  subjects={subjects}
                  isLoading={isInitialLoading}
                  onExport={handleExportCsv}
                />
              )}

              {canEditSchedules && safeActiveView === 'dashboard' && (
                <DashboardView
                  semesters={semesters}
                  activeSemesterId={activeSemesterId}
                  onSelectSemester={handleSelectSemester}
                  blocks={draftBlocks}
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

              {canEditSchedules && safeActiveView === 'schedule' && (
                <ScheduleWorkspace
                  blocks={draftBlocks}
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
                  canUndo={past.length > 0}
                  canRedo={future.length > 0}
                  undoCount={past.length}
                  redoCount={future.length}
                  hasUnsavedChanges={hasUnsavedChanges}
                  pendingChangeCount={changeSummary.totalChanges}
                  isValidating={isValidating}
                  isSaving={isSaving}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  onDiscard={() => handleDiscardChanges(false)}
                  onRequestSave={() => {
                    afterSaveActionRef.current = null;
                    setSaveModalOpen(true);
                  }}
                  onExportCsv={(view, dayPattern) =>
                    handleExportCsv(activeSemesterId, view, dayPattern)
                  }
                />
              )}

              {canEditSchedules && safeActiveView === 'master' && (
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

              {canEditSchedules && safeActiveView === 'library' && (
                <ScheduleLibraryView
                  semesters={semesters}
                  trashedSchedules={trashedSchedules}
                  activeSemesterId={activeSemesterId}
                  activeBlockCount={draftBlocks.length}
                  activeConflictCount={hardConflictCount}
                  hasUnsavedChanges={hasUnsavedChanges}
                  onSelectAndOpen={(semId) => {
                    const action = () => {
                      if (semId !== activeSemesterId) {
                        void performSemesterSwitch(semId);
                      }
                      setActiveView('schedule');
                    };
                    if (semId !== activeSemesterId) {
                      guardUnsavedNavigation(`opening ${semId}`, action);
                    } else {
                      action();
                    }
                  }}
                  onExportCsv={handleExportCsv}
                  onUpdateStatus={handleUpdateSemesterStatus}
                  onCreateSemester={handleCreateSemester}
                  onDeleteSemesterToTrash={handleDeleteSemesterToTrash}
                  onRestoreTrashedSchedule={handleRestoreTrashedSchedule}
                  onPermanentlyDeleteTrash={handlePermanentlyDeleteTrash}
                />
              )}

              {isAdmin && safeActiveView === 'users' && (
                <UserManagementView
                  currentUser={currentUser}
                  users={usersList}
                  instructors={instructors}
                  isLoading={isLoadingUsers}
                  onCreateUser={handleCreateUser}
                  onUpdateUser={handleUpdateUser}
                  onDeleteUser={handleDeleteUser}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Create / Edit / Merge Schedule Block Modal (Admin & Main Scheduler Only) */}
      {canEditSchedules && editorState && (
        <BlockEditorModal
          mode={editorState.mode}
          semesterId={activeSemesterId}
          initialBlock={editorState.block}
          prefill={editorState.prefill}
          allBlocks={draftBlocks}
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

      {/* Conflict Alert & AI Auto-Resolve Modal (Admin & Main Scheduler Only) */}
      {canEditSchedules && (
        <ConflictAlertModal
          isOpen={conflictModalOpen}
          conflicts={conflicts}
          isResolving={isResolving}
          resolutionLog={resolutionLog}
          resolutionMetrics={resolutionMetrics}
          onClose={() => setConflictModalOpen(false)}
          onAutoResolve={handleAutoResolve}
        />
      )}

      {/* Explicit Manual Save Confirmation Modal (Admin & Main Scheduler Only) */}
      {canEditSchedules && (
        <SaveScheduleModal
          isOpen={saveModalOpen}
          semesterId={activeSemesterId}
          changeSummary={changeSummary}
          conflicts={conflicts}
          totalBlocks={draftBlocks.length}
          isSaving={isSaving}
          onCancel={() => {
            afterSaveActionRef.current = null;
            setSaveModalOpen(false);
          }}
          onConfirm={handleConfirmSave}
        />
      )}

      {/* Unsaved Changes Navigation / Semester Switch Guard Modal */}
      {canEditSchedules && (
        <UnsavedChangesModal
          isOpen={Boolean(pendingNavGuard)}
          actionLabel={pendingNavGuard?.actionLabel ?? 'leaving this view'}
          pendingChangeCount={changeSummary.totalChanges}
          onStay={() => setPendingNavGuard(null)}
          onDiscardAndProceed={() => {
            const proceed = pendingNavGuard?.onProceed;
            setPendingNavGuard(null);
            handleDiscardChanges(true);
            proceed?.();
          }}
          onReviewAndSave={() => {
            afterSaveActionRef.current = pendingNavGuard?.onProceed ?? null;
            setPendingNavGuard(null);
            setSaveModalOpen(true);
          }}
        />
      )}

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
            className="text-slate-400 hover:text-slate-700 p-0.5 shrink-0 cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
