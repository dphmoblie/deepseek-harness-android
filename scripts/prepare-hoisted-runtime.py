#!/usr/bin/env python3
"""Prepare the hoisted runtime for the mobile plugin and older launchers."""

import argparse
import json
import os
import re
import shutil
from pathlib import Path


def link_legacy_landlock_launcher(modules: Path) -> None:
    name = "node-addon-system-linux-arm64"
    package = modules / "@deepseek-ai" / name
    launcher = package / "bin/landlock-run"
    if launcher.resolve(strict=True) != launcher or not launcher.is_file():
        raise ValueError("hoisted runtime must provide a physical ARM64 landlock-run")

    # The 0.4.8 APK searches its pnpm store glob on every start. Keep one alias
    # to the package so its bin/landlock-run resolves to the same executable.
    parent = modules / ".pnpm" / f"@deepseek-ai+{name}@compat" / "node_modules/@deepseek-ai"
    if parent.resolve() != parent:
        raise ValueError("unexpected legacy landlock launcher directory")
    alias = parent / name
    target = os.path.relpath(package, parent)
    if alias.is_symlink() and os.readlink(alias) == target:
        return
    parent.mkdir(parents=True, exist_ok=True)
    alias.symlink_to(target, target_is_directory=True)


def prepare_hoisted_runtime(root: Path) -> None:
    root = root.resolve(strict=True)
    modules = root / "node_modules"
    plugin = root / "plugins/dsh-mobile-shizuku"
    if plugin.resolve(strict=True) != plugin or modules.resolve(strict=True) != modules:
        raise ValueError("runtime and workspace plugin must be inside the staging directory")
    if (modules / "@deepseek-harness/dsh-mobile-shizuku").resolve(strict=True) != plugin:
        raise ValueError("installed mobile plugin does not refer to the staging workspace")
    manifest = json.loads((plugin / "package.json").read_text(encoding="utf-8"))
    if manifest.get("name") != "@deepseek-harness/dsh-mobile-shizuku" or not manifest.get("peerDependencies"):
        raise ValueError("invalid mobile plugin manifest")

    replacements = []
    for name, version in manifest["peerDependencies"].items():
        if not re.fullmatch(r"@deepseek-ai/[a-z0-9][a-z0-9-]*", name):
            raise ValueError(f"unexpected mobile plugin peer: {name}")
        shared = modules / name
        shared_manifest = json.loads((shared / "package.json").read_text(encoding="utf-8"))
        if shared.resolve() != shared or (shared_manifest.get("name"), shared_manifest.get("version")) != (name, version):
            raise ValueError(f"hoisted runtime must provide exact peer {name}@{version}")
        local = plugin / "node_modules" / name
        if local.is_symlink() and local.resolve(strict=True) == shared:
            continue
        if local.resolve() != local:
            raise ValueError(f"unexpected mobile plugin peer link: {local}")
        if local.exists():
            local_manifest = json.loads((local / "package.json").read_text(encoding="utf-8"))
            if (local_manifest.get("name"), local_manifest.get("version")) != (name, version):
                raise ValueError(f"mobile plugin peer differs from hoisted runtime: {name}")
            replacements.append((local, shared))
    for local, shared in replacements:
        # Keep pnpm's nested .bin references working while both importers see the same Symbol instances.
        shutil.rmtree(local)
        local.symlink_to(os.path.relpath(shared, local.parent), target_is_directory=True)
    link_legacy_landlock_launcher(modules)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    prepare_hoisted_runtime(parser.parse_args().root)
