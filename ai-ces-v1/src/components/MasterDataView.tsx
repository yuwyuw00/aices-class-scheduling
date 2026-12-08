import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import {
  SUBJECT_AREAS,
  inferSubjectArea,
  type DayPattern,
  type EmploymentType,
  type Instructor,
  type InstructorLoadSummary,
  type OfferingProgram,
  type Room,
  type RoomType,
  type SectionOffering,
  type Subject,
  type SubjectArea,
  type TimeWindow,
} from '../types/aices';
import {
  ALL_END_SLOTS,
  ALL_START_SLOTS,
  DAY_PATTERNS,
  DAY_PATTERN_LABELS,
  MAX_SLOT,
  formatTime12h,
  slotTo24hStr,
  slotToTimeStr,
  timeStrToSlot,
} from '../utils/slots';

interface MasterDataViewProps {
  semesterId: string;
  instructors: Instructor[];
  instructorLoads: Record<string, InstructorLoadSummary>;
  rooms: Room[];
  subjects: Subject[];
  offerings: SectionOffering[];
  onCreateInstructor: (
    payload: Omit<
      Instructor,
      'id' | 'current_loads' | 'current_units' | 'is_extra_load' | 'max_regular_units'
    >
  ) => Promise<void>;
  onUpdateInstructor: (instructorId: string, patch: Partial<Instructor>) => Promise<void>;
  onDeleteInstructor: (instructorId: string) => Promise<void>;
  onCreateRoom: (payload: Omit<Room, 'id'>) => Promise<void>;
  onUpdateRoom: (roomCode: string, patch: Partial<Room>) => Promise<void>;
  onDeleteRoom: (roomCode: string) => Promise<void>;
  onCreateSubject: (payload: Omit<Subject, 'id'>) => Promise<void>;
  onUpdateSubject: (subjectCode: string, patch: Partial<Subject>) => Promise<void>;
  onDeleteSubject: (subjectCode: string) => Promise<void>;
  onCreateOffering: (payload: Omit<SectionOffering, 'id' | 'section_code'>) => Promise<void>;
  onDeleteOffering: (offeringId: string) => Promise<void>;
}

interface EditableTimeWindow extends TimeWindow {
  key: string;
}

let windowKeySeq = 0;
function nextWindowKey(): string {
  windowKeySeq += 1;
  return `win-${windowKeySeq}`;
}

function buildEditableWindows(instructor?: Instructor): EditableTimeWindow[] {
  if (!instructor) {
    return (['MTH', 'TF', 'W'] as DayPattern[]).map((day_pattern) => ({
      key: nextWindowKey(),
      day_pattern,
      start_time: '07:00',
      end_time: '21:00',
    }));
  }
  const sourceWindows =
    instructor.preferred_time_windows && instructor.preferred_time_windows.length > 0
      ? instructor.preferred_time_windows
      : instructor.available_days.map((day_pattern) => ({
          day_pattern,
          start_time: '07:00',
          end_time: '21:00',
        }));

  return sourceWindows.map((w) => ({
    key: nextWindowKey(),
    day_pattern: w.day_pattern,
    start_time: slotTo24hStr(timeStrToSlot(w.start_time)),
    end_time: slotTo24hStr(timeStrToSlot(w.end_time)),
  }));
}

function groupAvailabilityForDisplay(ins: Instructor): Array<{ day: DayPattern; ranges: string }> {
  const raw =
    ins.preferred_time_windows && ins.preferred_time_windows.length > 0
      ? ins.preferred_time_windows
      : ins.available_days.map((day_pattern) => ({
          day_pattern,
          start_time: '07:00',
          end_time: '21:00',
        }));

  const grouped: Array<{ day: DayPattern; ranges: string }> = [];
  for (const day of DAY_PATTERNS) {
    const dayWins = raw
      .filter((w) => w.day_pattern === day)
      .sort((a, b) => timeStrToSlot(a.start_time) - timeStrToSlot(b.start_time));
    if (dayWins.length > 0) {
      const ranges = dayWins
        .map((w) => `${formatTime12h(w.start_time)}–${formatTime12h(w.end_time)}`)
        .join(', ');
      grouped.push({ day, ranges });
    }
  }
  return grouped;
}

export const MasterDataView: React.FC<MasterDataViewProps> = ({
  semesterId,
  instructors,
  instructorLoads,
  rooms,
  subjects,
  offerings,
  onCreateInstructor,
  onUpdateInstructor,
  onDeleteInstructor,
  onCreateRoom,
  onUpdateRoom,
  onDeleteRoom,
  onCreateSubject,
  onUpdateSubject,
  onDeleteSubject,
  onCreateOffering,
  onDeleteOffering,
}) => {
  const [activeTab, setActiveTab] = useState<'instructors' | 'rooms' | 'subjects'>('instructors');
  const [subjectSubTab, setSubjectSubTab] = useState<'catalog' | 'offerings'>('catalog');
  const [search, setSearch] = useState('');
  const [empFilter, setEmpFilter] = useState<'ALL' | EmploymentType>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Instructor form state
  const [insId, setInsId] = useState('');
  const [insName, setInsName] = useState('');
  const [insEmp, setInsEmp] = useState<EmploymentType>('Full-Time');
  const [insMaxLoads, setInsMaxLoads] = useState<number>(8);
  const [insWindows, setInsWindows] = useState<EditableTimeWindow[]>(() => buildEditableWindows());
  const [insForte, setInsForte] = useState('CSM121N, ICT121N');

  // Room form state
  const [rmCode, setRmCode] = useState('');
  const [rmType, setRmType] = useState<RoomType>('Laboratory');
  const [rmCap, setRmCap] = useState(40);

  // Subject form state
  const [subCode, setSubCode] = useState('');
  const [subName, setSubName] = useState('');
  const [subArea, setSubArea] = useState<SubjectArea>('College of Computer Studies');
  const [subAreaManual, setSubAreaManual] = useState(false);
  const [subLec, setSubLec] = useState(2);
  const [subLab, setSubLab] = useState(1);
  const [subHrs, setSubHrs] = useState<2 | 3 | 5>(5);
  const [subIsPe, setSubIsPe] = useState(false);
  const [subEquiv, setSubEquiv] = useState('');

  // Offering form state
  const [offSubj, setOffSubj] = useState(subjects[0]?.subject_code || 'CSM121N');
  const [offProg, setOffProg] = useState<OfferingProgram>('BSCS');
  const [offYear, setOffYear] = useState(1);
  const [offSec, setOffSec] = useState<'A' | 'B' | 'C'>('A');
  const [offSize, setOffSize] = useState<string>('');

  const q = search.trim().toLowerCase();

  const filteredInstructors = useMemo(
    () =>
      instructors.filter((ins) => {
        if (empFilter !== 'ALL' && ins.employment_type !== empFilter) return false;
        if (!q) return true;
        return (
          ins.name.toLowerCase().includes(q) ||
          ins.instructor_id.toLowerCase().includes(q) ||
          ins.subject_forte.some((f) => f.toLowerCase().includes(q)) ||
          ins.available_days.some((d) => d.toLowerCase().includes(q))
        );
      }),
    [instructors, empFilter, q]
  );

  const filteredRooms = useMemo(
    () =>
      rooms.filter(
        (r) =>
          !q || r.room_code.toLowerCase().includes(q) || r.room_type.toLowerCase().includes(q)
      ),
    [rooms, q]
  );

  const filteredSubjects = useMemo(
    () =>
      subjects.filter(
        (s) =>
          !q ||
          s.subject_code.toLowerCase().includes(q) ||
          s.subject_name.toLowerCase().includes(q) ||
          s.subject_area.toLowerCase().includes(q)
      ),
    [subjects, q]
  );

  const filteredOfferings = useMemo(
    () =>
      offerings.filter(
        (o) =>
          !q ||
          o.subject_code.toLowerCase().includes(q) ||
          o.section_code.toLowerCase().includes(q) ||
          o.program.toLowerCase().includes(q)
      ),
    [offerings, q]
  );

  // ---- Instructor Day + Time Window Builder helpers ----
  const isDayEnabled = (day: DayPattern) => insWindows.some((w) => w.day_pattern === day);

  const toggleAvailabilityDay = (day: DayPattern) => {
    setInsWindows((prev) => {
      const exists = prev.some((w) => w.day_pattern === day);
      if (exists) {
        return prev.filter((w) => w.day_pattern !== day);
      }
      return [
        ...prev,
        {
          key: nextWindowKey(),
          day_pattern: day,
          start_time: '07:00',
          end_time: '21:00',
        },
      ];
    });
  };

  const addWindowForDay = (day: DayPattern) => {
    setInsWindows((prev) => {
      const dayWins = prev
        .filter((w) => w.day_pattern === day)
        .sort((a, b) => timeStrToSlot(a.start_time) - timeStrToSlot(b.start_time));
      const lastEndSlot =
        dayWins.length > 0 ? timeStrToSlot(dayWins[dayWins.length - 1].end_time) : 0;

      // Pick a sensible non-overlapping split-shift default (e.g. 5:00 PM–9:00 PM)
      let startSlot = 20; // 05:00 PM
      let endSlot = MAX_SLOT; // 09:00 PM
      if (lastEndSlot < 20) {
        startSlot = Math.max(lastEndSlot + 2, 20);
        if (startSlot >= MAX_SLOT) startSlot = Math.min(lastEndSlot, MAX_SLOT - 2);
        endSlot = MAX_SLOT;
      } else if (lastEndSlot < MAX_SLOT - 1) {
        startSlot = lastEndSlot;
        endSlot = MAX_SLOT;
      } else {
        startSlot = 0; // 07:00 AM
        endSlot = 6; // 10:00 AM
      }

      return [
        ...prev,
        {
          key: nextWindowKey(),
          day_pattern: day,
          start_time: slotTo24hStr(startSlot),
          end_time: slotTo24hStr(endSlot),
        },
      ];
    });
  };

  const updateWindowField = (key: string, field: 'start_time' | 'end_time', next24h: string) => {
    setInsWindows((prev) =>
      prev.map((w) => {
        if (w.key !== key) return w;
        if (field === 'start_time') {
          const nextStartSlot = timeStrToSlot(next24h);
          const curEndSlot = timeStrToSlot(w.end_time);
          const adjustedEnd =
            curEndSlot <= nextStartSlot
              ? slotTo24hStr(Math.min(MAX_SLOT, nextStartSlot + 2))
              : w.end_time;
          return { ...w, start_time: next24h, end_time: adjustedEnd };
        }
        return { ...w, end_time: next24h };
      })
    );
  };

  const removeWindowByKey = (key: string) => {
    setInsWindows((prev) => prev.filter((w) => w.key !== key));
  };

  // ---- Modal Open Handlers ----
  const handleOpenAdd = () => {
    setFormError(null);
    setModalMode('create');
    setEditingKey(null);
    setInsId(`INS-${String(instructors.length + 1).padStart(2, '0')}`);
    setInsName('');
    setInsEmp('Full-Time');
    setInsMaxLoads(8);
    setInsWindows(buildEditableWindows());
    setInsForte('CSM121N, ICT121N');

    setRmCode('');
    setRmType('Laboratory');
    setRmCap(40);

    setSubCode('');
    setSubName('');
    setSubArea('College of Computer Studies');
    setSubAreaManual(false);
    setSubLec(2);
    setSubLab(1);
    setSubHrs(5);
    setSubIsPe(false);
    setSubEquiv('');

    setOffSubj(subjects[0]?.subject_code || 'CSM121N');
    setOffSize('');
    setModalOpen(true);
  };

  const handleOpenEditInstructor = (ins: Instructor) => {
    setFormError(null);
    setModalMode('edit');
    setEditingKey(ins.instructor_id);
    setInsId(ins.instructor_id);
    setInsName(ins.name);
    setInsEmp(ins.employment_type);
    setInsMaxLoads(ins.max_regular_loads);
    setInsWindows(buildEditableWindows(ins));
    setInsForte(ins.subject_forte.join(', '));
    setModalOpen(true);
  };

  const handleOpenEditRoom = (room: Room) => {
    setFormError(null);
    setModalMode('edit');
    setEditingKey(room.room_code);
    setRmCode(room.room_code);
    setRmType(room.room_type);
    setRmCap(room.student_capacity);
    setModalOpen(true);
  };

  const handleOpenEditSubject = (subj: Subject) => {
    setFormError(null);
    setModalMode('edit');
    setEditingKey(subj.subject_code);
    setSubCode(subj.subject_code);
    setSubName(subj.subject_name);
    setSubArea(subj.subject_area);
    setSubAreaManual(true);
    setSubLec(subj.lec_units);
    setSubLab(subj.lab_units);
    setSubHrs(subj.weekly_hours);
    setSubIsPe(subj.is_pe_or_gym);
    setSubEquiv(subj.mergeable_equivalents.join(', '));
    setModalOpen(true);
  };

  const handleSubmitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (activeTab === 'instructors') {
      if (insWindows.length === 0) {
        setFormError('Enable at least one available day and time window.');
        return;
      }
      for (const w of insWindows) {
        const ws = timeStrToSlot(w.start_time);
        const we = timeStrToSlot(w.end_time);
        if (we <= ws) {
          setFormError(
            `Invalid time window on ${w.day_pattern}: End Time must be strictly after Start Time.`
          );
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      if (activeTab === 'instructors') {
        const cleanWindows: TimeWindow[] = DAY_PATTERNS.flatMap((day) =>
          insWindows
            .filter((w) => w.day_pattern === day)
            .sort((a, b) => timeStrToSlot(a.start_time) - timeStrToSlot(b.start_time))
            .map(({ day_pattern, start_time, end_time }) => ({
              day_pattern,
              start_time,
              end_time,
            }))
        );
        const derivedDays: DayPattern[] = DAY_PATTERNS.filter((d) =>
          cleanWindows.some((w) => w.day_pattern === d)
        );
        const normalizedMaxLoads =
          insEmp === 'Part-Time' ? Math.min(insMaxLoads, 5) : Math.max(1, insMaxLoads);
        const forteList = insForte
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);

        if (modalMode === 'edit' && editingKey) {
          await onUpdateInstructor(editingKey, {
            name: insName.trim(),
            employment_type: insEmp,
            max_regular_loads: normalizedMaxLoads,
            allow_extra_load: insEmp === 'Full-Time',
            subject_forte: forteList,
            available_days: derivedDays,
            preferred_time_windows: cleanWindows,
          });
        } else {
          await onCreateInstructor({
            instructor_id: insId.trim().toUpperCase(),
            name: insName.trim(),
            employment_type: insEmp,
            max_regular_loads: normalizedMaxLoads,
            allow_extra_load: insEmp === 'Full-Time',
            subject_forte: forteList,
            available_days: derivedDays,
            preferred_time_windows: cleanWindows,
          });
        }
      } else if (activeTab === 'rooms') {
        if (modalMode === 'edit' && editingKey) {
          await onUpdateRoom(editingKey, {
            room_type: rmType,
            student_capacity: rmCap,
          });
        } else {
          await onCreateRoom({
            room_code: rmCode.trim().toUpperCase(),
            room_type: rmType,
            student_capacity: rmCap,
          });
        }
      } else if (subjectSubTab === 'catalog') {
        const effectiveLab = subIsPe ? 0 : subLab;
        const equivList = subEquiv
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
        const payload = {
          subject_name: subName.trim(),
          subject_area: subArea,
          lec_units: subLec,
          lab_units: effectiveLab,
          total_units: subLec + effectiveLab,
          weekly_hours: subHrs,
          requires_lab: effectiveLab > 0,
          is_pe_or_gym: subIsPe,
          mergeable_equivalents: equivList,
        };
        if (modalMode === 'edit' && editingKey) {
          await onUpdateSubject(editingKey, payload);
        } else {
          await onCreateSubject({
            subject_code: subCode.trim().toUpperCase(),
            ...payload,
          });
        }
      } else {
        const parsedSize = offSize.trim() !== '' ? Number(offSize) : null;
        if (parsedSize !== null && (Number.isNaN(parsedSize) || parsedSize < 1 || parsedSize > 200)) {
          setFormError('Enrollee Size must be between 1 and 200 (or left blank).');
          setSubmitting(false);
          return;
        }
        const offId = `OFF-${semesterId}-${offProg}${offYear}${offSec}-${offSubj}-${Date.now()
          .toString()
          .slice(-4)}`;
        await onCreateOffering({
          offering_id: offId,
          semester_id: semesterId,
          subject_code: offSubj,
          program: offProg,
          year_level: offYear,
          section: offSec,
          enrollee_size: parsedSize,
          is_locked: false,
          merge_group_id: null,
        });
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save record.');
    } finally {
      setSubmitting(false);
    }
  };

  const modalEntityLabel =
    activeTab === 'instructors'
      ? 'Instructor'
      : activeTab === 'rooms'
        ? 'Room'
        : subjectSubTab === 'catalog'
          ? 'Subject'
          : 'Section Offering';

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => setActiveTab('instructors')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'instructors'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Instructors ({instructors.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rooms')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'rooms'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Rooms ({rooms.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('subjects')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'subjects'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Subjects &amp; Offerings ({subjects.length} / {offerings.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end">
          {activeTab === 'instructors' && (
            <select
              aria-label="Filter employment type"
              value={empFilter}
              onChange={(e) => setEmpFilter(e.target.value as 'ALL' | EmploymentType)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              <option value="ALL">All Faculty</option>
              <option value="Full-Time">Full-Time (8 Regular)</option>
              <option value="Part-Time">Part-Time (5 Max)</option>
            </select>
          )}

          {activeTab === 'subjects' && (
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md text-xs">
              <button
                type="button"
                onClick={() => setSubjectSubTab('catalog')}
                className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                  subjectSubTab === 'catalog'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Subjects ({subjects.length})
              </button>
              <button
                type="button"
                onClick={() => setSubjectSubTab('offerings')}
                className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                  subjectSubTab === 'offerings'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Offerings ({offerings.length})
              </button>
            </div>
          )}

          <div className="relative w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${activeTab}...`}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <button
            type="button"
            onClick={handleOpenAdd}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add {modalEntityLabel}</span>
          </button>
        </div>
      </div>

      {/* Instructors Table with Day + Time Windows, Unit Load Progress Bars, Edit & Delete */}
      {activeTab === 'instructors' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Instructor</th>
                  <th className="py-3 px-4">Availability Windows</th>
                  <th className="py-3 px-4">Subject Forte</th>
                  <th className="py-3 px-4 w-60">Teaching Load &amp; Units</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInstructors.map((ins) => {
                  const summary = instructorLoads[ins.instructor_id];
                  const curLoads = summary?.current_loads ?? ins.current_loads ?? 0;
                  const curUnits = summary?.current_units ?? ins.current_units ?? 0;
                  const maxLoads = ins.max_regular_loads;
                  const maxUnits = maxLoads * 3;
                  const isExtra = curLoads > maxLoads || curUnits > maxUnits;
                  const isPtViolation = isExtra && ins.employment_type === 'Part-Time';
                  const pct = Math.min(100, Math.round((curUnits / Math.max(1, maxUnits)) * 100));
                  const availRows = groupAvailabilityForDisplay(ins);

                  return (
                    <tr key={ins.instructor_id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4 font-mono text-slate-500 whitespace-nowrap">
                        {ins.instructor_id}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{ins.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {ins.employment_type} · Cap {maxLoads} loads ({maxUnits}u)
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="space-y-1 font-mono text-[11px] tabular-nums text-slate-700">
                          {availRows.map((row) => (
                            <div key={row.day} className="whitespace-nowrap">
                              <span className="font-semibold text-slate-900 inline-block w-8">
                                {row.day}
                              </span>
                              <span className="text-slate-600">{row.ranges}</span>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600 max-w-xs">
                        {ins.subject_forte.join(', ')}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums mb-1">
                          <span className="font-semibold text-slate-800">
                            {curLoads}/{maxLoads} loads · {curUnits}/{maxUnits}u
                          </span>
                          {isExtra && (
                            <span
                              className={`font-sans font-semibold ${
                                isPtViolation ? 'text-rose-700' : 'text-amber-700'
                              }`}
                            >
                              {isPtViolation ? 'Cap Exceeded' : 'Extra Load'}
                            </span>
                          )}
                        </div>
                        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            style={{ width: `${pct}%` }}
                            className={`h-full rounded-full transition-all ${
                              isPtViolation
                                ? 'bg-rose-600'
                                : isExtra
                                  ? 'bg-amber-500'
                                  : 'bg-teal-600'
                            }`}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenEditInstructor(ins)}
                            aria-label={`Edit ${ins.name}`}
                            title={`Edit ${ins.name}`}
                            className="p-1.5 text-slate-400 hover:text-teal-700 hover:bg-teal-50 rounded cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteInstructor(ins.instructor_id)}
                            aria-label={`Delete ${ins.name}`}
                            title={`Delete ${ins.name}`}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Rooms Table */}
      {activeTab === 'rooms' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Room Code</th>
                  <th className="py-3 px-4">Classification</th>
                  <th className="py-3 px-4 text-right">Student Capacity</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRooms.map((r) => (
                  <tr key={r.room_code} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                      {r.room_code}
                    </td>
                    <td className="py-3 px-4 text-slate-700">{r.room_type}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800">
                      {r.student_capacity}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenEditRoom(r)}
                          aria-label={`Edit ${r.room_code}`}
                          title={`Edit ${r.room_code}`}
                          className="p-1.5 text-slate-400 hover:text-teal-700 hover:bg-teal-50 rounded cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRoom(r.room_code)}
                          aria-label={`Delete ${r.room_code}`}
                          title={`Delete ${r.room_code}`}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Subjects / Offerings Tables */}
      {activeTab === 'subjects' && subjectSubTab === 'catalog' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Subject Title</th>
                  <th className="py-3 px-4">Subject Area</th>
                  <th className="py-3 px-4 text-right">Units (Lec/Lab)</th>
                  <th className="py-3 px-4 text-right">Hrs/Wk</th>
                  <th className="py-3 px-4">Facility &amp; Merge Equivalents</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSubjects.map((s) => (
                  <tr key={s.subject_code} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                      {s.subject_code}
                    </td>
                    <td className="py-3 px-4 text-slate-800">{s.subject_name}</td>
                    <td className="py-3 px-4 text-slate-700">{s.subject_area}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {s.total_units} ({s.lec_units}/{s.lab_units})
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {s.weekly_hours}h
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {s.is_pe_or_gym
                        ? 'Gymnasium (M-GYM)'
                        : s.requires_lab
                          ? 'Laboratory'
                          : 'Lecture'}
                      {s.mergeable_equivalents.length > 0 && (
                        <span className="font-mono text-violet-700 ml-2">
                          · Equiv: {s.mergeable_equivalents.join(', ')}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenEditSubject(s)}
                          aria-label={`Edit ${s.subject_code}`}
                          title={`Edit ${s.subject_code}`}
                          className="p-1.5 text-slate-400 hover:text-teal-700 hover:bg-teal-50 rounded cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSubject(s.subject_code)}
                          aria-label={`Delete ${s.subject_code}`}
                          title={`Delete ${s.subject_code}`}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'subjects' && subjectSubTab === 'offerings' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Section</th>
                  <th className="py-3 px-4">Subject Code</th>
                  <th className="py-3 px-4 text-right">Enrollees</th>
                  <th className="py-3 px-4">Merge Group</th>
                  <th className="py-3 px-4">Lock Flag</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredOfferings.map((o) => (
                  <tr key={o.offering_id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-semibold text-slate-900">{o.section_code}</td>
                    <td className="py-3 px-4 font-mono text-slate-800">{o.subject_code}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800">
                      {o.enrollee_size ?? '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-violet-700">
                      {o.merge_group_id ?? '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {o.is_locked ? 'Pre-Locked' : 'Standard'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteOffering(o.offering_id)}
                        aria-label={`Delete offering ${o.offering_id}`}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Record Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            className={`w-full ${
              activeTab === 'instructors' ? 'max-w-xl' : 'max-w-md'
            } max-h-[90vh] flex flex-col bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden`}
          >
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="text-sm font-bold text-slate-900">
                {modalMode === 'edit' ? 'Edit' : 'Add'} {modalEntityLabel}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitModal}
              className="p-5 space-y-4 text-xs overflow-y-auto flex-1"
            >
              {formError && (
                <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-800">
                  {formError}
                </div>
              )}

              {activeTab === 'instructors' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Instructor ID{' '}
                        {modalMode === 'edit' && (
                          <span className="text-slate-400 font-normal">(locked)</span>
                        )}
                      </label>
                      <input
                        required
                        disabled={modalMode === 'edit'}
                        value={insId}
                        onChange={(e) => setInsId(e.target.value)}
                        className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Employment</label>
                      <select
                        value={insEmp}
                        onChange={(e) => {
                          const next = e.target.value as EmploymentType;
                          setInsEmp(next);
                          setInsMaxLoads(next === 'Part-Time' ? 5 : 8);
                        }}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="Full-Time">Full-Time</option>
                        <option value="Part-Time">Part-Time</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Max Regular Loads
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={insEmp === 'Part-Time' ? 5 : 12}
                        required
                        value={insMaxLoads}
                        onChange={(e) => {
                          const v = Number(e.target.value) || 1;
                          setInsMaxLoads(insEmp === 'Part-Time' ? Math.min(5, v) : v);
                        }}
                        className="w-full px-3 py-2 font-mono tabular-nums border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Full Name</label>
                    <input
                      required
                      value={insName}
                      onChange={(e) => setInsName(e.target.value)}
                      placeholder="e.g. Prof. Elena Cruz"
                      className="w-full px-3 py-2 border border-slate-300 rounded-md"
                    />
                  </div>

                  {/* Day + Time Window Availability Builder */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">
                        Availability Schedule (Day Patterns &amp; Time Windows)
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono">
                        07:00 AM – 09:00 PM
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Hard constraint for the AI solver and conflict validator. Add multiple windows
                      per day for split Part-Time shifts.
                    </p>

                    <div className="border border-slate-200 rounded-md divide-y divide-slate-200">
                      {DAY_PATTERNS.map((day) => {
                        const enabled = isDayEnabled(day);
                        const dayWindows = insWindows.filter((w) => w.day_pattern === day);

                        return (
                          <div key={day} className="p-3 bg-white">
                            <div className="flex items-center justify-between gap-2">
                              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={enabled}
                                  onChange={() => toggleAvailabilityDay(day)}
                                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                                />
                                <span className="font-mono font-bold text-slate-900">{day}</span>
                                <span className="text-slate-500">{DAY_PATTERN_LABELS[day]}</span>
                              </label>

                              {enabled ? (
                                <button
                                  type="button"
                                  onClick={() => addWindowForDay(day)}
                                  className="text-[11px] font-semibold text-teal-700 hover:text-teal-900 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Add time window</span>
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-400">Unavailable</span>
                              )}
                            </div>

                            {enabled && (
                              <div className="mt-2.5 pl-6 space-y-2">
                                {dayWindows.map((win) => {
                                  const startSlot = timeStrToSlot(win.start_time);
                                  const endSlot = timeStrToSlot(win.end_time);
                                  const isInvalid = endSlot <= startSlot;
                                  return (
                                    <div key={win.key} className="flex items-center gap-2">
                                      <select
                                        aria-label={`${day} window start time`}
                                        value={win.start_time}
                                        onChange={(e) =>
                                          updateWindowField(win.key, 'start_time', e.target.value)
                                        }
                                        className="flex-1 px-2.5 py-1.5 font-mono text-[11px] bg-slate-50 border border-slate-300 rounded"
                                      >
                                        {ALL_START_SLOTS.map((slot) => (
                                          <option key={slot} value={slotTo24hStr(slot)}>
                                            {slotToTimeStr(slot)}
                                          </option>
                                        ))}
                                      </select>
                                      <span className="text-slate-400 font-mono">–</span>
                                      <select
                                        aria-label={`${day} window end time`}
                                        value={win.end_time}
                                        onChange={(e) =>
                                          updateWindowField(win.key, 'end_time', e.target.value)
                                        }
                                        className={`flex-1 px-2.5 py-1.5 font-mono text-[11px] bg-slate-50 border rounded ${
                                          isInvalid
                                            ? 'border-rose-400 text-rose-700'
                                            : 'border-slate-300'
                                        }`}
                                      >
                                        {ALL_END_SLOTS.filter((slot) => slot > startSlot).map(
                                          (slot) => (
                                            <option key={slot} value={slotTo24hStr(slot)}>
                                              {slotToTimeStr(slot)}
                                            </option>
                                          )
                                        )}
                                      </select>
                                      {dayWindows.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => removeWindowByKey(win.key)}
                                          aria-label={`Remove ${day} time window`}
                                          className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Subject Forte (comma-separated codes)
                    </label>
                    <input
                      required
                      value={insForte}
                      onChange={(e) => setInsForte(e.target.value)}
                      className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                </>
              )}

              {activeTab === 'rooms' && (
                <>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Room Code{' '}
                      {modalMode === 'edit' && (
                        <span className="text-slate-400 font-normal">(locked)</span>
                      )}
                    </label>
                    <input
                      required
                      disabled={modalMode === 'edit'}
                      value={rmCode}
                      onChange={(e) => setRmCode(e.target.value)}
                      placeholder="e.g. M-B405"
                      className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Room Type</label>
                      <select
                        value={rmType}
                        onChange={(e) => setRmType(e.target.value as RoomType)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="Lecture">Lecture</option>
                        <option value="Laboratory">Laboratory</option>
                        <option value="Gymnasium">Gymnasium</option>
                        <option value="Special">Special</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Capacity</label>
                      <input
                        type="number"
                        min={5}
                        max={500}
                        required
                        value={rmCap}
                        onChange={(e) => setRmCap(Number(e.target.value) || 40)}
                        className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'subjects' && subjectSubTab === 'catalog' && (
                <>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Subject Code{' '}
                      {modalMode === 'edit' && (
                        <span className="text-slate-400 font-normal">(locked)</span>
                      )}
                    </label>
                    <input
                      required
                      disabled={modalMode === 'edit'}
                      value={subCode}
                      onChange={(e) => {
                        const nextCode = e.target.value;
                        setSubCode(nextCode);
                        if (modalMode === 'create' && !subAreaManual && nextCode.trim().length >= 3) {
                          setSubArea(inferSubjectArea(nextCode, subName));
                        }
                      }}
                      placeholder="e.g. CSM412N"
                      className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Subject Area</label>
                    <select
                      value={subArea}
                      onChange={(e) => {
                        setSubArea(e.target.value as SubjectArea);
                        setSubAreaManual(true);
                      }}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                    >
                      {SUBJECT_AREAS.map((area) => (
                        <option key={area} value={area}>
                          {area}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Subject Name</label>
                    <input
                      required
                      value={subName}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        setSubName(nextName);
                        if (modalMode === 'create' && !subAreaManual && subCode.trim().length >= 3) {
                          setSubArea(inferSubjectArea(subCode, nextName));
                        }
                      }}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Lec Units</label>
                      <input
                        type="number"
                        min={0}
                        max={6}
                        value={subLec}
                        onChange={(e) => setSubLec(Number(e.target.value))}
                        className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Lab Units</label>
                      <input
                        type="number"
                        min={0}
                        max={6}
                        disabled={subIsPe}
                        value={subIsPe ? 0 : subLab}
                        onChange={(e) => setSubLab(Number(e.target.value))}
                        className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md disabled:bg-slate-100 disabled:text-slate-400"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Weekly Hrs</label>
                      <select
                        value={subHrs}
                        onChange={(e) => setSubHrs(Number(e.target.value) as 2 | 3 | 5)}
                        className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md bg-white"
                      >
                        <option value={2}>2 hrs</option>
                        <option value={3}>3 hrs</option>
                        <option value={5}>5 hrs</option>
                      </select>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={subIsPe}
                      onChange={(e) => {
                        setSubIsPe(e.target.checked);
                        if (e.target.checked) setSubLab(0);
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>PATHFIT / PE Subject (requires Gymnasium M-GYM)</span>
                  </label>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Mergeable Equivalents (optional, comma-separated)
                    </label>
                    <input
                      value={subEquiv}
                      onChange={(e) => setSubEquiv(e.target.value)}
                      placeholder="e.g. ICT227N"
                      className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                </>
              )}

              {activeTab === 'subjects' && subjectSubTab === 'offerings' && (
                <>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Subject</label>
                    <select
                      value={offSubj}
                      onChange={(e) => setOffSubj(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                    >
                      {subjects.map((s) => (
                        <option key={s.subject_code} value={s.subject_code}>
                          {s.subject_code} — {s.subject_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Program</label>
                      <select
                        value={offProg}
                        onChange={(e) => setOffProg(e.target.value as OfferingProgram)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="BSCS">BSCS</option>
                        <option value="BSIT">BSIT</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Year</label>
                      <select
                        value={offYear}
                        onChange={(e) => setOffYear(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        {[1, 2, 3, 4].map((y) => (
                          <option key={y} value={y}>
                            Year {y}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Section</label>
                      <select
                        value={offSec}
                        onChange={(e) => setOffSec(e.target.value as 'A' | 'B' | 'C')}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="A">A</option>
                        <option value="B">B</option>
                        <option value="C">C</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Enrollee Size (optional)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      placeholder="Optional"
                      value={offSize}
                      onChange={(e) => setOffSize(e.target.value)}
                      className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                </>
              )}

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {submitting
                    ? 'Saving...'
                    : modalMode === 'edit'
                      ? 'Save Changes'
                      : 'Save Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
