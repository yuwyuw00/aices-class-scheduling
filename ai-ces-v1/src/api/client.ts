/**
 * AI-CES v1 — FastAPI REST Client.
 *
 * Connects directly to `VITE_API_URL` (default: http://localhost:8000).
 * Falls back cleanly to the local preview mirror if the FastAPI server
 * cannot be reached over the network (e.g. standalone browser preview),
 * with one-click reconnection whenever FastAPI comes online.
 */

import type {
  CsvImportResponse,
  DayPattern,
  ExportView,
  GenerateScheduleResponse,
  Instructor,
  MergeReason,
  Room,
  ScheduleBlock,
  ScheduleFilters,
  ScheduleListResponse,
  ScheduleMutationResponse,
  ScheduleSaveResponse,
  ScheduleValidateResponse,
  SectionOffering,
  Semester,
  Subject,
  TrashMoveResponse,
  TrashRestoreResponse,
  TrashedSchedule,
} from '../types/aices';
import { fallbackStore } from './fallbackEngine';

export const API_BASE_URL: string = (
  import.meta.env.VITE_API_URL || 'http://localhost:8000'
).replace(/\/+$/, '');

export type BackendMode = 'live' | 'fallback';

let currentMode: BackendMode = 'live';
const listeners = new Set<(mode: BackendMode) => void>();

export function getBackendMode(): BackendMode {
  return currentMode;
}

export function subscribeBackendMode(fn: (mode: BackendMode) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setBackendMode(mode: BackendMode) {
  if (currentMode !== mode) {
    currentMode = mode;
    listeners.forEach((fn) => fn(mode));
  }
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  fallbackFn?: () => T
): Promise<T> {
  if (currentMode === 'fallback' && fallbackFn) {
    return fallbackFn();
  }

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(init?.headers || {}),
      },
      ...init,
    });

    if (!response.ok) {
      let detail = `Request failed (${response.status})`;
      try {
        const body = await response.json();
        if (typeof body?.detail === 'string') detail = body.detail;
      } catch {
        // ignore JSON parse failure on non-JSON errors
      }
      throw new Error(detail);
    }

    setBackendMode('live');
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  } catch (err) {
    const isNetworkError = err instanceof TypeError;
    if (isNetworkError && fallbackFn) {
      setBackendMode('fallback');
      return fallbackFn();
    }
    throw err;
  }
}

export async function probeBackendHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/health`, { method: 'GET' });
    if (res.ok) {
      setBackendMode('live');
      return true;
    }
  } catch {
    // unreachable
  }
  setBackendMode('fallback');
  return false;
}

export const aicesApi = {
  // ---- Semesters & 7-Day Trash ----
  listSemesters(): Promise<Semester[]> {
    return requestJson('/api/semesters', undefined, () => fallbackStore.listSemesters());
  },
  createSemester(payload: Omit<Semester, 'id' | 'created_at' | 'updated_at'>): Promise<Semester> {
    return requestJson(
      '/api/semesters',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        if (fallbackStore.semesters.some((s) => s.semester_id === payload.semester_id)) {
          throw new Error(`Semester '${payload.semester_id}' already exists.`);
        }
        const now = new Date().toISOString();
        const created: Semester = {
          ...payload,
          block_count: 0,
          offering_count: 0,
          created_at: now,
          updated_at: now,
        };
        fallbackStore.semesters.unshift(created);
        return created;
      }
    );
  },
  updateSemester(semesterId: string, patch: Partial<Semester>): Promise<Semester> {
    return requestJson(
      `/api/semesters/${encodeURIComponent(semesterId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      () => {
        const target = fallbackStore.semesters.find((s) => s.semester_id === semesterId);
        if (!target) throw new Error(`Semester '${semesterId}' not found.`);
        Object.assign(target, patch, { updated_at: new Date().toISOString() });
        return {
          ...target,
          block_count: fallbackStore.blocks.filter((b) => b.semester_id === semesterId).length,
          offering_count: fallbackStore.offerings.filter((o) => o.semester_id === semesterId).length,
        };
      }
    );
  },
  deleteSemesterToTrash(semesterId: string): Promise<TrashMoveResponse> {
    return requestJson(
      `/api/semesters/${encodeURIComponent(semesterId)}`,
      { method: 'DELETE' },
      () => fallbackStore.deleteSemesterToTrash(semesterId)
    );
  },
  getTrashedSchedules(): Promise<TrashedSchedule[]> {
    return requestJson('/api/trash', undefined, () => fallbackStore.getTrashedSchedules());
  },
  restoreTrashedSchedule(
    trashId: string,
    targetSemesterId?: string
  ): Promise<TrashRestoreResponse> {
    const qs = targetSemesterId
      ? `?target_semester_id=${encodeURIComponent(targetSemesterId)}`
      : '';
    return requestJson(
      `/api/trash/${encodeURIComponent(trashId)}/restore${qs}`,
      { method: 'POST' },
      () => fallbackStore.restoreTrashedSchedule(trashId, targetSemesterId)
    );
  },
  permanentlyDeleteTrash(trashId: string): Promise<void> {
    return requestJson(
      `/api/trash/${encodeURIComponent(trashId)}`,
      { method: 'DELETE' },
      () => fallbackStore.permanentlyDeleteTrash(trashId)
    );
  },

  // ---- Instructors ----
  listInstructors(semesterId?: string): Promise<Instructor[]> {
    const qs = semesterId ? `?semester_id=${encodeURIComponent(semesterId)}` : '';
    return requestJson(`/api/instructors${qs}`, undefined, () =>
      fallbackStore.listInstructors(semesterId)
    );
  },
  createInstructor(payload: Omit<Instructor, 'id' | 'current_loads' | 'current_units' | 'is_extra_load' | 'max_regular_units'>): Promise<Instructor> {
    return requestJson(
      '/api/instructors',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        if (fallbackStore.instructors.some((i) => i.instructor_id === payload.instructor_id)) {
          throw new Error(`Instructor '${payload.instructor_id}' already exists.`);
        }
        const normalized: Instructor = {
          ...payload,
          max_regular_loads: payload.employment_type === 'Part-Time' ? Math.min(payload.max_regular_loads, 5) : payload.max_regular_loads,
          allow_extra_load: payload.employment_type === 'Part-Time' ? false : payload.allow_extra_load,
        };
        fallbackStore.instructors.push(normalized);
        return { ...normalized, max_regular_units: normalized.max_regular_loads * 3, current_loads: 0, current_units: 0, is_extra_load: false };
      }
    );
  },
  updateInstructor(instructorId: string, patch: Partial<Instructor>): Promise<Instructor> {
    return requestJson(
      `/api/instructors/${encodeURIComponent(instructorId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      () => fallbackStore.updateInstructor(instructorId, patch)
    );
  },
  deleteInstructor(instructorId: string): Promise<void> {
    return requestJson(
      `/api/instructors/${encodeURIComponent(instructorId)}`,
      { method: 'DELETE' },
      () => {
        fallbackStore.instructors = fallbackStore.instructors.filter(
          (i) => i.instructor_id !== instructorId
        );
      }
    );
  },

  // ---- Rooms ----
  listRooms(): Promise<Room[]> {
    return requestJson('/api/rooms', undefined, () => [...fallbackStore.rooms]);
  },
  createRoom(payload: Omit<Room, 'id'>): Promise<Room> {
    return requestJson(
      '/api/rooms',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const code = payload.room_code.trim().toUpperCase();
        if (fallbackStore.rooms.some((r) => r.room_code === code)) {
          throw new Error(`Room '${code}' already exists.`);
        }
        const rec: Room = { ...payload, room_code: code };
        fallbackStore.rooms.push(rec);
        return rec;
      }
    );
  },
  updateRoom(roomCode: string, patch: Partial<Room>): Promise<Room> {
    return requestJson(
      `/api/rooms/${encodeURIComponent(roomCode)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      () => fallbackStore.updateRoom(roomCode, patch)
    );
  },
  deleteRoom(roomCode: string): Promise<void> {
    return requestJson(
      `/api/rooms/${encodeURIComponent(roomCode)}`,
      { method: 'DELETE' },
      () => {
        fallbackStore.rooms = fallbackStore.rooms.filter((r) => r.room_code !== roomCode.toUpperCase());
      }
    );
  },

  // ---- Subjects ----
  listSubjects(): Promise<Subject[]> {
    return requestJson('/api/subjects', undefined, () => [...fallbackStore.subjects]);
  },
  createSubject(payload: Omit<Subject, 'id'>): Promise<Subject> {
    return requestJson(
      '/api/subjects',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const code = payload.subject_code.trim().toUpperCase();
        if (fallbackStore.subjects.some((s) => s.subject_code === code)) {
          throw new Error(`Subject '${code}' already exists.`);
        }
        const rec: Subject = { ...payload, subject_code: code };
        fallbackStore.subjects.push(rec);
        return rec;
      }
    );
  },
  updateSubject(subjectCode: string, patch: Partial<Subject>): Promise<Subject> {
    return requestJson(
      `/api/subjects/${encodeURIComponent(subjectCode)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      () => fallbackStore.updateSubject(subjectCode, patch)
    );
  },
  deleteSubject(subjectCode: string): Promise<void> {
    return requestJson(
      `/api/subjects/${encodeURIComponent(subjectCode)}`,
      { method: 'DELETE' },
      () => {
        fallbackStore.subjects = fallbackStore.subjects.filter(
          (s) => s.subject_code !== subjectCode.toUpperCase()
        );
      }
    );
  },

  // ---- Section Offerings & CSV Import ----
  listOfferings(semesterId: string): Promise<SectionOffering[]> {
    return requestJson(
      `/api/offerings?semester_id=${encodeURIComponent(semesterId)}`,
      undefined,
      () => fallbackStore.offerings.filter((o) => o.semester_id === semesterId)
    );
  },
  createOffering(payload: Omit<SectionOffering, 'id' | 'section_code'>): Promise<SectionOffering> {
    return requestJson(
      '/api/offerings',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const rec: SectionOffering = {
          ...payload,
          section_code: `${payload.program} ${payload.year_level}-${payload.section}`,
        };
        fallbackStore.offerings.push(rec);
        return rec;
      }
    );
  },
  deleteOffering(offeringId: string): Promise<void> {
    return requestJson(
      `/api/offerings/${encodeURIComponent(offeringId)}`,
      { method: 'DELETE' },
      () => {
        fallbackStore.offerings = fallbackStore.offerings.filter((o) => o.offering_id !== offeringId);
      }
    );
  },
  async importOfferingsCsv(semesterId: string, file: File): Promise<CsvImportResponse> {
    const form = new FormData();
    form.append('file', file);
    if (currentMode === 'fallback') {
      const text = await file.text();
      return fallbackStore.importCsv(semesterId, text);
    }
    try {
      const res = await fetch(
        `${API_BASE_URL}/api/import/offerings-csv?semester_id=${encodeURIComponent(semesterId)}`,
        { method: 'POST', body: form }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.detail || 'CSV import failed.');
      }
      setBackendMode('live');
      return (await res.json()) as CsvImportResponse;
    } catch (err) {
      if (err instanceof TypeError) {
        setBackendMode('fallback');
        const text = await file.text();
        return fallbackStore.importCsv(semesterId, text);
      }
      throw err;
    }
  },

  // ---- Scheduling ----
  getSchedule(semesterId: string, filters?: ScheduleFilters): Promise<ScheduleListResponse> {
    const params = new URLSearchParams();
    if (filters?.program) params.set('program', filters.program);
    if (filters?.year_level) params.set('year_level', String(filters.year_level));
    if (filters?.section) params.set('section', filters.section);
    if (filters?.instructor_id) params.set('instructor_id', filters.instructor_id);
    if (filters?.day_pattern) params.set('day_pattern', filters.day_pattern);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return requestJson(
      `/api/schedules/${encodeURIComponent(semesterId)}${qs}`,
      undefined,
      () => fallbackStore.getSchedule(semesterId, filters)
    );
  },

  generateSchedule(
    semesterId: string,
    payload: { enable_auto_merge: boolean; low_enrollment_threshold: number; max_time_seconds?: number }
  ): Promise<GenerateScheduleResponse> {
    return requestJson(
      `/api/schedules/${encodeURIComponent(semesterId)}/generate`,
      { method: 'POST', body: JSON.stringify(payload) },
      () => fallbackStore.generateSchedule(semesterId, payload)
    );
  },

  createScheduleBlock(
    semesterId: string,
    payload: {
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
    }
  ): Promise<ScheduleMutationResponse> {
    return requestJson(
      `/api/schedules/${encodeURIComponent(semesterId)}/blocks`,
      { method: 'POST', body: JSON.stringify(payload) },
      () => fallbackStore.createBlock(semesterId, payload)
    );
  },

  patchScheduleBlock(
    semesterId: string,
    blockId: string,
    patch: Partial<{
      instructor_id: string;
      room_code: string;
      day_pattern: DayPattern;
      start_slot: number;
      end_slot: number;
      combined_enrollee_size: number | null;
      is_locked: boolean;
      source: ScheduleBlock['source'];
    }>
  ): Promise<ScheduleMutationResponse> {
    return requestJson(
      `/api/schedules/${encodeURIComponent(semesterId)}/blocks/${encodeURIComponent(blockId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      () => fallbackStore.patchBlock(semesterId, blockId, patch)
    );
  },

  deleteScheduleBlock(semesterId: string, blockId: string): Promise<void> {
    return requestJson(
      `/api/schedules/${encodeURIComponent(semesterId)}/blocks/${encodeURIComponent(blockId)}`,
      { method: 'DELETE' },
      () => fallbackStore.deleteBlock(semesterId, blockId)
    );
  },

  mergeScheduleBlocks(
    semesterId: string,
    payload: {
      block_ids: string[];
      merge_reason: MergeReason;
      room_code?: string;
      instructor_id?: string;
      day_pattern?: DayPattern;
      start_slot?: number;
      end_slot?: number;
      is_locked?: boolean;
    }
  ): Promise<ScheduleMutationResponse> {
    return requestJson(
      `/api/schedules/${encodeURIComponent(semesterId)}/merge`,
      { method: 'POST', body: JSON.stringify(payload) },
      () => fallbackStore.mergeBlocks(semesterId, payload)
    );
  },

  saveSchedule(semesterId: string, blocks: ScheduleBlock[]): Promise<ScheduleSaveResponse> {
    return requestJson(
      `/api/schedules/${encodeURIComponent(semesterId)}/save`,
      { method: 'PUT', body: JSON.stringify({ blocks }) },
      () => fallbackStore.saveSchedule(semesterId, blocks)
    );
  },

  validateSchedule(
    semesterId: string,
    blocks?: ScheduleBlock[]
  ): Promise<ScheduleValidateResponse> {
    return requestJson(
      `/api/schedules/${encodeURIComponent(semesterId)}/validate`,
      { method: 'POST', body: JSON.stringify(blocks ? { blocks } : {}) },
      () => fallbackStore.validateSchedule(semesterId, blocks)
    );
  },

  autoResolveConflicts(
    semesterId: string,
    blocks?: ScheduleBlock[]
  ): Promise<GenerateScheduleResponse> {
    return requestJson(
      `/api/schedules/${encodeURIComponent(semesterId)}/auto-resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ max_time_seconds: 15.0, ...(blocks ? { blocks } : {}) }),
      },
      () => fallbackStore.autoResolve(semesterId, blocks)
    );
  },

  async exportScheduleMatrix(semesterId: string, dayPattern = 'ALL'): Promise<void> {
    const safeSem = semesterId.replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `Columban_CCS_Schedule_Matrix_${safeSem}.xlsx`;
    const normalizedDay = (dayPattern || 'ALL').toUpperCase();
    const xlsxMime =
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    const triggerBlobDownload = (blob: Blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    };

    const downloadFallbackXlsx = () => {
      const bytes = fallbackStore.exportScheduleMatrixXlsx(semesterId, normalizedDay);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      triggerBlobDownload(new Blob([buffer], { type: xlsxMime }));
    };

    if (currentMode === 'fallback') {
      downloadFallbackXlsx();
      return;
    }

    const params = new URLSearchParams({
      view: 'matrix',
      day_pattern: normalizedDay,
    });

    try {
      const res = await fetch(
        `${API_BASE_URL}/api/schedules/${encodeURIComponent(semesterId)}/export?${params.toString()}`
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.detail || 'Excel Schedule Matrix export failed.');
      }
      const blob = await res.blob();
      setBackendMode('live');
      triggerBlobDownload(blob);
    } catch (err) {
      if (err instanceof TypeError) {
        setBackendMode('fallback');
        downloadFallbackXlsx();
        return;
      }
      throw err;
    }
  },

  async exportScheduleCsv(
    semesterId: string,
    view: ExportView = 'class_list',
    dayPattern = 'ALL'
  ): Promise<void> {
    if (view === 'matrix') {
      return this.exportScheduleMatrix(semesterId, dayPattern);
    }

    const safeSem = semesterId.replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `Columban_CCS_Class_List_${safeSem}.csv`;

    const triggerDownload = (csvContent: string) => {
      const contentWithBom = csvContent.startsWith('\uFEFF') ? csvContent : `\uFEFF${csvContent}`;
      const blob = new Blob([contentWithBom], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    };

    if (currentMode === 'fallback') {
      triggerDownload(fallbackStore.exportCsvText(semesterId, 'class_list', 'ALL'));
      return;
    }

    const params = new URLSearchParams({ view: 'class_list', format: 'csv' });

    try {
      const res = await fetch(
        `${API_BASE_URL}/api/schedules/${encodeURIComponent(semesterId)}/export?${params.toString()}`
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.detail || 'CSV export failed.');
      }
      const text = await res.text();
      setBackendMode('live');
      triggerDownload(text);
    } catch (err) {
      if (err instanceof TypeError) {
        setBackendMode('fallback');
        triggerDownload(fallbackStore.exportCsvText(semesterId, 'class_list', 'ALL'));
        return;
      }
      throw err;
    }
  },
};
