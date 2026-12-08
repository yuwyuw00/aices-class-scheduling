import React, { useMemo, useState } from 'react';
import { Plus, Search, Trash2, X } from 'lucide-react';
import type {
  DayPattern,
  EmploymentType,
  Instructor,
  InstructorLoadSummary,
  OfferingProgram,
  ProgramType,
  Room,
  RoomType,
  SectionOffering,
  Subject,
} from '../types/aices';
import { DAY_PATTERNS } from '../utils/slots';

interface MasterDataViewProps {
  semesterId: string;
  instructors: Instructor[];
  instructorLoads: Record<string, InstructorLoadSummary>;
  rooms: Room[];
  subjects: Subject[];
  offerings: SectionOffering[];
  onCreateInstructor: (
    payload: Omit<Instructor, 'id' | 'current_loads' | 'current_units' | 'is_extra_load' | 'max_regular_units'>
  ) => Promise<void>;
  onDeleteInstructor: (instructorId: string) => Promise<void>;
  onCreateRoom: (payload: Omit<Room, 'id'>) => Promise<void>;
  onDeleteRoom: (roomCode: string) => Promise<void>;
  onCreateSubject: (payload: Omit<Subject, 'id'>) => Promise<void>;
  onDeleteSubject: (subjectCode: string) => Promise<void>;
  onCreateOffering: (payload: Omit<SectionOffering, 'id' | 'section_code'>) => Promise<void>;
  onDeleteOffering: (offeringId: string) => Promise<void>;
}

export const MasterDataView: React.FC<MasterDataViewProps> = ({
  semesterId,
  instructors,
  instructorLoads,
  rooms,
  subjects,
  offerings,
  onCreateInstructor,
  onDeleteInstructor,
  onCreateRoom,
  onDeleteRoom,
  onCreateSubject,
  onDeleteSubject,
  onCreateOffering,
  onDeleteOffering,
}) => {
  const [activeTab, setActiveTab] = useState<'instructors' | 'rooms' | 'subjects'>('instructors');
  const [subjectSubTab, setSubjectSubTab] = useState<'catalog' | 'offerings'>('catalog');
  const [search, setSearch] = useState('');
  const [empFilter, setEmpFilter] = useState<'ALL' | EmploymentType>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Instructor form state
  const [insId, setInsId] = useState('');
  const [insName, setInsName] = useState('');
  const [insEmp, setInsEmp] = useState<EmploymentType>('Full-Time');
  const [insDays, setInsDays] = useState<DayPattern[]>(['MTH', 'TF', 'W']);
  const [insForte, setInsForte] = useState('CSM121N, ICT121N');

  // Room form state
  const [rmCode, setRmCode] = useState('');
  const [rmType, setRmType] = useState<RoomType>('Laboratory');
  const [rmCap, setRmCap] = useState(40);

  // Subject form state
  const [subCode, setSubCode] = useState('');
  const [subName, setSubName] = useState('');
  const [subProg, setSubProg] = useState<ProgramType>('BSCS');
  const [subLec, setSubLec] = useState(2);
  const [subLab, setSubLab] = useState(1);
  const [subHrs, setSubHrs] = useState<2 | 3 | 5>(5);
  const [subEquiv, setSubEquiv] = useState('');

  // Offering form state
  const [offSubj, setOffSubj] = useState(subjects[0]?.subject_code || 'CSM121N');
  const [offProg, setOffProg] = useState<OfferingProgram>('BSCS');
  const [offYear, setOffYear] = useState(1);
  const [offSec, setOffSec] = useState<'A' | 'B' | 'C'>('A');
  const [offSize, setOffSize] = useState(32);

  const q = search.trim().toLowerCase();

  const filteredInstructors = useMemo(
    () =>
      instructors.filter((ins) => {
        if (empFilter !== 'ALL' && ins.employment_type !== empFilter) return false;
        if (!q) return true;
        return (
          ins.name.toLowerCase().includes(q) ||
          ins.instructor_id.toLowerCase().includes(q) ||
          ins.subject_forte.some((f) => f.toLowerCase().includes(q))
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
          s.program.toLowerCase().includes(q)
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

  const toggleDay = (d: DayPattern) => {
    setInsDays((prev) =>
      prev.includes(d) ? (prev.length > 1 ? prev.filter((x) => x !== d) : prev) : [...prev, d]
    );
  };

  const handleOpenAdd = () => {
    setFormError(null);
    setInsId(`INS-${String(instructors.length + 1).padStart(2, '0')}`);
    setInsName('');
    setRmCode('');
    setSubCode('');
    setSubName('');
    setModalOpen(true);
  };

  const handleSubmitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      if (activeTab === 'instructors') {
        await onCreateInstructor({
          instructor_id: insId.trim().toUpperCase(),
          name: insName.trim(),
          employment_type: insEmp,
          max_regular_loads: insEmp === 'Part-Time' ? 5 : 8,
          allow_extra_load: insEmp === 'Full-Time',
          subject_forte: insForte
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean),
          available_days: insDays,
          preferred_time_windows: insDays.map((day_pattern) => ({
            day_pattern,
            start_time: '07:00',
            end_time: '21:00',
          })),
        });
      } else if (activeTab === 'rooms') {
        await onCreateRoom({
          room_code: rmCode.trim().toUpperCase(),
          room_type: rmType,
          student_capacity: rmCap,
        });
      } else if (subjectSubTab === 'catalog') {
        await onCreateSubject({
          subject_code: subCode.trim().toUpperCase(),
          subject_name: subName.trim(),
          program: subProg,
          lec_units: subLec,
          lab_units: subLab,
          total_units: subLec + subLab,
          weekly_hours: subHrs,
          requires_lab: subLab > 0,
          is_pe_or_gym: subHrs === 2 && subCode.toUpperCase().startsWith('PAF'),
          mergeable_equivalents: subEquiv
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean),
        });
      } else {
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
          enrollee_size: offSize,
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
            <span>
              Add{' '}
              {activeTab === 'instructors'
                ? 'Instructor'
                : activeTab === 'rooms'
                  ? 'Room'
                  : subjectSubTab === 'catalog'
                    ? 'Subject'
                    : 'Offering'}
            </span>
          </button>
        </div>
      </div>

      {/* Instructors Table with Unit Load Progress Bars + Extra Load Badge */}
      {activeTab === 'instructors' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Instructor</th>
                  <th className="py-3 px-4">Availability</th>
                  <th className="py-3 px-4">Subject Forte</th>
                  <th className="py-3 px-4 w-64">Teaching Load &amp; Units</th>
                  <th className="py-3 px-4 text-right">Action</th>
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

                  return (
                    <tr key={ins.instructor_id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-slate-500">{ins.instructor_id}</td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{ins.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {ins.employment_type} · Cap {maxLoads} loads ({maxUnits}u)
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700">
                        {ins.available_days.join(' / ')}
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
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onDeleteInstructor(ins.instructor_id)}
                          aria-label={`Delete ${ins.name}`}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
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
                  <th className="py-3 px-4 text-right">Action</th>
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
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteRoom(r.room_code)}
                        aria-label={`Delete ${r.room_code}`}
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

      {/* Subjects / Offerings Tables */}
      {activeTab === 'subjects' && subjectSubTab === 'catalog' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Subject Title</th>
                  <th className="py-3 px-4">Program</th>
                  <th className="py-3 px-4 text-right">Units (Lec/Lab)</th>
                  <th className="py-3 px-4 text-right">Hrs/Wk</th>
                  <th className="py-3 px-4">Facility &amp; Merge Equivalents</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSubjects.map((s) => (
                  <tr key={s.subject_code} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                      {s.subject_code}
                    </td>
                    <td className="py-3 px-4 text-slate-800">{s.subject_name}</td>
                    <td className="py-3 px-4 font-mono text-slate-600">{s.program}</td>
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
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteSubject(s.subject_code)}
                        aria-label={`Delete ${s.subject_code}`}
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
                      {o.enrollee_size}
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

      {/* Add Record Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Add{' '}
                {activeTab === 'instructors'
                  ? 'Instructor'
                  : activeTab === 'rooms'
                    ? 'Room'
                    : subjectSubTab === 'catalog'
                      ? 'Subject'
                      : 'Section Offering'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitModal} className="p-5 space-y-4 text-xs">
              {formError && (
                <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-800">
                  {formError}
                </div>
              )}

              {activeTab === 'instructors' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Instructor ID</label>
                      <input
                        required
                        value={insId}
                        onChange={(e) => setInsId(e.target.value)}
                        className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Employment</label>
                      <select
                        value={insEmp}
                        onChange={(e) => setInsEmp(e.target.value as EmploymentType)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="Full-Time">Full-Time (8 regular)</option>
                        <option value="Part-Time">Part-Time (5 max)</option>
                      </select>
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
                  <div>
                    <span className="block font-medium text-slate-700 mb-1">Available Days</span>
                    <div className="grid grid-cols-4 gap-1.5">
                      {DAY_PATTERNS.map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => toggleDay(d)}
                          className={`py-1.5 rounded border font-mono font-semibold cursor-pointer ${
                            insDays.includes(d)
                              ? 'bg-teal-700 text-white border-teal-700'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          {d}
                        </button>
                      ))}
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
                    <label className="block font-medium text-slate-700 mb-1">Room Code</label>
                    <input
                      required
                      value={rmCode}
                      onChange={(e) => setRmCode(e.target.value)}
                      placeholder="e.g. M-B405"
                      className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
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
                        max={300}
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
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Subject Code</label>
                      <input
                        required
                        value={subCode}
                        onChange={(e) => setSubCode(e.target.value)}
                        placeholder="e.g. CSM412N"
                        className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Program</label>
                      <select
                        value={subProg}
                        onChange={(e) => setSubProg(e.target.value as ProgramType)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="BSCS">BSCS</option>
                        <option value="BSIT">BSIT</option>
                        <option value="BOTH">BOTH</option>
                        <option value="GED">GED</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Subject Name</label>
                    <input
                      required
                      value={subName}
                      onChange={(e) => setSubName(e.target.value)}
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
                        value={subLab}
                        onChange={(e) => setSubLab(Number(e.target.value))}
                        className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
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
                    <label className="block font-medium text-slate-700 mb-1">Enrollee Size</label>
                    <input
                      type="number"
                      min={1}
                      max={150}
                      value={offSize}
                      onChange={(e) => setOffSize(Number(e.target.value) || 30)}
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
                  {submitting ? 'Saving...' : 'Save Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
