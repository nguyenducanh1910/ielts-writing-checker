// Narrow interfaces over the Google services the back end uses.
// The Apps Script entry point (gas.ts) passes the real services; tests and the
// mock API server pass in-memory implementations (apps-script/testing).

/** Subset of SpreadsheetApp.Range that the data layer uses. */
export interface RangeLike {
  getValues(): unknown[][];
  setValues(values: unknown[][]): unknown;
  setNumberFormat(format: string): unknown;
}

/** Subset of SpreadsheetApp.Sheet that the data layer uses. */
export interface SheetLike {
  getName(): string;
  getLastRow(): number;
  getLastColumn(): number;
  getMaxRows(): number;
  getMaxColumns(): number;
  getRange(row: number, column: number, numRows: number, numColumns: number): RangeLike;
  insertRowsAfter(afterPosition: number, howMany: number): unknown;
  insertColumnsAfter(afterPosition: number, howMany: number): unknown;
  deleteRow(rowPosition: number): unknown;
  setFrozenRows(rows: number): unknown;
}

/** Subset of SpreadsheetApp.Spreadsheet that the data layer uses. */
export interface SpreadsheetLike {
  getSheetByName(name: string): SheetLike | null;
  insertSheet(name: string): SheetLike;
}

export interface StoredFile {
  mimeType: string;
  base64: string;
  name: string;
}

/** High-level Drive operations, implemented with DriveApp/DocumentApp in gas.ts. */
export interface DriveService {
  /** Create a folder inside the parent and return its ID. */
  createFolder(parentId: string, name: string): string;
  /** Names of the direct child folders of a folder. */
  listFolderNames(parentId: string): string[];
  getFolderName(folderId: string): string;
  renameFolder(folderId: string, name: string): void;
  trashFolder(folderId: string): void;
  /** Return the ID of a child folder with this name, creating it if needed. */
  ensureFolder(parentId: string, name: string): string;
  saveFile(folderId: string, name: string, mimeType: string, base64: string): string;
  readFile(fileId: string): StoredFile;
  moveFile(fileId: string, folderId: string): void;
  copyFile(fileId: string, folderId: string, name: string): string;
  trashFile(fileId: string): void;
  /** Create a Google Doc with plain paragraphs inside the folder. */
  createDoc(folderId: string, title: string, paragraphs: string[]): string;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailService {
  remainingQuota(): number;
  send(message: MailMessage): void;
}

/** Subset of CacheService.Cache. */
export interface CacheLike {
  get(key: string): string | null;
  put(key: string, value: string, expirationInSeconds?: number): void;
  remove(key: string): void;
}

/** Subset of LockService.Lock. */
export interface LockLike {
  waitLock(timeoutInMillis: number): void;
  /** Like waitLock, but returns false instead of throwing when the lock is busy. */
  tryLock(timeoutInMillis: number): boolean;
  releaseLock(): void;
}

export interface ScriptProps {
  ADMIN_EMAIL?: string;
  SHEET_ID?: string;
  DRIVE_ROOT_FOLDER_ID?: string;
  APP_URL?: string;
  /** Shared with IELTS Harper Portal (its HARPER_SECRET) for portal.essays.import. */
  PORTAL_SECRET?: string;
  /** "true" makes setup() add the demo students and essays. Not set: no demo data. */
  SEED_DEMO?: string;
  /** Automatic scoring: Gemini API key (aistudio.google.com). Never sent to browsers. */
  GEMINI_API_KEY?: string;
  /** Backup AIs when Gemini is overloaded or replies badly (Settings → Automatic scoring). */
  MISTRAL_API_KEY?: string;
  GROQ_API_KEY?: string;
  CEREBRAS_API_KEY?: string;
  COHERE_API_KEY?: string;
  /** GitHub Models: fine-grained personal access token with the Models (models:read) permission. */
  GITHUB_MODELS_TOKEN?: string;
  OPENROUTER_API_KEY?: string;
}

/** Keys that the admin may set from the website (Settings → Automatic scoring). */
export type SecretName =
  | 'GEMINI_API_KEY'
  | 'MISTRAL_API_KEY'
  | 'GROQ_API_KEY'
  | 'CEREBRAS_API_KEY'
  | 'COHERE_API_KEY'
  | 'GITHUB_MODELS_TOKEN'
  | 'OPENROUTER_API_KEY';

export interface HttpRequest {
  url: string;
  headers: Record<string, string>;
  /** JSON text, sent with POST. */
  body: string;
}

export interface HttpResponse {
  status: number;
  text: string;
}

/** Outgoing HTTPS calls (UrlFetchApp). fetchAll runs the requests in parallel. */
export interface HttpService {
  fetchAll(requests: HttpRequest[]): HttpResponse[];
}

/** One-off background runs (time-driven triggers). */
export interface JobScheduler {
  /** Run the named entry point once, about a minute from now (no duplicate if one is waiting). */
  runSoon(handler: 'aiJob'): void;
}

export interface Services {
  spreadsheet: SpreadsheetLike;
  drive: DriveService;
  mail: MailService;
  cache: CacheLike;
  lock: LockLike;
  props: ScriptProps;
  /** Store (or with '' remove) a Script Property secret; updates props too. */
  setSecret(name: SecretName, value: string): void;
  http: HttpService;
  jobs: JobScheduler;
  uuid(): string;
  sha256Hex(text: string): string;
  now(): Date;
  /** Offset of the time zone from UTC at the given instant, in minutes (e.g. +420 for UTC+7). */
  tzOffsetMinutes(date: Date, timeZone: string): number;
  /** This web app's /exec URL (for the email-open image); empty when unknown. */
  webAppUrl(): string;
  log(message: string): void;
}
