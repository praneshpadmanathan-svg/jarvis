#!/usr/bin/env python3
"""Zip the skill into download/couch-money.skill. Stored without compression, so every machine makes the same file."""
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
skill = root / "skills/couch-money"
out = root / "download/couch-money.skill"
out.parent.mkdir(exist_ok=True)
files = [(f, f.relative_to(skill.parent)) for f in skill.rglob("*") if f.is_file() and "__pycache__" not in f.parts and f.name != ".DS_Store"]
files.append((root / "LICENSE", Path("couch-money/LICENSE")))
with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
    for f, name in sorted(files, key=lambda x: str(x[1])):
        info = zipfile.ZipInfo(name.as_posix(), (2026, 1, 1, 0, 0, 0))
        info.external_attr = 0o644 << 16
        z.writestr(info, f.read_bytes())
print(out.relative_to(root), f"{out.stat().st_size // 1024} KB")
