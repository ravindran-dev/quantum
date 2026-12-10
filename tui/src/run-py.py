"""Run a QuantumIDE snapshot with the identity of its workspace script."""
import importlib.machinery
import sys
from pathlib import Path
from types import ModuleType

filename, snapshot = sys.argv[1:3]
main = ModuleType("__main__")
main.__file__ = filename
main.__loader__ = importlib.machinery.SourceFileLoader("__main__", filename)
sys.modules["__main__"] = main
script_directory = str(Path(filename).parent)
if sys.path[:1] == [""]:
    sys.path[0] = script_directory
else:
    sys.path.insert(0, script_directory)
sys.argv[:] = [filename]
exec(compile(Path(snapshot).read_bytes(), filename, "exec"), vars(main))
