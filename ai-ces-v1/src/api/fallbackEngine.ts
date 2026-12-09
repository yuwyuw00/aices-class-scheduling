/**
 * AI-CES v1 — Local Preview Fallback Engine.
 *
 * Mirrors the exact Phase 1 FastAPI + MongoDB + CP-SAT data contracts and
 * authentic `BSCS Offerings.pdf` & `BSIT Offerings.pdf` seed data when the
 * FastAPI server (default http://localhost:8000) is not running locally.
 */

import {
  SUBJECT_AREAS,
  inferSubjectArea,
  type AuthUser,
  type ConflictItem,
  type CsvImportResponse,
  type DayPattern,
  type ExportView,
  type GenerateScheduleResponse,
  type Instructor,
  type InstructorLoadSummary,
  type MergeReason,
  type Room,
  type ScheduleBlock,
  type ScheduleFilters,
  type ScheduleListResponse,
  type ScheduleMutationResponse,
  type ScheduleSaveResponse,
  type ScheduleValidateResponse,
  type SectionOffering,
  type Semester,
  type Subject,
  type SubjectArea,
  type TokenResponse,
  type TrashMoveResponse,
  type TrashRestoreResponse,
  type TrashedSchedule,
  type UserCreatePayload,
  type UserRole,
  type UserUpdatePayload,
} from '../types/aices';
import {
  MAX_SLOT,
  MIN_SLOT,
  getDurationSlots,
  getValidDaysForHours,
  overlapsLunch,
  slotToTimeStr,
  timeStrToSlot,
} from '../utils/slots';
import { buildScheduleMatrixXlsx } from '../utils/xlsxMatrix';

const DEFAULT_SEMESTER_ID = 'AY2026-2027-2ND';

function fullWindows(days: DayPattern[], start = '07:00', end = '21:00') {
  return days.map((day_pattern) => ({ day_pattern, start_time: start, end_time: end }));
}

function seedRooms(): Room[] {
  return [
    { room_code: 'M-B101', room_type: 'Lecture', student_capacity: 50 },
    { room_code: 'M-B102', room_type: 'Lecture', student_capacity: 50 },
    { room_code: 'M-B103', room_type: 'Lecture', student_capacity: 50 },
    { room_code: 'M-B204', room_type: 'Lecture', student_capacity: 50 },
    { room_code: 'M-B301', room_type: 'Lecture', student_capacity: 50 },
    { room_code: 'M-B201', room_type: 'Laboratory', student_capacity: 40 },
    { room_code: 'M-B302', room_type: 'Laboratory', student_capacity: 40 },
    { room_code: 'M-B305', room_type: 'Laboratory', student_capacity: 40 },
    { room_code: 'M-B401', room_type: 'Laboratory', student_capacity: 45 },
    { room_code: 'M-B402', room_type: 'Laboratory', student_capacity: 40 },
    { room_code: 'M-B403', room_type: 'Laboratory', student_capacity: 40 },
    { room_code: 'M-A401', room_type: 'Laboratory', student_capacity: 40 },
    { room_code: 'M-GYM', room_type: 'Gymnasium', student_capacity: 150 },
    { room_code: 'M-SPCL', room_type: 'Special', student_capacity: 40 },
  ];
}

function makeSeedSubject(
  subject_code: string,
  subject_name: string,
  lec_units: number,
  lab_units: number,
  total_units: number,
  weekly_hours: 2 | 3 | 5,
  requires_lab: boolean,
  is_pe_or_gym = false,
  mergeable_equivalents: string[] = []
): Subject {
  return {
    subject_code,
    subject_name,
    subject_area: inferSubjectArea(subject_code, subject_name),
    lec_units,
    lab_units,
    total_units,
    weekly_hours,
    requires_lab,
    is_pe_or_gym,
    mergeable_equivalents,
  };
}

function seedSubjects(): Subject[] {
  return [
    makeSeedSubject('MTH200_BC', 'Calculus with Analytic Geometry', 0, 0, 0, 3, false),
    makeSeedSubject('MTH100_BC', 'Advanced Algebra', 0, 0, 0, 3, false),
    makeSeedSubject('CSM111N', 'Fundamentals of Programming', 2, 1, 3, 5, true),
    makeSeedSubject('CSM121N', 'Intermediate Programming', 2, 1, 3, 5, true, false, ['ICT121N']),
    makeSeedSubject('CSM122N', 'Computer Graphics Design', 2, 1, 3, 5, true),
    makeSeedSubject('CSM123N', 'Information Management 1', 2, 1, 3, 5, true, false, ['ICT123N']),
    makeSeedSubject('CSM221N', 'Object-Oriented Programming', 2, 1, 3, 5, true, false, ['ICT221N']),
    makeSeedSubject('CSM223N', 'Applications Development and Emerging Technologies', 2, 1, 3, 5, true, false, ['ICT223N']),
    makeSeedSubject('CSP001E', 'Graphics and Visual Computing', 2, 1, 3, 5, true),
    makeSeedSubject('MTH226M', 'Discrete Structure 1', 3, 0, 3, 3, false, false, ['MTH226N']),
    makeSeedSubject('CSM321N', 'Automata Theory and Formal Languages', 3, 0, 3, 3, false),
    makeSeedSubject('CSM323N', 'Software Engineering', 2, 1, 3, 5, true),
    makeSeedSubject('CSM324N', 'Networks and Communication 2', 2, 1, 3, 5, true, false, ['ICT324N']),
    makeSeedSubject('CSM325N', 'Social Issues and Professional Practice', 3, 0, 3, 3, false),
    makeSeedSubject('CSM328N', 'Algorithms and Complexity', 3, 0, 3, 3, false),
    makeSeedSubject('MTH327N', 'Differential Equations', 3, 0, 3, 3, false),
    makeSeedSubject('CSM427M', 'Thesis Writing 2', 3, 3, 6, 5, true),
    makeSeedSubject('ICT121N', 'Computer Programming 2', 2, 1, 3, 5, true, false, ['CSM121N']),
    makeSeedSubject('ICT122N', 'Introduction to Multimedia', 2, 1, 3, 5, true),
    makeSeedSubject('ICT123N', 'Information Management 1', 2, 1, 3, 5, true, false, ['CSM123N']),
    makeSeedSubject('ICT214N', 'Computer Architecture', 3, 0, 3, 3, false),
    makeSeedSubject('ICT221N', 'Object-Oriented Programming', 2, 1, 3, 5, true, false, ['CSM221N']),
    makeSeedSubject('ICT222N', 'Web Systems and Technologies 2', 2, 1, 3, 5, true),
    makeSeedSubject('ICT223N', 'Application Development and Emerging Technologies', 2, 1, 3, 5, true, false, ['CSM223N']),
    makeSeedSubject('ICT227N', 'Technical Writing for IT', 3, 0, 3, 3, false, false, ['GED109']),
    makeSeedSubject('MTH226N', 'Discrete Mathematics', 3, 0, 3, 3, false, false, ['MTH226M']),
    makeSeedSubject('ICT102E', 'Introduction to Game Development', 2, 1, 3, 5, true),
    makeSeedSubject('ICT321N', 'Network Administration and Maintenance 1', 2, 1, 3, 5, true),
    makeSeedSubject('ICT323N', 'Information Assurance and Security', 3, 0, 3, 3, false),
    makeSeedSubject('ICT324N', 'Computer Networking 2', 2, 1, 3, 5, true, false, ['CSM324N']),
    makeSeedSubject('ICT424N', 'Computer Networking 4', 2, 1, 3, 5, true),
    makeSeedSubject('ICT427N', 'Capstone Project 2', 2, 1, 3, 5, true),
    makeSeedSubject('PHY124N', 'Physics for ICT', 3, 0, 3, 3, false),
    makeSeedSubject('MTH326N', 'Probability and Statistics', 3, 0, 3, 3, false),
    makeSeedSubject('REL102N', 'Christology', 3, 0, 3, 3, false),
    makeSeedSubject('REL104N', 'Christian Morality and the Social Teachings of the Church', 3, 0, 3, 3, false),
    makeSeedSubject('FIL102N', 'Mga Natatanging Diskurso sa Wika at Panitikan', 3, 0, 3, 3, false),
    makeSeedSubject('GED105', 'Readings in Philippine History', 3, 0, 3, 3, false),
    makeSeedSubject('GED106', 'Ethics', 3, 0, 3, 3, false),
    makeSeedSubject('GED107', 'Art Appreciation', 3, 0, 3, 3, false),
    makeSeedSubject('GED108', 'The Contemporary World', 3, 0, 3, 3, false),
    makeSeedSubject('GED109', 'Technical Report Writing', 3, 0, 3, 3, false, false, ['ICT227N']),
    makeSeedSubject('GEE101', 'Great Books', 3, 0, 3, 3, false),
    makeSeedSubject('GEE102', 'Environmental Science', 3, 0, 3, 3, false),
    makeSeedSubject('GEE103', 'Gender and Society', 3, 0, 3, 3, false),
    makeSeedSubject('NST102N', 'National Service Training Program 2', 3, 0, 3, 3, false, false, ['NST102']),
    makeSeedSubject('NST102', 'National Service Training Program 2', 3, 0, 3, 3, false, false, ['NST102N']),
    makeSeedSubject('PAF102', 'PATHFit 2 - Exercise-based Fitness Activities', 2, 0, 2, 2, false, true),
    makeSeedSubject('PAF104', 'PATHFit 4: Sports - Basketball/Volleyball', 2, 0, 2, 2, false, true),
  ];
}

function seedInstructors(): Instructor[] {
  return [
    { instructor_id: 'INS-01', name: 'Dr. Ricardo Mendoza', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['CSM111N', 'CSM121N', 'CSM221N', 'CSM321N', 'CSM328N', 'CSM427M', 'ICT121N', 'ICT221N'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '20:00') },
    { instructor_id: 'INS-02', name: 'Prof. Clarissa Villanueva', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['CSM122N', 'CSP001E', 'CSM223N', 'CSM323N', 'ICT122N', 'ICT222N', 'ICT223N', 'ICT102E'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '20:30') },
    { instructor_id: 'INS-03', name: 'Engr. Marco Antonio Reyes', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['CSM324N', 'ICT324N', 'ICT424N', 'ICT321N', 'ICT323N', 'ICT214N', 'ICT427N'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '20:30') },
    { instructor_id: 'INS-04', name: 'Prof. Angelica Bautista', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['CSM123N', 'ICT123N', 'CSM223N', 'ICT223N', 'CSM325N', 'ICT227N', 'GED109', 'ICT427N', 'CSM427M'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '20:00') },
    { instructor_id: 'INS-05', name: 'Prof. Kenneth Soriano', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['CSM111N', 'CSM121N', 'ICT121N', 'CSM221N', 'ICT221N', 'ICT222N', 'CSM323N', 'ICT102E'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '21:00') },
    { instructor_id: 'INS-06', name: 'Engr. Paolo Dizon', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['CSM324N', 'ICT324N', 'ICT424N', 'ICT321N', 'ICT323N', 'ICT214N', 'CSM328N', 'CSM321N'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '21:00') },
    { instructor_id: 'INS-07', name: 'Prof. Nadine Castillo', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['CSM122N', 'CSP001E', 'ICT122N', 'ICT102E', 'CSM123N', 'ICT123N', 'CSM325N', 'ICT222N'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '20:30') },
    { instructor_id: 'INS-08', name: 'Mr. Jerome Navarro', employment_type: 'Part-Time', max_regular_loads: 5, allow_extra_load: false, subject_forte: ['ICT121N', 'CSM121N', 'ICT221N', 'CSM221N', 'ICT222N', 'ICT223N', 'CSM223N'], available_days: ['TF', 'S'], preferred_time_windows: [{ day_pattern: 'TF', start_time: '13:00', end_time: '21:00' }, { day_pattern: 'S', start_time: '07:00', end_time: '18:00' }] },
    { instructor_id: 'INS-09', name: 'Ms. Patricia Lim', employment_type: 'Part-Time', max_regular_loads: 5, allow_extra_load: false, subject_forte: ['ICT123N', 'CSM123N', 'ICT323N', 'CSM325N', 'ICT102E', 'ICT122N'], available_days: ['MTH', 'S'], preferred_time_windows: [{ day_pattern: 'MTH', start_time: '13:00', end_time: '21:00' }, { day_pattern: 'S', start_time: '07:00', end_time: '19:00' }] },
    { instructor_id: 'INS-10', name: 'Engr. Gabriel Aquino', employment_type: 'Part-Time', max_regular_loads: 5, allow_extra_load: false, subject_forte: ['ICT324N', 'CSM324N', 'ICT424N', 'ICT321N', 'CSM323N', 'ICT427N', 'CSM427M'], available_days: ['W', 'S'], preferred_time_windows: [{ day_pattern: 'W', start_time: '07:00', end_time: '18:00' }, { day_pattern: 'S', start_time: '07:00', end_time: '18:00' }] },
    { instructor_id: 'INS-11', name: 'Prof. Ernesto Pascual', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['MTH100_BC', 'MTH200_BC', 'MTH226M', 'MTH226N', 'MTH326N', 'MTH327N', 'PHY124N'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '20:30') },
    { instructor_id: 'INS-12', name: 'Dr. Lourdes Evangelista', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['MTH100_BC', 'MTH200_BC', 'MTH226M', 'MTH226N', 'MTH326N', 'MTH327N', 'PHY124N'], available_days: ['MTH', 'TF', 'W'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W'], '07:00', '20:00') },
    { instructor_id: 'INS-13', name: 'Prof. Teresita Ramos', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['GED105', 'GED106', 'GED107', 'GED108', 'GED109', 'ICT227N', 'GEE101', 'GEE103'], available_days: ['MTH', 'TF', 'W'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W'], '07:00', '19:30') },
    { instructor_id: 'INS-14', name: 'Prof. Danilo Mercado', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['FIL102N', 'GED105', 'GED106', 'GED107', 'GED108', 'GEE101', 'GEE102', 'GEE103'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '19:30') },
    { instructor_id: 'INS-15', name: 'Prof. Rosario Tolentino', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['REL102N', 'REL104N', 'GED106', 'GED107', 'GED108', 'GEE101', 'GEE102', 'GEE103'], available_days: ['MTH', 'TF', 'W'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W'], '07:00', '19:00') },
    { instructor_id: 'INS-16', name: 'Prof. Arturo Magbanua', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['NST102N', 'NST102', 'GED105', 'GED108', 'GED109', 'ICT227N', 'FIL102N'], available_days: ['MTH', 'TF', 'W', 'S'], preferred_time_windows: fullWindows(['MTH', 'TF', 'W', 'S'], '07:00', '19:30') },
    { instructor_id: 'INS-17', name: 'Coach Rafael Alvarez', employment_type: 'Full-Time', max_regular_loads: 8, allow_extra_load: true, subject_forte: ['PAF102', 'PAF104'], available_days: ['W', 'S'], preferred_time_windows: fullWindows(['W', 'S'], '07:00', '17:00') },
    { instructor_id: 'INS-18', name: 'Coach Camille De Leon', employment_type: 'Part-Time', max_regular_loads: 5, allow_extra_load: false, subject_forte: ['PAF102', 'PAF104'], available_days: ['W', 'S'], preferred_time_windows: fullWindows(['W', 'S'], '07:00', '17:00') },
    { instructor_id: 'INS-19', name: 'Ms. Beatriz Salazar', employment_type: 'Part-Time', max_regular_loads: 5, allow_extra_load: false, subject_forte: ['REL102N', 'REL104N', 'FIL102N', 'GED105', 'GED107', 'GEE102', 'GEE103'], available_days: ['MTH', 'TF'], preferred_time_windows: fullWindows(['MTH', 'TF'], '08:00', '18:00') },
    { instructor_id: 'INS-20', name: 'Mr. Victorino Ocampo', employment_type: 'Part-Time', max_regular_loads: 5, allow_extra_load: false, subject_forte: ['MTH226N', 'MTH226M', 'MTH326N', 'PHY124N', 'NST102', 'NST102N'], available_days: ['TF', 'W', 'S'], preferred_time_windows: fullWindows(['TF', 'W', 'S'], '08:00', '19:00') },
  ];
}

function seedOfferings(semester_id: string): SectionOffering[] {
  const specs: Array<[string, 'BSCS' | 'BSIT', number, 'A' | 'B' | 'C', number, boolean, string | null]> = [
    ['MTH200_BC', 'BSCS', 1, 'A', 32, false, null],
    ['REL102N', 'BSCS', 1, 'A', 35, false, null],
    ['CSM122N', 'BSCS', 1, 'A', 35, false, null],
    ['CSM123N', 'BSCS', 1, 'A', 35, false, null],
    ['CSM121N', 'BSCS', 1, 'A', 35, false, null],
    ['FIL102N', 'BSCS', 1, 'A', 35, false, null],
    ['NST102N', 'BSCS', 1, 'A', 35, true, null],
    ['PAF102', 'BSCS', 1, 'A', 35, true, 'MG-PAF102'],
    ['PHY124N', 'BSCS', 1, 'A', 35, false, null],
    ['GED105', 'BSCS', 1, 'A', 35, false, null],
    ['CSM111N', 'BSCS', 1, 'B', 24, false, null],
    ['CSM223N', 'BSCS', 2, 'A', 32, false, null],
    ['REL104N', 'BSCS', 2, 'A', 32, false, null],
    ['MTH226M', 'BSCS', 2, 'A', 32, false, null],
    ['GEE102', 'BSCS', 2, 'A', 32, true, null],
    ['CSP001E', 'BSCS', 2, 'A', 32, false, null],
    ['GEE101', 'BSCS', 2, 'A', 32, true, null],
    ['CSM221N', 'BSCS', 2, 'A', 32, false, null],
    ['PAF104', 'BSCS', 2, 'A', 32, true, 'MG-PAF104'],
    ['GED109', 'BSCS', 2, 'A', 18, false, 'MG-TECHWRIT-2A'],
    ['MTH100_BC', 'BSCS', 2, 'B', 18, false, null],
    ['GED106', 'BSCS', 2, 'B', 20, false, null],
    ['GEE103', 'BSCS', 2, 'B', 20, false, null],
    ['CSM328N', 'BSCS', 3, 'A', 30, false, null],
    ['CSM321N', 'BSCS', 3, 'A', 30, false, null],
    ['MTH327N', 'BSCS', 3, 'A', 30, false, null],
    ['CSM324N', 'BSCS', 3, 'A', 30, false, null],
    ['MTH326N', 'BSCS', 3, 'A', 30, false, null],
    ['CSM325N', 'BSCS', 3, 'A', 30, false, null],
    ['CSM323N', 'BSCS', 3, 'A', 30, false, null],
    ['CSM323N', 'BSCS', 3, 'B', 22, false, null],
    ['GED107', 'BSCS', 4, 'A', 28, false, null],
    ['GED108', 'BSCS', 4, 'A', 28, false, null],
    ['CSM427M', 'BSCS', 4, 'A', 28, false, null],
    ['CSM325N', 'BSCS', 4, 'B', 18, false, null],
    ['REL102N', 'BSIT', 1, 'A', 38, true, null],
    ['ICT121N', 'BSIT', 1, 'A', 38, false, null],
    ['ICT123N', 'BSIT', 1, 'A', 38, false, null],
    ['ICT122N', 'BSIT', 1, 'A', 38, false, null],
    ['FIL102N', 'BSIT', 1, 'A', 38, true, null],
    ['NST102', 'BSIT', 1, 'A', 38, false, null],
    ['PAF102', 'BSIT', 1, 'A', 38, true, 'MG-PAF102'],
    ['PHY124N', 'BSIT', 1, 'A', 38, false, null],
    ['GED105', 'BSIT', 1, 'A', 38, true, null],
    ['REL102N', 'BSIT', 1, 'B', 36, false, null],
    ['ICT121N', 'BSIT', 1, 'B', 36, false, null],
    ['ICT123N', 'BSIT', 1, 'B', 36, false, null],
    ['ICT122N', 'BSIT', 1, 'B', 36, false, null],
    ['FIL102N', 'BSIT', 1, 'B', 36, false, null],
    ['NST102', 'BSIT', 1, 'B', 36, false, null],
    ['PAF102', 'BSIT', 1, 'B', 36, true, 'MG-PAF102'],
    ['PHY124N', 'BSIT', 1, 'B', 36, false, null],
    ['GED105', 'BSIT', 1, 'B', 36, false, null],
    ['ICT223N', 'BSIT', 2, 'A', 35, false, null],
    ['REL104N', 'BSIT', 2, 'A', 35, false, null],
    ['MTH226N', 'BSIT', 2, 'A', 35, false, null],
    ['GEE102', 'BSIT', 2, 'A', 35, false, null],
    ['GEE101', 'BSIT', 2, 'A', 35, false, null],
    ['ICT221N', 'BSIT', 2, 'A', 35, false, null],
    ['PAF104', 'BSIT', 2, 'A', 35, true, 'MG-PAF104'],
    ['ICT227N', 'BSIT', 2, 'A', 20, false, 'MG-TECHWRIT-2A'],
    ['ICT222N', 'BSIT', 2, 'A', 35, false, null],
    ['MTH100_BC', 'BSIT', 2, 'B', 16, false, null],
    ['ICT214N', 'BSIT', 2, 'B', 22, false, null],
    ['ICT324N', 'BSIT', 3, 'A', 34, false, null],
    ['GEE103', 'BSIT', 3, 'A', 34, false, null],
    ['ICT323N', 'BSIT', 3, 'A', 34, false, null],
    ['ICT102E', 'BSIT', 3, 'A', 34, false, null],
    ['ICT321N', 'BSIT', 3, 'A', 34, false, null],
    ['MTH326N', 'BSIT', 3, 'A', 34, false, null],
    ['GED108', 'BSIT', 3, 'A', 34, false, null],
    ['ICT324N', 'BSIT', 3, 'B', 32, false, null],
    ['MTH226N', 'BSIT', 3, 'B', 32, false, null],
    ['GEE103', 'BSIT', 3, 'B', 32, false, null],
    ['ICT323N', 'BSIT', 3, 'B', 32, false, null],
    ['ICT102E', 'BSIT', 3, 'B', 32, false, null],
    ['ICT321N', 'BSIT', 3, 'B', 32, false, null],
    ['MTH326N', 'BSIT', 3, 'B', 32, false, null],
    ['GED108', 'BSIT', 3, 'B', 32, false, null],
    ['MTH226N', 'BSIT', 3, 'C', 24, false, null],
    ['GED107', 'BSIT', 4, 'A', 30, false, null],
    ['ICT427N', 'BSIT', 4, 'A', 30, false, null],
    ['ICT424N', 'BSIT', 4, 'A', 30, false, null],
    ['ICT424N', 'BSIT', 4, 'B', 24, false, null],
    ['GEE103', 'BSIT', 4, 'B', 24, false, null],
  ];

  return specs.map(([subj, prog, yl, sec, size, locked, mg], idx) => ({
    offering_id: `OFF-${semester_id}-${prog}${yl}${sec}-${subj}-${String(idx + 1).padStart(2, '0')}`,
    semester_id,
    subject_code: subj,
    program: prog,
    year_level: yl,
    section: sec,
    section_code: `${prog} ${yl}-${sec}`,
    enrollee_size: size,
    is_locked: locked,
    merge_group_id: mg,
  }));
}

function seedInitialBlocks(offerings: SectionOffering[], semester_id: string): ScheduleBlock[] {
  const byKey = new Map<string, SectionOffering>();
  offerings.forEach((o) => byKey.set(`${o.section_code}|${o.subject_code}`, o));
  const get = (sec: string, subj: string) => byKey.get(`${sec}|${subj}`)!;

  const paf102 = [get('BSCS 1-A', 'PAF102'), get('BSIT 1-A', 'PAF102'), get('BSIT 1-B', 'PAF102')];
  const paf104 = [get('BSCS 2-A', 'PAF104'), get('BSIT 2-A', 'PAF104')];
  const techwrit = [get('BSCS 2-A', 'GED109'), get('BSIT 2-A', 'ICT227N')];
  const nst = get('BSCS 1-A', 'NST102N');
  const fil = get('BSIT 1-A', 'FIL102N');
  const rel = get('BSIT 1-A', 'REL102N');
  const ged105 = get('BSIT 1-A', 'GED105');
  const gee102 = get('BSCS 2-A', 'GEE102');
  const gee101 = get('BSCS 2-A', 'GEE101');

  const mk = (
    block_id: string,
    offs: SectionOffering[],
    instructor_id: string,
    room_code: string,
    day_pattern: DayPattern,
    start_slot: number,
    end_slot: number,
    is_locked: boolean,
    is_merged: boolean,
    merge_reason: MergeReason | null,
    source: ScheduleBlock['source']
  ): ScheduleBlock => ({
    block_id,
    semester_id,
    offering_ids: offs.map((o) => o.offering_id),
    subject_codes: Array.from(new Set(offs.map((o) => o.subject_code))),
    section_codes: Array.from(new Set(offs.map((o) => o.section_code))),
    combined_enrollee_size: offs.some((o) => o.enrollee_size != null)
      ? offs.reduce((sum, o) => sum + (o.enrollee_size ?? 0), 0)
      : null,
    instructor_id,
    room_code,
    day_pattern,
    start_slot,
    end_slot,
    start_time: slotToTimeStr(start_slot),
    end_time: slotToTimeStr(end_slot),
    is_locked,
    is_merged,
    merge_reason,
    source,
    is_extra_load: false,
  });

  return [
    mk(`BLK-${semester_id}-LOCK-PAF102`, paf102, 'INS-17', 'M-GYM', 'W', 2, 6, true, true, 'PATHFIT_SHARED', 'LOCKED'),
    mk(`BLK-${semester_id}-LOCK-PAF104`, paf104, 'INS-17', 'M-GYM', 'S', 6, 10, true, true, 'PATHFIT_SHARED', 'LOCKED'),
    mk(`BLK-${semester_id}-MRG-TECHWRIT`, techwrit, 'INS-13', 'M-B401', 'TF', 4, 7, false, true, 'LOW_ENROLLMENT_MERGE', 'AI_GENERATED'),
    mk(`BLK-${semester_id}-LOCK-NST102N-CS1A`, [nst], 'INS-16', 'M-B101', 'W', 12, 18, true, false, null, 'LOCKED'),
    mk(`BLK-${semester_id}-LOCK-FIL102N-IT1A`, [fil], 'INS-14', 'M-B101', 'TF', 4, 7, true, false, null, 'LOCKED'),
    mk(`BLK-${semester_id}-LOCK-REL102N-IT1A`, [rel], 'INS-15', 'M-B103', 'TF', 7, 10, true, false, null, 'LOCKED'),
    mk(`BLK-${semester_id}-LOCK-GED105-IT1A`, [ged105], 'INS-13', 'M-B101', 'MTH', 15, 18, true, false, null, 'LOCKED'),
    mk(`BLK-${semester_id}-LOCK-GEE102-CS2A`, [gee102], 'INS-15', 'M-B103', 'MTH', 4, 7, true, false, null, 'LOCKED'),
    mk(`BLK-${semester_id}-LOCK-GEE101-CS2A`, [gee101], 'INS-14', 'M-B101', 'MTH', 7, 10, true, false, null, 'LOCKED'),
  ];
}

// ---------------------------------------------------------------------------
// Deterministic Validator & Optimizer (mirrors backend/validator.py & solver.py)
// ---------------------------------------------------------------------------

function overlaps(s1: number, e1: number, s2: number, e2: number): boolean {
  return s1 < e2 && s2 < e1;
}

function getBlockUnits(block: ScheduleBlock, subjMap: Map<string, Subject>): number {
  const units = block.subject_codes
    .map((c) => subjMap.get(c.toUpperCase())?.total_units)
    .filter((u): u is number => typeof u === 'number');
  return units.length > 0 ? Math.max(...units) : 3;
}

function computeLoads(
  blocks: ScheduleBlock[],
  subjects: Subject[],
  instructors: Instructor[]
): Record<string, InstructorLoadSummary> {
  const subjMap = new Map(subjects.map((s) => [s.subject_code.toUpperCase(), s]));
  const loads: Record<string, number> = {};
  const units: Record<string, number> = {};

  for (const b of blocks) {
    loads[b.instructor_id] = (loads[b.instructor_id] || 0) + 1;
    units[b.instructor_id] = (units[b.instructor_id] || 0) + getBlockUnits(b, subjMap);
  }

  const out: Record<string, InstructorLoadSummary> = {};
  for (const ins of instructors) {
    const cLoads = loads[ins.instructor_id] || 0;
    const cUnits = units[ins.instructor_id] || 0;
    const maxL = ins.max_regular_loads;
    const maxU = maxL * 3;
    out[ins.instructor_id] = {
      current_loads: cLoads,
      current_units: cUnits,
      max_regular_loads: maxL,
      max_regular_units: maxU,
      is_extra_load: cLoads > maxL || cUnits > maxU,
    };
  }
  return out;
}

function tagExtraLoad(blocks: ScheduleBlock[], subjects: Subject[], instructors: Instructor[]) {
  const subjMap = new Map(subjects.map((s) => [s.subject_code.toUpperCase(), s]));
  const insMap = new Map(instructors.map((i) => [i.instructor_id, i]));
  const grouped = new Map<string, ScheduleBlock[]>();
  for (const b of blocks) {
    const arr = grouped.get(b.instructor_id) || [];
    arr.push(b);
    grouped.set(b.instructor_id, arr);
  }
  for (const [insId, list] of grouped.entries()) {
    const maxL = insMap.get(insId)?.max_regular_loads ?? 8;
    const maxU = maxL * 3;
    const ordered = [...list].sort((a, b) =>
      a.is_locked === b.is_locked ? a.block_id.localeCompare(b.block_id) : a.is_locked ? -1 : 1
    );
    let rL = 0;
    let rU = 0;
    for (const blk of ordered) {
      rL += 1;
      rU += getBlockUnits(blk, subjMap);
      blk.is_extra_load = rL > maxL || rU > maxU;
    }
  }
}

function insWindowAllows(ins: Instructor, day: DayPattern, start: number, end: number): boolean {
  const allWins = ins.preferred_time_windows || [];
  if (allWins.length === 0) {
    return ins.available_days.includes(day);
  }
  const dayWins = allWins.filter((w) => w.day_pattern === day);
  if (dayWins.length === 0) return false;
  return dayWins.some((w) => start >= timeStrToSlot(w.start_time) && end <= timeStrToSlot(w.end_time));
}

function formatInstructorDayWindows(ins: Instructor, day: DayPattern): string {
  const dayWins = (ins.preferred_time_windows || []).filter((w) => w.day_pattern === day);
  if (dayWins.length === 0) return 'none';
  return dayWins
    .map((w) => `${slotToTimeStr(timeStrToSlot(w.start_time))}-${slotToTimeStr(timeStrToSlot(w.end_time))}`)
    .join(', ');
}

function validateScheduleLocal(
  blocks: ScheduleBlock[],
  instructors: Instructor[],
  rooms: Room[],
  subjects: Subject[]
): ConflictItem[] {
  const conflicts: ConflictItem[] = [];
  const insMap = new Map(instructors.map((i) => [i.instructor_id, i]));
  const roomMap = new Map(rooms.map((r) => [r.room_code.toUpperCase(), r]));
  const subjMap = new Map(subjects.map((s) => [s.subject_code.toUpperCase(), s]));

  for (let i = 0; i < blocks.length; i++) {
    const a = blocks[i];
    for (let j = i + 1; j < blocks.length; j++) {
      const b = blocks[j];
      if (a.day_pattern !== b.day_pattern) continue;
      if (!overlaps(a.start_slot, a.end_slot, b.start_slot, b.end_slot)) continue;

      if (a.room_code.toUpperCase() === b.room_code.toUpperCase()) {
        conflicts.push({
          conflict_id: `CONF-ROOM-${a.block_id}-${b.block_id}`,
          type: 'ROOM_DOUBLE_BOOKED',
          severity: 'CRITICAL',
          affected_block_ids: [a.block_id, b.block_id],
          message: `Room ${a.room_code} is double-booked on ${a.day_pattern}: ${a.subject_codes.join('/')} (${a.start_time}-${a.end_time}) overlaps with ${b.subject_codes.join('/')} (${b.start_time}-${b.end_time}).`,
        });
      }
      if (a.instructor_id === b.instructor_id) {
        const insName = insMap.get(a.instructor_id)?.name ?? a.instructor_id;
        conflicts.push({
          conflict_id: `CONF-INS-${a.block_id}-${b.block_id}`,
          type: 'INSTRUCTOR_DOUBLE_BOOKED',
          severity: 'CRITICAL',
          affected_block_ids: [a.block_id, b.block_id],
          message: `Instructor ${insName} (${a.instructor_id}) is double-booked on ${a.day_pattern}: ${a.subject_codes.join('/')} (${a.room_code}) overlaps with ${b.subject_codes.join('/')} (${b.room_code}).`,
        });
      }
      const sharedSecs = a.section_codes.filter((s) => b.section_codes.includes(s));
      if (sharedSecs.length > 0) {
        conflicts.push({
          conflict_id: `CONF-SEC-${a.block_id}-${b.block_id}`,
          type: 'SECTION_DOUBLE_BOOKED',
          severity: 'CRITICAL',
          affected_block_ids: [a.block_id, b.block_id],
          message: `Section(s) ${sharedSecs.join(', ')} have overlapping classes on ${a.day_pattern}: ${a.subject_codes.join('/')} conflicts with ${b.subject_codes.join('/')}.`,
        });
      }
    }
  }

  for (const blk of blocks) {
    const subjObjs = blk.subject_codes
      .map((c) => subjMap.get(c.toUpperCase()))
      .filter((s): s is Subject => Boolean(s));
    const room = roomMap.get(blk.room_code.toUpperCase());
    const ins = insMap.get(blk.instructor_id);
    const label = blk.subject_codes.join('/');

    if (blk.start_slot < MIN_SLOT || blk.end_slot > MAX_SLOT || blk.end_slot <= blk.start_slot) {
      conflicts.push({
        conflict_id: `CONF-TIME-${blk.block_id}`,
        type: 'INVALID_TIME_BOUNDS',
        severity: 'CRITICAL',
        affected_block_ids: [blk.block_id],
        message: `${label} falls outside 07:00 AM–09:00 PM operational bounds.`,
      });
    }

    if (blk.end_slot > blk.start_slot && overlapsLunch(blk.start_slot, blk.end_slot)) {
      conflicts.push({
        conflict_id: `CONF-LUNCH-${blk.block_id}`,
        type: 'LUNCH_BREAK_VIOLATION',
        severity: 'CRITICAL',
        affected_block_ids: [blk.block_id],
        message: 'Schedule overlaps the fixed 12:00 PM – 01:00 PM lunch break.',
      });
    }

    if (subjObjs.length > 0) {
      const hrs = Math.max(...subjObjs.map((s) => s.weekly_hours));
      const expected = getDurationSlots(blk.day_pattern, hrs);
      if (expected === null) {
        conflicts.push({
          conflict_id: `CONF-DAYPAT-${blk.block_id}`,
          type: 'INVALID_DAY_PATTERN',
          severity: 'CRITICAL',
          affected_block_ids: [blk.block_id],
          message: `${label} (${hrs} hrs/wk) cannot be scheduled on ${blk.day_pattern}.`,
        });
      } else if (blk.end_slot - blk.start_slot !== expected) {
        conflicts.push({
          conflict_id: `CONF-DUR-${blk.block_id}`,
          type: 'INVALID_SESSION_DURATION',
          severity: 'HIGH',
          affected_block_ids: [blk.block_id],
          message: `${label} on ${blk.day_pattern} spans ${((blk.end_slot - blk.start_slot) * 0.5).toFixed(1)} hrs, but requires ${(expected * 0.5).toFixed(1)} hrs.`,
        });
      }
    }

    if (room) {
      if (
        blk.combined_enrollee_size != null &&
        blk.combined_enrollee_size > room.student_capacity
      ) {
        conflicts.push({
          conflict_id: `CONF-CAP-${blk.block_id}`,
          type: 'ROOM_OVERCAPACITY',
          severity: 'HIGH',
          affected_block_ids: [blk.block_id],
          message: `${label} (${blk.section_codes.join(', ')}) has ${blk.combined_enrollee_size} enrollees, exceeding ${room.room_code} capacity (${room.student_capacity}).`,
        });
      }
      const reqPe = subjObjs.some((s) => s.is_pe_or_gym);
      const reqLab = subjObjs.some((s) => s.requires_lab);
      if (reqPe && room.room_type !== 'Gymnasium') {
        conflicts.push({
          conflict_id: `CONF-PE-${blk.block_id}`,
          type: 'ROOM_TYPE_MISMATCH',
          severity: 'CRITICAL',
          affected_block_ids: [blk.block_id],
          message: `PATHFIT/PE subject ${label} requires Gymnasium (M-GYM), not ${room.room_code}.`,
        });
      } else if (!reqPe && room.room_type === 'Gymnasium') {
        conflicts.push({
          conflict_id: `CONF-GYM-${blk.block_id}`,
          type: 'ROOM_TYPE_MISMATCH',
          severity: 'CRITICAL',
          affected_block_ids: [blk.block_id],
          message: `Non-PE subject ${label} cannot be placed in Gymnasium ${room.room_code}.`,
        });
      } else if (reqLab && room.room_type !== 'Laboratory') {
        conflicts.push({
          conflict_id: `CONF-LAB-${blk.block_id}`,
          type: 'LAB_MISMATCH',
          severity: 'CRITICAL',
          affected_block_ids: [blk.block_id],
          message: `Lab subject ${label} requires a Laboratory room, not ${room.room_code} (${room.room_type}).`,
        });
      }
    }

    if (ins) {
      if (!ins.available_days.includes(blk.day_pattern)) {
        conflicts.push({
          conflict_id: `CONF-DAY-${blk.block_id}`,
          type: 'INSTRUCTOR_UNAVAILABLE',
          severity: 'CRITICAL',
          affected_block_ids: [blk.block_id],
          message: `${ins.name} (${ins.employment_type}) is unavailable on ${blk.day_pattern} (available days: ${ins.available_days.join(', ')}; subject: ${label}).`,
        });
      } else if (!insWindowAllows(ins, blk.day_pattern, blk.start_slot, blk.end_slot)) {
        const allowed = formatInstructorDayWindows(ins, blk.day_pattern);
        conflicts.push({
          conflict_id: `CONF-WIN-${blk.block_id}`,
          type: 'INSTRUCTOR_UNAVAILABLE',
          severity: 'CRITICAL',
          affected_block_ids: [blk.block_id],
          message: `${label} (${blk.day_pattern} ${blk.start_time}-${blk.end_time}) falls outside ${ins.name}'s available ${blk.day_pattern} window(s): ${allowed}.`,
        });
      }
      const forte = new Set(ins.subject_forte.map((c) => c.toUpperCase()));
      if (!blk.subject_codes.some((c) => forte.has(c.toUpperCase()))) {
        conflicts.push({
          conflict_id: `CONF-FORTE-${blk.block_id}`,
          type: 'INSTRUCTOR_FORTE_MISMATCH',
          severity: 'WARNING',
          affected_block_ids: [blk.block_id],
          message: `Warning: ${ins.name} does not list ${label} in their subject forte.`,
        });
      }
    }
  }

  // Load caps
  const loadSummary = computeLoads(blocks, subjects, instructors);
  for (const ins of instructors) {
    const st = loadSummary[ins.instructor_id];
    if (!st) continue;
    if (st.current_loads > st.max_regular_loads || st.current_units > st.max_regular_units) {
      const affected = blocks
        .filter((b) => b.instructor_id === ins.instructor_id)
        .map((b) => b.block_id);
      if (ins.employment_type === 'Part-Time' || !ins.allow_extra_load) {
        conflicts.push({
          conflict_id: `CONF-CAP-INS-${ins.instructor_id}`,
          type: 'INSTRUCTOR_LOAD_EXCEEDED',
          severity: 'CRITICAL',
          affected_block_ids: affected,
          message: `${ins.name} (${ins.employment_type}) has ${st.current_loads} loads (${st.current_units} units), exceeding strict cap of ${st.max_regular_loads} loads (${st.max_regular_units} units).`,
        });
      } else {
        conflicts.push({
          conflict_id: `CONF-EXTRA-${ins.instructor_id}`,
          type: 'INSTRUCTOR_EXTRA_LOAD',
          severity: 'WARNING',
          affected_block_ids: affected,
          message: `${ins.name} (Full-Time) has ${st.current_loads} loads (${st.current_units} units); loads above ${st.max_regular_loads} are tagged as Extra Load.`,
        });
      }
    }
  }

  return conflicts;
}

function isRoomCompatible(
  room: Room,
  size: number | null,
  reqLab: boolean,
  reqPe: boolean
): boolean {
  if (size != null && room.student_capacity < size) return false;
  if (reqPe) return room.room_type === 'Gymnasium';
  if (room.room_type === 'Gymnasium') return false;
  if (reqLab) return room.room_type === 'Laboratory';
  return room.room_type === 'Lecture' || room.room_type === 'Special' || room.room_type === 'Laboratory';
}

function findPlacement(
  candidate: {
    subject_codes: string[];
    section_codes: string[];
    combined_enrollee_size: number | null;
    weekly_hours: number;
    requires_lab: boolean;
    is_pe_or_gym: boolean;
    unit_credits: number;
  },
  placed: ScheduleBlock[],
  instructors: Instructor[],
  rooms: Room[],
  subjects: Subject[],
  preferred?: { day: DayPattern; start: number; room: string; ins: string }
): { day: DayPattern; start: number; end: number; room: string; ins: string } | null {
  const validDays = getValidDaysForHours(candidate.weekly_hours);
  const compatRooms = rooms
    .filter((r) =>
      isRoomCompatible(r, candidate.combined_enrollee_size, candidate.requires_lab, candidate.is_pe_or_gym)
    )
    .sort((a, b) => {
      if (preferred && a.room_code === preferred.room) return -1;
      if (preferred && b.room_code === preferred.room) return 1;
      // Prefer Lecture rooms for non-lab lectures
      if (!candidate.requires_lab && !candidate.is_pe_or_gym) {
        const score = (t: Room['room_type']) => (t === 'Lecture' ? 0 : t === 'Special' ? 1 : 2);
        return score(a.room_type) - score(b.room_type);
      }
      return a.student_capacity - b.student_capacity;
    });

  const subjSet = new Set(candidate.subject_codes.map((c) => c.toUpperCase()));
  const loads = computeLoads(placed, subjects, instructors);

  const sortInsByPreference = (list: Instructor[]) =>
    [...list].sort((a, b) => {
      if (preferred && a.instructor_id === preferred.ins) return -1;
      if (preferred && b.instructor_id === preferred.ins) return 1;
      const la = loads[a.instructor_id]?.current_loads ?? 0;
      const lb = loads[b.instructor_id]?.current_loads ?? 0;
      return la - lb;
    });

  const forteInstructors = sortInsByPreference(
    instructors.filter((ins) => ins.subject_forte.some((f) => subjSet.has(f.toUpperCase())))
  );
  const nonForteInstructors = sortInsByPreference(
    instructors.filter((ins) => !ins.subject_forte.some((f) => subjSet.has(f.toUpperCase())))
  );

  const canPlace = (day: DayPattern, start: number, end: number, roomCode: string, ins: Instructor): boolean => {
    if (start < MIN_SLOT || end > MAX_SLOT) return false;
    if (overlapsLunch(start, end)) return false;
    if (!ins.available_days.includes(day)) return false;
    if (!insWindowAllows(ins, day, start, end)) return false;

    const st = loads[ins.instructor_id];
    const nextLoads = (st?.current_loads ?? 0) + 1;
    const nextUnits = (st?.current_units ?? 0) + candidate.unit_credits;
    if (ins.employment_type === 'Part-Time' || !ins.allow_extra_load) {
      if (nextLoads > ins.max_regular_loads || nextUnits > ins.max_regular_loads * 3) return false;
    } else if (nextLoads > ins.max_regular_loads + 4) {
      return false;
    }

    for (const blk of placed) {
      if (blk.day_pattern !== day) continue;
      if (!overlaps(start, end, blk.start_slot, blk.end_slot)) continue;
      if (blk.room_code === roomCode) return false;
      if (blk.instructor_id === ins.instructor_id) return false;
      if (blk.section_codes.some((s) => candidate.section_codes.includes(s))) return false;
    }
    return true;
  };

  // Check preferred exact slot first (minimal perturbation — preserves manual non-forte assignments too)
  if (preferred) {
    const dur = getDurationSlots(preferred.day, candidate.weekly_hours);
    const pRoom = compatRooms.find((r) => r.room_code === preferred.room);
    const pIns = instructors.find((i) => i.instructor_id === preferred.ins);
    if (dur && pRoom && pIns && canPlace(preferred.day, preferred.start, preferred.start + dur, pRoom.room_code, pIns)) {
      return {
        day: preferred.day,
        start: preferred.start,
        end: preferred.start + dur,
        room: pRoom.room_code,
        ins: pIns.instructor_id,
      };
    }
  }

  // Order days preferring daytime paired slots first
  const orderedDays = preferred
    ? [preferred.day, ...validDays.filter((d) => d !== preferred.day)]
    : validDays;

  // Strongly prefer forte-qualified instructors first (regular cap then FT extra load),
  // falling back to non-forte available instructors only when no forte match is feasible.
  for (const instructorPool of [forteInstructors, nonForteInstructors]) {
    if (instructorPool.length === 0) continue;
    for (const allowExtraPass of [false, true]) {
      for (const day of orderedDays) {
        const dur = getDurationSlots(day, candidate.weekly_hours);
        if (!dur) continue;

        for (let start = 0; start <= MAX_SLOT - dur; start += 1) {
          const end = start + dur;
          for (const ins of instructorPool) {
            const st = loads[ins.instructor_id];
            const wouldBeExtra =
              (st?.current_loads ?? 0) + 1 > ins.max_regular_loads ||
              (st?.current_units ?? 0) + candidate.unit_credits > ins.max_regular_loads * 3;
            if (!allowExtraPass && wouldBeExtra) continue;

            for (const room of compatRooms) {
              if (canPlace(day, start, end, room.room_code, ins)) {
                return { day, start, end, room: room.room_code, ins: ins.instructor_id };
              }
            }
          }
        }
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Stateful Local Fallback Store
// ---------------------------------------------------------------------------

interface FallbackUserRecord extends AuthUser {
  password: string;
}

const FINALIZED_SEMESTER_ID = 'AY2025-2026-2ND';

function seedFallbackUsers(): FallbackUserRecord[] {
  const now = new Date().toISOString();
  return [
    {
      user_id: 'USR-ADMIN-01',
      username: 'admin',
      full_name: 'System Administrator',
      email: 'admin@columban.edu.ph',
      password: 'admin123',
      role: 'ADMIN',
      linked_instructor_id: null,
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    {
      user_id: 'USR-SCHED-01',
      username: 'scheduler',
      full_name: 'Dr. Elena Navarro',
      email: 'scheduler@columban.edu.ph',
      password: 'scheduler123',
      role: 'MAIN_SCHEDULER',
      linked_instructor_id: null,
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    {
      user_id: 'USR-INST-01',
      username: 'instructor',
      full_name: 'Dr. Ricardo Mendoza',
      email: 'rmendoza@columban.edu.ph',
      password: 'instructor123',
      role: 'INSTRUCTOR',
      linked_instructor_id: 'INS-01',
      is_active: true,
      created_at: now,
      updated_at: now,
    },
  ];
}

function toPublicUser(record: FallbackUserRecord): AuthUser {
  const { password: _omitted, ...publicUser } = record;
  void _omitted;
  return { ...publicUser };
}

class FallbackStore {
  instructors: Instructor[] = seedInstructors();
  rooms: Room[] = seedRooms();
  subjects: Subject[] = seedSubjects();
  users: FallbackUserRecord[] = seedFallbackUsers();
  currentUserId: string | null = null;
  semesters: Semester[] = [
    {
      semester_id: DEFAULT_SEMESTER_ID,
      academic_year: '2026-2027',
      semester: '2nd Sem',
      status: 'Active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      semester_id: FINALIZED_SEMESTER_ID,
      academic_year: '2025-2026',
      semester: '2nd Sem',
      status: 'Finalized',
      created_at: new Date(Date.now() - 86400000 * 90).toISOString(),
      updated_at: new Date(Date.now() - 86400000 * 30).toISOString(),
    },
  ];
  offerings: SectionOffering[] = seedOfferings(DEFAULT_SEMESTER_ID);
  blocks: ScheduleBlock[] = [];
  trash: Array<{
    trash_id: string;
    semester_id: string;
    academic_year: string;
    semester: Semester['semester'];
    status: Semester['status'];
    semester_doc: Semester;
    offerings: SectionOffering[];
    blocks: ScheduleBlock[];
    deleted_at: string;
    expires_at: string;
  }> = [];

  constructor() {
    this.blocks = seedInitialBlocks(this.offerings, DEFAULT_SEMESTER_ID);
    // Pre-generate an initial clean schedule so the live preview opens populated and immediately inspectable!
    const gen = this.generateSchedule(DEFAULT_SEMESTER_ID, {
      enable_auto_merge: true,
      low_enrollment_threshold: 22,
    });
    const activeBlocks = gen.blocks;

    // Also seed a realistic Finalized schedule for AY2025-2026-2ND so Instructor login shows real published classes
    const finalizedOfferings = this.offerings
      .filter((o) => o.semester_id === DEFAULT_SEMESTER_ID)
      .map((o) => ({
        ...o,
        offering_id: o.offering_id.replace(DEFAULT_SEMESTER_ID, FINALIZED_SEMESTER_ID),
        semester_id: FINALIZED_SEMESTER_ID,
      }));
    const finalizedBlocks = activeBlocks.map((b) => ({
      ...b,
      block_id: b.block_id.replace(DEFAULT_SEMESTER_ID, FINALIZED_SEMESTER_ID),
      semester_id: FINALIZED_SEMESTER_ID,
      offering_ids: b.offering_ids.map((id) =>
        id.replace(DEFAULT_SEMESTER_ID, FINALIZED_SEMESTER_ID)
      ),
      subject_codes: [...b.subject_codes],
      section_codes: [...b.section_codes],
    }));

    this.offerings = [...this.offerings, ...finalizedOfferings];
    this.blocks = [...activeBlocks, ...finalizedBlocks];
  }

  private getActiveUserRecord(): FallbackUserRecord | null {
    if (!this.currentUserId) return null;
    const found = this.users.find((u) => u.user_id === this.currentUserId && u.is_active);
    return found ?? null;
  }

  private requireRole(...roles: UserRole[]): FallbackUserRecord {
    const user = this.getActiveUserRecord();
    if (!user) {
      throw new Error('Authentication required. Please sign in.');
    }
    if (!roles.includes(user.role)) {
      throw new Error('You do not have permission to perform this action.');
    }
    return user;
  }

  clearSession(): void {
    this.currentUserId = null;
  }

  login(username: string, password: string): TokenResponse {
    const normalized = username.trim().toLowerCase();
    const record = this.users.find((u) => u.username === normalized);
    if (!record || record.password !== password) {
      throw new Error('Invalid username or password.');
    }
    if (!record.is_active) {
      throw new Error('This account is deactivated. Contact your system administrator.');
    }
    this.currentUserId = record.user_id;
    return {
      access_token: `fallback-jwt:${record.user_id}`,
      token_type: 'bearer',
      expires_in_minutes: 480,
      user: toPublicUser(record),
    };
  }

  getCurrentUser(token?: string | null): AuthUser {
    if (token && token.startsWith('fallback-jwt:')) {
      const uid = token.slice('fallback-jwt:'.length).trim();
      const matched = this.users.find((u) => u.user_id === uid);
      if (!matched || !matched.is_active) {
        this.currentUserId = null;
        throw new Error('Session expired. Please sign in again.');
      }
      this.currentUserId = matched.user_id;
      return toPublicUser(matched);
    }
    const active = this.getActiveUserRecord();
    if (!active) {
      throw new Error('Authentication required. Please sign in.');
    }
    return toPublicUser(active);
  }

  listUsers(): AuthUser[] {
    this.requireRole('ADMIN');
    return this.users
      .slice()
      .sort((a, b) => a.role.localeCompare(b.role) || a.username.localeCompare(b.username))
      .map(toPublicUser);
  }

  createUser(payload: UserCreatePayload): AuthUser {
    this.requireRole('ADMIN');
    const username = payload.username.trim().toLowerCase();
    const email = payload.email.trim().toLowerCase();
    const fullName = payload.full_name.trim();
    if (!/^[a-z0-9][a-z0-9._-]{2,47}$/.test(username)) {
      throw new Error(
        "Username must be 3-48 characters using lowercase letters, numbers, '.', '_', or '-'."
      );
    }
    if (fullName.length < 2) throw new Error('Full name must be at least 2 characters.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new Error('Please provide a valid email address.');
    }
    if (!payload.password || payload.password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }
    if (this.users.some((u) => u.username === username || u.email === email)) {
      throw new Error('A user with that username or email already exists.');
    }

    let linkedId: string | null = null;
    if (payload.role === 'INSTRUCTOR' && payload.linked_instructor_id) {
      linkedId = payload.linked_instructor_id.trim().toUpperCase();
      if (!this.instructors.some((i) => i.instructor_id === linkedId)) {
        throw new Error(`Instructor '${linkedId}' not found in Master Data.`);
      }
    }

    const now = new Date().toISOString();
    const created: FallbackUserRecord = {
      user_id: `USR-${Math.random().toString(16).slice(2, 10).toUpperCase()}`,
      username,
      full_name: fullName,
      email,
      password: payload.password,
      role: payload.role,
      linked_instructor_id: linkedId,
      is_active: payload.is_active ?? true,
      created_at: now,
      updated_at: now,
    };
    this.users.push(created);
    return toPublicUser(created);
  }

  updateUser(userId: string, payload: UserUpdatePayload): AuthUser {
    this.requireRole('ADMIN');
    const idx = this.users.findIndex((u) => u.user_id === userId);
    if (idx === -1) throw new Error(`User '${userId}' not found.`);
    const existing = this.users[idx];

    const nextRole = payload.role ?? existing.role;
    const nextActive = payload.is_active ?? existing.is_active;

    const wasActiveAdmin = existing.role === 'ADMIN' && existing.is_active;
    const willBeActiveAdmin = nextRole === 'ADMIN' && nextActive;
    if (wasActiveAdmin && !willBeActiveAdmin) {
      const activeAdmins = this.users.filter((u) => u.role === 'ADMIN' && u.is_active).length;
      if (activeAdmins <= 1) {
        throw new Error('Cannot demote or deactivate the last active Administrator account.');
      }
    }

    const nextEmail = payload.email !== undefined ? payload.email.trim().toLowerCase() : existing.email;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nextEmail)) {
      throw new Error('Please provide a valid email address.');
    }
    if (this.users.some((u) => u.user_id !== userId && u.email === nextEmail)) {
      throw new Error('Another user already uses that email address.');
    }

    let nextLinked = existing.linked_instructor_id;
    if (nextRole !== 'INSTRUCTOR') {
      nextLinked = null;
    } else if (payload.linked_instructor_id !== undefined) {
      const cleaned = payload.linked_instructor_id ? payload.linked_instructor_id.trim().toUpperCase() : null;
      if (cleaned && !this.instructors.some((i) => i.instructor_id === cleaned)) {
        throw new Error(`Instructor '${cleaned}' not found in Master Data.`);
      }
      nextLinked = cleaned;
    }

    if (payload.password !== undefined && payload.password.length > 0 && payload.password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }

    const updated: FallbackUserRecord = {
      ...existing,
      full_name: payload.full_name !== undefined ? payload.full_name.trim() : existing.full_name,
      email: nextEmail,
      role: nextRole,
      linked_instructor_id: nextLinked,
      is_active: nextActive,
      password: payload.password ? payload.password : existing.password,
      updated_at: new Date().toISOString(),
    };
    this.users[idx] = updated;
    return toPublicUser(updated);
  }

  deleteUser(userId: string): void {
    const actor = this.requireRole('ADMIN');
    const target = this.users.find((u) => u.user_id === userId);
    if (!target) throw new Error(`User '${userId}' not found.`);
    if (target.user_id === actor.user_id) {
      throw new Error('You cannot delete your own currently signed-in account.');
    }
    if (target.role === 'ADMIN' && target.is_active) {
      const activeAdmins = this.users.filter((u) => u.role === 'ADMIN' && u.is_active).length;
      if (activeAdmins <= 1) {
        throw new Error('Cannot delete the last active Administrator account.');
      }
    }
    this.users = this.users.filter((u) => u.user_id !== userId);
  }

  listSemesters(): Semester[] {
    const activeUser = this.getActiveUserRecord();
    const visible =
      activeUser?.role === 'INSTRUCTOR'
        ? this.semesters.filter((s) => s.status === 'Finalized')
        : this.semesters;
    return visible.map((s) => ({
      ...s,
      block_count: this.blocks.filter((b) => b.semester_id === s.semester_id).length,
      offering_count: this.offerings.filter((o) => o.semester_id === s.semester_id).length,
    }));
  }

  private purgeExpiredTrash(): void {
    const nowMs = Date.now();
    this.trash = this.trash.filter((item) => Date.parse(item.expires_at) > nowMs);
  }

  deleteSemesterToTrash(semesterId: string): TrashMoveResponse {
    const sem = this.semesters.find((s) => s.semester_id === semesterId);
    if (!sem) throw new Error(`Semester '${semesterId}' not found.`);

    const semOfferings = this.offerings
      .filter((o) => o.semester_id === semesterId)
      .map((o) => ({ ...o }));
    const semBlocks = this.blocks
      .filter((b) => b.semester_id === semesterId)
      .map((b) => ({
        ...b,
        offering_ids: [...b.offering_ids],
        subject_codes: [...b.subject_codes],
        section_codes: [...b.section_codes],
      }));

    const nowMs = Date.now();
    const deletedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + 7 * 86400 * 1000).toISOString();
    const trashId = `TRASH-${Math.random().toString(36).slice(2, 10).toUpperCase()}${Date.now().toString(36).slice(-4).toUpperCase()}`;

    this.trash.unshift({
      trash_id: trashId,
      semester_id: sem.semester_id,
      academic_year: sem.academic_year,
      semester: sem.semester,
      status: sem.status,
      semester_doc: { ...sem },
      offerings: semOfferings,
      blocks: semBlocks,
      deleted_at: deletedAt,
      expires_at: expiresAt,
    });

    this.semesters = this.semesters.filter((s) => s.semester_id !== semesterId);
    this.offerings = this.offerings.filter((o) => o.semester_id !== semesterId);
    this.blocks = this.blocks.filter((b) => b.semester_id !== semesterId);

    return {
      trash_id: trashId,
      semester_id: semesterId,
      expires_at: expiresAt,
      message: `Moved AY ${sem.academic_year} · ${sem.semester} (${semBlocks.length} blocks) to Trash. It will be permanently deleted in 7 days unless restored.`,
    };
  }

  getTrashedSchedules(): TrashedSchedule[] {
    this.purgeExpiredTrash();
    const nowMs = Date.now();
    return this.trash
      .slice()
      .sort((a, b) => Date.parse(b.deleted_at) - Date.parse(a.deleted_at))
      .map((item) => {
        const remainingMs = Math.max(0, Date.parse(item.expires_at) - nowMs);
        const daysRemaining = Math.max(1, Math.ceil(remainingMs / (86400 * 1000)));
        return {
          trash_id: item.trash_id,
          semester_id: item.semester_id,
          academic_year: item.academic_year,
          semester: item.semester,
          status: item.status,
          deleted_at: item.deleted_at,
          expires_at: item.expires_at,
          days_remaining: daysRemaining,
          block_count: item.blocks.length,
          offering_count: item.offerings.length,
        };
      });
  }

  restoreTrashedSchedule(trashId: string, targetSemesterId?: string): TrashRestoreResponse {
    this.purgeExpiredTrash();
    const idx = this.trash.findIndex((t) => t.trash_id === trashId);
    if (idx === -1) {
      throw new Error('Trashed schedule not found or has already expired.');
    }
    const item = this.trash[idx];
    const nowIso = new Date().toISOString();

    let targetSem = targetSemesterId
      ? this.semesters.find((s) => s.semester_id === targetSemesterId)
      : undefined;

    if (!targetSem) {
      const recreated: Semester = {
        ...item.semester_doc,
        semester_id: item.semester_id,
        academic_year: item.academic_year,
        semester: item.semester,
        status: item.status,
        updated_at: nowIso,
      };
      this.semesters.unshift(recreated);
      targetSem = recreated;
    }

    const destSemId = targetSem.semester_id;
    const offeringIdMap = new Map<string, string>();
    const preparedOfferings: SectionOffering[] = item.offerings.map((off) => {
      const newOid =
        destSemId !== item.semester_id
          ? `OFF-${destSemId}-${off.program}${off.year_level}${off.section}-${off.subject_code}-${Math.random()
              .toString(36)
              .slice(2, 8)
              .toUpperCase()}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)
          : off.offering_id;
      offeringIdMap.set(off.offering_id, newOid);
      return {
        ...off,
        offering_id: newOid,
        semester_id: destSemId,
      };
    });

    const preparedBlocks: ScheduleBlock[] = item.blocks.map((blk) => {
      const subjPrefix = blk.subject_codes[0] || 'BLK';
      const newBid =
        destSemId !== item.semester_id
          ? `BLK-${destSemId}-${subjPrefix}-${Math.random().toString(36).slice(2, 10).toUpperCase()}`
              .replace(/[^A-Za-z0-9_-]/g, '')
              .slice(0, 64)
          : blk.block_id;
      return {
        ...blk,
        block_id: newBid,
        semester_id: destSemId,
        offering_ids: blk.offering_ids.map((oid) => offeringIdMap.get(oid) ?? oid),
        subject_codes: [...blk.subject_codes],
        section_codes: [...blk.section_codes],
      };
    });

    tagExtraLoad(preparedBlocks, this.subjects, this.instructors);
    const conflicts = validateScheduleLocal(preparedBlocks, this.instructors, this.rooms, this.subjects);
    const hardConflicts = conflicts.filter(
      (c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'
    ).length;

    this.offerings = [
      ...this.offerings.filter((o) => o.semester_id !== destSemId),
      ...preparedOfferings,
    ];
    this.blocks = [
      ...this.blocks.filter((b) => b.semester_id !== destSemId),
      ...preparedBlocks,
    ];
    targetSem.updated_at = nowIso;
    targetSem.conflict_count = hardConflicts;

    this.trash.splice(idx, 1);

    return {
      semester: {
        ...targetSem,
        block_count: preparedBlocks.length,
        offering_count: preparedOfferings.length,
      },
      restored_from_semester_id: item.semester_id,
      block_count: preparedBlocks.length,
      offering_count: preparedOfferings.length,
      conflict_count: hardConflicts,
      message: `Restored AY ${item.academic_year} · ${item.semester} (${preparedBlocks.length} blocks) onto ${destSemId}.`,
    };
  }

  permanentlyDeleteTrash(trashId: string): void {
    const before = this.trash.length;
    this.trash = this.trash.filter((t) => t.trash_id !== trashId);
    if (this.trash.length === before) {
      throw new Error(`Trashed schedule '${trashId}' not found.`);
    }
  }

  listInstructors(semesterId?: string): Instructor[] {
    const semBlocks = semesterId ? this.blocks.filter((b) => b.semester_id === semesterId) : [];
    const loads = semesterId ? computeLoads(semBlocks, this.subjects, this.instructors) : {};
    return this.instructors.map((ins) => {
      const st = loads[ins.instructor_id];
      return {
        ...ins,
        max_regular_units: ins.max_regular_loads * 3,
        current_loads: st?.current_loads ?? 0,
        current_units: st?.current_units ?? 0,
        is_extra_load: st?.is_extra_load ?? false,
      };
    });
  }

  updateInstructor(instructorId: string, patch: Partial<Instructor>): Instructor {
    const idx = this.instructors.findIndex((i) => i.instructor_id === instructorId);
    if (idx === -1) throw new Error(`Instructor '${instructorId}' not found.`);

    const current = this.instructors[idx];
    const merged: Instructor = {
      ...current,
      ...patch,
      instructor_id: current.instructor_id,
    };

    if (merged.employment_type === 'Part-Time') {
      merged.max_regular_loads = Math.min(merged.max_regular_loads, 5);
      merged.allow_extra_load = false;
    } else if (merged.max_regular_loads <= 0) {
      merged.max_regular_loads = 8;
    }

    if (merged.subject_forte) {
      merged.subject_forte = Array.from(
        new Set(merged.subject_forte.map((c) => c.trim().toUpperCase()).filter(Boolean))
      );
    }

    const dayOrder: DayPattern[] = ['MTH', 'TF', 'W', 'S'];
    if (merged.preferred_time_windows && merged.preferred_time_windows.length > 0) {
      for (const w of merged.preferred_time_windows) {
        const ws = timeStrToSlot(w.start_time);
        const we = timeStrToSlot(w.end_time);
        if (we <= ws) {
          throw new Error(`Invalid time window on ${w.day_pattern}: end time must be after start time.`);
        }
      }
      const winDays = new Set(merged.preferred_time_windows.map((w) => w.day_pattern));
      merged.available_days = dayOrder.filter((d) => winDays.has(d));
    } else {
      merged.preferred_time_windows = merged.available_days.map((day_pattern) => ({
        day_pattern,
        start_time: '07:00',
        end_time: '21:00',
      }));
    }

    this.instructors[idx] = merged;
    return {
      ...merged,
      max_regular_units: merged.max_regular_loads * 3,
    };
  }

  updateRoom(roomCode: string, patch: Partial<Room>): Room {
    const code = roomCode.trim().toUpperCase();
    const idx = this.rooms.findIndex((r) => r.room_code.toUpperCase() === code);
    if (idx === -1) throw new Error(`Room '${code}' not found.`);
    const updated: Room = {
      ...this.rooms[idx],
      ...patch,
      room_code: this.rooms[idx].room_code,
    };
    this.rooms[idx] = updated;
    return { ...updated };
  }

  updateSubject(subjectCode: string, patch: Partial<Subject>): Subject {
    const code = subjectCode.trim().toUpperCase();
    const idx = this.subjects.findIndex((s) => s.subject_code.toUpperCase() === code);
    if (idx === -1) throw new Error(`Subject '${code}' not found.`);
    const merged: Subject = {
      ...this.subjects[idx],
      ...patch,
      subject_code: this.subjects[idx].subject_code,
    };
    if (merged.lab_units > 0) {
      merged.requires_lab = true;
    }
    if (merged.is_pe_or_gym && merged.requires_lab) {
      throw new Error('A subject cannot simultaneously require a Laboratory and Gymnasium.');
    }
    merged.mergeable_equivalents = Array.from(
      new Set((merged.mergeable_equivalents || []).map((c) => c.trim().toUpperCase()).filter(Boolean))
    );
    this.subjects[idx] = merged;
    return { ...merged };
  }

  getSchedule(semesterId: string, filters?: ScheduleFilters): ScheduleListResponse {
    const semDoc = this.semesters.find((s) => s.semester_id === semesterId);
    if (!semDoc) {
      throw new Error(`Semester '${semesterId}' not found.`);
    }
    const activeUser = this.getActiveUserRecord();
    if (activeUser?.role === 'INSTRUCTOR' && semDoc.status !== 'Finalized') {
      throw new Error('Instructors can only view Finalized schedules.');
    }

    const all = this.blocks.filter((b) => b.semester_id === semesterId);
    tagExtraLoad(all, this.subjects, this.instructors);
    const conflicts = validateScheduleLocal(all, this.instructors, this.rooms, this.subjects);
    const instructor_loads = computeLoads(all, this.subjects, this.instructors);

    const filtered = all.filter((blk) => {
      if (filters?.instructor_id && blk.instructor_id !== filters.instructor_id) return false;
      if (filters?.day_pattern && blk.day_pattern !== filters.day_pattern) return false;
      if (filters?.program || filters?.year_level || filters?.section) {
        const matched = blk.section_codes.some((sc) => {
          const [prog, yrSec] = sc.split(' ');
          if (!yrSec || !yrSec.includes('-')) return false;
          const [yl, sec] = yrSec.split('-');
          if (filters.program && prog !== filters.program) return false;
          if (filters.year_level && Number(yl) !== filters.year_level) return false;
          if (filters.section && sec !== filters.section) return false;
          return true;
        });
        if (!matched) return false;
      }
      return true;
    });

    filtered.sort((a, b) =>
      a.day_pattern.localeCompare(b.day_pattern) || a.start_slot - b.start_slot || a.room_code.localeCompare(b.room_code)
    );

    return { semester_id: semesterId, blocks: filtered, conflicts, instructor_loads };
  }

  generateSchedule(
    semesterId: string,
    opts: { enable_auto_merge?: boolean; low_enrollment_threshold?: number }
  ): GenerateScheduleResponse {
    const t0 = performance.now();
    const subjMap = new Map(this.subjects.map((s) => [s.subject_code.toUpperCase(), s]));
    const semOfferings = this.offerings.filter((o) => o.semester_id === semesterId);
    const locked = this.blocks
      .filter((b) => b.semester_id === semesterId && b.is_locked)
      .map((b) => ({ ...b }));
    const lockedOffIds = new Set(locked.flatMap((b) => b.offering_ids));

    const unlockedOffs = semOfferings.filter((o) => !lockedOffIds.has(o.offering_id));
    const groups: Array<{ offs: SectionOffering[]; reason: MergeReason | null }> = [];
    const byMg = new Map<string, SectionOffering[]>();
    const ungrouped: SectionOffering[] = [];

    for (const o of unlockedOffs) {
      if (o.merge_group_id) {
        const arr = byMg.get(o.merge_group_id) || [];
        arr.push(o);
        byMg.set(o.merge_group_id, arr);
      } else {
        ungrouped.push(o);
      }
    }
    for (const grp of byMg.values()) {
      const firstSubj = subjMap.get(grp[0].subject_code.toUpperCase());
      groups.push({
        offs: grp,
        reason: grp.length > 1 ? (firstSubj?.is_pe_or_gym ? 'PATHFIT_SHARED' : 'LOW_ENROLLMENT_MERGE') : null,
      });
    }

    const enableMerge = opts.enable_auto_merge ?? true;
    const threshold = opts.low_enrollment_threshold ?? 22;
    const used = new Set<string>();

    for (let i = 0; i < ungrouped.length; i++) {
      const a = ungrouped[i];
      if (used.has(a.offering_id)) continue;
      const sa = subjMap.get(a.subject_code.toUpperCase());
      if (enableMerge && sa && a.enrollee_size != null && a.enrollee_size <= threshold && !sa.is_pe_or_gym) {
        const sizeA = a.enrollee_size;
        const equiv = new Set([a.subject_code.toUpperCase(), ...sa.mergeable_equivalents.map((e) => e.toUpperCase())]);
        const partner = ungrouped.slice(i + 1).find((b) => {
          if (used.has(b.offering_id) || b.section_code === a.section_code) return false;
          if (b.enrollee_size == null) return false;
          const sb = subjMap.get(b.subject_code.toUpperCase());
          return (
            sb &&
            b.enrollee_size <= threshold &&
            sizeA + b.enrollee_size <= (sa.requires_lab ? 40 : 45) &&
            equiv.has(b.subject_code.toUpperCase()) &&
            sb.requires_lab === sa.requires_lab &&
            sb.weekly_hours === sa.weekly_hours
          );
        });
        if (partner) {
          used.add(a.offering_id);
          used.add(partner.offering_id);
          groups.push({ offs: [a, partner], reason: 'LOW_ENROLLMENT_MERGE' });
          continue;
        }
      }
      used.add(a.offering_id);
      groups.push({ offs: [a], reason: null });
    }

    // Place harder (5-hr lab) classes first for highest packing quality
    groups.sort((ga, gb) => {
      const ha = subjMap.get(ga.offs[0].subject_code.toUpperCase())?.weekly_hours ?? 3;
      const hb = subjMap.get(gb.offs[0].subject_code.toUpperCase())?.weekly_hours ?? 3;
      return hb - ha;
    });

    const placed: ScheduleBlock[] = [...locked];
    for (const grp of groups) {
      const subjCodes = Array.from(new Set(grp.offs.map((o) => o.subject_code.toUpperCase())));
      const secCodes = Array.from(new Set(grp.offs.map((o) => o.section_code)));
      const subjObjs = subjCodes.map((c) => subjMap.get(c)).filter((s): s is Subject => Boolean(s));
      const weeklyHours =
        subjObjs.length > 0 ? Math.max(...subjObjs.map((s) => s.weekly_hours)) : 3;
      const unitCredits =
        subjObjs.length > 0 ? Math.max(...subjObjs.map((s) => s.total_units)) : 0;
      const reqLab = subjObjs.some((s) => s.requires_lab);
      const reqPe = subjObjs.some((s) => s.is_pe_or_gym);
      const knownSizes = grp.offs
        .map((o) => o.enrollee_size)
        .filter((sz): sz is number => sz != null);
      const size: number | null =
        knownSizes.length > 0 ? knownSizes.reduce((acc, sz) => acc + sz, 0) : null;

      // Preserve canonical GED109+ICT227N TF 09:00-10:30 AM M-B401 merge slot when feasible
      const isTechWritMerge = subjCodes.includes('GED109') && subjCodes.includes('ICT227N');
      const pos = findPlacement(
        {
          subject_codes: subjCodes,
          section_codes: secCodes,
          combined_enrollee_size: size,
          weekly_hours: weeklyHours,
          requires_lab: reqLab,
          is_pe_or_gym: reqPe,
          unit_credits: unitCredits,
        },
        placed,
        this.instructors,
        this.rooms,
        this.subjects,
        isTechWritMerge ? { day: 'TF', start: 4, room: 'M-B401', ins: 'INS-13' } : undefined
      );

      if (pos) {
        const isMerged = grp.offs.length > 1 || grp.reason !== null;
        placed.push({
          block_id: `BLK-${semesterId}-${subjCodes[0]}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
          semester_id: semesterId,
          offering_ids: grp.offs.map((o) => o.offering_id),
          subject_codes: subjCodes,
          section_codes: secCodes,
          combined_enrollee_size: size,
          instructor_id: pos.ins,
          room_code: pos.room,
          day_pattern: pos.day,
          start_slot: pos.start,
          end_slot: pos.end,
          start_time: slotToTimeStr(pos.start),
          end_time: slotToTimeStr(pos.end),
          is_locked: false,
          is_merged: isMerged,
          merge_reason: isMerged ? grp.reason ?? 'LOW_ENROLLMENT_MERGE' : null,
          source: 'AI_GENERATED',
          is_extra_load: false,
        });
      }
    }

    tagExtraLoad(placed, this.subjects, this.instructors);
    this.blocks = [...this.blocks.filter((b) => b.semester_id !== semesterId), ...placed];
    const conflicts = validateScheduleLocal(placed, this.instructors, this.rooms, this.subjects);
    const hardCount = conflicts.filter((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH').length;
    const elapsed = Number((performance.now() - t0).toFixed(1));

    return {
      semester_id: semesterId,
      blocks: placed,
      conflicts,
      metrics: {
        status: 'OPTIMAL',
        solve_time_ms: elapsed,
        total_blocks: placed.length,
        locked_blocks: placed.filter((b) => b.is_locked).length,
        merged_blocks: placed.filter((b) => b.is_merged).length,
        extra_load_blocks: placed.filter((b) => b.is_extra_load).length,
        blocks_moved: 0,
        conflicts_remaining: hardCount,
      },
      resolution_log: [
        `Generated ${placed.length} schedule blocks in ${elapsed} ms (${placed.filter((b) => b.is_locked).length} locked preserved, ${placed.filter((b) => b.is_merged).length} merged).`,
      ],
    };
  }

  validateSchedule(semesterId: string, draftBlocks?: ScheduleBlock[]): ScheduleValidateResponse {
    const working: ScheduleBlock[] = (
      draftBlocks ?? this.blocks.filter((b) => b.semester_id === semesterId)
    ).map((b) => ({
      ...b,
      semester_id: semesterId,
      offering_ids: [...b.offering_ids],
      subject_codes: [...b.subject_codes],
      section_codes: [...b.section_codes],
      start_time: slotToTimeStr(b.start_slot),
      end_time: slotToTimeStr(b.end_slot),
    }));

    tagExtraLoad(working, this.subjects, this.instructors);
    const conflicts = validateScheduleLocal(working, this.instructors, this.rooms, this.subjects);
    const instructor_loads = computeLoads(working, this.subjects, this.instructors);
    working.sort(
      (a, b) =>
        a.day_pattern.localeCompare(b.day_pattern) ||
        a.start_slot - b.start_slot ||
        a.room_code.localeCompare(b.room_code)
    );

    return {
      semester_id: semesterId,
      blocks: working,
      conflicts,
      has_conflicts: conflicts.some((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'),
      instructor_loads,
    };
  }

  saveSchedule(semesterId: string, draftBlocks: ScheduleBlock[]): ScheduleSaveResponse {
    const committed: ScheduleBlock[] = draftBlocks.map((b) => ({
      ...b,
      semester_id: semesterId,
      offering_ids: [...b.offering_ids],
      subject_codes: [...b.subject_codes],
      section_codes: [...b.section_codes],
      start_time: slotToTimeStr(b.start_slot),
      end_time: slotToTimeStr(b.end_slot),
    }));

    tagExtraLoad(committed, this.subjects, this.instructors);
    const conflicts = validateScheduleLocal(committed, this.instructors, this.rooms, this.subjects);
    const instructor_loads = computeLoads(committed, this.subjects, this.instructors);
    const hardCount = conflicts.filter((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH').length;

    committed.sort(
      (a, b) =>
        a.day_pattern.localeCompare(b.day_pattern) ||
        a.start_slot - b.start_slot ||
        a.room_code.localeCompare(b.room_code)
    );

    this.blocks = [...this.blocks.filter((b) => b.semester_id !== semesterId), ...committed];

    const sem = this.semesters.find((s) => s.semester_id === semesterId);
    if (sem) {
      sem.updated_at = new Date().toISOString();
      sem.conflict_count = hardCount;
    }

    return {
      semester_id: semesterId,
      saved_count: committed.length,
      conflicts,
      blocks: committed.map((b) => ({
        ...b,
        offering_ids: [...b.offering_ids],
        subject_codes: [...b.subject_codes],
        section_codes: [...b.section_codes],
      })),
      instructor_loads,
    };
  }

  autoResolve(semesterId: string, draftBlocks?: ScheduleBlock[]): GenerateScheduleResponse {
    const t0 = performance.now();
    const subjMap = new Map(this.subjects.map((s) => [s.subject_code.toUpperCase(), s]));
    const insMap = new Map(this.instructors.map((i) => [i.instructor_id, i]));
    const semBlocks = (
      draftBlocks ?? this.blocks.filter((b) => b.semester_id === semesterId)
    ).map((b) => ({
      ...b,
      offering_ids: [...b.offering_ids],
      subject_codes: [...b.subject_codes],
      section_codes: [...b.section_codes],
    }));

    const preConflicts = validateScheduleLocal(semBlocks, this.instructors, this.rooms, this.subjects);
    const hardConflicts = preConflicts.filter((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH');

    const conflictedIds = new Set(hardConflicts.flatMap((c) => c.affected_block_ids));

    // Keep all locked blocks + all non-conflicting unlocked blocks fixed first
    const fixed: ScheduleBlock[] = semBlocks.filter((b) => b.is_locked || !conflictedIds.has(b.block_id));
    const toPlace: ScheduleBlock[] = semBlocks.filter((b) => !b.is_locked && conflictedIds.has(b.block_id));

    // Try to keep as many blocks as possible in their original slot while moving colliding ones
    const resolution_log: string[] = [];
    let moved = 0;

    for (const blk of toPlace) {
      const subjObjs = blk.subject_codes.map((c) => subjMap.get(c.toUpperCase())).filter((s): s is Subject => Boolean(s));
      const weeklyHours =
        subjObjs.length > 0 ? Math.max(...subjObjs.map((s) => s.weekly_hours)) : 3;
      const unitCredits =
        subjObjs.length > 0 ? Math.max(...subjObjs.map((s) => s.total_units)) : 0;
      const reqLab = subjObjs.some((s) => s.requires_lab);
      const reqPe = subjObjs.some((s) => s.is_pe_or_gym);

      const pos = findPlacement(
        {
          subject_codes: blk.subject_codes,
          section_codes: blk.section_codes,
          combined_enrollee_size: blk.combined_enrollee_size,
          weekly_hours: weeklyHours,
          requires_lab: reqLab,
          is_pe_or_gym: reqPe,
          unit_credits: unitCredits,
        },
        fixed,
        this.instructors,
        this.rooms,
        this.subjects,
        { day: blk.day_pattern, start: blk.start_slot, room: blk.room_code, ins: blk.instructor_id }
      );

      if (pos) {
        const changes: string[] = [];
        if (pos.day !== blk.day_pattern || pos.start !== blk.start_slot) {
          changes.push(
            `time ${blk.day_pattern} ${blk.start_time} -> ${pos.day} ${slotToTimeStr(pos.start)}-${slotToTimeStr(pos.end)}`
          );
        }
        if (pos.room !== blk.room_code) changes.push(`room ${blk.room_code} -> ${pos.room}`);
        if (pos.ins !== blk.instructor_id) {
          const oldN = insMap.get(blk.instructor_id)?.name ?? blk.instructor_id;
          const newN = insMap.get(pos.ins)?.name ?? pos.ins;
          changes.push(`instructor ${oldN} -> ${newN}`);
        }

        const updated: ScheduleBlock = {
          ...blk,
          day_pattern: pos.day,
          start_slot: pos.start,
          end_slot: pos.end,
          start_time: slotToTimeStr(pos.start),
          end_time: slotToTimeStr(pos.end),
          room_code: pos.room,
          instructor_id: pos.ins,
          source: changes.length > 0 ? 'AI_OPTIMIZED' : blk.source,
        };
        if (changes.length > 0) {
          moved += 1;
          resolution_log.push(
            `Adjusted ${blk.subject_codes.join('/')} (${blk.section_codes.join(', ')}): ${changes.join('; ')}.`
          );
        }
        fixed.push(updated);
      } else {
        fixed.push(blk);
      }
    }

    if (resolution_log.length === 0) {
      resolution_log.push('All schedule blocks already satisfy every hard constraint; 0 changes needed.');
    }

    tagExtraLoad(fixed, this.subjects, this.instructors);
    fixed.sort(
      (a, b) =>
        a.day_pattern.localeCompare(b.day_pattern) ||
        a.start_slot - b.start_slot ||
        a.room_code.localeCompare(b.room_code)
    );
    const conflicts = validateScheduleLocal(fixed, this.instructors, this.rooms, this.subjects);
    const hardRem = conflicts.filter((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH').length;
    const elapsed = Number((performance.now() - t0).toFixed(1));

    return {
      semester_id: semesterId,
      blocks: fixed,
      conflicts,
      metrics: {
        status: 'OPTIMAL',
        solve_time_ms: elapsed,
        total_blocks: fixed.length,
        locked_blocks: fixed.filter((b) => b.is_locked).length,
        merged_blocks: fixed.filter((b) => b.is_merged).length,
        extra_load_blocks: fixed.filter((b) => b.is_extra_load).length,
        blocks_moved: moved,
        conflicts_remaining: hardRem,
      },
      resolution_log,
    };
  }

  createBlock(semesterId: string, payload: Omit<ScheduleBlock, 'block_id' | 'semester_id' | 'start_time' | 'end_time' | 'is_extra_load'>): ScheduleMutationResponse {
    const newBlock: ScheduleBlock = {
      ...payload,
      block_id: `BLK-${semesterId}-MAN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      semester_id: semesterId,
      start_time: slotToTimeStr(payload.start_slot),
      end_time: slotToTimeStr(payload.end_slot),
      is_extra_load: false,
    };
    this.blocks.push(newBlock);
    const semBlocks = this.blocks.filter((b) => b.semester_id === semesterId);
    tagExtraLoad(semBlocks, this.subjects, this.instructors);
    const conflicts = validateScheduleLocal(semBlocks, this.instructors, this.rooms, this.subjects);
    return {
      block: newBlock,
      conflicts,
      has_conflicts: conflicts.some((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'),
    };
  }

  patchBlock(semesterId: string, blockId: string, patch: Partial<ScheduleBlock>): ScheduleMutationResponse {
    const idx = this.blocks.findIndex((b) => b.semester_id === semesterId && b.block_id === blockId);
    if (idx === -1) throw new Error(`Schedule block '${blockId}' not found.`);
    const existing = this.blocks[idx];
    const willBeLocked = patch.is_locked ?? existing.is_locked;
    const mutating =
      patch.instructor_id !== undefined ||
      patch.room_code !== undefined ||
      patch.day_pattern !== undefined ||
      patch.start_slot !== undefined ||
      patch.end_slot !== undefined ||
      patch.combined_enrollee_size !== undefined;

    if (existing.is_locked && willBeLocked && mutating) {
      throw new Error('This schedule block is locked. Unlock it before modifying time, room, or instructor.');
    }

    const updated: ScheduleBlock = {
      ...existing,
      ...patch,
      source: patch.source ?? (mutating ? 'MANUAL_OVERRIDE' : willBeLocked ? 'LOCKED' : existing.source),
    };
    updated.start_time = slotToTimeStr(updated.start_slot);
    updated.end_time = slotToTimeStr(updated.end_slot);
    this.blocks[idx] = updated;

    const semBlocks = this.blocks.filter((b) => b.semester_id === semesterId);
    tagExtraLoad(semBlocks, this.subjects, this.instructors);
    const conflicts = validateScheduleLocal(semBlocks, this.instructors, this.rooms, this.subjects);
    return {
      block: updated,
      conflicts,
      has_conflicts: conflicts.some((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'),
    };
  }

  deleteBlock(semesterId: string, blockId: string): void {
    const existing = this.blocks.find((b) => b.semester_id === semesterId && b.block_id === blockId);
    if (!existing) throw new Error('Block not found.');
    if (existing.is_locked) throw new Error('Cannot delete a locked schedule block.');
    this.blocks = this.blocks.filter((b) => !(b.semester_id === semesterId && b.block_id === blockId));
  }

  mergeBlocks(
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
  ): ScheduleMutationResponse {
    const targets = this.blocks.filter(
      (b) => b.semester_id === semesterId && payload.block_ids.includes(b.block_id)
    );
    if (targets.length < 2) throw new Error('Select at least 2 unlocked blocks to merge.');
    if (targets.some((t) => t.is_locked)) throw new Error('Unlock all selected blocks before merging.');

    const anchor = targets[0];
    const knownSizes = targets
      .map((b) => b.combined_enrollee_size)
      .filter((sz): sz is number => sz != null);
    const combinedSize: number | null =
      knownSizes.length > 0 ? knownSizes.reduce((sum, sz) => sum + sz, 0) : null;
    const roomCode = (payload.room_code || anchor.room_code).toUpperCase();
    const room = this.rooms.find((r) => r.room_code === roomCode);
    if (!room) throw new Error(`Room ${roomCode} not found.`);
    if (combinedSize != null && combinedSize > room.student_capacity) {
      throw new Error(`Combined enrollees (${combinedSize}) exceed ${roomCode} capacity (${room.student_capacity}).`);
    }

    const startSlot = payload.start_slot ?? anchor.start_slot;
    const endSlot = payload.end_slot ?? anchor.end_slot;
    const merged: ScheduleBlock = {
      block_id: `BLK-${semesterId}-MRG-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      semester_id: semesterId,
      offering_ids: Array.from(new Set(targets.flatMap((b) => b.offering_ids))),
      subject_codes: Array.from(new Set(targets.flatMap((b) => b.subject_codes))),
      section_codes: Array.from(new Set(targets.flatMap((b) => b.section_codes))),
      combined_enrollee_size: combinedSize,
      instructor_id: payload.instructor_id || anchor.instructor_id,
      room_code: roomCode,
      day_pattern: payload.day_pattern || anchor.day_pattern,
      start_slot: startSlot,
      end_slot: endSlot,
      start_time: slotToTimeStr(startSlot),
      end_time: slotToTimeStr(endSlot),
      is_locked: Boolean(payload.is_locked),
      is_merged: true,
      merge_reason: payload.merge_reason,
      source: payload.is_locked ? 'LOCKED' : 'MANUAL_OVERRIDE',
      is_extra_load: false,
    };

    this.blocks = this.blocks.filter(
      (b) => !(b.semester_id === semesterId && payload.block_ids.includes(b.block_id))
    );
    this.blocks.push(merged);
    const semBlocks = this.blocks.filter((b) => b.semester_id === semesterId);
    tagExtraLoad(semBlocks, this.subjects, this.instructors);
    const conflicts = validateScheduleLocal(semBlocks, this.instructors, this.rooms, this.subjects);
    return {
      block: merged,
      conflicts,
      has_conflicts: conflicts.some((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'),
    };
  }

  importCsv(semesterId: string, csvText: string): CsvImportResponse {
    const parseCsvLine = (line: string): string[] => {
      const cells: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
          if (ch === '"' && line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else if (ch === '"') {
            inQuotes = false;
          } else {
            cur += ch;
          }
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          cells.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      return cells;
    };

    const normalizeHeader = (h: string) => h.trim().toLowerCase().replace(/[\s_]+/g, '_');

    const YEAR_MAP: Record<string, number> = {
      'first year': 1,
      '1st year': 1,
      '1': 1,
      'second year': 2,
      '2nd year': 2,
      '2': 2,
      'third year': 3,
      '3rd year': 3,
      '3': 3,
      'fourth year': 4,
      '4th year': 4,
      '4': 4,
    };

    const cleanedText = csvText.replace(/^\uFEFF/, '');
    const lines = cleanedText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      throw new Error('CSV must include a header row and at least one offering row.');
    }

    const headers = parseCsvLine(lines[0]).map(normalizeHeader);
    const idx = (col: string) => headers.indexOf(col);
    const required = ['year_level', 'subject_code', 'description', 'section_code', 'lec', 'lab', 'units'];
    const friendlyNames: Record<string, string> = {
      year_level: 'Year Level',
      subject_code: 'Subject Code',
      description: 'Description',
      section_code: 'Section Code',
      lec: 'Lec',
      lab: 'Lab',
      units: 'Units',
    };
    const missing = required.filter((c) => idx(c) === -1);
    if (missing.length > 0) {
      throw new Error(
        `CSV missing required column(s): ${missing.map((m) => friendlyNames[m] || m).join(', ')}.`
      );
    }

    let inserted = 0;
    let updated = 0;
    let subjectsUpserted = 0;
    const errors: Array<{ row: number; error: string }> = [];

    lines.slice(1).forEach((line, i) => {
      const cells = parseCsvLine(line);
      if (cells.every((c) => c === '')) return;
      try {
        const subj = (cells[idx('subject_code')] || '').toUpperCase();
        const description = cells[idx('description')] || '';
        const sectionCodeRaw = cells[idx('section_code')] || '';
        if (!subj) throw new Error('Subject Code is required.');
        if (!description) throw new Error('Description is required.');

        const secMatch = sectionCodeRaw.match(/^(BSCS|BSIT)\s+(\d+)-([A-Z])$/i);
        if (!secMatch) {
          throw new Error(
            `Invalid Section Code '${sectionCodeRaw}'. Expected format like 'BSCS 1-A' or 'BSIT 2-B'.`
          );
        }
        const prog = secMatch[1].toUpperCase() as 'BSCS' | 'BSIT';
        const secYear = Number(secMatch[2]);
        const sec = secMatch[3].toUpperCase() as 'A' | 'B' | 'C' | 'D';

        const rawYlKey = (cells[idx('year_level')] || '').toLowerCase().replace(/\s+/g, ' ').trim();
        const yl = YEAR_MAP[rawYlKey] ?? secYear;
        if (yl < 1 || yl > 4) throw new Error(`Invalid Year Level '${cells[idx('year_level')]}'.`);

        const lec = Number(cells[idx('lec')]);
        const lab = Number(cells[idx('lab')]);
        const units = Number(cells[idx('units')]);
        if (Number.isNaN(lec) || Number.isNaN(lab) || Number.isNaN(units)) {
          throw new Error('Lec, Lab, and Units must be numeric.');
        }

        const rawSize = idx('enrollee_size') !== -1 ? (cells[idx('enrollee_size')] || '').trim() : '';
        const enrolleeSize: number | null = rawSize !== '' ? Number(rawSize) : null;
        if (enrolleeSize !== null && (Number.isNaN(enrolleeSize) || enrolleeSize < 1 || enrolleeSize > 200)) {
          throw new Error(`Invalid Enrollee Size '${rawSize}'.`);
        }

        const isLockedVal = idx('is_locked') !== -1 ? (cells[idx('is_locked')] || '').toLowerCase() : '';
        const isLocked = isLockedVal === 'true' || isLockedVal === '1' || isLockedVal === 'yes';
        const mergeGroupId = idx('merge_group_id') !== -1 ? cells[idx('merge_group_id')] || null : null;

        // Auto-upsert subject into master subjects list
        const requiresLab = lab > 0;
        const isPeOrGym =
          !requiresLab && (subj.startsWith('PAF') || description.toUpperCase().includes('PATHFIT'));
        const weeklyHours: 2 | 3 | 5 = lab > 0 ? 5 : units === 2 ? 2 : 3;

        const existingSubjIdx = this.subjects.findIndex((s) => s.subject_code.toUpperCase() === subj);
        const prevSubj = existingSubjIdx >= 0 ? this.subjects[existingSubjIdx] : null;
        const subjArea: SubjectArea =
          prevSubj && SUBJECT_AREAS.includes(prevSubj.subject_area)
            ? prevSubj.subject_area
            : inferSubjectArea(subj, description);
        const subjRec: Subject = {
          subject_code: subj,
          subject_name: description,
          subject_area: subjArea,
          lec_units: lec,
          lab_units: lab,
          total_units: units,
          weekly_hours: weeklyHours,
          requires_lab: requiresLab,
          is_pe_or_gym: isPeOrGym,
          mergeable_equivalents: prevSubj ? [...prevSubj.mergeable_equivalents] : [],
        };
        if (existingSubjIdx >= 0) {
          this.subjects[existingSubjIdx] = subjRec;
        } else {
          this.subjects.push(subjRec);
        }
        subjectsUpserted += 1;

        const rawOffId = idx('offering_id') !== -1 ? cells[idx('offering_id')] : '';
        const offId = (rawOffId || `OFF-${semesterId}-${prog}${yl}${sec}-${subj}`).replace(
          /[^A-Za-z0-9_-]/g,
          ''
        );
        const existingIdx = this.offerings.findIndex((o) => o.offering_id === offId);
        const rec: SectionOffering = {
          offering_id: offId,
          semester_id: semesterId,
          subject_code: subj,
          program: prog,
          year_level: yl,
          section: sec,
          section_code: `${prog} ${yl}-${sec}`,
          enrollee_size: enrolleeSize,
          is_locked: isLocked,
          merge_group_id: mergeGroupId,
        };
        if (existingIdx >= 0) {
          this.offerings[existingIdx] = rec;
          updated += 1;
        } else {
          this.offerings.push(rec);
          inserted += 1;
        }
      } catch (err) {
        errors.push({ row: i + 2, error: err instanceof Error ? err.message : 'Invalid row' });
      }
    });

    return {
      semester_id: semesterId,
      inserted,
      updated,
      subjects_upserted: subjectsUpserted,
      errors,
    };
  }

  exportCsvText(
    semesterId: string,
    view: ExportView = 'class_list',
    dayPattern = 'ALL',
    instructorId?: string
  ): string {
    const semDoc = this.semesters.find((s) => s.semester_id === semesterId);
    const activeUser = this.getActiveUserRecord();
    if (activeUser?.role === 'INSTRUCTOR' && semDoc?.status !== 'Finalized') {
      throw new Error('Instructors can only export Finalized schedules.');
    }

    const DAY_DISPLAY: Record<string, string> = {
      MTH: 'M/TH',
      TF: 'T/F',
      W: 'W',
      S: 'S',
    };
    const DAY_ORDER: Record<string, number> = { MTH: 0, TF: 1, W: 2, S: 3 };
    const SEMESTER_FULL: Record<string, string> = {
      '1st Sem': 'First Semester',
      '2nd Sem': 'Second Semester',
      Summer: 'Summer',
    };

    const formatDayDisplay = (dp: string) => DAY_DISPLAY[dp.toUpperCase()] ?? dp.toUpperCase();
    const slotToCompactTime = (slot: number): string => {
      const totalMins = 7 * 60 + slot * 30;
      const h24 = Math.floor(totalMins / 60);
      const min = totalMins % 60;
      const ampm = h24 < 12 ? 'AM' : 'PM';
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      return `${h12}:${String(min).padStart(2, '0')}${ampm}`;
    };

    const csvCell = (val: string | number | null | undefined): string => {
      let str = String(val ?? '');
      if (str && /^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
      }
      if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const csvRow = (cells: Array<string | number | null | undefined>) =>
      cells.map(csvCell).join(',');

    const termFull = semDoc ? SEMESTER_FULL[semDoc.semester] ?? semDoc.semester : 'Semester';
    const semBanner = semDoc ? `${termFull} SY ${semDoc.academic_year}` : semesterId;

    const semBlocks = this.blocks
      .filter(
        (b) =>
          b.semester_id === semesterId &&
          (!instructorId || b.instructor_id === instructorId)
      )
      .sort(
        (a, b) =>
          a.day_pattern.localeCompare(b.day_pattern) ||
          a.start_slot - b.start_slot ||
          a.room_code.localeCompare(b.room_code)
      );
    const insMap = new Map(this.instructors.map((i) => [i.instructor_id, i.name]));
    const subjMap = new Map(this.subjects.map((s) => [s.subject_code.toUpperCase(), s]));
    const offMap = new Map(
      this.offerings
        .filter((o) => o.semester_id === semesterId)
        .map((o) => [o.offering_id, o])
    );

    const lines: string[] = [];

    if (view === 'class_list') {
      lines.push(csvRow(['COLUMBAN COLLEGE']));
      lines.push(csvRow(['No. 1, 1st St., New Asinan, Olongapo City 2200, Philippines']));
      lines.push('');
      lines.push(csvRow(['Class List']));
      lines.push(csvRow([semBanner]));
      lines.push('');
      lines.push(
        csvRow([
          '#',
          'Section',
          'Subject Code',
          'Description',
          'Subject Area',
          'Total Enrolled',
          'Schedule',
          'Professor',
        ])
      );

      interface ClassListRow {
        section: string;
        subjectCode: string;
        description: string;
        subjectArea: string;
        totalEnrolled: string;
        schedule: string;
        professor: string;
      }

      const expanded: ClassListRow[] = [];
      for (const blk of semBlocks) {
        const dayDisp = formatDayDisplay(blk.day_pattern);
        const schedule = `${dayDisp} | ${slotToCompactTime(blk.start_slot)}-${slotToCompactTime(
          blk.end_slot
        )} | Room#${blk.room_code}`;
        const professor = insMap.get(blk.instructor_id) ?? blk.instructor_id;

        const matchedOfferings = blk.offering_ids
          .map((oid) => offMap.get(oid))
          .filter((o): o is SectionOffering => Boolean(o));

        if (matchedOfferings.length > 0) {
          for (const off of matchedOfferings) {
            const code = off.subject_code.toUpperCase();
            const subj = subjMap.get(code);
            const desc = subj?.subject_name ?? code;
            const area = subj?.subject_area ?? inferSubjectArea(code, desc);
            expanded.push({
              section: off.section_code,
              subjectCode: code,
              description: desc,
              subjectArea: area,
              totalEnrolled: off.enrollee_size != null ? String(off.enrollee_size) : '_',
              schedule,
              professor,
            });
          }
        } else {
          const secCodes = blk.section_codes.length > 0 ? blk.section_codes : [''];
          const subjCodes = blk.subject_codes.map((c) => c.toUpperCase());
          const pairs: Array<[string, string]> =
            secCodes.length === subjCodes.length
              ? secCodes.map((s, i) => [s, subjCodes[i]])
              : secCodes.map((s) => [s, subjCodes[0] ?? '']);
          for (const [sec, code] of pairs) {
            const subj = subjMap.get(code);
            const desc = subj?.subject_name ?? code;
            const area = subj?.subject_area ?? inferSubjectArea(code, desc);
            expanded.push({
              section: sec,
              subjectCode: code,
              description: desc,
              subjectArea: area,
              totalEnrolled:
                pairs.length === 1 && blk.combined_enrollee_size != null
                  ? String(blk.combined_enrollee_size)
                  : '_',
              schedule,
              professor,
            });
          }
        }
      }

      expanded.sort(
        (a, b) =>
          a.section.toUpperCase().localeCompare(b.section.toUpperCase()) ||
          a.subjectCode.toUpperCase().localeCompare(b.subjectCode.toUpperCase())
      );

      expanded.forEach((row, idx) => {
        lines.push(
          csvRow([
            idx + 1,
            row.section,
            row.subjectCode,
            row.description,
            row.subjectArea,
            row.totalEnrolled,
            row.schedule,
            row.professor,
          ])
        );
      });
    } else {
      const dayFilter = (dayPattern || 'ALL').trim().toUpperCase();
      const filteredBlocks =
        dayFilter === 'ALL'
          ? semBlocks
          : semBlocks.filter((b) => b.day_pattern.toUpperCase() === dayFilter);

      const roomSet = new Set(this.rooms.map((r) => r.room_code.toUpperCase()));
      filteredBlocks.forEach((b) => roomSet.add(b.room_code.toUpperCase()));
      const sortedRooms = Array.from(roomSet).sort((a, b) => a.localeCompare(b));

      const dayFilterLabel =
        dayFilter === 'ALL'
          ? 'All Day Patterns'
          : `Day Pattern: ${dayFilter} (${formatDayDisplay(dayFilter)})`;

      lines.push(csvRow(['COLUMBAN COLLEGE']));
      lines.push(csvRow(['Class Schedule Matrix']));
      lines.push(csvRow([semBanner]));
      lines.push(csvRow([dayFilterLabel]));
      lines.push('');
      lines.push(csvRow(['Time Slot', ...sortedRooms]));

      const blocksByRoom = new Map<string, ScheduleBlock[]>();
      sortedRooms.forEach((rc) => blocksByRoom.set(rc, []));
      filteredBlocks.forEach((b) => {
        const list = blocksByRoom.get(b.room_code.toUpperCase());
        if (list) list.push(b);
      });

      for (let slot = MIN_SLOT; slot < MAX_SLOT; slot += 1) {
        const timeLabel = `${slotToTimeStr(slot)} - ${slotToTimeStr(slot + 1)}`;
        const rowCells: string[] = [timeLabel];
        for (const rc of sortedRooms) {
          const occupying = (blocksByRoom.get(rc) ?? []).filter(
            (b) => b.start_slot <= slot && slot < b.end_slot
          );
          if (occupying.length === 0) {
            rowCells.push('');
            continue;
          }
          occupying.sort(
            (a, b) =>
              (DAY_ORDER[a.day_pattern.toUpperCase()] ?? 99) -
                (DAY_ORDER[b.day_pattern.toUpperCase()] ?? 99) ||
              a.start_slot - b.start_slot
          );
          const entries = occupying.map((b) => {
            const dayDisp = formatDayDisplay(b.day_pattern);
            const subjStr = b.subject_codes.join(' / ');
            const secStr = b.section_codes.join(', ');
            const insName = insMap.get(b.instructor_id) ?? b.instructor_id;
            return `[${dayDisp}] ${subjStr} (${secStr}) \u2014 ${insName}`;
          });
          rowCells.push(entries.join(' ; '));
        }
        lines.push(csvRow(rowCells));
      }
    }

    return `\uFEFF${lines.join('\r\n')}\r\n`;
  }

  exportScheduleMatrixXlsx(
    semesterId: string,
    dayPattern = 'ALL',
    instructorId?: string
  ): Uint8Array {
    const semDoc = this.semesters.find((s) => s.semester_id === semesterId) ?? null;
    const activeUser = this.getActiveUserRecord();
    if (activeUser?.role === 'INSTRUCTOR' && semDoc?.status !== 'Finalized') {
      throw new Error('Instructors can only export Finalized schedules.');
    }
    const semBlocks = this.blocks.filter(
      (b) =>
        b.semester_id === semesterId &&
        (!instructorId || b.instructor_id === instructorId)
    );
    return buildScheduleMatrixXlsx({
      semesterDoc: semDoc,
      semesterId,
      blocks: semBlocks,
      rooms: this.rooms,
      instructors: this.instructors,
      subjects: this.subjects,
      dayPattern,
    });
  }
}

export const fallbackStore = new FallbackStore();
