"use client";

import { IconPlus } from "@tabler/icons-react";
import { Button, Modal } from "antd";
import { useState } from "react";

import { AddFilesFlow } from "./add-files-flow";

const ISSUE = "https://github.com/solutionsDigibull/BAM/issues/784";

// ponytail: Add templates is #784 part 3, being built now. Each entry point is one component, so wiring the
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

/** Add files (#784 part 2): the Source -> Permission -> Fetch -> Mapping flow, mounted while open. */
export function AddFiles({ projectId }: { projectId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="mt-upload"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <IconPlus size={14} aria-hidden /> Add files
      </button>
      {open && <AddFilesFlow projectId={projectId} onClose={() => setOpen(false)} />}
    </>
  );
}
export const AddTemplates = () => <ComingIn784 label="Add templates" part={3} />;
