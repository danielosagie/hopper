export type Scalar = string | number | boolean | null;
export type FormData = Record<string, Scalar>;
export type Adapter = 'playwright' | 'extension' | 'hosted';
export type PageSource = string | { url: string; sessionId?: never } | { sessionId: string; url?: never };
export type Session = string | { sessionId: string | null } | { id: string };
export type Intent =
  | { op: 'fill' | 'choose' | 'date'; id: number; value: Exclude<Scalar, null> }
  | { op: 'check'; id: number; value: boolean }
  | { op: 'upload'; id: number; key: 'resume' | 'photo'; value: 'anorha-test.pdf' | 'anorha-test.png' };

export interface JsonSchema {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  additionalProperties?: boolean;
  description?: string;
  [keyword: string]: unknown;
}

export interface ErrorInfo { code: string; message: string; fix: string }
export interface RunLink { id: string; url: string }
export interface VisitedPage { url: string; title: string }
export interface Timing { ms: number }
export type Timings = { requestMs: number } & Record<string, number | Timing | undefined>;
export interface Result<Data, Proof, Need = never> {
  ok: boolean;
  data: Data | null;
  proof: Proof[];
  needs: Need[];
  run: RunLink | null;
  timings: Timings;
  error: ErrorInfo | null;
  visited?: VisitedPage[];
}

export interface Control {
  id: number;
  kind: string;
  label: string;
  name?: string;
  section?: string;
  visible: boolean;
  value?: Scalar;
  options: string[];
  expanded?: boolean;
  commit?: boolean;
}

export interface CompiledView {
  sessionId: string | null;
  url?: string;
  heading?: string;
  price?: string;
  fingerprint: string | null;
  text: string;
  json: Control[];
  diff: string;
  gate?: string | null;
  timings: Record<string, Timing>;
}

export interface ActionProof {
  id: number;
  op: Intent['op'];
  value: Exclude<Scalar, null>;
  label?: string;
  name?: string;
  verified?: boolean;
  onPage?: unknown;
  error?: string;
}

export interface ValueProof {
  path: string;
  node: { backendNodeId: number; frame: string; tag: string };
  text: string;
  name?: string;
  attribute?: string;
  attributeValue?: string;
}

export interface FieldProof {
  step: number | string;
  label: string;
  key?: string;
  asked?: Scalar;
  onPage?: unknown;
  match: boolean;
  reason?: string;
  required?: boolean;
}

export interface SafetyProof { safetyVerified: boolean }
export interface NavigationProof { op: 'navigate' | 'continue'; from?: string; to?: string; verified?: boolean; proof?: unknown }
export type RunProof = FieldProof | ValueProof | SafetyProof | NavigationProof;
export type RunNeed = string | { field?: string; question?: string; kind?: string; required?: boolean; step?: string | number };

export interface RunOptions {
  url: string;
  data?: FormData;
  requiredVisits?: string[];
  stopAt?: 'submit';
  schema?: JsonSchema;
  adapter?: Adapter;
  sources?: never;
  limit?: never;
}

export interface BackgroundOptions {
  sources: string[];
  limit: number;
  data?: FormData;
  stopAt?: 'submit';
  criteria?: { titles?: string[]; locations?: string[]; excludeTitles?: string[]; requireLocation?: boolean };
  perCompanyCap?: number;
  profileId?: string;
  answerBank?: Array<{ question: string; kind: string; options?: string[]; value: string | boolean }>;
  url?: never;
}

export interface BrowserAction {
  op: 'click' | 'follow' | 'read' | 'type' | 'press' | 'hover' | 'scroll' | 'back' | 'forward' | 'goto' |
    'wait_for' | 'drag' | 'select_text' | 'rich_text' | 'reorder' | 'canvas_text' | 'canvas_shape' | Intent['op'];
  label?: string;
  ref?: string;
  id?: number;
  value?: Exclude<Scalar, null>;
  url?: string;
  key?: string;
  at?: { x: number; y: number };
  to?: { x: number; y: number };
  toRef?: string;
  suffix?: string;
  dx?: number;
  dy?: number;
}

export type GuidedRunOptions = ({ url: string; sessionId?: never } | { sessionId: string; url?: never }) &
  ({ steps: BrowserAction[]; code?: never } | { code: string; steps?: never }) & {
  requiredVisits?: string[];
  stopAt?: 'submit';
  schema?: JsonSchema;
  data?: never;
  sources?: never;
  limit?: never;
};

export interface RunData<T = unknown> {
  status: 'passed' | 'partial' | 'needs' | 'error' | 'gated';
  url: string;
  stop?: { url: string; step: number | string; label: string; id?: number; verified: boolean };
  values?: T;
  cache: { plan: boolean; sections: number; navigation: number; extraction: boolean };
  proposal?: Record<string, unknown>;
  proposalRefusal?: { code: string; message: string };
}

export interface BackgroundData { status: string; progress: Record<string, number> }
export interface ProgramTarget {
  role: string;
  name: string;
  label: string;
  headings: string[];
  position?: number;
  path: string;
  frame: string;
  tag: string;
  context: string[];
  identity: Record<string, string>;
}
export interface ProgramRepair {
  step: string;
  from: ProgramTarget;
  to: ProgramTarget;
}
export interface BrowserActionData {
  sessionId: string;
  url: string;
  diff: string;
  view?: string;
  result?: unknown;
  guard: Record<string, unknown>;
  statements?: { line: number; column: number; statement: string; executions: number; operations: Record<string, unknown>[] }[];
  failure?: { line?: number; column?: number; statement?: string; error: string; expected: unknown; saw: unknown;
    step?: string; target?: ProgramTarget; candidates?: (ProgramTarget & { ref: string; score: number })[] };
  planId?: string;
  planVersion?: number;
  inputNames?: string[];
  rebindings?: (ProgramRepair & { ref: string; repaired?: boolean })[];
  repair?: ProgramRepair;
  repairRequested?: boolean;
  requests?: { method: string; url: string; resource: string; outcome: string; status?: number }[];
}
export type BrowserActionResult = Result<BrowserActionData, Record<string, unknown>, RunNeed>;
export type GuidedRunResult<T = unknown> = Result<BrowserActionData & { values?: T }, Record<string, unknown>, RunNeed> & { answer?: T };
export type SeeResult = Result<CompiledView, SafetyProof>;
export type ActResult = Result<{ diff: string; url: string; view?: string }, ActionProof>;
export type RunResult<T = unknown> = Result<RunData<T>, RunProof, RunNeed> & { answer?: T };
export type BackgroundResult = Result<BackgroundData, never>;
export type ExtractResult<T = unknown> = Result<T, ValueProof, string> & { answer?: T };

export interface ClientOptions { baseUrl?: string; token?: string; fetch?: typeof globalThis.fetch }
export interface Hopper {
  see(source: PageSource, options?: { adapter?: Adapter; keepOpen?: boolean; interactive?: boolean;
    detail?: 'brief' | 'normal' | 'full'; focus?: string; deep?: boolean }): Promise<SeeResult>;
  act(session: Session, intents: Intent[]): Promise<ActResult>;
  interact(verb: 'snapshot' | 'execute' | 'done' | 'act' | 'code' | 'point' | 'screenshot' | 'finish',
    options: Record<string, unknown>): Promise<BrowserActionResult>;
  run<T = unknown>(goal: string, options: GuidedRunOptions): Promise<GuidedRunResult<T>>;
  run<T = unknown>(goal: string, options: RunOptions): Promise<RunResult<T>>;
  run(goal: string, options: BackgroundOptions): Promise<BackgroundResult>;
  extract<T = unknown>(source: PageSource, schema: JsonSchema): Promise<ExtractResult<T>>;
  close(session: Session): Promise<void>;
}

export function createHopper(options?: ClientOptions): Hopper;

export class HopperError extends Error {
  constructor(status: number, error?: Partial<ErrorInfo> & Record<string, unknown>);
  status: number;
  code?: string;
  fix?: string;
  details?: Partial<ErrorInfo> & Record<string, unknown>;
}

/** The v1 client exposes compatibility routes and dashboard operations. */
export function createHopperClient(options?: ClientOptions): {
  health(): Promise<{ model: { status: string; source?: string; error?: string } }>;
  fill(url: string, data: FormData, options?: { adapter?: Adapter }): Promise<Record<string, unknown>>;
  navigate(url: string, goal: string, data?: FormData): Promise<Record<string, unknown>>;
  extract(source: PageSource, schema: JsonSchema): Promise<Record<string, unknown>>;
  do(url: string, goal: string, data?: FormData, options?: { adapter?: Adapter; schema?: JsonSchema }): Promise<Record<string, unknown>>;
  commit(token: string): Promise<Record<string, unknown>>;
  siteMap(): Promise<Record<string, unknown>>;
  session(url: string, options?: { adapter?: Adapter }): Promise<{
    id: string;
    initialView: Omit<CompiledView, 'sessionId' | 'diff'>;
    view(): Promise<{ view: Omit<CompiledView, 'sessionId' | 'diff'>; diff: string }>;
    extract(schema: JsonSchema): Promise<Record<string, unknown>>;
    act(intents: Intent[]): Promise<{ diff: string; receipts: ActionProof[] }>;
    close(): Promise<void>;
  }>;
  tasks: {
    start(input: Omit<BackgroundOptions, 'data'> & { goal: string; profile: FormData }): Promise<Record<string, unknown>>;
    list(): Promise<{ tasks: Record<string, unknown>[] }>;
    get(id: string): Promise<Record<string, unknown>>;
    answer(id: string, answers: FormData): Promise<Record<string, unknown>>;
  };
  runs: {
    get(id: string): Promise<Record<string, unknown>>;
    list(options?: { limit?: number; kind?: 'do' | 'extract' | 'agent' }): Promise<{ runs: Record<string, unknown>[] }>;
  };
  sites: {
    list(): Promise<{ sites: Record<string, unknown>[] }>;
    get(host: string): Promise<Record<string, unknown>>;
  };
};

export { createHopperClient as createClient, HopperError as FormCompilerError };
