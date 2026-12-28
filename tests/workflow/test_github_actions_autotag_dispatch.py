"""Behavioral tests for the Auto-tag workflow's dispatch and tag steps.

Contract under test (.github/workflows/autotag.yml):

* Desktop is the only downstream CD workflow dispatched from this repo.
  pypi-publish.yml gates publishing on
  ``github.repository == 'open-jarvis/OpenJarvis'`` and is not registered
  with Actions in this fork, so autotag must not dispatch it.
* The desktop dispatch is gated only on a new tag being created, and a
  failed dispatch fails the step (no ``|| true``, no ``continue-on-error``).
* Tag creation is idempotent: an existing tag at HEAD is skipped, an
  existing tag at another commit fails, and creation never force-pushes.

The tests execute the actual ``run:`` scripts under bash (like the runner's
``bash -e`` shell) with stub ``gh``/``git`` executables that record their
arguments and return scripted exit codes. No network, no real gh/git calls.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
AUTOTAG_PATH = REPO_ROOT / ".github" / "workflows" / "autotag.yml"
TAG = "v1.1.1.dev194"
HEAD_SHA = "1" * 40
OTHER_SHA = "2" * 40

pytestmark = pytest.mark.skipif(
    shutil.which("bash") is None, reason="executes workflow run scripts under bash"
)

# Records every invocation, then exits with the scripted code (default 0).
_GH_STUB = """
printf '%s\\n' "$*" >> "$STUB_CALLS"
exit "${STUB_EXIT:-0}"
"""

# rev-parse answers from STUB_TAG_SHA / STUB_HEAD_SHA; an empty
# STUB_TAG_SHA means the tag does not exist (rev-parse exits non-zero).
_GIT_STUB = """
printf '%s\\n' "$*" >> "$STUB_CALLS"
if [[ "$1" == "rev-parse" ]]; then
  if [[ "$2" == "HEAD" ]]; then
    printf '%s\\n' "$STUB_HEAD_SHA"
    exit 0
  fi
  [[ -n "${STUB_TAG_SHA:-}" ]] || exit 1
  printf '%s\\n' "$STUB_TAG_SHA"
fi
exit 0
"""


def _tag_steps() -> list[dict]:
    doc = yaml.safe_load(AUTOTAG_PATH.read_text(encoding="utf-8"))
    return doc["jobs"]["tag"]["steps"]


def _step(name: str) -> dict:
    matches = [s for s in _tag_steps() if s.get("name") == name]
    assert len(matches) == 1, f"expected exactly one step named {name!r}"
    return matches[0]


def _run_step(
    step: dict,
    tmp_path: Path,
    stubs: dict[str, str],
    env: dict[str, str],
) -> tuple[subprocess.CompletedProcess, str, str]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name, body in stubs.items():
        stub = bin_dir / name
        stub.write_text(f"#!/usr/bin/env bash\n{body}", encoding="utf-8")
        stub.chmod(0o755)
    calls_file = tmp_path / "calls.txt"
    output_file = tmp_path / "github_output.txt"
    script_file = tmp_path / "step.sh"
    script_file.write_text(step["run"], encoding="utf-8")
    run_env = dict(os.environ)
    run_env.update(env)
    run_env.update(
        {
            "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
            "STUB_CALLS": str(calls_file),
            "TAG": TAG,
            "GITHUB_OUTPUT": str(output_file),
        }
    )
    proc = subprocess.run(
        ["bash", "-e", str(script_file)],
        env=run_env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=30,
    )
    calls = calls_file.read_text(encoding="utf-8") if calls_file.exists() else ""
    outputs = output_file.read_text(encoding="utf-8") if output_file.exists() else ""
    return proc, calls, outputs


def test_desktop_dispatch_calls_gh_with_tag(tmp_path: Path) -> None:
    step = _step("Dispatch desktop build/release")
    proc, calls, _ = _run_step(step, tmp_path, {"gh": _GH_STUB}, {"STUB_EXIT": "0"})
    assert proc.returncode == 0, proc.stderr
    assert calls.splitlines() == [f"workflow run desktop.yml --ref {TAG} -f tag={TAG}"]


def test_desktop_dispatch_failure_fails_the_step(tmp_path: Path) -> None:
    step = _step("Dispatch desktop build/release")
    assert not step.get("continue-on-error", False)
    assert "|| true" not in step["run"]
    proc, calls, _ = _run_step(step, tmp_path, {"gh": _GH_STUB}, {"STUB_EXIT": "1"})
    assert proc.returncode != 0, "a failed desktop dispatch must fail the job"
    assert "workflow run desktop.yml" in calls


def test_desktop_dispatch_gated_only_on_new_tag() -> None:
    step = _step("Dispatch desktop build/release")
    assert step["if"] == "steps.tag.outputs.created == 'true'"
    names = [s.get("name") for s in _tag_steps()]
    tag_at = names.index("Create and push tag")
    dispatch_at = names.index(step["name"])
    assert tag_at < dispatch_at, "the dispatch must run after the tag step"
    assert "GH_TOKEN" in step["env"], "gh needs a token to dispatch desktop.yml"


def test_no_pypi_dispatch_in_tag_job() -> None:
    for step in _tag_steps():
        assert "pypi-publish.yml" not in step.get("run", ""), (
            "pypi-publish.yml is upstream-only and must not be dispatched here"
        )


def test_tag_existing_at_head_skips_creation(tmp_path: Path) -> None:
    step = _step("Create and push tag")
    proc, calls, outputs = _run_step(
        step,
        tmp_path,
        {"git": _GIT_STUB},
        {"STUB_TAG_SHA": HEAD_SHA, "STUB_HEAD_SHA": HEAD_SHA},
    )
    assert proc.returncode == 0, proc.stderr
    assert "created=false" in outputs
    assert f"tag {TAG}" not in calls
    assert "push" not in calls


def test_tag_existing_at_other_sha_fails(tmp_path: Path) -> None:
    step = _step("Create and push tag")
    proc, calls, outputs = _run_step(
        step,
        tmp_path,
        {"git": _GIT_STUB},
        {"STUB_TAG_SHA": OTHER_SHA, "STUB_HEAD_SHA": HEAD_SHA},
    )
    assert proc.returncode != 0
    assert "created=true" not in outputs
    assert "push" not in calls


def test_tag_absent_creates_and_pushes_without_force(tmp_path: Path) -> None:
    step = _step("Create and push tag")
    proc, calls, outputs = _run_step(
        step,
        tmp_path,
        {"git": _GIT_STUB},
        {"STUB_TAG_SHA": "", "STUB_HEAD_SHA": HEAD_SHA},
    )
    assert proc.returncode == 0, proc.stderr
    assert "created=true" in outputs
    assert f"tag {TAG}" in calls.splitlines()
    assert f"push origin {TAG}" in calls.splitlines()
    assert "--force" not in calls
