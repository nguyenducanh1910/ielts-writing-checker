// One Sheet tab per table. Column order here is the header row order.

export const SCHEMA = {
  Settings: ['key', 'value'],
  Users: [
    'id',
    'name',
    'email',
    'class',
    'role',
    'target_band',
    'exam_date',
    'timezone',
    'consent_at',
    'created_at',
    'password_hash',
  ],
  Classes: ['id', 'label', 'active'],
  LoginTokens: ['token_hash', 'user_id', 'expires_at', 'used_at'],
  Sessions: ['token_hash', 'user_id', 'expires_at', 'created_at'],
  Topics: ['id', 'label', 'active'],
  Essays: [
    'id',
    'student_id',
    'parent_essay_id',
    'mode',
    'assignment_id',
    'started_at',
    'time_used_seconds',
    'auto_submitted',
    'over_time',
    'paste_attempts',
    'task_type',
    'topic_id',
    'prompt',
    'body',
    'word_count',
    'image_file_id',
    'status',
    'drive_folder_id',
    'drive_sync_status',
    'saved_at',
    'submitted_at',
    'scored_at',
    'test_date',
    /** 'admin' when the teacher added the essay; empty for student submissions. */
    'source',
    /** Task 1 Academic: dynamic, static, process, map or mixed. */
    'diagram_type',
    /** Task 2: agree_disagree, discussion, pros_cons, res or two_part. */
    'essay_type',
    /** 'true' when the student must complete the error practice before seeing the result. */
    'practice_required',
    'practice_done_at',
    /** First time the student opened the scored essay on the website. */
    'result_viewed_at',
    /** Teacher took the essay out of the marking queue (not scored); empty = in the queue. */
    'withdrawn_at',
  ],
  Assignments: [
    'id',
    'title',
    'task_type',
    'topic_id',
    'prompt',
    'image_file_id',
    'class_ids',
    'student_ids',
    'opens_at',
    'closes_at',
    'time_limit_minutes',
    'email_students',
    'created_at',
    'diagram_type',
    'essay_type',
  ],
  Drafts: ['id', 'essay_id', 'kind', 'raw_text', 'parsed_json', 'created_at'],
  FeedbackSources: ['id', 'name', 'active'],
  SourceFeedback: [
    'id',
    'essay_id',
    'source_id',
    'criterion_1',
    'criterion_2',
    'criterion_3',
    'criterion_4',
    'overall',
    'feedback_text',
    'created_at',
  ],
  Scores: [
    'essay_id',
    'criterion_1',
    'criterion_2',
    'criterion_3',
    'criterion_4',
    'overall',
    'feedback_json',
    'general_comment',
    'updated_at',
  ],
  RewriteRequests: ['id', 'essay_id', 'due_at', 'note', 'status', 'rewrite_essay_id', 'created_at'],
  ErrorCategories: ['id', 'criterion', 'label', 'active'],
  ErrorLog: [
    'id',
    'essay_id',
    'student_id',
    'category_id',
    'excerpt',
    'start_offset',
    'end_offset',
    'correction',
    'note',
    'created_at',
  ],
  /** source: 'manual' (ticked), 'auto' (added when the result was sent), 'excluded' (unticked). */
  CalibrationSamples: ['id', 'essay_id', 'created_at', 'source'],
  /** Automatic scoring runs (Claude draft, Gemini, Claude reconcile). */
  AiJobs: [
    'id',
    'essay_id',
    'status',
    'step',
    'error',
    'warnings',
    'usage_json',
    'created_at',
    'updated_at',
  ],
  EmailEvents: [
    'id',
    'essay_id',
    'user_id',
    'type',
    'idempotency_key',
    'status',
    'error',
    'created_at',
    /** Result emails: first time the email's tracking image was loaded, and its random token. */
    'opened_at',
    'open_token',
  ],
  /**
   * Google Classroom class and assignment of essays sent by the class system (portal.essays.tag),
   * for the "Lớp học" view of the scoring queue. Created on first use if setup() has not run.
   */
  PortalLinks: ['essay_id', 'class_label', 'assignment', 'coursework_id', 'updated_at'],
  /** The teacher's answer to "Mức nghi ngờ" (right / wrong), to measure how well it guesses. */
  SuspicionVerdicts: ['essay_id', 'score', 'verdict', 'created_at'],
} as const;

export type TableName = keyof typeof SCHEMA;
export type Columns<T extends TableName> = (typeof SCHEMA)[T][number];
/** Every cell is stored and read back as text. */
export type Row<T extends TableName> = { [K in Columns<T>]: string };

export const TABLE_NAMES = Object.keys(SCHEMA) as TableName[];
