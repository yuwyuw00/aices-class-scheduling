import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  LockOpen,
  Play,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type {
  ConflictItem,
  CsvImportResponse,
  DayPattern,
  Instructor,
  Room,
  ScheduleBlock,
  SectionOffering,
  Semester,
  SolverMetrics,
  Subject,
} from '../types/aices';
import {
  DAY_PATTERNS,
  MAX_SLOT,
  getDurationSlots,
  getValidDaysForHours,
  getValidStartSlots,
  slotToTimeStr,
} from '../utils/slots';

interface DashboardViewProps {
  semesters: Semester[];
  activeSemesterId: string;
  onSelectSemester: (semesterId: string) => void;
  blocks: ScheduleBlock[];
  conflicts: ConflictItem[];
  offerings: SectionOffering[];
  instructors: Instructor[];
  rooms: Room[];
  subjects: Subject[];
  isGenerating: boolean;
  lastMetrics: SolverMetrics | null;
  lastResolutionLog: string[];
  onRunOptimizer: (opts: { enable_auto_merge: boolean; low_enrollment_threshold: number }) => Promise<void>;
  onImportCsv: (file: File) => Promise<CsvImportResponse>;
  onCreateLockedBlock: (payload: {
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
    merge_reason: null;
    source: 'LOCKED';
  }) => Promise<void>;
  onUnlockBlock: (blockId: string) => Promise<void>;
  onNavigateWorkspace: (day?: DayPattern) => void;
  onOpenConflicts: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  semesters,
  activeSemesterId,
  onSelectSemester,
  blocks,
  conflicts,
  offerings,
  instructors,
  rooms,
  subjects,
  isGenerating,
  lastMetrics,
  lastResolutionLog,
  onRunOptimizer,
  onImportCsv,
  onCreateLockedBlock,
  onUnlockBlock,
  onNavigateWorkspace,
  onOpenConflicts,
}) => {
  const [enableAutoMerge, setEnableAutoMerge] = useState(true);
  const [lowEnrollThreshold, setLowEnrollThreshold] = useState(22);

  // CSV Upload state
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [csvResult, setCsvResult] = useState<CsvImportResponse | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);

  // Pre-Lock Form state
  const [selectedSubjectCode, setSelectedSubjectCode] = useState<string>(
    subjects[0]?.subject_code || 'GED105'
  );
  const [program, setProgram] = useState<'BSCS' | 'BSIT'>('BSIT');
  const [yearLevel, setYearLevel] = useState<number>(1);
  const [section, setSection] = useState<'A' | 'B' | 'C'>('B');
  const [enrolleeSize, setEnrolleeSize] = useState<string>('');
  const [dayPattern, setDayPattern] = useState<DayPattern>('MTH');
  const [startSlot, setStartSlot] = useState<number>(4); // 09:00 AM
  const [roomCode, setRoomCode] = useState<string>(rooms[0]?.room_code || 'M-B101');
  const [instructorId, setInstructorId] = useState<string>(instructors[0]?.instructor_id || 'INS-13');
  const [lockSubmitting, setLockSubmitting] = useState(false);

  const subjectsByCode = useMemo(
    () => new Map(subjects.map((s) => [s.subject_code, s])),
    [subjects]
  );
  const instructorsById = useMemo(
    () => new Map(instructors.map((i) => [i.instructor_id, i])),
    [instructors]
  );

  const selectedSubject = subjectsByCode.get(selectedSubjectCode) || subjects[0];
  const validDays = selectedSubject ? getValidDaysForHours(selectedSubject.weekly_hours) : DAY_PATTERNS;
  const effectiveDay: DayPattern = validDays.includes(dayPattern) ? dayPattern : validDays[0];
  const durationSlots = selectedSubject
    ? getDurationSlots(effectiveDay, selectedSubject.weekly_hours) ?? 3
    : 3;
  const validStartSlots = getValidStartSlots(durationSlots, true);
  const effectiveStart = validStartSlots.includes(startSlot)
    ? startSlot
    : validStartSlots[0] ?? 0;
  const endSlot = effectiveStart + durationSlots;

  const lockedBlocks = useMemo(
    () =>
      blocks
        .filter((b) => b.is_locked)
        .sort((a, b) => a.day_pattern.localeCompare(b.day_pattern) || a.start_slot - b.start_slot),
    [blocks]
  );
  const mergedCount = useMemo(() => blocks.filter((b) => b.is_merged).length, [blocks]);
  const hardConflicts = useMemo(
    () => conflicts.filter((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'),
    [conflicts]
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCsv(true);
    setCsvError(null);
    setCsvResult(null);
    try {
      const res = await onImportCsv(file);
      setCsvResult(res);
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'Failed to import CSV.');
    } finally {
      setUploadingCsv(false);
      e.target.value = '';
    }
  };

  const handleDownloadSampleCsv = () => {
    const sample = [
      'Year Level,Subject Code,Description,Section Code,Lec,Lab,Units',
      'First Year,MTH200_BC,Calculus with Analytic Geometry,BSCS 1-A,0,0,0',
      'First Year,CSM122N,Computer Graphics Design,BSCS 1-A,2,1,3',
      'First Year,PAF102,PATHFit 2 - Exercise-based Fitness Activities,BSCS 1-A,2,0,2',
      'Second Year,GED109,Technical Report Writing,BSCS 2-A,3,0,3',
    ].join('\n');
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'CCS_Offerings_Template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCommitHardLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSubject) return;
    setLockSubmitting(true);
    try {
      const sectionCode = `${program} ${yearLevel}-${section}`;
      const matchedOffering = offerings.find(
        (o) => o.subject_code === selectedSubject.subject_code && o.section_code === sectionCode
      );
      const parsedEnrollees =
        enrolleeSize.trim() !== '' ? Number(enrolleeSize) : null;
      await onCreateLockedBlock({
        offering_ids: [
          matchedOffering?.offering_id ||
            `OFF-${activeSemesterId}-${program}${yearLevel}${section}-${selectedSubject.subject_code}`,
        ],
        subject_codes: [selectedSubject.subject_code],
        section_codes: [sectionCode],
        combined_enrollee_size:
          parsedEnrollees !== null && !Number.isNaN(parsedEnrollees) ? parsedEnrollees : null,
        instructor_id: instructorId,
        room_code: roomCode,
        day_pattern: effectiveDay,
        start_slot: effectiveStart,
        end_slot: endSlot,
        is_locked: true,
        is_merged: false,
        merge_reason: null,
        source: 'LOCKED',
      });
    } finally {
      setLockSubmitting(false);
    }
  };

  const activeSemester = semesters.find((s) => s.semester_id === activeSemesterId);

  return (
    <div className="space-y-8">
      {/* KPI Metrics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Semester Offerings</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {offerings.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {activeSemester ? `${activeSemester.academic_year} · ${activeSemester.semester}` : activeSemesterId}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Scheduled Blocks</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {blocks.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Across {rooms.length} CCS rooms</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Hard-Locked Slots</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-700">
            {lockedBlocks.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Immutable during solve</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Merged Classes</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-violet-700">
            {mergedCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">PATHFIT &amp; low-enrollment</div>
        </div>
        <div className="p-5 col-span-2 lg:col-span-1 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">Active Conflicts</div>
            <div
              className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                hardConflicts.length > 0 ? 'text-rose-600' : 'text-emerald-700'
              }`}
            >
              {hardConflicts.length}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {hardConflicts.length > 0 ? 'Requires resolution' : 'Zero hard violations'}
            </div>
          </div>
          {hardConflicts.length > 0 && (
            <button
              type="button"
              onClick={onOpenConflicts}
              className="px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              Inspect
            </button>
          )}
        </div>
      </section>

      {/* Primary Operations Row: Optimizer + CSV Offerings Upload */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* AI Schedule Optimizer */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-lg font-bold text-slate-900">AI Schedule Optimizer</h2>
                <p className="text-sm text-slate-600 mt-1 max-w-xl">
                  Runs the CP-SAT constraint solver over all unlocked BSCS and BSIT offerings while
                  strictly preserving hard-locked rooms, instructors, and time windows.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label htmlFor="dash-semester" className="text-xs font-medium text-slate-500">
                  Target Term
                </label>
                <select
                  id="dash-semester"
                  value={activeSemesterId}
                  onChange={(e) => onSelectSemester(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {semesters.map((sem) => (
                    <option key={sem.semester_id} value={sem.semester_id}>
                      {sem.academic_year} · {sem.semester} ({sem.status})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="flex items-start gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-md cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableAutoMerge}
                  onChange={(e) => setEnableAutoMerge(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span className="text-xs">
                  <span className="block font-semibold text-slate-900">
                    Enable PATHFIT &amp; Low-Enrollment Merging
                  </span>
                  <span className="block text-slate-500 mt-0.5">
                    Groups shared PE classes in M-GYM and equivalent small sections (e.g. GED109 +
                    ICT227N).
                  </span>
                </span>
              </label>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
                <label
                  htmlFor="low-enroll-threshold"
                  className="block text-xs font-semibold text-slate-900"
                >
                  Low-Enrollment Merge Threshold
                </label>
                <div className="mt-1.5 flex items-center gap-3">
                  <input
                    id="low-enroll-threshold"
                    type="number"
                    min={5}
                    max={35}
                    value={lowEnrollThreshold}
                    onChange={(e) => setLowEnrollThreshold(Number(e.target.value) || 22)}
                    disabled={!enableAutoMerge}
                    className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md disabled:opacity-50"
                  />
                  <span className="text-xs text-slate-500">max enrollees per eligible section</span>
                </div>
              </div>
            </div>

            {lastMetrics && (
              <div className="mt-5 pt-4 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 mb-2">
                  <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    Latest Solver Run · {lastMetrics.status}
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {lastMetrics.solve_time_ms.toFixed(1)} ms
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-3">
                  <div>
                    <span className="text-slate-500 font-sans block">Total Blocks</span>
                    <span className="font-semibold text-slate-900">{lastMetrics.total_blocks}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 font-sans block">Locked Kept</span>
                    <span className="font-semibold text-amber-700">{lastMetrics.locked_blocks}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 font-sans block">Merged</span>
                    <span className="font-semibold text-violet-700">{lastMetrics.merged_blocks}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 font-sans block">Extra Load</span>
                    <span className="font-semibold text-slate-900">
                      {lastMetrics.extra_load_blocks}
                    </span>
                  </div>
                </div>
                {lastResolutionLog.length > 0 && (
                  <p className="mt-2 text-xs text-slate-600">{lastResolutionLog[0]}</p>
                )}
              </div>
            )}
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onNavigateWorkspace()}
              className="text-xs font-semibold text-teal-800 hover:text-teal-950 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <span>Inspect Timetable Grid</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={isGenerating}
              onClick={() =>
                onRunOptimizer({
                  enable_auto_merge: enableAutoMerge,
                  low_enrollment_threshold: lowEnrollThreshold,
                })
              }
              className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {isGenerating ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Optimizing Schedule...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  <span>Run AI Schedule Optimizer</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* CSV Offerings Importer */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Offerings CSV Import</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Bulk-load BSCS &amp; BSIT section offerings into {activeSemesterId}.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadSampleCsv}
                className="text-xs font-medium text-teal-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sample CSV
              </button>
            </div>

            <label className="mt-5 flex flex-col items-center justify-center p-6 border border-dashed border-slate-300 hover:border-teal-600 rounded-md bg-slate-50/70 hover:bg-teal-50/30 transition-colors cursor-pointer text-center">
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                disabled={uploadingCsv}
                className="hidden"
              />
              <Upload className="w-6 h-6 text-teal-700 mb-2" />
              <span className="text-sm font-semibold text-slate-900">
                {uploadingCsv ? 'Uploading & validating CSV...' : 'Choose .CSV Offerings File'}
              </span>
              <span className="text-xs text-slate-500 mt-1 font-mono">
                Year Level, Subject Code, Description, Section Code, Lec, Lab, Units
              </span>
            </label>

            {csvError && (
              <div className="mt-4 p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{csvError}</span>
              </div>
            )}

            {csvResult && (
              <div className="mt-4 p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                <div className="font-semibold flex items-center gap-1.5">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                  Import Complete
                </div>
                <div className="mt-1 font-mono tabular-nums text-emerald-800">
                  Inserted: {csvResult.inserted} · Updated: {csvResult.updated}
                  {csvResult.subjects_upserted !== undefined
                    ? ` · Subjects Synced: ${csvResult.subjects_upserted}`
                    : ''}{' '}
                  · Errors: {csvResult.errors.length}
                </div>
                {csvResult.errors.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-[11px] text-rose-800 list-disc list-inside">
                    {csvResult.errors.slice(0, 3).map((e) => (
                      <li key={e.row}>
                        Row {e.row}: {e.error}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between">
            <span>Max upload 5 MB · UTF-8 CSV</span>
            <span className="font-mono tabular-nums">{offerings.length} offerings loaded</span>
          </div>
        </div>
      </section>

      {/* Hard-Lock Manager */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-700" />
              <span>Pre-Locked Schedule Manager</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Fix institutional GED, NSTP, and shared PATHFIT classes before running the optimizer.
              Locked slots remain strictly immutable during generation and conflict auto-resolution.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-amber-800 font-medium">
            {lockedBlocks.length} Active Hard Locks
          </span>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
          {/* Lock Form */}
          <form onSubmit={handleCommitHardLock} className="xl:col-span-4 p-6 space-y-4 bg-slate-50/40">
            <h3 className="text-xs font-semibold text-slate-700">Add Pre-Locked Subject</h3>

            <div>
              <label htmlFor="lock-subj" className="block text-xs font-medium text-slate-600 mb-1">
                Subject
              </label>
              <select
                id="lock-subj"
                value={selectedSubjectCode}
                onChange={(e) => setSelectedSubjectCode(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {subjects.map((s) => (
                  <option key={s.subject_code} value={s.subject_code}>
                    {s.subject_code} — {s.subject_name} ({s.weekly_hours}h/wk)
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="lock-prog" className="block text-xs font-medium text-slate-600 mb-1">
                  Program
                </label>
                <select
                  id="lock-prog"
                  value={program}
                  onChange={(e) => setProgram(e.target.value as 'BSCS' | 'BSIT')}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="BSCS">BSCS</option>
                  <option value="BSIT">BSIT</option>
                </select>
              </div>
              <div>
                <label htmlFor="lock-yr" className="block text-xs font-medium text-slate-600 mb-1">
                  Year
                </label>
                <select
                  id="lock-yr"
                  value={yearLevel}
                  onChange={(e) => setYearLevel(Number(e.target.value))}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {[1, 2, 3, 4].map((y) => (
                    <option key={y} value={y}>
                      Year {y}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="lock-sec" className="block text-xs font-medium text-slate-600 mb-1">
                  Section
                </label>
                <select
                  id="lock-sec"
                  value={section}
                  onChange={(e) => setSection(e.target.value as 'A' | 'B' | 'C')}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {(['A', 'B', 'C'] as const).map((sec) => (
                    <option key={sec} value={sec}>
                      Sec {sec}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="lock-room" className="block text-xs font-medium text-slate-600 mb-1">
                  Room
                </label>
                <select
                  id="lock-room"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {rooms.map((r) => (
                    <option key={r.room_code} value={r.room_code}>
                      {r.room_code} · {r.room_type} ({r.student_capacity})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="lock-size" className="block text-xs font-medium text-slate-600 mb-1">
                  Enrollees (optional)
                </label>
                <input
                  id="lock-size"
                  type="number"
                  min={1}
                  max={250}
                  placeholder="Optional"
                  value={enrolleeSize}
                  onChange={(e) => setEnrolleeSize(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div>
              <label htmlFor="lock-ins" className="block text-xs font-medium text-slate-600 mb-1">
                Instructor
              </label>
              <select
                id="lock-ins"
                value={instructorId}
                onChange={(e) => setInstructorId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
              >
                {instructors.map((ins) => (
                  <option key={ins.instructor_id} value={ins.instructor_id}>
                    {ins.name} ({ins.employment_type} · {ins.available_days.join('/')})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="block text-xs font-medium text-slate-600 mb-1">Day Pattern</span>
                <div className="grid grid-cols-4 gap-1">
                  {DAY_PATTERNS.map((d) => {
                    const allowed = validDays.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        disabled={!allowed}
                        onClick={() => setDayPattern(d)}
                        className={`py-1.5 text-xs font-mono font-semibold rounded border transition-colors ${
                          effectiveDay === d
                            ? 'bg-amber-600 text-white border-amber-600'
                            : allowed
                              ? 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100 cursor-pointer'
                              : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                        }`}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label htmlFor="lock-start" className="block text-xs font-medium text-slate-600 mb-1">
                  Time Slot ({(durationSlots * 0.5).toFixed(1)}h · 12–1 PM lunch blocked)
                </label>
                <select
                  id="lock-start"
                  value={effectiveStart}
                  onChange={(e) => setStartSlot(Number(e.target.value))}
                  className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md"
                >
                  {validStartSlots.map((s) => (
                    <option key={s} value={s}>
                      {slotToTimeStr(s)} – {slotToTimeStr(s + durationSlots)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={lockSubmitting}
              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded-md flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{lockSubmitting ? 'Saving Hard Lock...' : 'Commit Hard Lock'}</span>
            </button>
          </form>

          {/* Locked Blocks Table */}
          <div className="xl:col-span-8 overflow-x-auto">
            {lockedBlocks.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No locked blocks configured for this semester yet. Use the form on the left to lock
                fixed institutional classes.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Subject &amp; Section</th>
                    <th className="py-3 px-4">Instructor</th>
                    <th className="py-3 px-4">Room</th>
                    <th className="py-3 px-4">Day &amp; Time</th>
                    <th className="py-3 px-4 text-right">Enrollees</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lockedBlocks.map((blk) => (
                    <tr key={blk.block_id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-900">
                          {blk.subject_codes.join(' / ')}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          {blk.section_codes.join(', ')}
                          {blk.is_merged && blk.merge_reason
                            ? ` · ${blk.merge_reason === 'PATHFIT_SHARED' ? 'Shared PE' : 'Merged'}`
                            : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {instructorsById.get(blk.instructor_id)?.name ?? blk.instructor_id}
                      </td>
                      <td className="py-3 px-4 font-mono font-medium text-slate-900">
                        {blk.room_code}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        <span className="font-semibold text-amber-800 mr-2">{blk.day_pattern}</span>
                        {blk.start_time} – {blk.end_time}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {blk.combined_enrollee_size ?? '—'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onNavigateWorkspace(blk.day_pattern)}
                          className="text-teal-700 hover:text-teal-900 font-medium mr-3 cursor-pointer"
                        >
                          Grid
                        </button>
                        <button
                          type="button"
                          onClick={() => onUnlockBlock(blk.block_id)}
                          className="inline-flex items-center gap-1 text-slate-500 hover:text-amber-800 font-medium cursor-pointer"
                        >
                          <LockOpen className="w-3.5 h-3.5" />
                          <span>Unlock</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
