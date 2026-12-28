// Shapes returned by the class management web app (Code.gs, "WEB PORTAL API").

export type GradeKind =
  | 'sent'
  | 'error'
  | 'incomplete'
  | 'review'
  | 'approved'
  | 'web'
  | 'skipped'
  | 'graded'
  | 'waiting'
  | 'other';

export interface ClassInfo {
  id: string;
  name: string;
  section?: string;
  link?: string;
  students?: number;
  hasPenaltyFile?: boolean;
}

export interface OverviewAssignment {
  id: string;
  title: string;
  className: string;
  courseId: string;
  dueAt: string;
  total: number;
  onTime: number;
  late: number;
  missing: number;
  missingNames: string[];
  link: string;
  skills: string[];
}

export interface Overview {
  /** Time automatic runs used today (Google allows Gmail accounts ~90 min a day) and the last backup. */
  runtime?: { usedMin: number; limitMin: number; warnMin: number; lastBackup: string };
  teacherName: string;
  sheetUrl: string;
  classes: ClassInfo[];
  /** review = all AI-graded rows waiting for approval; reviewSpeaking / reviewWriting split it by skill (older back ends omit them). */
  todo: {
    review: number;
    reviewSpeaking?: number;
    reviewWriting?: number;
    approved: number;
    error: number;
    /** HS nộp file nhưng chưa viết một Task / phần (older back ends: absent). */
    incomplete?: number;
    web: number;
  };
  assignments: OverviewAssignment[];
  log: Array<{ at: string; event: string; detail: string }>;
  /** Last daily health check (null: never ran). */
  health?: Health | null;
  version?: string;
  /** Classes created on Google Classroom that the system does not track yet. */
  newClasses?: NewClass[];
  /** Tracked classes with a penalty file, usable as the template for a new class. */
  templates?: Array<{ id: string; name: string }>;
  /** Weekly honours (on-time streaks, progress against the student's own past), for the teacher to post. */
  honours?: { at: string; classes: HonourClass[] } | null;
  /** Since when Gemini has been overloaded (ISO), '' when it works. */
  aiDownSince?: string;
  /** Automatic runs: last successful hourly run, and the last run stopped half-way (out of memory / time). */
  runHealth?: {
    lastOk: string;
    stale: boolean;
    crash: { name: string; at: string; step: string; msg: string } | null;
  };
  /** Gemini calls today, last problem, submissions still waiting for a grade. */
  ai?: AiStatus;
  /** "Việc cần làm hôm nay": submissions to check by hand, Forms done but not turned in. */
  todoItems?: { manual: TodoItem[]; formPending: TodoItem[] };
}

export interface TodoItem {
  id: string;
  student: string;
  title: string;
  className: string;
  skill: string;
  status: string;
  dueAt?: string;
}

export interface NewClass {
  id: string;
  name: string;
  section?: string;
  link?: string;
  students: number;
}

export interface TrackResult {
  message: string;
  penaltyLink: string;
}

export interface Health {
  checkedAt: string;
  ok: boolean;
  problems: string[];
  notes: string[];
  versions?: {
    site: { backend?: string; classroom?: string } | null;
    writing: string | null;
    classroom: string;
  };
}

export interface Submission {
  id: string;
  className: string;
  title: string;
  skill: string;
  student: string;
  email: string;
  status: string;
  turnedInAt: string;
  dueAt: string;
  score: string;
  band: string;
  summary: string;
  feedbackFile: string;
  gradeStatus: string;
  gradeKind: GradeKind;
  gradedAt: string;
  approved: boolean;
  sentAt: string;
  files: string[];
  courseWorkId: string;
  courseId: string;
  assignmentLink: string;
  /** "Chờ duyệt" only: the student's average band for this skill in earlier approved work. */
  usualBand?: number;
  /** AI band within 0.5 of usualBand (at least 2 earlier results): safe to approve in bulk. */
  confident?: boolean;
  /** 26/12: picked for this week's blind grading — band and AI feedback hidden until the teacher scores it. */
  blind?: boolean;
}

export type SubmissionView =
  | 'review'
  | 'approved'
  | 'error'
  | 'incomplete'
  | 'web'
  | 'missing'
  | 'all';

export interface SubmissionList {
  view: SubmissionView;
  counts: Record<SubmissionView, number>;
  total: number;
  rows: Submission[];
  classes: ClassInfo[];
  assignments: Array<{ id: string; title: string; className: string }>;
  /** This week's blind grading: how many were picked, how many the teacher has scored. */
  blind?: { total: number; done: number } | null;
}

export interface SubmissionFile {
  id: string;
  name: string;
  mime: string;
  kind: 'audio' | 'video' | 'image' | 'doc' | 'error';
  size: number;
  url: string;
}

export interface WritingPartOption {
  id: string;
  label: string;
  /** Suitable length, e.g. "35–75". */
  words: string;
  /** 28/12: sentence practice (one sentence per numbered item). */
  sentence?: boolean;
}

export interface AssignOptions {
  classes: ClassInfo[];
  types: string[];
  timeZone: string;
  /** Parts a Writing practice can be limited to ("Introduction", "Body 1"…), per task. */
  writingParts?: { 1: WritingPartOption[]; 2: WritingPartOption[] };
  /** Assignment types that include Writing (the part choice shows only for these). */
  writingTypes?: string[];
  /** 27/12: types with a Listening part ("Audio nghe 1 lần" applies). */
  listeningTypes?: string[];
}

export interface PreviewQuestion {
  n: number;
  type: string;
  options: string[];
  key: string;
  explained: boolean;
  level: string;
  err: string;
  /** Why the answer looks wrong ("Còn chữ tiếng Việt", "Không có trong lựa chọn A/B/C"), or ''. */
  suspect?: string;
}

export interface WaitingItem {
  id: string;
  student: string;
  title: string;
  skill: string;
  className: string;
  status: string;
  since: string;
  hours: number;
}

export interface AiAccuracy {
  days: number;
  /** 26/12: blind grading — the teacher's band entered before seeing the AI's. */
  blind?: {
    n: number;
    bias: number | null;
    within: number | null;
    exact: number | null;
    recent: Array<{ student: string; title: string; teacher: number; ai: number; at: string }>;
  };
  /** Speaking council: each AI's own result against the teacher's band (older back ends: absent). */
  judges?: Array<{ name: string; n: number; bias: number; within: number }>;
  speaking: {
    n: number;
    /** Average (AI − teacher). Positive: the AI is more generous. */
    bias: number | null;
    /** % of results within 0.5 band of the teacher's. */
    within: number | null;
    exact: number | null;
    higher: number;
    lower: number;
    /** Results the system approved by itself (not counted). */
    auto: number;
    gaps: Array<{ student: string; title: string; ai: number; final: number; at: string }>;
  };
}

export interface AiStatus {
  accuracy?: AiAccuracy | null;
  callsToday: number;
  downSince: string;
  lastProblem: { at: string; kind: string; msg: string } | null;
  waiting: number;
  stale: number;
  waitingItems: WaitingItem[];
}

export interface AssignPreview {
  parts: Array<{
    name: string;
    total: number;
    groups: Array<{ a: number; b: number; label: string; pair: boolean }>;
    questions: PreviewQuestion[];
    scale: string[];
  }>;
  attachments: Array<{ name: string; mode: string }>;
  writing: string;
  speaking: string;
  missingAudio: boolean;
}

export interface AssignCheck {
  summary: string;
  warnings: string[];
  preview?: AssignPreview;
}

export interface AssignRow {
  row: number;
  className: string;
  session: string;
  type: string;
  folder: string;
  dueAt: string;
  publish: boolean;
  status: string;
  link: string;
  detail: string;
}

export interface ItemRow {
  q: string;
  key: string;
  n: number;
  right: number;
  wrong: number;
  p: number | null;
  pLabel: string;
  d: number | null;
  dLabel: string;
  expected: string;
  common: string;
  flags: string;
}

export interface ItemAnalysis {
  key: string;
  courseWorkId: string;
  className: string;
  title: string;
  part: string;
  updatedAt: string;
  summary: {
    average: string;
    students: number;
    notDone: string;
    note: string;
    distribution: string;
    groups: string;
  } | null;
  items: ItemRow[];
}

export interface ItemsResponse {
  list: Array<Pick<ItemAnalysis, 'key' | 'className' | 'title' | 'part' | 'updatedAt'>>;
  selected: ItemAnalysis | null;
}

export interface ScoreCell {
  skill: string;
  status: string;
  score: string;
  band: string;
  gradeKind: GradeKind;
  id: string;
}

export interface ScoresResponse {
  courseId: string;
  classes: ClassInfo[];
  assignments: Array<{ id: string; title: string; dueAt: string }>;
  students: Array<{ email: string; name: string; cells: Record<string, ScoreCell[]> }>;
}

export interface PenaltyResponse {
  classes: ClassInfo[];
  courseId?: string;
  message?: string;
  tab?: string;
  tabs?: string[];
  url?: string;
  columns?: Array<{ session: string; week: string; skill: string }>;
  rows?: Array<{ name: string; values: string[]; fine: number; weeks: Record<string, number> }>;
  total?: number;
  fineUnit?: number;
}

export interface StudentPart {
  skill: string;
  state: 'sent' | 'skipped' | 'grading' | 'todo';
  score: string;
  band: string;
  summary: string;
  sentAt: string;
  feedbackFile: string;
  /** Writing essay on this site (scored or not): the student opens it at /essays/<id>. */
  essayId?: string;
}

export interface StudentAssignment {
  id: string;
  title: string;
  className: string;
  dueAt: string;
  status: string;
  turnedInAt: string;
  link: string;
  overdue: boolean;
  parts: StudentPart[];
}

export interface HonourClass {
  className: string;
  streak: Array<{ name: string; streak: number }>;
  progress: Array<{ name: string; skills: SkillProgress[] }>;
  /** Ready-to-post announcement (names only, no scores). */
  text: string;
}

export interface SkillProgress {
  skill: string;
  before: number;
  now: number;
  change: number;
}

export interface StudentClassroom {
  matched: boolean;
  email: string;
  name?: string;
  /** On-time submissions in a row (current and best). */
  streak?: { current: number; best: number; onTime: number; total: number };
  /** Last 4 weeks against the 4 weeks before, by skill. */
  progress?: SkillProgress[];
  classes?: string[];
  stats?: {
    assignments: number;
    pastDue: number;
    submitted: number;
    pending: number;
    overdue: number;
    bands: Record<'Reading' | 'Listening' | 'Writing' | 'Speaking', number | null>;
  };
  assignments?: StudentAssignment[];
  penalty?: Array<{
    className: string;
    tab: string;
    fine: number;
    weeks: Record<string, number>;
    items: Array<{ session: string; week: string; skill: string; value: string }>;
  }>;
}

export interface ProgressPoint {
  at: string;
  title: string;
  skill: 'Reading' | 'Listening' | 'Writing' | 'Speaking';
  band: number;
  score: string;
}

export interface ReviewItem {
  courseWorkId: string;
  title: string;
  skill: string;
  q: number;
  given: string;
  key: string;
  err: string;
  explanation: string;
  at: string;
}

export interface Progress {
  matched: boolean;
  email: string;
  name?: string;
  className?: string;
  points?: ProgressPoint[];
  bySkill?: Record<string, { count: number; latest: number; average: number; change: number }>;
  errors?: Array<{ label: string; count: number }>;
  wrongTotal?: number;
  answered?: number;
  review?: ReviewItem[];
  /** 28/12, teacher only: every assignment of the student, newest first. */
  history?: HistoryItem[] | null;
  /** Why Writing essays kept only on the web could not be loaded. */
  webError?: string;
}

export interface HistoryItem {
  id: string;
  origin: 'classroom' | 'web';
  originLabel?: string;
  className: string;
  title: string;
  skill: string;
  state: 'ontime' | 'late' | 'noturnin' | 'missing' | 'notyet';
  turnedInAt: string;
  dueAt: string;
  score: string;
  band: string;
  /** Waiting for this week's blind grading: band and feedback are hidden. */
  blind: boolean;
  summary: string;
  feedbackFile: string;
  gradeStatus: string;
  sentAt: string;
  files: string[];
  assignmentLink: string;
}

export interface StudentListItem {
  email: string;
  name: string;
  className: string;
  /** 27/12: per class — assignments turned in / total, incomplete, overdue, latest band. */
  done?: number;
  total?: number;
  incomplete?: number;
  missing?: number;
  lastBand?: number | '';
  lastSkill?: string;
}

export interface StudentClass {
  name: string;
  active: boolean;
  students: number;
}
