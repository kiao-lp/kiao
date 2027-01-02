"""Test the same MCP revision as the architecture inventory, without modifying a draft."""
from pathlib import Path
import sys

base = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(base / "bin/security"))
from kiao_security import package_files

target = Path(sys.argv[1])
pin, content = package_files(base, "mcp-kiao", "reference/kiao-mcp")
if pin != sys.argv[2]:
    raise RuntimeError("MCP sources changed during coverage")
for name, source in content.items():
    path = target / name
    if not path.resolve().is_relative_to(target):
        raise ValueError(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(source.read_bytes())
workspace = target.parents[1]
(workspace / "reference").mkdir()
(workspace / "reference/kiao-worker").symlink_to(base / "reference/kiao-worker", target_is_directory=True)

# Keep the shared fixture at the same path relative to the exported tests.
fixture = Path("testdata/hybridflow/calls.json")
destination = workspace / fixture
destination.parent.mkdir(parents=True, exist_ok=True)
destination.write_bytes((base / fixture).read_bytes())
