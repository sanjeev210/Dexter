"""Stable releases must stay private until every updater artifact is checked."""

import json
import os
import subprocess
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
DESKTOP_WORKFLOW = ROOT / ".github/workflows/desktop.yml"


def _build_steps():
    jobs = yaml.safe_load(DESKTOP_WORKFLOW.read_text())["jobs"]
    return jobs["build-and-release"]["steps"], jobs


def _run_release_info(tmp_path, ref, ref_name):
    steps, _ = _build_steps()
    step = next(item for item in steps if item.get("id") == "release-info")
    output = tmp_path / "github_output"
    result = subprocess.run(
        ["bash", "-e", "-o", "pipefail", "-c", step["run"]],
        env={
            **os.environ,
            "GITHUB_REF": ref,
            "GITHUB_REF_NAME": ref_name,
            "GITHUB_OUTPUT": str(output),
        },
        capture_output=True,
        text=True,
        check=False,
    )
    values = {}
    if output.exists():
        for line in output.read_text().splitlines():
            key, _, value = line.partition("=")
            values[key] = value
    return result, values


def test_stable_publication_waits_for_every_build_and_manifest():
    jobs = yaml.safe_load(DESKTOP_WORKFLOW.read_text())["jobs"]
    build = jobs["build-and-release"]
    platforms = {item["platform"] for item in build["strategy"]["matrix"]["include"]}
    assert platforms == {"ubuntu-22.04", "macos-15", "windows-latest", "windows-11-arm"}
    action = next(step for step in build["steps"] if step.get("id") == "tauri-build")
    stable_only = "startsWith(github.ref, 'refs/tags/desktop-v')"
    assert action["with"]["releaseDraft"] == "${{ " + stable_only + " }}"
    assert jobs["verify-release"]["needs"] == ["build-and-release"]
    publish = jobs["publish-stable-release"]
    assert publish["needs"] == ["verify-release"]
    assert publish["if"] == stable_only
    assert "always()" not in publish["if"]
    assert jobs["refresh-stable-channel"]["needs"] == ["publish-stable-release"]


def test_dev_release_version_uses_semver_build_metadata(tmp_path):
    result, outputs = _run_release_info(
        tmp_path, "refs/tags/v1.1.1.dev195", "v1.1.1.dev195"
    )

    assert result.returncode == 0, result.stderr
    assert outputs["version"] == "1.1.1.dev195"
    assert outputs["tauri_version"] == "1.1.1+195"
    assert outputs["tag"] == "desktop-edge"
    assert outputs["prerelease"] == "true"


def test_stable_desktop_release_version_is_unchanged(tmp_path):
    result, outputs = _run_release_info(
        tmp_path, "refs/tags/desktop-v1.0.5", "desktop-v1.0.5"
    )

    assert result.returncode == 0, result.stderr
    assert outputs["version"] == "1.0.5"
    assert outputs["tauri_version"] == "1.0.5"
    assert outputs["tag"] == "desktop-v1.0.5"
    assert outputs["prerelease"] == "false"


def test_stable_desktop_release_rejects_build_metadata(tmp_path):
    result, _ = _run_release_info(
        tmp_path,
        "refs/tags/desktop-v1.1.1+195",
        "desktop-v1.1.1+195",
    )

    assert result.returncode != 0
    assert "build metadata" in result.stdout


def test_stable_draft_rejects_build_metadata_before_creating_release(tmp_path):
    jobs = yaml.safe_load(DESKTOP_WORKFLOW.read_text())["jobs"]
    script = next(
        step["run"]
        for step in jobs["clean-release"]["steps"]
        if step.get("id") == "stable-draft"
    )
    gh = tmp_path / "gh"
    calls_log = tmp_path / "gh-calls.jsonl"
    gh.write_text(
        "#!/usr/bin/env python3\n"
        "import json, os, sys\n"
        "with open(os.environ['GH_CALLS_LOG'], 'a') as log:\n"
        "    log.write(json.dumps(sys.argv[1:]) + '\\n')\n"
    )
    gh.chmod(0o755)
    output = tmp_path / "github_output"
    result = subprocess.run(
        ["bash", "-e", "-o", "pipefail", "-c", script],
        env={
            **os.environ,
            "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
            "STABLE_TAG": "desktop-v1.1.1+195",
            "GITHUB_REPOSITORY": "sanjeev210/Dexter",
            "GITHUB_OUTPUT": str(output),
            "GH_CALLS_LOG": str(calls_log),
        },
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode != 0
    assert "build metadata" in result.stdout
    calls = (
        [json.loads(line) for line in calls_log.read_text().splitlines()]
        if calls_log.exists()
        else []
    )
    assert not any(call[:2] == ["release", "create"] for call in calls)
    assert calls == []


def test_download_aliases_reject_build_metadata(tmp_path):
    _, jobs = _build_steps()
    script = next(
        step["run"]
        for step in jobs["publish-stable-release"]["steps"]
        if step["name"] == "Add stable download aliases"
    )
    gh = tmp_path / "gh"
    calls_log = tmp_path / "gh-calls.jsonl"
    gh.write_text(
        "#!/usr/bin/env python3\n"
        "import json, os, sys\n"
        "with open(os.environ['GH_CALLS_LOG'], 'a') as log:\n"
        "    log.write(json.dumps(sys.argv[1:]) + '\\n')\n"
    )
    gh.chmod(0o755)
    result = subprocess.run(
        ["bash", "-e", "-o", "pipefail", "-c", script],
        env={
            **os.environ,
            "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
            "STABLE_TAG": "desktop-v1.1.1+195",
            "GITHUB_REPOSITORY": "sanjeev210/Dexter",
            "RUNNER_TEMP": str(tmp_path / "runner temp"),
            "GH_CALLS_LOG": str(calls_log),
        },
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode != 0
    assert "build metadata" in result.stdout
    assert not calls_log.exists()


def test_download_aliases_copy_the_verified_versioned_files(tmp_path):
    _, jobs = _build_steps()
    script = next(
        step["run"]
        for step in jobs["publish-stable-release"]["steps"]
        if step["name"] == "Add stable download aliases"
    )
    gh = tmp_path / "gh"
    gh.write_text(
        "#!/usr/bin/env python3\n"
        "import json, os, sys\n"
        "from pathlib import Path\n"
        "known = {\n"
        "    'Dexter_1.0.5_universal.dmg',\n"
        "    'Dexter_1.0.5_x64-setup.exe',\n"
        "    'Dexter_1.0.5_arm64-setup.exe',\n"
        "    'Dexter_1.0.5_amd64.deb',\n"
        "    'Dexter-1.0.5-1.x86_64.rpm',\n"
        "    'Dexter_1.0.5_amd64.AppImage',\n"
        "}\n"
        "args = sys.argv[1:]\n"
        "if args[:2] == ['release', 'download']:\n"
        "    source = args[args.index('--pattern') + 1]\n"
        "    if source not in known:\n"
        "        print(f'unknown asset pattern: {source}', file=sys.stderr)\n"
        "        sys.exit(1)\n"
        "    folder = Path(args[args.index('--dir') + 1])\n"
        "    (folder / source).write_text(source)\n"
        "elif args[:2] == ['release', 'upload']:\n"
        "    artifact = Path(args[3])\n"
        "    with open(os.environ['UPLOAD_LOG'], 'a') as log:\n"
        "        log.write(\n"
        "            json.dumps([artifact.name, artifact.read_text()]) + '\\n'\n"
        "        )\n"
        "else:\n"
        "    sys.exit(2)\n"
    )
    gh.chmod(0o755)
    log = tmp_path / "uploads.jsonl"
    result = subprocess.run(
        ["bash", "-e", "-o", "pipefail", "-c", script],
        env={
            **os.environ,
            "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
            "STABLE_TAG": "desktop-v1.0.5",
            "GITHUB_REPOSITORY": "sanjeev210/Dexter",
            "RUNNER_TEMP": str(tmp_path / "runner temp"),
            "UPLOAD_LOG": str(log),
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    uploads = dict(json.loads(line) for line in log.read_text().splitlines())
    assert uploads == {
        "Ultron_universal.dmg": "Dexter_1.0.5_universal.dmg",
        "Ultron_x64-setup.exe": "Dexter_1.0.5_x64-setup.exe",
        "Ultron_arm64-setup.exe": "Dexter_1.0.5_arm64-setup.exe",
        "Ultron_amd64.deb": "Dexter_1.0.5_amd64.deb",
        "Ultron_x86_64.rpm": "Dexter-1.0.5-1.x86_64.rpm",
        "Ultron_amd64.AppImage": "Dexter_1.0.5_amd64.AppImage",
    }


def _release_verify_node_script():
    _, jobs = _build_steps()
    run = next(
        step["run"]
        for step in jobs["verify-release"]["steps"]
        if step["name"] == "Verify release updater manifest"
    )
    marker = "node <<'NODE'\n"
    assert marker in run
    return run.split(marker, 1)[1].split("\nNODE", 1)[0]


def _write_release_check(
    tmp_path,
    expected_version,
    *,
    mac_asset=None,
    linux_asset=None,
    windows_x64_asset=None,
    windows_arm64_asset=None,
):
    check_dir = tmp_path / "desktop-release-check"
    check_dir.mkdir()
    asset_token = expected_version.replace("+", ".")
    # Tauri CLI 2.12.4 with tauri-action v1 (verified at v1.0.1) treats
    # createUpdaterArtifacts: true as unzipped signatures, so latest.json
    # points at the AppImage, the MSI (preferred over NSIS on x64), and the
    # NSIS installer (the only bundle built for Windows ARM64).
    mac_asset = mac_asset or f"Dexter_{asset_token}_universal.app.tar.gz"
    linux_asset = linux_asset or f"Dexter_{asset_token}_amd64.AppImage"
    windows_x64_asset = windows_x64_asset or f"Dexter_{asset_token}_x64_en-US.msi"
    windows_arm64_asset = windows_arm64_asset or f"Dexter_{asset_token}_arm64-setup.exe"
    platform_assets = {
        "darwin-aarch64": mac_asset,
        "darwin-x86_64": mac_asset,
        "linux-x86_64": linux_asset,
        "windows-x86_64": windows_x64_asset,
        "windows-aarch64": windows_arm64_asset,
    }
    unique_names = list(dict.fromkeys(platform_assets.values()))
    assets = []
    assets_by_name = {}
    signatures = {}
    for index, name in enumerate(unique_names, start=1):
        api_url = (
            f"https://api.github.com/repos/sanjeev210/Dexter/releases/assets/{index}"
        )
        download_url = (
            "https://github.com/sanjeev210/Dexter/releases/download/"
            f"desktop-v{expected_version}/{name}"
        )
        asset = {
            "id": index,
            "name": name,
            "url": api_url,
            "browser_download_url": download_url,
        }
        assets.append(asset)
        assets_by_name[name] = asset
        signature = f"signature for {name}"
        signatures[name] = signature
        (check_dir / f"{name}.sig").write_text(signature)
        assets.append(
            {
                "id": 100 + index,
                "name": f"{name}.sig",
                "url": api_url.replace(f"/{index}", f"/{100 + index}"),
                "browser_download_url": f"{download_url}.sig",
            }
        )
    latest = {"version": expected_version, "platforms": {}}
    for platform, name in platform_assets.items():
        latest["platforms"][platform] = {
            "signature": signatures[name],
            "url": assets_by_name[name]["url"],
        }
    (check_dir / "latest.json").write_text(json.dumps(latest))
    (check_dir / "assets.json").write_text(json.dumps([assets]))


def _run_verify_release(tmp_path, expected_version):
    result = subprocess.run(
        ["node", "-e", _release_verify_node_script()],
        cwd=tmp_path,
        env={
            **os.environ,
            "RUNNER_TEMP": str(tmp_path),
            "EXPECTED_VERSION": expected_version,
        },
        capture_output=True,
        text=True,
        check=False,
    )
    return result


@pytest.mark.parametrize(
    "mac_asset",
    [
        "Dexter_1.1.1+195_universal.app.tar.gz",
        "Dexter_1.1.1.195_universal.app.tar.gz",
    ],
)
def test_verify_release_accepts_signed_macos_updater_assets(tmp_path, mac_asset):
    _write_release_check(tmp_path, "1.1.1+195", mac_asset=mac_asset)

    result = _run_verify_release(tmp_path, "1.1.1+195")

    assert result.returncode == 0, result.stderr


def test_verify_release_accepts_stable_version_without_build_metadata(tmp_path):
    _write_release_check(tmp_path, "1.1.2")

    result = _run_verify_release(tmp_path, "1.1.2")

    assert result.returncode == 0, result.stderr


def test_verify_release_rejects_versionless_macos_updater_asset(tmp_path):
    _write_release_check(tmp_path, "1.1.1+195", mac_asset="Dexter.app.tar.gz")

    result = _run_verify_release(tmp_path, "1.1.1+195")

    assert result.returncode != 0
    assert "Unexpected macOS updater asset" in result.stderr


def test_verify_release_rejects_updater_url_missing_from_release_assets(tmp_path):
    _write_release_check(tmp_path, "1.1.1+195")
    latest_path = tmp_path / "desktop-release-check" / "latest.json"
    latest = json.loads(latest_path.read_text())
    latest["platforms"]["linux-x86_64"]["url"] = (
        "https://api.github.com/repos/sanjeev210/Dexter/releases/assets/999999"
    )
    latest_path.write_text(json.dumps(latest))

    result = _run_verify_release(tmp_path, "1.1.1+195")

    assert result.returncode != 0
    assert (
        "Updater URL for linux-x86_64 is not an asset in this release" in result.stderr
    )


def test_verify_release_rejects_latest_json_version_mismatch(tmp_path):
    _write_release_check(tmp_path, "1.1.1+195")
    latest_path = tmp_path / "desktop-release-check" / "latest.json"
    latest = json.loads(latest_path.read_text())
    latest["version"] = "1.1.1+194"
    latest_path.write_text(json.dumps(latest))

    result = _run_verify_release(tmp_path, "1.1.1+195")

    assert result.returncode != 0
    assert "1.1.1+194" in result.stderr
    assert "1.1.1+195" in result.stderr


def test_verify_release_rejects_stale_macos_updater_asset(tmp_path):
    _write_release_check(
        tmp_path,
        "1.1.1+195",
        mac_asset="Dexter_1.1.1.194_universal.app.tar.gz",
    )

    result = _run_verify_release(tmp_path, "1.1.1+195")

    assert result.returncode != 0
    assert "Unexpected macOS updater asset" in result.stderr


def test_verify_release_rejects_stale_linux_updater_asset(tmp_path):
    _write_release_check(
        tmp_path,
        "1.1.1+195",
        linux_asset="Dexter_1.1.1.194_amd64.AppImage",
    )

    result = _run_verify_release(tmp_path, "1.1.1+195")

    assert result.returncode != 0
    assert "has an old version" in result.stderr


@pytest.mark.parametrize(
    "overrides",
    [
        {"linux_asset": "Dexter_1.1.1.1950_amd64.AppImage"},
        {"windows_x64_asset": "Dexter_1.1.1.1950_x64_en-US.msi"},
        {"windows_arm64_asset": "Dexter_1.1.1.1950_arm64-setup.exe"},
    ],
)
def test_verify_release_rejects_version_token_prefix_match(tmp_path, overrides):
    _write_release_check(tmp_path, "1.1.1+195", **overrides)

    result = _run_verify_release(tmp_path, "1.1.1+195")

    assert result.returncode != 0
    assert "has an old version" in result.stderr


def test_verify_release_rejects_signature_mismatch(tmp_path):
    _write_release_check(tmp_path, "1.1.1+195")
    (
        tmp_path / "desktop-release-check" / "Dexter_1.1.1.195_universal.app.tar.gz.sig"
    ).write_text("tampered signature")

    result = _run_verify_release(tmp_path, "1.1.1+195")

    assert result.returncode != 0
    assert "Signature mismatch" in result.stderr
