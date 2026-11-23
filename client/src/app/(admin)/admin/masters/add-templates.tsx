"use client";

// Add templates (#784 part 3, after Admin_Masters TemplatePicker / TemplateListView / TemplateUpload): the four
// template lists on `master-lists` (#782). Every change is a PUT of the whole list with If-Match, saved to BAM;
// a 412 means someone saved first, and it is reloaded, never overwritten.

import { IconStar, IconTrash, IconUpload } from "@tabler/icons-react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Input, Modal, Select } from "antd";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent } from "react";

import { ApiErrorState, LoadingState, useReturnFocus } from "@/components/ui-kit";
import type { MasterList, ParsedSheet } from "@/contracts";
import type { ApiError } from "@/providers/data-provider";

import { parseFile } from "./masters-api";
import {
  bestTemplate,
  listQuery,
  putList,
  TEMPLATES,
  type MasterListKey,
  type Template,
} from "./templates";

const SAVED = "Saved to BAM";
const STALE =
  "Someone else saved this list first. Reload to see their version: your changes were not saved.";
const isStale = (e: unknown) => (e as ApiError).statusCode === 412;
const detail = (e: unknown) =>
  (e as ApiError).problem?.detail ?? (e as ApiError).problem?.title ?? (e as Error).message;

/** The Add templates dialog and the list view / upload it opens; mounted while open. */
export function TemplatePicker({ base, onClose }: { base: string; onClose: () => void }) {
  useReturnFocus();
  const router = useRouter();
  const lists = useQueries({ queries: TEMPLATES.map((t) => listQuery(t.key)) });
  const [view, setView] = useState<Template | "upload" | null>(null);
  return (
    <>
      <Modal
        open={!view}
        title="Add templates"
        width={760}
        onCancel={onClose}
        footer={
          <>
            <span className="tpl-saved">{SAVED}</span>
            <Button onClick={onClose}>Close</Button>
          </>
        }
      >
        <div className="af-step">
          <p className="af-note">Pick where the template for a master list comes from.</p>
          <div className="af-sources">
            <section className="af-source tpl-card" aria-label="BuLLM Recommended templates">
              <strong>
                <IconStar size={16} aria-hidden /> BuLLM Recommended templates
              </strong>
              <span>
                The built-in BuLLM templates for each list, with the workbook columns in place.
              </span>
              <ul className="tpl-lists">
                {TEMPLATES.map((t, i) => (
                  <li key={t.key}>
                    <button type="button" onClick={() => setView(t)}>
                      <span>{t.label}</span>
                      <small>
                        {lists[i]?.data ? `${lists[i].data.list.headers.length} columns` : "…"}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
              <Button
                type="primary"
                onClick={() => {
                  onClose();
                  router.push(`${base}/organization`);
                }}
              >
                Use BuLLM Recommended
              </Button>
            </section>
            <section className="af-source tpl-card" aria-label="Use your own">
              <strong>
                <IconUpload size={16} aria-hidden /> Use your own
              </strong>
              <span>
                Upload a list you already maintain. Its columns and rows replace that template
                completely; the masters are untouched.
              </span>
              <span className="af-meta">.csv · full replacement</span>
              <Button onClick={() => setView("upload")}>Upload your own</Button>
            </section>
          </div>
          <p className="af-note">
            The download of each template sits on the Organisation column it fills, so the filled
            file always matches what the master expects.
          </p>
        </div>
      </Modal>
      {view === "upload" && <TemplateUpload onClose={() => setView(null)} />}
      {view && view !== "upload" && (
        <TemplateListView template={view} onClose={() => setView(null)} />
      )}
    </>
  );
}

/** One list's rows under its current columns: edit, add and delete rows, then Save (PUT with If-Match). */
export function TemplateListView({
  template,
  onClose,
}: {
  template: Template;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const query = useQuery(listQuery(template.key));
  const [edits, setEdits] = useState<string[][] | null>(null); // null: the saved rows, unchanged
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const saved = query.data;
  const headers = saved?.list.headers ?? [];
  const rows = edits ?? saved?.list.rows ?? [];
  const change = (next: string[][]) => setEdits(next);

  const reload = () => {
    setEdits(null);
    setStale(false);
    void query.refetch();
  };
  const save = async () => {
    if (!saved) return;
    setBusy(true);
    try {
      const next = await putList(template.key, { headers, rows } as MasterList, saved.etag);
      client.setQueryData(listQuery(template.key).queryKey, next);
      setEdits(null);
      message.success(`${template.label}: ${SAVED.toLowerCase()}`);
    } catch (e) {
      if (isStale(e)) setStale(true);
      else message.error(detail(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={template.label}
      width={960}
      onCancel={onClose}
      footer={
        <>
          <span className="tpl-saved">{SAVED}</span>
          <Button
            disabled={!saved || stale}
            onClick={() => change([...rows, headers.map(() => "")])}
          >
            + Add row
          </Button>
          <Button onClick={onClose}>Close</Button>
          <Button
            type="primary"
            loading={busy}
            disabled={!saved || stale || !edits}
            onClick={() => void save()}
          >
            Save
          </Button>
        </>
      }
    >
      {query.isError ? (
        <ApiErrorState error={query.error as unknown as ApiError} onRetry={reload} />
      ) : !saved ? (
        <LoadingState />
      ) : (
        <div className="af-step">
          <p className="af-note">
            {rows.length} row{rows.length === 1 ? "" : "s"}. Edit any cell, then Save: the whole
            list is saved as a new version. The masters stay unchanged.
          </p>
          {stale && (
            <Alert
              type="warning"
              showIcon
              message={STALE}
              action={<Button onClick={reload}>Reload</Button>}
            />
          )}
          <div className="tpl-table-wrap">
            <table className="tpl-table">
              <thead>
                <tr>
                  {headers.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                  <th aria-label="Row actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr key={r}>
                    {headers.map((h, c) => (
                      <td key={h}>
                        <Input
                          size="small"
                          aria-label={`${h} (row ${r + 1})`}
                          value={row[c] ?? ""}
                          disabled={stale}
                          onChange={(e) =>
                            change(
                              rows.map((x, i) =>
                                i === r ? x.map((v, j) => (j === c ? e.target.value : v)) : x,
                              ),
                            )
                          }
                        />
                      </td>
                    ))}
                    <td>
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<IconTrash size={14} />}
                        aria-label={`Delete row ${r + 1}`}
                        disabled={stale}
                        onClick={() => change(rows.filter((_, i) => i !== r))}
                      />
                    </td>
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={headers.length + 1} className="af-note">
                      No rows yet. Upload your own filled template, or add a row by hand.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** A .csv replaces one list completely: parsed by the server, previewed, then PUT with If-Match. */
export function TemplateUpload({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const lists = useQueries({ queries: TEMPLATES.map((t) => listQuery(t.key)) });
  const [key, setKey] = useState<MasterListKey>(TEMPLATES[0].key);
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const index = TEMPLATES.findIndex((t) => t.key === key);
  const template = TEMPLATES[index]!;
  const target = lists[index]?.data;

  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setSheet(null);
    if (!/\.csv$/i.test(file.name)) return setError("Only .csv files are allowed for templates.");
    setError("");
    setBusy(true);
    try {
      const [first] = (await parseFile(file, "all")).sheets;
      if (!first) throw new Error("The file holds no rows");
      if (first.truncated) throw new Error(`${first.row_count} rows: too many for one template`);
      setSheet(first);
      setFileName(file.name);
    } catch (err) {
      setError(detail(err));
    } finally {
      setBusy(false);
    }
  };

  const better = sheet
    ? bestTemplate(
        sheet.headers,
        Object.fromEntries(TEMPLATES.map((t, i) => [t.key, lists[i]?.data?.list.headers ?? []])),
      )
    : null;
  const rows = (sheet?.rows ?? []).map((r) => sheet!.headers.map((h) => r[h] ?? ""));

  const replace = async () => {
    if (!sheet || !target) return;
    setBusy(true);
    try {
      const next = await putList(key, { headers: sheet.headers, rows } as MasterList, target.etag);
      client.setQueryData(listQuery(key).queryKey, next);
      message.success(`${template.label} replaced: ${SAVED.toLowerCase()}`);
      onClose();
    } catch (e) {
      if (isStale(e)) setStale(true);
      else setError(detail(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`Upload a new ${template.label} template`}
      width={760}
      onCancel={() => !busy && onClose()}
      footer={
        <>
          <span className="tpl-saved">{SAVED}</span>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="primary"
            loading={busy}
            disabled={!sheet || !target || stale}
            onClick={() => void replace()}
          >
            Replace template
          </Button>
        </>
      }
    >
      <div className="af-step">
        <p className="af-note">
          The uploaded file becomes your {template.label} template: its column names and rows
          replace the current ones. Only this list changes; the other lists and the masters stay
          unchanged.
        </p>
        <label className="tpl-field">
          <span>List</span>
          <Select
            aria-label="List"
            // No slide-up: mid-animation the options have no size, so a click falls through to the preview
            // table below (CI's mui5_t38). The list opens in place, above the dialog (z-index 1150 > 1000).
            transitionName=""
            value={key}
            disabled={busy}
            options={TEMPLATES.map((t) => ({ value: t.key, label: t.label }))}
            onChange={(k: MasterListKey) => setKey(k)}
          />
        </label>
        <label className="tpl-field">
          <span>CSV file</span>
          <input
            aria-label="CSV file"
            type="file"
            accept=".csv"
            disabled={busy}
            onChange={(e) => void choose(e)}
          />
          <small className="af-meta">
            .csv only · read by BAM; nothing is saved until you replace
          </small>
        </label>
        {sheet && (
          <>
            <p className="af-note">
              {fileName} · these columns become the new {template.label} template. Blank rows are
              skipped.
            </p>
            <table className="tpl-table" aria-label="New columns">
              <thead>
                <tr>
                  <th>New column</th>
                  <th>Sample value</th>
                </tr>
              </thead>
              <tbody>
                {sheet.headers.map((h, i) => (
                  <tr key={h}>
                    <td>{h}</td>
                    <td>{rows.find((r) => r[i]?.trim())?.[i] || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="af-summary" role="status">
              {sheet.headers.length} column{sheet.headers.length === 1 ? "" : "s"} and {rows.length}{" "}
              row{rows.length === 1 ? "" : "s"} from this file replace your current {template.label}{" "}
              template
              {target
                ? ` (${target.list.rows?.length ?? 0} rows, columns: ${target.list.headers.join(", ")})`
                : ""}
              . The previous columns and rows are discarded.
            </p>
          </>
        )}
        {better && better.key !== key && (
          <Alert
            type="warning"
            showIcon
            message={`These columns match the ${better.label} template better. Switch List to ${better.label} above to upload it there.`}
          />
        )}
        {stale && (
          <Alert
            type="warning"
            showIcon
            message={STALE}
            action={
              <Button
                onClick={() => {
                  setStale(false);
                  void lists[index]?.refetch();
                }}
              >
                Reload
              </Button>
            }
          />
        )}
        {error && <Alert type="error" showIcon role="alert" message={error} />}
      </div>
    </Modal>
  );
}
