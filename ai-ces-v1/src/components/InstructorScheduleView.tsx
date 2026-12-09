import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Clock,
  Download,
  FileSpreadsheet,
  Info,
  List,
  Search,
  Table2,
  User,
  Users,
} from 'lucide-react';
import type {
  AuthUser,
  DayPattern,
  ExportView,
  Instructor,
  Room,
  ScheduleBlock,
  Semester,
  Subject,
} from '../types/aices';
import {
  LUNCH_END_SLOT,
  LUNCH_START_SLOT,
  MAX_SLOT,
  MIN_SLOT,
  slotToTimeStr,
} from '../utils/slots';

const DAY_LABELS: Record<DayPattern, string> = {
  MTH: 'Mon / Thu',
  TF: 'Tue / Fri',
  W: 'Wednesday',
  S: 'Saturday',
};

interface InstructorScheduleViewProps {
  currentUser: AuthUser;
  finalizedSemesters: Semester[];
  activeSemesterId: string;
  onSelectSemester: (semesterId: string) => void;
  blocks: ScheduleBlock[];
  instructors: Instructor[];
  rooms: Room[];
  subjects: Subject[];
  isLoading: boolean;
  onExport: (
    semesterId: string,
    view: ExportView,
    dayPattern?: string,
    instructorId?: string
  ) => Promise<void>;
}

const DAY_ORDER: DayPattern[] = ['MTH', 'TF', 'W', 'S'];

export const InstructorScheduleView: React.FC<InstructorScheduleViewProps> = ({
  currentUser,
  finalizedSemesters,
  activeSemesterId,
  onSelectSemester,
  blocks,
  instructors,
  rooms,
  subjects,
  isLoading,
  onExport,
}) => {
  const linkedInstructorId = currentUser.linked_instructor_id;
  const [scope, setScope] = useState<'mine' | 'all'>(linkedInstructorId ? 'mine' : 'all');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [dayFilter, setDayFilter] = useState<DayPattern | 'ALL'>('ALL');
  const [search, setSearch] = useState('');

  const instructorMap = useMemo(() => {
    const map = new Map<string, Instructor>();
    instructors.forEach((i) => map.set(i.instructor_id, i));
    return map;
  }, [instructors]);

  const subjectMap = useMemo(() => {
    const map = new Map<string, Subject>();
    subjects.forEach((s) => map.set(s.subject_code.toUpperCase(), s));
    return map;
  }, [subjects]);

  const linkedInstructor = linkedInstructorId
    ? instructorMap.get(linkedInstructorId)
    : undefined;

  const activeSemester = finalizedSemesters.find(
    (s) => s.semester_id === activeSemesterId
  );

  const myBlocks = useMemo(() => {
    if (!linkedInstructorId) return [];
    return blocks.filter((b) => b.instructor_id === linkedInstructorId);
  }, [blocks, linkedInstructorId]);

  const scopedBlocks = useMemo(() => {
    const base = scope === 'mine' ? myBlocks : blocks;
    const q = search.trim().toLowerCase();
    return base
      .filter((blk) => {
        if (dayFilter !== 'ALL' && blk.day_pattern !== dayFilter) return false;
        if (!q) return true;
        const insName = instructorMap.get(blk.instructor_id)?.name ?? '';
        const subjNames = blk.subject_codes
          .map((c) => subjectMap.get(c.toUpperCase())?.subject_name ?? '')
          .join(' ');
        return (
          blk.subject_codes.join(' ').toLowerCase().includes(q) ||
          blk.section_codes.join(' ').toLowerCase().includes(q) ||
          blk.room_code.toLowerCase().includes(q) ||
          insName.toLowerCase().includes(q) ||
          subjNames.toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          DAY_ORDER.indexOf(a.day_pattern) - DAY_ORDER.indexOf(b.day_pattern) ||
          a.start_slot - b.start_slot ||
          a.room_code.localeCompare(b.room_code)
      );
  }, [blocks, dayFilter, instructorMap, myBlocks, scope, search, subjectMap]);

  const myTotalUnits = useMemo(() => {
    return myBlocks.reduce((sum, blk) => {
      const firstCode = blk.subject_codes[0]?.toUpperCase();
      const subj = firstCode ? subjectMap.get(firstCode) : undefined;
      return sum + (subj ? subj.total_units : 3);
    }, 0);
  }, [myBlocks, subjectMap]);

  const myWeeklyHours = useMemo(() => {
    return myBlocks.reduce((sum, blk) => {
      const durationHours = (blk.end_slot - blk.start_slot) * 0.5;
      const multiplier = blk.day_pattern === 'MTH' || blk.day_pattern === 'TF' ? 2 : 1;
      return sum + durationHours * multiplier;
    }, 0);
  }, [myBlocks]);

  const activeRoomsInGrid = useMemo(() => {
    const roomCodes = new Set(scopedBlocks.map((b) => b.room_code));
    const ordered = rooms
      .map((r) => r.room_code)
      .filter((rc) => roomCodes.has(rc));
    scopedBlocks.forEach((b) => {
      if (!ordered.includes(b.room_code)) ordered.push(b.room_code);
    });
    return ordered;
  }, [rooms, scopedBlocks]);

  const gridDay: DayPattern = dayFilter === 'ALL' ? 'MTH' : dayFilter;
  const gridBlocks = useMemo(
    () => scopedBlocks.filter((b) => b.day_pattern === gridDay),
    [gridDay, scopedBlocks]
  );

  // Empty State: No Finalized Semesters Published Yet
  if (!isLoading && finalizedSemesters.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-2xl mx-auto mt-6">
        <div className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 text-slate-500 flex items-center justify-center mx-auto">
          <Calendar className="w-5 h-5" />
        </div>
        <h2 className="mt-4 text-base font-bold text-slate-900">
          No Finalized Schedules Published Yet
        </h2>
        <p className="mt-2 text-xs text-slate-600 leading-relaxed max-w-md mx-auto">
          Draft and in-progress schedules are only visible to CCS schedulers. Once a
          semester schedule is marked as <span className="font-semibold">Finalized</span>{' '}
          in the Schedule Library, your official teaching schedule will appear here
          automatically.
        </p>
      </div>
    );
  }

  const exportInstructorFilter =
    scope === 'mine' && linkedInstructorId ? linkedInstructorId : undefined;

  return (
    <div className="space-y-5">
      {/* Top Banner & Export Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              Finalized Teaching Schedule
            </h2>
            {activeSemester && (
              <span className="px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                Finalized
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Read-only view of official published CCS class schedules
            {linkedInstructor ? ` · Linked Faculty: ${linkedInstructor.name}` : ''}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Finalized semester"
            value={activeSemesterId}
            onChange={(e) => onSelectSemester(e.target.value)}
            className="h-9 px-2.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
          >
            {finalizedSemesters.map((sem) => (
              <option key={sem.semester_id} value={sem.semester_id}>
                AY {sem.academic_year} · {sem.semester} (Finalized)
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!activeSemesterId}
            onClick={() =>
              void onExport(activeSemesterId, 'class_list', 'ALL', exportInstructorFilter)
            }
            className="h-9 px-3 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>Class List (.CSV)</span>
          </button>

          <button
            type="button"
            disabled={!activeSemesterId}
            onClick={() =>
              void onExport(
                activeSemesterId,
                'matrix',
                dayFilter === 'ALL' ? 'ALL' : dayFilter,
                exportInstructorFilter
              )
            }
            className="h-9 px-3 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Schedule Matrix (.XLSX)</span>
          </button>
        </div>
      </div>

      {/* Unlinked Instructor Advisory */}
      {!linkedInstructorId && (
        <div className="px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            Your account is not linked to a faculty profile in Master Data yet. You can
            browse all finalized classes below, or ask an Administrator to link your
            instructor ID for personal schedule filtering.
          </span>
        </div>
      )}

      {/* Faculty Teaching Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3.5 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-medium text-slate-500">
              My Assigned Classes
            </div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {myBlocks.length}
            </div>
          </div>
          <BookOpen className="w-5 h-5 text-teal-700/70 shrink-0" />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3.5 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-medium text-slate-500">
              My Teaching Load
            </div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {myTotalUnits}{' '}
              <span className="text-xs font-sans font-normal text-slate-500">
                units · {myWeeklyHours.toFixed(1)} hrs/wk
              </span>
            </div>
          </div>
          <Clock className="w-5 h-5 text-teal-700/70 shrink-0" />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3.5 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-medium text-slate-500">
              Total Finalized Department Classes
            </div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {blocks.length}
            </div>
          </div>
          <Users className="w-5 h-5 text-slate-400 shrink-0" />
        </div>
      </div>

      {/* Scope, Day Pattern, Search & View Mode Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* My Schedule vs All Classes Toggle */}
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              disabled={!linkedInstructorId}
              onClick={() => setScope('mine')}
              className={`h-8 px-3 text-xs font-semibold rounded inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                scope === 'mine'
                  ? 'bg-white text-teal-800 shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <User className="w-3.5 h-3.5 shrink-0" />
              <span>My Teaching Schedule</span>
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`h-8 px-3 text-xs font-semibold rounded inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                scope === 'all'
                  ? 'bg-white text-teal-800 shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>All Finalized Classes</span>
            </button>
          </div>

          {/* Day Pattern Filter */}
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
            {(['ALL', 'MTH', 'TF', 'W', 'S'] as const).map((dp) => (
              <button
                key={dp}
                type="button"
                onClick={() => setDayFilter(dp)}
                className={`h-8 px-2.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  dayFilter === dp
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {dp === 'ALL' ? 'All Days' : dp === 'MTH' ? 'M-TH' : dp === 'TF' ? 'T-F' : dp}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search subject, section, room..."
              className="w-full h-9 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`h-8 px-2.5 text-xs font-semibold rounded inline-flex items-center gap-1 cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Class List View"
            >
              <List className="w-3.5 h-3.5" />
              <span className="hidden md:inline">List</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (dayFilter === 'ALL') setDayFilter('MTH');
                setViewMode('grid');
              }}
              className={`h-8 px-2.5 text-xs font-semibold rounded inline-flex items-center gap-1 cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Room Timetable Grid"
            >
              <Table2 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Timetable</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Content: Class List Table OR Read-Only Timetable Grid */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="h-10 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : viewMode === 'list' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-4">Day Pattern</th>
                  <th className="py-2.5 px-4">Time</th>
                  <th className="py-2.5 px-4">Subject</th>
                  <th className="py-2.5 px-4">Section(s)</th>
                  <th className="py-2.5 px-4">Room</th>
                  <th className="py-2.5 px-4">Instructor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {scopedBlocks.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 px-4 text-center text-slate-500">
                      {scope === 'mine'
                        ? 'No classes are currently assigned to your faculty profile for this finalized term.'
                        : 'No finalized classes match your current filter.'}
                    </td>
                  </tr>
                ) : (
                  scopedBlocks.map((blk) => {
                    const primaryCode = blk.subject_codes[0]?.toUpperCase();
                    const subj = primaryCode ? subjectMap.get(primaryCode) : undefined;
                    const insName =
                      instructorMap.get(blk.instructor_id)?.name ?? blk.instructor_id;
                    const isMine =
                      linkedInstructorId && blk.instructor_id === linkedInstructorId;

                    return (
                      <tr
                        key={blk.block_id}
                        className={`hover:bg-slate-50/80 ${
                          isMine && scope === 'all' ? 'bg-teal-50/30' : ''
                        }`}
                      >
                        <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">
                          {DAY_LABELS[blk.day_pattern]}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {slotToTimeStr(blk.start_slot)} – {slotToTimeStr(blk.end_slot)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono font-semibold text-slate-900">
                            {blk.subject_codes.join(' / ')}
                          </div>
                          {subj && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {subj.subject_name}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-800">
                          {blk.section_codes.join(', ')}
                        </td>
                        <td className="py-3 px-4 font-mono font-semibold text-teal-800 whitespace-nowrap">
                          {blk.room_code}
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          {insName}
                          {isMine && scope === 'all' && (
                            <span className="ml-1.5 text-[10px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded">
                              You
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800">
              {DAY_LABELS[gridDay]} — Read-Only Room Timetable
            </span>
            <span className="text-[11px] text-slate-500">
              12:00 PM – 01:00 PM fixed institutional lunch break
            </span>
          </div>
          {gridBlocks.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-slate-500">
              No finalized classes scheduled on {DAY_LABELS[gridDay]} for the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="py-2 px-3 text-left font-semibold text-slate-600 border-r border-slate-200 w-36 whitespace-nowrap">
                      Time Slot
                    </th>
                    {activeRoomsInGrid.map((rc) => (
                      <th
                        key={rc}
                        className="py-2 px-3 text-center font-mono font-semibold text-slate-800 border-r border-slate-200 min-w-[170px]"
                      >
                        {rc}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: MAX_SLOT - MIN_SLOT }, (_, idx) => {
                    const slot = MIN_SLOT + idx;
                    if (slot === LUNCH_START_SLOT) {
                      return (
                        <tr
                          key="lunch-break"
                          className="bg-amber-50/80 border-y border-amber-200"
                        >
                          <td className="py-2 px-3 font-mono text-[11px] font-semibold text-amber-900 border-r border-amber-200 whitespace-nowrap">
                            12:00 PM – 01:00 PM
                          </td>
                          <td
                            colSpan={activeRoomsInGrid.length}
                            className="py-2 px-3 text-center text-[11px] font-semibold tracking-wider uppercase text-amber-800"
                          >
                            LUNCH BREAK (12:00 PM – 1:00 PM)
                          </td>
                        </tr>
                      );
                    }
                    if (slot > LUNCH_START_SLOT && slot < LUNCH_END_SLOT) {
                      return null;
                    }

                    return (
                      <tr key={slot} className="border-b border-slate-100">
                        <td className="py-1.5 px-3 font-mono text-[11px] tabular-nums text-slate-500 border-r border-slate-200 whitespace-nowrap bg-slate-50/40">
                          {slotToTimeStr(slot)} – {slotToTimeStr(slot + 1)}
                        </td>
                        {activeRoomsInGrid.map((rc) => {
                          const starting = gridBlocks.find(
                            (b) => b.room_code === rc && b.start_slot === slot
                          );
                          if (starting) {
                            const span = starting.end_slot - starting.start_slot;
                            const insName =
                              instructorMap.get(starting.instructor_id)?.name ??
                              starting.instructor_id;
                            return (
                              <td
                                key={rc}
                                rowSpan={span}
                                className="p-1.5 border-r border-slate-200 align-top bg-teal-50/70"
                              >
                                <div className="rounded-md bg-white border border-teal-200 p-2 h-full space-y-0.5">
                                  <div className="font-mono font-bold text-slate-900 text-[11px]">
                                    {starting.subject_codes.join(' / ')}
                                  </div>
                                  <div className="text-[11px] font-medium text-teal-800">
                                    {starting.section_codes.join(', ')}
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    {insName}
                                  </div>
                                </div>
                              </td>
                            );
                          }
                          const covered = gridBlocks.some(
                            (b) =>
                              b.room_code === rc &&
                              b.start_slot < slot &&
                              slot < b.end_slot
                          );
                          if (covered) return null;
                          return (
                            <td key={rc} className="py-1.5 px-2 border-r border-slate-100" />
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
