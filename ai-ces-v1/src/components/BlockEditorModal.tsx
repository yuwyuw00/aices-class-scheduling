import React, { useMemo, useState } from 'react';
import { AlertTriangle, GitMerge, Lock, LockOpen, Trash2, X } from 'lucide-react';
import type {
  DayPattern,
  Instructor,
  MergeReason,
  Room,
  ScheduleBlock,
  SectionOffering,
  Subject,
} from '../types/aices';
import {
  ALL_END_SLOTS,
  ALL_START_SLOTS,
  DAY_PATTERNS,
  LUNCH_END_SLOT,
  MAX_SLOT,
  formatTime12h,
  getDurationSlots,
  getValidStartSlots,
  overlapsLunch,
  slotToTimeStr,
} from '../utils/slots';

interface BlockEditorModalProps {
  mode: 'create' | 'edit';
  semesterId: string;
  initialBlock?: ScheduleBlock | null;
  prefill?: { room_code?: string; day_pattern?: DayPattern; start_slot?: number } | null;
  allBlocks: ScheduleBlock[];
  offerings: SectionOffering[];
  instructors: Instructor[];
  rooms: Room[];
  subjects: Subject[];
  onClose: () => void;
  onCreate: (payload: {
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
  }) => Promise<void>;
  onUpdate: (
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
  ) => Promise<void>;
  onDelete: (blockId: string) => Promise<void>;
  onMerge: (payload: {
    block_ids: string[];
    merge_reason: MergeReason;
    room_code: string;
    instructor_id: string;
    day_pattern: DayPattern;
    start_slot: number;
    end_slot: number;
    is_locked: boolean;
  }) => Promise<void>;
}

export const BlockEditorModal: React.FC<BlockEditorModalProps> = ({
  mode,
  semesterId,
  initialBlock,
  prefill,
  allBlocks,
  offerings,
  instructors,
  rooms,
  subjects,
  onClose,
  onCreate,
  onUpdate,
  onDelete,
  onMerge,
}) => {
  const isEdit = mode === 'edit' && Boolean(initialBlock);
  const [activeTab, setActiveTab] = useState<'details' | 'merge'>('details');

  // Create-only fields
  const initialSubjectCode =
    initialBlock?.subject_codes[0] || subjects[0]?.subject_code || 'CSM121N';
  const initialDay: DayPattern = initialBlock?.day_pattern || prefill?.day_pattern || 'MTH';
  const initialSubjectObj = subjects.find(
    (s) => s.subject_code.toUpperCase() === initialSubjectCode.toUpperCase()
  );
  const initialExpectedDur = initialSubjectObj
    ? getDurationSlots(initialDay, initialSubjectObj.weekly_hours) ?? 3
    : 3;
  const initialClampedStart = initialBlock
    ? initialBlock.start_slot
    : Math.min(prefill?.start_slot ?? 4, MAX_SLOT - initialExpectedDur);
  const initialComputedEnd = initialBlock
    ? initialBlock.end_slot
    : Math.min(MAX_SLOT, initialClampedStart + initialExpectedDur);

  const [subjectCode, setSubjectCode] = useState<string>(initialSubjectCode);
  const [program, setProgram] = useState<'BSCS' | 'BSIT'>('BSCS');
  const [yearLevel, setYearLevel] = useState<number>(1);
  const [section, setSection] = useState<'A' | 'B' | 'C'>('A');

  // Shared editable fields
  const [enrolleeSize, setEnrolleeSize] = useState<string>(
    initialBlock?.combined_enrollee_size != null ? String(initialBlock.combined_enrollee_size) : ''
  );
  const [instructorId, setInstructorId] = useState<string>(
    initialBlock?.instructor_id || instructors[0]?.instructor_id || 'INS-01'
  );
  const [roomCode, setRoomCode] = useState<string>(
    initialBlock?.room_code || prefill?.room_code || rooms[0]?.room_code || 'M-B101'
  );
  const [dayPattern, setDayPattern] = useState<DayPattern>(initialDay);
  const [startSlot, setStartSlot] = useState<number>(initialClampedStart);
  const [endSlot, setEndSlot] = useState<number>(initialComputedEnd);
  const [isLocked, setIsLocked] = useState<boolean>(initialBlock?.is_locked ?? false);

  // Merge panel state
  const [partnerBlockId, setPartnerBlockId] = useState<string>('');
  const [mergeReason, setMergeReason] = useState<MergeReason>('LOW_ENROLLMENT_MERGE');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const subjectsByCode = useMemo(
    () => new Map(subjects.map((s) => [s.subject_code.toUpperCase(), s])),
    [subjects]
  );

  const activeSubjectObj = subjectsByCode.get(subjectCode.toUpperCase());
  const expectedDurationSlots = activeSubjectObj
    ? getDurationSlots(dayPattern, activeSubjectObj.weekly_hours)
    : null;

  const selectableStartSlots = useMemo(() => {
    const base =
      expectedDurationSlots !== null ? getValidStartSlots(expectedDurationSlots) : ALL_START_SLOTS;
    if (!base.includes(startSlot)) {
      return [...base, startSlot].sort((a, b) => a - b);
    }
    return base;
  }, [expectedDurationSlots, startSlot]);

  const selectedRoom = rooms.find((r) => r.room_code === roomCode);
  const selectedInstructor = instructors.find((i) => i.instructor_id === instructorId);
  const isLockedExisting = isEdit && Boolean(initialBlock?.is_locked) && isLocked;

  const activeSubjectCodes = useMemo(
    () =>
      isEdit && initialBlock
        ? initialBlock.subject_codes.map((c) => c.toUpperCase())
        : [subjectCode.toUpperCase()],
    [isEdit, initialBlock, subjectCode]
  );

  const isInstructorOutsideForte = useMemo(() => {
    if (!selectedInstructor || activeSubjectCodes.length === 0) return false;
    const forteSet = new Set((selectedInstructor.subject_forte || []).map((c) => c.toUpperCase()));
    return !activeSubjectCodes.some((c) => forteSet.has(c));
  }, [selectedInstructor, activeSubjectCodes]);

  const hasLunchOverlap = endSlot > startSlot && overlapsLunch(startSlot, endSlot);

  const mergeCandidates = useMemo(() => {
    if (!initialBlock) return [];
    return allBlocks.filter(
      (b) => b.block_id !== initialBlock.block_id && !b.is_locked
    );
  }, [allBlocks, initialBlock]);

  const partnerBlock = mergeCandidates.find((b) => b.block_id === partnerBlockId);
  const mergedEnrolleeTotal: number | null =
    initialBlock?.combined_enrollee_size != null || partnerBlock?.combined_enrollee_size != null
      ? (initialBlock?.combined_enrollee_size ?? 0) + (partnerBlock?.combined_enrollee_size ?? 0)
      : null;

  const handleDayOrSubjectDurationSync = (nextDay: DayPattern, nextStart: number, subj: string) => {
    const subjObj = subjectsByCode.get(subj.toUpperCase());
    const dur = subjObj ? getDurationSlots(nextDay, subjObj.weekly_hours) : null;
    if (dur !== null) {
      const clampedStart = Math.min(nextStart, MAX_SLOT - dur);
      setStartSlot(clampedStart);
      setEndSlot(clampedStart + dur);
    } else {
      setStartSlot(nextStart);
      setEndSlot(Math.min(MAX_SLOT, Math.max(nextStart + 1, endSlot)));
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (endSlot <= startSlot) {
      setErrorMsg('End time must be strictly after start time.');
      return;
    }
    if (endSlot > MAX_SLOT) {
      setErrorMsg('Classes cannot end later than 09:00 PM.');
      return;
    }

    const parsedEnrolleeSize: number | null =
      enrolleeSize.trim() !== '' ? Number(enrolleeSize) : null;
    if (
      parsedEnrolleeSize !== null &&
      (Number.isNaN(parsedEnrolleeSize) || parsedEnrolleeSize < 1 || parsedEnrolleeSize > 500)
    ) {
      setErrorMsg('Enrollee size must be between 1 and 500 (or left blank).');
      return;
    }

    setSubmitting(true);
    try {
      if (isEdit && initialBlock) {
        const patch: Partial<{
          instructor_id: string;
          room_code: string;
          day_pattern: DayPattern;
          start_slot: number;
          end_slot: number;
          combined_enrollee_size: number | null;
          is_locked: boolean;
        }> = { is_locked: isLocked };

        if (!isLockedExisting) {
          patch.instructor_id = instructorId;
          patch.room_code = roomCode;
          patch.day_pattern = dayPattern;
          patch.start_slot = startSlot;
          patch.end_slot = endSlot;
          patch.combined_enrollee_size = parsedEnrolleeSize;
        }
        await onUpdate(initialBlock.block_id, patch);
      } else {
        const sectionCode = `${program} ${yearLevel}-${section}`;
        const matchedOff = offerings.find(
          (o) => o.subject_code === subjectCode && o.section_code === sectionCode
        );
        await onCreate({
          offering_ids: [
            matchedOff?.offering_id ||
              `OFF-${semesterId}-${program}${yearLevel}${section}-${subjectCode}`,
          ],
          subject_codes: [subjectCode],
          section_codes: [sectionCode],
          combined_enrollee_size: parsedEnrolleeSize,
          instructor_id: instructorId,
          room_code: roomCode,
          day_pattern: dayPattern,
          start_slot: startSlot,
          end_slot: endSlot,
          is_locked: isLocked,
          is_merged: false,
          merge_reason: null,
          source: isLocked ? 'LOCKED' : 'MANUAL_OVERRIDE',
        });
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save schedule block.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExecuteMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!initialBlock || !partnerBlockId) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await onMerge({
        block_ids: [initialBlock.block_id, partnerBlockId],
        merge_reason: mergeReason,
        room_code: roomCode,
        instructor_id: instructorId,
        day_pattern: dayPattern,
        start_slot: startSlot,
        end_slot: endSlot,
        is_locked: isLocked,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to merge selected blocks.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!initialBlock) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await onDelete(initialBlock.block_id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete block.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="block-modal-title"
    >
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h3 id="block-modal-title" className="text-base font-bold text-slate-900">
              {isEdit && initialBlock
                ? `${initialBlock.subject_codes.join(' / ')} — ${initialBlock.section_codes.join(', ')}`
                : 'Create Manual Schedule Block'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isEdit && initialBlock
                ? `${subjectsByCode.get(initialBlock.subject_codes[0])?.subject_name ?? ''} · ${initialBlock.source}`
                : 'Every save runs real-time conflict validation across rooms, instructors, and sections.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs (Edit vs Merge) */}
        {isEdit && initialBlock && !initialBlock.is_locked && (
          <div className="px-6 pt-3 border-b border-slate-200 flex items-center gap-4 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('details')}
              className={`pb-2.5 font-semibold border-b-2 transition-colors cursor-pointer ${
                activeTab === 'details'
                  ? 'border-teal-700 text-teal-800'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Schedule Parameters
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('merge')}
              className={`pb-2.5 font-semibold border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'merge'
                  ? 'border-violet-700 text-violet-800'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <GitMerge className="w-3.5 h-3.5" />
              <span>Merge with Another Block</span>
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="mx-6 mt-4 p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {errorMsg}
          </div>
        )}

        {activeTab === 'details' ? (
          <form onSubmit={handleSaveDetails} className="p-6 space-y-4 text-xs">
            {isLockedExisting && (
              <div className="p-3 rounded-md bg-amber-50 border border-amber-200 flex items-center justify-between gap-3">
                <span className="text-amber-900">
                  This block is Hard-Locked. Unlock it first to edit room, time, or instructor.
                </span>
                <button
                  type="button"
                  onClick={() => setIsLocked(false)}
                  className="px-3 py-1.5 rounded bg-amber-700 hover:bg-amber-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Unlock to Edit
                </button>
              </div>
            )}

            {!isEdit && (
              <div className="space-y-3 pb-3 border-b border-slate-100">
                <div>
                  <label htmlFor="m-subj" className="block font-medium text-slate-700 mb-1">
                    Subject
                  </label>
                  <select
                    id="m-subj"
                    value={subjectCode}
                    onChange={(e) => {
                      setSubjectCode(e.target.value);
                      handleDayOrSubjectDurationSync(dayPattern, startSlot, e.target.value);
                    }}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                  >
                    {subjects.map((s) => (
                      <option key={s.subject_code} value={s.subject_code}>
                        {s.subject_code} — {s.subject_name} ({s.weekly_hours}h/wk)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="m-prog" className="block font-medium text-slate-700 mb-1">
                      Program
                    </label>
                    <select
                      id="m-prog"
                      value={program}
                      onChange={(e) => setProgram(e.target.value as 'BSCS' | 'BSIT')}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                    >
                      <option value="BSCS">BSCS</option>
                      <option value="BSIT">BSIT</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="m-yr" className="block font-medium text-slate-700 mb-1">
                      Year Level
                    </label>
                    <select
                      id="m-yr"
                      value={yearLevel}
                      onChange={(e) => setYearLevel(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                    >
                      {[1, 2, 3, 4].map((y) => (
                        <option key={y} value={y}>
                          Year {y}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="m-sec" className="block font-medium text-slate-700 mb-1">
                      Section
                    </label>
                    <select
                      id="m-sec"
                      value={section}
                      onChange={(e) => setSection(e.target.value as 'A' | 'B' | 'C')}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                    >
                      {(['A', 'B', 'C'] as const).map((s) => (
                        <option key={s} value={s}>
                          Section {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="m-ins" className="block font-medium text-slate-700 mb-1">
                  Instructor
                </label>
                <select
                  id="m-ins"
                  disabled={isLockedExisting}
                  value={instructorId}
                  onChange={(e) => setInstructorId(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md disabled:opacity-50"
                >
                  {instructors.map((i) => {
                    const forteSet = new Set((i.subject_forte || []).map((c) => c.toUpperCase()));
                    const inForte = activeSubjectCodes.some((c) => forteSet.has(c));
                    return (
                      <option key={i.instructor_id} value={i.instructor_id}>
                        {i.name} ({i.employment_type} · {i.available_days.join('/')})
                        {!inForte ? ' — Outside forte' : ''}
                      </option>
                    );
                  })}
                </select>
                {selectedInstructor && (
                  <div className="mt-1 text-[11px] font-mono text-slate-500 leading-snug">
                    {dayPattern} window:{' '}
                    {(() => {
                      const dayWins = (selectedInstructor.preferred_time_windows || []).filter(
                        (w) => w.day_pattern === dayPattern
                      );
                      if (dayWins.length === 0) {
                        return (
                          <span className="text-rose-700 font-semibold">
                            Unavailable on {dayPattern}
                          </span>
                        );
                      }
                      return dayWins
                        .map((w) => `${formatTime12h(w.start_time)}–${formatTime12h(w.end_time)}`)
                        .join(', ');
                    })()}
                  </div>
                )}
                {isInstructorOutsideForte && selectedInstructor && (
                  <div
                    role="note"
                    className="mt-2 rounded-md border border-amber-200 bg-amber-50/90 px-2.5 py-2 flex items-start gap-2 text-[11px] text-amber-900"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span className="leading-snug">
                      <strong className="font-semibold">Outside instructor forte:</strong>{' '}
                      {selectedInstructor.name} does not list {activeSubjectCodes.join(' / ')} in
                      their subject forte. This is a non-blocking warning — you may still keep and
                      save this assignment.
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="m-room" className="block font-medium text-slate-700 mb-1">
                  Room
                </label>
                <select
                  id="m-room"
                  disabled={isLockedExisting}
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md disabled:opacity-50"
                >
                  {rooms.map((r) => (
                    <option key={r.room_code} value={r.room_code}>
                      {r.room_code} · {r.room_type} (Cap {r.student_capacity})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="m-day" className="block font-medium text-slate-700 mb-1">
                  Day Pattern
                </label>
                <select
                  id="m-day"
                  disabled={isLockedExisting}
                  value={dayPattern}
                  onChange={(e) => {
                    const nextDay = e.target.value as DayPattern;
                    setDayPattern(nextDay);
                    handleDayOrSubjectDurationSync(nextDay, startSlot, subjectCode);
                  }}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md disabled:opacity-50"
                >
                  {DAY_PATTERNS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="m-size" className="block font-medium text-slate-700 mb-1">
                  Enrollee Size (optional){' '}
                  {selectedRoom ? `(Room Cap: ${selectedRoom.student_capacity})` : ''}
                </label>
                <input
                  id="m-size"
                  type="number"
                  min={1}
                  max={500}
                  placeholder="Optional"
                  disabled={isLockedExisting}
                  value={enrolleeSize}
                  onChange={(e) => setEnrolleeSize(e.target.value)}
                  className="w-full px-3 py-2 font-mono tabular-nums bg-white border border-slate-300 rounded-md disabled:opacity-50"
                />
              </div>

              <div>
                <label htmlFor="m-start" className="block font-medium text-slate-700 mb-1">
                  Start Time
                </label>
                <select
                  id="m-start"
                  disabled={isLockedExisting}
                  value={startSlot}
                  onChange={(e) => {
                    const nextStart = Number(e.target.value);
                    const dur = expectedDurationSlots ?? Math.max(1, endSlot - startSlot);
                    setStartSlot(nextStart);
                    setEndSlot(Math.min(MAX_SLOT, nextStart + dur));
                  }}
                  className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-md disabled:opacity-50"
                >
                  {selectableStartSlots.map((s) => {
                    const dur = expectedDurationSlots ?? Math.max(1, endSlot - startSlot);
                    const hitsLunch = overlapsLunch(s, Math.min(MAX_SLOT, s + dur));
                    return (
                      <option key={s} value={s}>
                        {slotToTimeStr(s)}
                        {hitsLunch ? ' (Overlaps Lunch)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label htmlFor="m-end" className="block font-medium text-slate-700 mb-1">
                  End Time (up to {slotToTimeStr(MAX_SLOT)})
                </label>
                <select
                  id="m-end"
                  disabled={isLockedExisting}
                  value={endSlot}
                  onChange={(e) => setEndSlot(Number(e.target.value))}
                  className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-md disabled:opacity-50"
                >
                  {ALL_END_SLOTS.filter((s) => s > startSlot && s <= MAX_SLOT).map((s) => (
                    <option key={s} value={s}>
                      {slotToTimeStr(s)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {hasLunchOverlap && (
              <div
                role="alert"
                className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 flex items-start justify-between gap-3 text-[11px] text-rose-900"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span className="leading-snug">
                    <strong className="font-semibold">Lunch Break Violation (CRITICAL):</strong>{' '}
                    {slotToTimeStr(startSlot)} – {slotToTimeStr(endSlot)} overlaps the fixed
                    12:00 PM – 01:00 PM lunch break. Saving this override will trigger a conflict
                    alert that AI Auto-Resolve can fix.
                  </span>
                </div>
                {!isLockedExisting && (
                  <button
                    type="button"
                    onClick={() => {
                      const dur = expectedDurationSlots ?? Math.max(1, endSlot - startSlot);
                      const nextStart = Math.min(LUNCH_END_SLOT, MAX_SLOT - dur);
                      setStartSlot(nextStart);
                      setEndSlot(Math.min(MAX_SLOT, nextStart + dur));
                    }}
                    className="px-2.5 py-1 rounded bg-white hover:bg-rose-100 border border-rose-300 text-rose-800 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Move to 01:00 PM
                  </button>
                )}
              </div>
            )}

            {/* Hard-Lock Toggle */}
            <div className="pt-2 flex items-center justify-between p-3 rounded-md bg-slate-50 border border-slate-200">
              <div>
                <div className="font-semibold text-slate-900">Hard-Lock Schedule Block</div>
                <div className="text-slate-500">
                  Prevents AI generation and auto-resolve from moving this class.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsLocked(!isLocked)}
                className={`px-3 py-1.5 rounded-md border font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isLocked
                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {isLocked ? (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    <span>Locked</span>
                  </>
                ) : (
                  <>
                    <LockOpen className="w-3.5 h-3.5" />
                    <span>Unlocked</span>
                  </>
                )}
              </button>
            </div>

            {/* Footer */}
            <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
              <div>
                {isEdit && initialBlock && !initialBlock.is_locked && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleDelete}
                    className="px-3 py-2 rounded-md text-rose-700 hover:bg-rose-50 border border-transparent hover:border-rose-200 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Block'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          /* Merge Panel */
          <form onSubmit={handleExecuteMerge} className="p-6 space-y-4 text-xs">
            <p className="text-slate-600">
              Combine{' '}
              <strong className="font-mono text-slate-900">
                {initialBlock?.subject_codes.join('/')} ({initialBlock?.section_codes.join(', ')})
              </strong>{' '}
              with another unlocked block into a single shared room &amp; instructor session.
            </p>

            <div>
              <label htmlFor="merge-partner" className="block font-medium text-slate-700 mb-1">
                Partner Block to Merge
              </label>
              <select
                id="merge-partner"
                required
                value={partnerBlockId}
                onChange={(e) => setPartnerBlockId(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
              >
                <option value="">Select unlocked block...</option>
                {mergeCandidates.map((cand) => (
                  <option key={cand.block_id} value={cand.block_id}>
                    {cand.subject_codes.join('/')} · {cand.section_codes.join(', ')} (
                    {cand.combined_enrollee_size != null
                      ? `${cand.combined_enrollee_size} enrollees · `
                      : ''}
                    {cand.day_pattern} {cand.start_time})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="merge-reason" className="block font-medium text-slate-700 mb-1">
                  Merge Reason
                </label>
                <select
                  id="merge-reason"
                  value={mergeReason}
                  onChange={(e) => setMergeReason(e.target.value as MergeReason)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                >
                  <option value="LOW_ENROLLMENT_MERGE">Low-Enrollment Merge</option>
                  <option value="PATHFIT_SHARED">PATHFIT / PE Shared</option>
                </select>
              </div>
              <div>
                <label htmlFor="merge-room" className="block font-medium text-slate-700 mb-1">
                  Shared Room
                </label>
                <select
                  id="merge-room"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                >
                  {rooms.map((r) => (
                    <option key={r.room_code} value={r.room_code}>
                      {r.room_code} · Cap {r.student_capacity}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {partnerBlock && selectedRoom && (
              <div
                className={`p-3 rounded-md border font-mono tabular-nums ${
                  mergedEnrolleeTotal != null && mergedEnrolleeTotal > selectedRoom.student_capacity
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-violet-50 border-violet-200 text-violet-900'
                }`}
              >
                {mergedEnrolleeTotal != null
                  ? `Combined Enrollees: ${mergedEnrolleeTotal} / ${selectedRoom.student_capacity} (${selectedRoom.room_code})`
                  : `Enrollees not specified · Room Cap: ${selectedRoom.student_capacity} (${selectedRoom.room_code})`}
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !partnerBlockId}
                className="px-4 py-2 rounded-md bg-violet-700 hover:bg-violet-800 text-white font-semibold disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <GitMerge className="w-3.5 h-3.5" />
                <span>{submitting ? 'Merging...' : 'Merge Blocks'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
