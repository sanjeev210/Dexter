"""Validation for the Auto-tag GitHub Actions dispatch logic.

These tests guard the contract described in the "Auto-tag on main push"
workflow (.github/workflows/autotag.yml):

* ``pypi-publish.yml`` exists, parses, and supports ``workflow_dispatch`` with a
  ``tag`` input so autotag can dispatch it.
* Autotag dispatches both ``pypi-publish.yml`` and ``desktop.yml``.
* The desktop dispatch lives in its own step so an unavailable PyPI workflow
  can never prevent the desktop dispatch from executing (root cause of the
  failed run: a ``set -e`` abort at the PyPI 404 stopped before desktop).
* Tag creation is idempotent: an existing tag at HEAD is skipped (no duplicate
  tag, no force-push).
"""

from __future__ import annotations

import yaml

AUTOTAG = ".github/workflows/autotag.yml"
PYPUBLISH = ".github/workflows/pypi-publish.yml"

# PyYAML (YAML 1.1) interprets the workflow `on:` key as boolean ``True``.
_ON_KEYS = ("on", True)


def _load(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def _on_block(doc: dict) -> dict:
    for key in _ON_KEYS:
        block = doc.get(key)
        if isinstance(block, dict):
            return block
    return {}


def test_autotag_and_pypi_workflows_parse() -> None:
    """Both workflow files are valid YAML and load as mappings."""
    autotag = _load(AUTOTAG)
    pypublish = _load(PYPUBLISH)
    assert isinstance(autotag, dict)
    assert isinstance(pypublish, dict)
    assert autotag["name"] == "Auto-tag on main push"
    assert pypublish["name"] == "Publish to PyPI"


def test_pypi_publish_supports_workflow_dispatch_tag_input() -> None:
    """PyPI publishing is still required and dispatchable with a `tag` input."""
    pypublish = _load(PYPUBLISH)
    dispatch = _on_block(pypublish).get("workflow_dispatch", {})
    assert isinstance(dispatch, dict), "pypi-publish.yml must declare workflow_dispatch"
    inputs = dispatch.get("inputs", {})
    assert isinstance(inputs, dict)
    assert "tag" in inputs, (
        "pypi-publish.yml workflow_dispatch must define a `tag` input"
    )


def test_autotag_dispatches_pypi_and_desktop_in_independent_steps() -> None:
    """Desktop dispatch is a separate step from the (best-effort) PyPI dispatch."""
    autotag = _load(AUTOTAG)
    tag_job = autotag["jobs"]["tag"]
    steps = tag_job["steps"]

    dispatch_steps = [
        s
        for s in steps
        if isinstance(s, dict) and "gh workflow run" in s.get("run", "")
    ]
    assert len(dispatch_steps) >= 2, "expected separate pypi and desktop dispatch steps"

    pypi_steps = [s for s in dispatch_steps if "pypi-publish.yml" in s.get("run", "")]
    desktop_steps = [s for s in dispatch_steps if "desktop.yml" in s.get("run", "")]
    assert pypi_steps, "autotag must dispatch pypi-publish.yml"
    assert desktop_steps, "autotag must dispatch desktop.yml"

    # pypi dispatch must be best-effort: guarded with `if !` so a failure
    # (e.g. GitHub Actions not yet indexing the workflow) does not `exit 1`.
    pypi_run = pypi_steps[0].get("run", "")
    assert "if !" in pypi_run, "pypi dispatch must not abort the run under set -e"
    assert "::warning::" in pypi_run, "pypi failure must be surfaced as a warning"

    # desktop dispatch must be its own step, independent of pypi success.
    desktop_step = desktop_steps[0]
    assert desktop_step is not pypi_steps[0]
    assert "desktop.yml" in desktop_step.get("run", "")
    # desktop step is gated on a new tag being created, not on pypi success.
    assert desktop_step.get("if") == "steps.tag.outputs.created == 'true'"


def test_tag_creation_skips_existing_tag_at_head() -> None:
    """The tag step is idempotent: existing tag at HEAD is skipped (created=false)."""
    autotag = _load(AUTOTAG)
    tag_job = autotag["jobs"]["tag"]
    steps = tag_job["steps"]
    create_step = next(
        (
            s
            for s in steps
            if isinstance(s, dict) and s.get("name") == "Create and push tag"
        ),
        None,
    )
    assert create_step is not None, "expected a 'Create and push tag' step"
    run = create_step.get("run", "")
    # Idempotency guard: skip creation when the tag already exists at HEAD.
    assert 'git rev-parse "$TAG"' in run
    assert "already exists at HEAD, skipping creation" in run
    assert "created=false" in run
    # No force-push: only a plain `git push origin "$TAG"`.
    assert 'git push origin "$TAG"' in run
    assert "--force" not in run
