"""Run Godot checks with bounded execution and explicit pass/error markers."""
import argparse
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--godot", required=True)
parser.add_argument("--skip-import", action="store_true")
args = parser.parse_args()
output = ROOT / "test-results"
output.mkdir(exist_ok=True)
(output / ".gdignore").touch()


def run(label, arguments, marker=None, timeout=180):
    result = subprocess.run([args.godot, "--headless", "--path", str(ROOT), *arguments],
                            cwd=ROOT, text=True, encoding="utf-8", errors="replace",
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout)
    text = result.stdout
    (output / f"{label}.log").write_text(text, encoding="utf-8")
    if result.returncode or "SCRIPT ERROR:" in text or "\nERROR:" in text or (marker and marker not in text):
        raise SystemExit(f"{label} failed:\n{text[-12000:]}")
    print(marker or f"{label}: passed", flush=True)


if not args.skip_import:
    run("import", ["--editor", "--import", "--quit"])
run("gameplay", ["--quit-after", "10000", "--", "--smoke-test"], "SMOKE_TEST_PASS")
run("layout", ["--quit-after", "1200", "--script", "res://tests/ui_layout_test.gd"], "UI_LAYOUT_TEST_PASS")
run("parity", ["--quit-after", "1800", "--script", "res://tests/parity_test.gd", "--",
               "--contract-path=res://test-results/godot-contract.json"], "PARITY_TEST_PASS")
subprocess.run(["node", str(ROOT / "tools/check_parity.mjs"), str(output / "godot-contract.json")],
               cwd=ROOT, check=True)
