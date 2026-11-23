import {
  IconAlertCircle,
  IconAlertTriangle,
  IconCircle,
  IconCircleCheck,
  IconLoader2,
} from "@tabler/icons-react";
import type { ReactNode } from "react";

import type {
  CoverageStatus,
  KnowledgeVersionState,
  ProjectPipelineState,
  SourceStatus,
  SowVersionState,
  SubSkillState,
  WorkflowState,
} from "@/contracts";

import "./ui-kit.css";

export type Tone = "ok" | "warn" | "err" | "info" | "muted";

/** Every state of every machine the UI shows a badge for, from the generated contracts (E1.18). */
export type KnownState =
  | ProjectPipelineState
  | WorkflowState
  | SubSkillState
  | KnowledgeVersionState
  | CoverageStatus
  | SourceStatus
  | SowVersionState;

// `satisfies` makes this a complete mapping: a state added to the contracts fails typecheck until it has a tone,
// and a key that is no longer a state is rejected as an excess property.
const STATE_TONE = {
  // project pipeline (TD §14)
  IDLE: "muted",
  INGESTING: "info",
  KNOWLEDGE_BUILDING: "info",
  SOW_GENERATING: "info",
  SOW_REVIEW: "warn",
  SOW_APPROVED: "ok",
  WORKFLOW_CREATED: "ok",
  INGESTION_FAILED: "err",
  KNOWLEDGE_FAILED: "err",
  SOW_GENERATION_FAILED: "err",
  CANCELLED: "muted",
  // workflow
  CREATED: "muted",
  ISATVON_EXTRACTING: "info",
  ISATVON_REVIEW: "warn",
  BUILDING: "info",
  CERTIFYING: "info",
  CERTIFIED: "ok",
  FROZEN: "info",
  EXTRACTION_FAILED: "err",
  NEEDS_FDE_REVIEW: "warn",
  WORKFLOW_VALIDATION_FAILED: "err",
  // sub-skill
  DRAFT: "muted",
  VALID: "ok",
  INVALID: "err",
  CORRECTING: "info",
  TESTING: "info",
  TESTING_BLOCKED: "warn",
  DEPENDENCY_FAILED: "err",
  BUILD_ERROR: "err",
  INVALIDATED: "muted",
  // knowledge versions and their documents (E5.6)
  READY: "ok",
  FAILED: "err",
  OUTDATED: "muted",
  COVERED: "ok",
  CHUNKS_ONLY: "warn",
  ADDED: "info",
  // SOW versions (E6.5 / E7.3)
  GENERATED: "info",
  IN_REVIEW: "warn",
  APPROVED: "ok",
  SUPERSEDED: "muted",
  GENERATION_FAILED: "err",
} as const satisfies Record<KnownState, Tone>;

export const KNOWN_STATES = Object.keys(STATE_TONE) as KnownState[];

const isKnown = (status: string): status is KnownState => Object.hasOwn(STATE_TONE, status);

const label = (status: string) =>
  status
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase())
    .replace(/\b(sow|fde|isatvon)\b/gi, (w) => w.toUpperCase());

const ICON = {
  ok: IconCircleCheck,
  warn: IconAlertTriangle,
  err: IconAlertCircle,
  info: IconLoader2,
  muted: IconCircle,
};

/** The Workbench StatusPill (#972): icon + text, a currentColor border and a 10% fill. */
export function StatusPill({
  tone,
  status,
  children,
}: {
  tone: Tone;
  /** Kept on the element as data-status, for tests. */
  status?: string;
  children: ReactNode;
}) {
  const Icon = ICON[tone];
  return (
    <span className={`pill tone-${tone}`} data-status={status}>
      <Icon size={12} aria-hidden />
      {children}
    </span>
  );
}

// The API sends plain strings, so any string is accepted; KnownState keeps autocomplete for typed callers.
export function StatusBadge({ status }: { status: KnownState | (string & {}) }) {
  if (!isKnown(status))
    return (
      <StatusPill tone="muted" status="UNKNOWN">
        UNKNOWN
      </StatusPill>
    );
  return (
    <StatusPill tone={STATE_TONE[status]} status={status}>
      {label(status)}
    </StatusPill>
  );
}
