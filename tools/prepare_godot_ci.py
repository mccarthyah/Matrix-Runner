"""Remove missing local editor hooks from the disposable GitHub checkout."""
from pathlib import Path
import os

if os.environ.get("GITHUB_ACTIONS") != "true":
    raise SystemExit("Only run this in a GitHub Actions checkout")

root = Path(__file__).resolve().parents[1]
project = root / "project.godot"
toolkit = "addons/godot_mcp_toolkit"
if not (root / toolkit / "plugin.cfg").exists():
    text = project.read_text(encoding="utf-8")
    text = text.replace(f'MCPRuntimeServer="*res://{toolkit}/runtime/mcp_runtime_server.gd"', "")
    text = text.replace(f'"res://{toolkit}/plugin.cfg"', "")
    project.write_text(text, encoding="utf-8")
