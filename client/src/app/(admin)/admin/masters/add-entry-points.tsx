"use client";

import { IconPlus } from "@tabler/icons-react";
import { Button, Modal } from "antd";
import { useState } from "react";

const ISSUE = "https://github.com/solutionsDigibull/BAM/issues/784";

// ponytail: the flows are #784 parts 2 and 3, being built now. Each entry point is one component, so wiring the
// real dialog in means replacing the Modal below and nothing else.
function ComingIn784({ label, part }: { label: string; part: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="mt-upload"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <IconPlus size={14} aria-hidden /> {label}
      </button>
      <Modal
        open={open}
        title={label}
        onCancel={() => setOpen(false)}
        footer={<Button onClick={() => setOpen(false)}>Close</Button>}
      >
        <p>
          {label} is coming in #784 part {part}/4.{" "}
          <a href={ISSUE} target="_blank" rel="noreferrer">
            Follow #784 on GitHub
          </a>
        </p>
      </Modal>
    </>
  );
}

export const AddFiles = () => <ComingIn784 label="Add files" part={2} />;
export const AddTemplates = () => <ComingIn784 label="Add templates" part={3} />;
