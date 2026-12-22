"""Run the project's checks, optionally limited to one package or one study app."""

from __future__ import annotations

import argparse
from pathlib import Path
import shlex
import subprocess
import sys

PYTHON_PACKAGES = ("sync", "learning", "finance")
APP = "learnharness"
# Each app's npm scripts, in the order they run.
APPS = {
    "chiron": ("check", "test"),
    APP: ("typecheck", "lint", "test"),
}
# The app's tests that run the engine's CLI or read its tutor references, so an
# engine change checked with the `learning` scope meets them too.
ENGINE_CONTRACT_TESTS = (
    "tests/course-brief.test.ts",
    "tests/course-records.test.ts",
    "tests/engine-doctrine.test.ts",
    "tests/visible-name.test.ts",
)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "scope",
        nargs="?",
        choices=("all", "python", *PYTHON_PACKAGES, *APPS),
        default="all",
    )
    parser.add_argument("--coverage", action="store_true")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    commands: list[tuple[list[str], Path]] = []
    if args.scope not in APPS:
        commands.extend((command, root) for command in _python_commands(args))
    for name, scripts in APPS.items():
        engine_only = args.scope == "learning" and name == APP
        if args.scope not in ("all", name) and not engine_only:
            continue
        app = root / name
        if not (app / "node_modules").is_dir():
            print(f"{name}/node_modules is missing: run `npm ci` in {name}/ first.")
            return 1
        if engine_only:
            commands.append(
                (["npx", "tsx", "--test", *ENGINE_CONTRACT_TESTS], app),
            )
        else:
            commands.extend((["npm", "run", script], app) for script in scripts)
    for command, cwd in commands:
        print(f"\n{shlex.join(command)}", flush=True)
        result = subprocess.run(command, cwd=cwd, check=False)
        if result.returncode:
            return result.returncode
    return 0


def _python_commands(args: argparse.Namespace) -> list[list[str]]:
    every = args.scope in ("all", "python")
    packages = list(PYTHON_PACKAGES) if every else [args.scope]
    paths = ["."] if every else [args.scope, f"tests/{args.scope}", "tools/check.py"]
    python = sys.executable
    commands = [
        [python, "-m", "ruff", "check", *paths],
        [python, "-m", "ruff", "format", "--check", *paths],
        [python, "-m", "mypy", *packages, "--strict"],
        [str(Path(python).parent / "lint-imports"), "--config", ".importlinter"],
    ]
    tests = [
        python,
        "-m",
        "pytest",
        "tests" if every else f"tests/{args.scope}",
    ]
    if args.coverage:
        tests.extend(f"--cov={package}" for package in packages)
        tests.extend(["--cov-branch", "--cov-report=term-missing:skip-covered"])
    commands.append(tests)
    if "sync" in packages:
        commands.append([python, "tools/regenerate_baselines.py", "--check"])
    return commands


if __name__ == "__main__":
    raise SystemExit(main())
