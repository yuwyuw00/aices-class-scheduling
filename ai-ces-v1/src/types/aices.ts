export type EmploymentType = 'Full-Time' | 'Part-Time';
export type DayPattern = 'MTH' | 'TF' | 'W' | 'S';
export type ProgramType = 'BSCS' | 'BSIT' | 'BOTH' | 'GED';
export type SubjectArea =
  | 'College of Arts, Sciences, and Education'
  | 'College of Computer Studies'
  | 'Physical Education'
  | 'CMT/NSTP';
export const SUBJECT_AREAS: readonly SubjectArea[] = [
  'College of Arts, Sciences, and Education',
  'College of Computer Studies',
  'Physical Education',
  'CMT/NSTP',
] as const;
export type ExportView = 'class_list' | 'matrix';
export type OfferingProgram = 'BSCS' | 'BSIT';
export type RoomType = 'Lecture' | 'Laboratory' | 'Gymnasium' | 'Special';
export type SemesterTerm = '1st Sem' | '2nd Sem' | 'Summer';
export type SemesterStatus = 'Draft' | 'Active' | 'Finalized' | 'Archived';
export type MergeReason = 'PATHFIT_SHARED' | 'LOW_ENROLLMENT_MERGE';
export type BlockSource = 'AI_GENERATED' | 'LOCKED' | 'MANUAL_OVERRIDE' | 'AI_OPTIMIZED';
export type ConflictSeverity = 'CRITICAL' | 'HIGH' | 'WARNING';

export function inferSubjectArea(subjectCode: string, description = ''): SubjectArea {
  const code = (subjectCode || '').trim().toUpperCase();
  const desc = (description || '').trim().toUpperCase();

  if (code.startsWith('PAF') || desc.includes('PATHFIT') || desc.includes('PHYSICAL EDUCATION')) {
    return 'Physical Education';
  }
  if (
    code.startsWith('NST') ||
    desc.includes('NSTP') ||
    desc.includes('NATIONAL SERVICE TRAINING')
  ) {
    return 'CMT/NSTP';
  }
  if (code.startsWith('CSM') || code.startsWith('CSP') || code.startsWith('ICT')) {
    return 'College of Computer Studies';
  }
  if (
    code.startsWith('GED') ||
    code.startsWith('GEE') ||
    code.startsWith('REL') ||
    code.startsWith('FIL') ||
    code.startsWith('MTH') ||
    code.startsWith('PHY')
  ) {
    return 'College of Arts, Sciences, and Education';
  }
  if (
    ['PROGRAMMING', 'COMPUTER', 'NETWORK', 'SOFTWARE', 'DATABASE', 'CAPSTONE'].some((k) =>
      desc.includes(k)
    )
  ) {
    return 'College of Computer Studies';
  }
  return 'College of Arts, Sciences, and Education';
}

export interface TimeWindow {
  day_pattern: DayPattern;
  start_time: string;
  end_time: string;
}

export interface Instructor {
  id?: string;
  instructor_id: string;
  name: string;
  employment_type: EmploymentType;
  max_regular_loads: number;
  max_regular_units?: number;
  allow_extra_load: boolean;
  subject_forte: string[];
  available_days: DayPattern[];
  preferred_time_windows: TimeWindow[];
  current_loads?: number;
  current_units?: number;
  is_extra_load?: boolean;
}

export interface Subject {
  id?: string;
  subject_code: string;
  subject_name: string;
  subject_area: SubjectArea;
  lec_units: number;
  lab_units: number;
  total_units: number;
  weekly_hours: 2 | 3 | 5;
  requires_lab: boolean;
  is_pe_or_gym: boolean;
  mergeable_equivalents: string[];
}

export interface Room {
  id?: string;
  room_code: string;
  room_type: RoomType;
  student_capacity: number;
}

export interface Semester {
  id?: string;
  semester_id: string;
  academic_year: string;
  semester: SemesterTerm;
  status: SemesterStatus;
  conflict_count?: number;
  block_count?: number;
  offering_count?: number;
  created_at?: string;
  updated_at?: string;
}

export interface SectionOffering {
  id?: string;
  offering_id: string;
  semester_id: string;
  subject_code: string;
  program: OfferingProgram;
  year_level: number;
  section: 'A' | 'B' | 'C' | 'D';
  section_code: string;
  enrollee_size: number | null;
  is_locked: boolean;
  merge_group_id: string | null;
}

export interface ScheduleBlock {
  id?: string;
  block_id: string;
  semester_id: string;
  offering_ids: string[];
  subject_codes: string[];
  section_codes: string[];
  combined_enrollee_size: number | null;
  instructor_id: string;
  room_code: string;
  day_pattern: DayPattern;
  start_slot: number;
  end_slot: number;
  start_time: string;
  end_time: string;
  is_locked: boolean;
  is_merged: boolean;
  merge_reason: MergeReason | null;
  source: BlockSource;
  is_extra_load: boolean;
}

export interface ConflictItem {
  conflict_id: string;
  type: string;
  severity: ConflictSeverity;
  affected_block_ids: string[];
  message: string;
}

export interface InstructorLoadSummary {
  current_loads: number;
  current_units: number;
  max_regular_loads: number;
  max_regular_units: number;
  is_extra_load: boolean;
}

export interface ScheduleListResponse {
  semester_id: string;
  blocks: ScheduleBlock[];
  conflicts: ConflictItem[];
  instructor_loads: Record<string, InstructorLoadSummary>;
}

export interface SolverMetrics {
  status: string;
  solve_time_ms: number;
  total_blocks: number;
  locked_blocks: number;
  merged_blocks: number;
  extra_load_blocks: number;
  blocks_moved: number;
  conflicts_remaining: number;
}

export interface GenerateScheduleResponse {
  semester_id: string;
  blocks: ScheduleBlock[];
  conflicts: ConflictItem[];
  metrics: SolverMetrics;
  resolution_log: string[];
}

export interface ScheduleMutationResponse {
  block: ScheduleBlock;
  conflicts: ConflictItem[];
  has_conflicts: boolean;
}

export interface CsvImportResponse {
  semester_id: string;
  inserted: number;
  updated: number;
  subjects_upserted?: number;
  errors: Array<{ row: number; error: string }>;
}

export interface ScheduleValidateResponse {
  semester_id: string;
  blocks: ScheduleBlock[];
  conflicts: ConflictItem[];
  has_conflicts: boolean;
  instructor_loads: Record<string, InstructorLoadSummary>;
}

export interface ScheduleSaveResponse {
  semester_id: string;
  saved_count: number;
  conflicts: ConflictItem[];
  blocks: ScheduleBlock[];
  instructor_loads: Record<string, InstructorLoadSummary>;
}

export interface DraftChangeSummary {
  added: number;
  edited: number;
  deleted: number;
  lockChanged: number;
  merged: number;
  autoResolved: number;
  totalChanges: number;
}

export interface ScheduleFilters {
  program?: string;
  year_level?: number;
  section?: string;
  instructor_id?: string;
  day_pattern?: DayPattern;
}

export interface TrashMoveResponse {
  trash_id: string;
  semester_id: string;
  expires_at: string;
  message: string;
}

export interface TrashedSchedule {
  trash_id: string;
  semester_id: string;
  academic_year: string;
  semester: SemesterTerm;
  status: SemesterStatus;
  deleted_at: string;
  expires_at: string;
  days_remaining: number;
  block_count: number;
  offering_count: number;
}

export interface TrashRestoreResponse {
  semester: Semester;
  restored_from_semester_id: string;
  block_count: number;
  offering_count: number;
  conflict_count: number;
  message: string;
}

export type UserRole = 'ADMIN' | 'MAIN_SCHEDULER' | 'INSTRUCTOR';

export interface AuthUser {
  id?: string;
  user_id: string;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  linked_instructor_id: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: 'bearer';
  expires_in_minutes: number;
  user: AuthUser;
}

export interface UserCreatePayload {
  username: string;
  full_name: string;
  email: string;
  password: string;
  role: UserRole;
  linked_instructor_id?: string | null;
  is_active?: boolean;
}

export interface UserUpdatePayload {
  full_name?: string;
  email?: string;
  password?: string;
  role?: UserRole;
  linked_instructor_id?: string | null;
  is_active?: boolean;
}

