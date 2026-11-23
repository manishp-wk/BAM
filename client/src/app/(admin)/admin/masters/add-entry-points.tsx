"use client";

import { IconPlus } from "@tabler/icons-react";
import { useState, type ReactNode } from "react";

import { AddFilesFlow } from "./add-files-flow";
import { TemplatePicker } from "./add-templates";

/** A sidebar entry point: the button, and its dialog mounted while open (so each run starts fresh). */
function EntryPoint({
  label,
  dialog,
}: {
  label: string;
  dialog: (onClose: () => void) => ReactNode;
}) {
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
      {open && dialog(() => setOpen(false))}
    </>
  );
}

/** Add files (#784 part 2): Source -> Permission -> Fetch -> Mapping. */
export const AddFiles = ({ projectId }: { projectId?: string }) => (
  <EntryPoint
    label="Add files"
    dialog={(onClose) => <AddFilesFlow projectId={projectId} onClose={onClose} />}
  />
);

/** Add templates (#784 part 3): the four template lists on master-lists. */
export const AddTemplates = ({ base }: { base: string }) => (
  <EntryPoint
    label="Add templates"
    dialog={(onClose) => <TemplatePicker base={base} onClose={onClose} />}
  />
);
