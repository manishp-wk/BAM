import {
  IconAlertCircle,
  IconAlertTriangle,
  IconCircle,
  IconCircleCheck,
  IconLoader2,
} from "@tabler/icons-react";
import type { ReactNode } from "react";

import "./ui-kit.css";

// ponytail: hand-listed from TD §14 until #23/#33 generate the state enums into src/contracts;
// then type `status` with the generated union and import the list instead.
export const WORKFLOW_STATES = [
  "CREATED",
  "ISATVON_EXTRACTING",
  "ISATVON_REVIEW",
  "BUILDING",
  "CERTIFYING",
  "CERTIFIED",
  "FROZEN",
  "EXTRACTION_FAILED",
  "NEEDS_FDE_REVIEW",
  "WORKFLOW_VALIDATION_FAILED",
  "CANCELLED",
] as const;

export const PIPELINE_STATES = [
  "IDLE",
  "INGESTING",
  "KNOWLEDGE_BUILDING",
  "SOW_GENERATING",
  "SOW_REVIEW",
  "SOW_APPROVED",
  "WORKFLOW_CREATED",
  "INGESTION_FAILED",
  "KNOWLEDGE_FAILED",
  "SOW_GENERATION_FAILED",
] as const;

const COLOR: Record<string, string> = {
  CREATED: "default",
  IDLE: "default",
  CANCELLED: "default",
  ISATVON_EXTRACTING: "processing",
  BUILDING: "processing",
  CERTIFYING: "processing",
  INGESTING: "processing",
  KNOWLEDGE_BUILDING: "processing",
  SOW_GENERATING: "processing",
  ISATVON_REVIEW: "warning",
  NEEDS_FDE_REVIEW: "warning",
  SOW_REVIEW: "warning",
  CERTIFIED: "success",
  SOW_APPROVED: "success",
  WORKFLOW_CREATED: "success",
  FROZEN: "purple",
  EXTRACTION_FAILED: "error",
  WORKFLOW_VALIDATION_FAILED: "error",
  INGESTION_FAILED: "error",
  KNOWLEDGE_FAILED: "error",
  SOW_GENERATION_FAILED: "error",
  // knowledge versions and their documents (E5.6)
  READY: "success",
  FAILED: "error",
  OUTDATED: "default",
  COVERED: "success",
  CHUNKS_ONLY: "warning",
  ADDED: "processing",
  // SOW versions (E6.5 / E7.3)
  GENERATED: "processing",
  IN_REVIEW: "warning",
  APPROVED: "success",
  SUPERSEDED: "default",
  GENERATION_FAILED: "error",
};

const label = (status: string) =>
  status
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase())
    .replace(/\b(sow|fde|isatvon)\b/gi, (w) => w.toUpperCase());

export type Tone = "ok" | "warn" | "err" | "info" | "muted";

// The antd tag colours above as Workbench pill tones (#972).
const TONE: Record<string, Tone> = {
  default: "muted",
  processing: "info",
  purple: "info",
  warning: "warn",
  success: "ok",
  error: "err",
};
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

export function StatusBadge({ status }: { status: string }) {
  const color = COLOR[status];
  if (!color)
    return (
      <StatusPill tone="muted" status="UNKNOWN">
        UNKNOWN
      </StatusPill>
    );
  return (
    <StatusPill tone={TONE[color] ?? "muted"} status={status}>
      {label(status)}
    </StatusPill>
  );
}
