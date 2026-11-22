import { IconAlertCircle } from "@tabler/icons-react";
import { Result } from "antd";
import type { ReactNode } from "react";

import "./ui-kit.css";

/** RFC 9457 problem+json, as returned by the SBAM API (TD §8). */
export type Problem = { status: number; title?: string; detail?: string; code?: string };

export const LOCKED_MESSAGE = "This item is frozen / approved — create a new version to change it.";

export function ErrorPanel({ problem }: { problem: Problem }) {
  if (problem.status === 423) {
    return <Result status="warning" title="Locked" subTitle={LOCKED_MESSAGE} />;
  }
  if (problem.status === 403) {
    return <Forbidden />;
  }
  // The Workbench ErrorState (#972).
  return (
    <div className="state state-error" role="alert">
      <span className="state-icon" aria-hidden>
        <IconAlertCircle size={20} />
      </span>
      <p className="state-title">{problem.title ?? "Something went wrong"}</p>
      {problem.detail && <p className="state-body">{problem.detail}</p>}
    </div>
  );
}

export function Forbidden({ hint, extra }: { hint?: string; extra?: ReactNode }) {
  return (
    <Result
      status="403"
      title="Forbidden"
      subTitle={hint ?? "You don't have access to this page."}
      extra={extra}
    />
  );
}
