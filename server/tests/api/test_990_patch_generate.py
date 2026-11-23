"""#990 (decision (b), 23 Nov): a PATCH opened on a frozen Sub-Skill waits for the FDE's edit, then
`POST W/patch/generate` builds it, through the real app and auth chain.

The #872 harness freezes the Workflow, its Macro Skill and two Sub-Skills; the #132 route
`POST W/sub-skills/{sub}/new-version` opens the patch (the Sub-Skill back to DRAFT, the Workflow
BUILDING). The grid then lets the FDE edit that Sub-Skill only, and Generate restarts the
ProjectPipeline at BUILD_SCHEMA_SQL with it chosen. A fake Temporal client records the run.
"""

import uuid
from pathlib import Path
from typing import Any

import pytest
from sbam_api.audit.models import AuditLog
from sbam_api.isatvon.models import MacroSkill, SubSkill
from sbam_api.workflows.models import Workflow
from sbam_contracts.pipeline import PipelineInput, PipelineStage
from sqlalchemy import select
from test_auth import FDE_A2, TENANT_B, problem
from test_isatvon_validate_api import IDEF
from test_wg30_patch_from_notes import Harness as FrozenHarness

KEY = "patch-gen-key-0001"
BUDGET = IDEF + "v_variables.budget_limit"
NEW_BUDGET = "6000ms timeout per validation cycle"


class Harness(FrozenHarness):
    def open_patch(self, sub: uuid.UUID | None = None) -> Any:
        path = f"/projects/{self.project}/workflows/{self.wf}/sub-skills/{sub or self.sub}"
        return self.call(
            "POST",
            path + "/new-version",
            self.fde(),
            json={"change_reason": "The status wording changes"},
            headers={"Idempotency-Key": "open-patch-0001"},
        )

    def edit(self, sub: uuid.UUID, changes: dict[str, Any]) -> Any:
        with self.sessions() as s:
            row = s.get(SubSkill, sub)
            assert row is not None
            etag = f'"{row.content_sha256}"'
        return self.call(
            "PATCH",
            f"/projects/{self.project}/workflows/{self.wf}/sub-skills/{sub}",
            self.fde(),
            json={"changes": changes},
            headers={"If-Match": etag},
        )

    def generate(self, key: str | None = KEY, token: str | None = None) -> Any:
        headers = {} if key is None else {"Idempotency-Key": key}
        return self.call(
            "POST",
            f"/projects/{self.project}/workflows/{self.wf}/patch/generate",
            token or self.fde(),
            headers=headers,
        )

    def isatvon(self, sub: uuid.UUID) -> dict[str, Any]:
        with self.sessions() as s:
            row = s.get(SubSkill, sub)
            assert row is not None
            return dict(row.isatvon)


@pytest.fixture
def h(tmp_path: Path) -> Harness:
    return Harness(tmp_path)


def test_990_t01_an_open_patch_lets_the_fde_edit_the_reopened_sub_skill_only(h: Harness) -> None:
    assert h.open_patch().status_code == 202
    assert h.state_now(SubSkill, h.sub) == "DRAFT" and h.state_now(Workflow, h.wf) == "BUILDING"
    res = h.edit(h.sub, {BUDGET: NEW_BUDGET})
    assert res.status_code == 200, res.text
    assert h.isatvon(h.sub)["isatvon_definition"]["v_variables"]["budget_limit"] == NEW_BUDGET
    assert h.state_now(SubSkill, h.sub) == "VALID"  # the edit re-validates it
    # the untouched frozen Sub-Skill stays locked, and the Workflow is still building
    problem(h.edit(h.other, {BUDGET: NEW_BUDGET}), 409, "WORKFLOW_BUILDING")


def test_990_t02_generate_builds_the_reopened_sub_skill_and_restarts_the_pipeline(
    h: Harness,
) -> None:
    h.open_patch()
    h.edit(h.sub, {BUDGET: NEW_BUDGET})
    res = h.generate()
    assert res.status_code == 202, res.text
    assert h.state_now(SubSkill, h.sub) == "BUILDING"
    assert h.state_now(SubSkill, h.other) == "FROZEN"
    [(workflow, inp, _)] = h.pipelines.started
    assert workflow == "ProjectPipeline" and isinstance(inp, PipelineInput)
    resume = inp.resume
    assert resume is not None and resume.stage is PipelineStage.BUILD_SCHEMA_SQL
    assert resume.generate is not None and resume.generate.sub_skill_ids == [h.sub]
    assert resume.certified == [h.other]
    # once built, nothing is open any more: the grid is locked again and a second Generate is 409
    problem(h.edit(h.sub, {BUDGET: NEW_BUDGET}), 409, "WORKFLOW_BUILDING")
    problem(h.generate(key="patch-gen-key-0002"), 409, "CONFLICT")


def test_990_a_never_edited_sub_skill_is_validated_by_generate(h: Harness) -> None:
    h.open_patch()
    assert h.generate().status_code == 202  # DRAFT, unchanged and valid: validated, then built
    assert h.state_now(SubSkill, h.sub) == "BUILDING"


def test_990_an_invalid_sub_skill_blocks_generate_and_names_it(h: Harness) -> None:
    h.open_patch()
    # stored, but rule 6 refuses it: a PostgreSQL reserved word as a table name (#992)
    tables = h.isatvon(h.sub)["isatvon_definition"]["v_variables"]["tables"]
    assert h.edit(h.sub, {IDEF + "v_variables.tables": [*tables, "user"]}).status_code == 200
    assert h.state_now(SubSkill, h.sub) == "INVALID"
    res = h.generate()
    problem(res, 409, "CONFLICT")
    assert "MS01.1" in res.json()["detail"]
    assert h.pipelines.started == []


def test_990_generate_without_an_open_patch_is_409(h: Harness) -> None:
    problem(h.generate(), 409, "CONFLICT")  # frozen, nothing opened
    assert h.pipelines.started == []


def test_990_the_same_key_answers_the_same_run(h: Harness) -> None:
    h.open_patch()
    first = h.generate().json()["run"]
    again = h.generate()
    assert again.status_code == 202 and again.json()["run"]["id"] == first["id"]
    assert len(h.pipelines.started) == 1
    with h.sessions() as s:
        rows = list(
            s.scalars(select(AuditLog).where(AuditLog.action == "WORKFLOW_PATCH_GENERATED"))
        )
    assert len(rows) == 1


def test_990_other_tenants_and_unassigned_fdes_get_404(h: Harness) -> None:
    h.open_patch()
    other = h.realm.token(uuid.uuid4(), tenant_id=[str(TENANT_B)])
    for token in (other, h.realm.token(FDE_A2)):
        problem(h.generate(token=token), 404, "NOT_FOUND")
    assert h.pipelines.started == [] and h.state_now(MacroSkill, h.macro) == "BUILDING"
