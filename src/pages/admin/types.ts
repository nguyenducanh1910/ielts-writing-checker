import type { ClaudeDraft } from '../../../shared/claude';
import type { Criterion } from '../../../shared/constants';
import type { SourceCalibration } from '../../../shared/stats';
import type { EssayDetail, ErrorView, ScoreView } from '../../types';
import type { ResultActivity } from './activity';

export interface QueueItem {
  id: string;
  studentId: string;
  studentName: string;
  taskType: string;
  mode: string;
  topic: string;
  submittedAt: string;
  scoredAt: string | null;
  wordCount: number;
  queueStatus: string;
  isRewrite: boolean;
  assignmentId: string | null;
  assignmentTitle: string | null;
  overTime: boolean;
  pasteAttempts: number;
  uploadedByAdmin: boolean;
  /** Things to check before sending (wrong prompt, another student's text, entered twice…). */
  flags?: string[];
  /** The teacher keeps this result from being sent automatically. */
  autoSendHeld?: boolean;
  /** Scored essays only. */
  activity: ResultActivity | null;
  /** Latest automatic scoring run (Gemini), if any. */
  ai?: AiJobView | null;
  /**
   * Overall band: 'final' = sent to the student; 'teacher' = the form the teacher saved;
   * 'ai' = the AI result that "Duyệt nhanh" would send. null: nothing to send yet.
   */
  score?: { overall: number; source: 'final' | 'teacher' | 'ai' } | null;
  /** Google Classroom class and assignment (essays from the class system). */
  classLabel?: string | null;
  classAssignment?: string | null;
}

/** "Lớp học" in the queue: Classroom classes and their assignments. */
export interface PortalClass {
  label: string;
  assignments: Array<{ courseworkId: string; title: string; total: number; waiting: number }>;
}

export interface AiJobView {
  status: 'queued' | 'running' | 'done' | 'failed' | string;
  error: string;
  updatedAt: string;
}

/** Gemini's own draft; "calibration" lists the scores moved by Gemini's recorded bias. */
export type AiDraft = import('../../../shared/claude').ClaudeDraft & {
  calibration?: import('../../../shared/aiScoring').ScoreAdjustment[];
};

export interface AiSettings {
  hasGeminiKey: boolean;
  /** Essays from Google Classroom get a Gemini draft as soon as they arrive. */
  autoDraft: boolean;
  /** Move Gemini's own draft by its recorded bias against the teacher's final scores. */
  calibrate: boolean;
  /** Results the teacher has not sent after this many hours are sent automatically (0 = off). */
  autoSendHours: number;
  /** Gemini's own scores versus the teacher's final scores, per task type. */
  accuracy: Array<{
    taskType: string;
    label: string;
    samples: number;
    bias: Partial<Record<string, number | null>>;
    within: Partial<Record<string, number | null>>;
  }>;
  geminiModel: string;
  rubric: string;
  samplesPerPrompt: number;
  sampleCount: number;
  jobsReady: boolean;
  jobs: { queued: number; running: number; done: number; failed: number };
  /** Backup AIs tried in order when Gemini fails (older back ends omit it). */
  backups?: Array<{
    id: string;
    name: string;
    keyUrl: string;
    hasKey: boolean;
    model: string;
    defaultModel: string;
    vision: boolean;
    keyHint?: string;
  }>;
}

export interface AiScoreResult {
  essayId: string;
  /** Null when Gemini scored alone (no Claude draft): see aiDraft. */
  claudeDraft: import('../../../shared/claude').ClaudeDraft | null;
  aiDraft: AiDraft | null;
  reconciled: import('../../../shared/claude').ClaudeDraft | null;
  reconcileText: string;
  gemini: { scores: Record<string, number>; overall: number; model: string } | null;
  samples: number;
  warnings: string[];
}

export interface QueueResponse {
  items: QueueItem[];
  students: Array<{ id: string; name: string }>;
  assignments: Array<{ id: string; title: string }>;
  /** Prompts answered by two or more essays, most answered first. */
  prompts: Array<{ key: string; label: string; count: number }>;
  portalClasses?: PortalClass[];
  emailQueued: number;
  emailFailed: number;
  /** Gemini jobs waiting longer than 3 hours (the queue is stuck). */
  aiStuck?: { stuck: number; oldestHours: number };
}

export interface CategoryRow {
  id: string;
  criterion: Criterion;
  label: string;
  active: boolean;
}

export interface SourceFeedbackView {
  id: string;
  sourceId: string;
  scores: Record<Criterion, number | null>;
  overall: number | null;
  feedbackText: string;
  createdAt: string;
}

export interface AdminEssayResponse {
  essay: EssayDetail & {
    driveStatus: string;
    driveFolderId: string;
    queueStatus: string;
    /** Taken out of the marking queue by the teacher (not scored). */
    withdrawnAt?: string | null;
    /** Things to check before sending (wrong prompt, another student's text, entered twice…). */
    flags?: string[];
    /** The teacher keeps this result from being sent automatically. */
    autoSendHeld?: boolean;
  };
  student: { id: string; name: string; email: string; className: string } | null;
  assignment: { id: string; title: string } | null;
  /** Writing Task 1/2 handed in together on Classroom: the other task. */
  writingPair?: {
    id: string;
    taskTypeLabel: string;
    status: string;
    overall: number | null;
    resultSent: boolean;
  } | null;
  parent: {
    id: string;
    prompt: string;
    body: string;
    submittedAt: string;
    score: ScoreView | null;
    errors: ErrorView[];
  } | null;
  claudeDraft: {
    id: string;
    rawText: string;
    parsed: ClaudeDraft | null;
    createdAt: string;
  } | null;
  reconcile: { id: string; rawText: string; createdAt: string } | null;
  /** Gemini's own draft, made without a Claude draft (e.g. right after a Classroom import). */
  aiDraft?: {
    id: string;
    rawText: string;
    parsed: AiDraft | null;
    createdAt: string;
  } | null;
  sourceFeedback: SourceFeedbackView[];
  sources: Array<{ id: string; name: string; active: boolean }>;
  calibration: SourceCalibration[];
  categories: CategoryRow[];
  topics: Array<{ id: string; label: string; active: boolean }>;
  recurringErrors: Array<{ category: string; count: number }>;
  /** Submitted essays (this one included) that answer the same prompt. */
  samePrompt: { key: string; count: number } | null;
  /** "Mức nghi ngờ" (teacher only; older back ends: absent). */
  suspicion?: {
    score: number;
    reasons: Array<{ source: string; points: number; text: string }>;
    verdict: string;
  } | null;
  suspicionStats?: { answered: number; right: number };
  isSample: boolean;
  emailEvents: Array<{
    id: string;
    type: string;
    status: string;
    error: string;
    createdAt: string;
    key: string;
  }>;
}

/** One essay on the Read all page. */
export interface ReadItem {
  id: string;
  studentName: string;
  className: string;
  taskType: string;
  topic: string;
  prompt: string;
  body: string;
  wordCount: number;
  submittedAt: string;
  hasImage: boolean;
  queueStatus: string;
  overall: number | null;
  isRewrite: boolean;
  assignmentTitle: string | null;
}
