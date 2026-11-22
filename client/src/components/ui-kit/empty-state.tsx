import { IconInbox } from "@tabler/icons-react";
import { Skeleton } from "antd";
import type { ReactNode } from "react";

import "./ui-kit.css";

/** The Workbench Empty state (#972): a dashed card with an icon, the message and an optional action. */
export function EmptyState({ message, action }: { message: string; action?: ReactNode }) {
  return (
    <div className="state">
      <span className="state-icon" aria-hidden>
        <IconInbox size={20} />
      </span>
      <p className="state-title">{message}</p>
      {action}
    </div>
  );
}

export function LoadingState() {
  return <Skeleton active paragraph={{ rows: 6 }} />;
}
