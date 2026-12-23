"""Cached web generations must remain independently recoverable."""
from pathlib import Path
import runpy

import pytest

upgrade = runpy.run_path(str(Path(__file__).resolve().parents[2] / "scripts/stage-client-upgrade.py"))


def test_preserve_assets_and_refuse_unreviewed_changes(tmp_path):
    old, new, out = (tmp_path / name for name in ("old", "new", "out"))
    for root, suffix in ((old, "aaaaaaaa"), (new, "bbbbbbbb")):
        (root / "assets").mkdir(parents=True)
        name = f"assets/index-{suffix}.js"
        (root / name).write_text(suffix)
        (root / "index.html").write_text(f'<script src="/{name}"></script>')
        (root / "config.json").write_text("{}")
        (root / "sw.js").write_text("same")
    pin = upgrade["fingerprint"](upgrade["inventory"](old))
    stage = upgrade["stage"]
    result = stage(old, new, out, pin)
    assert len(result["files"]) == 5
    assert (out / "prior-index.html").read_bytes() == (old / "index.html").read_bytes()
    assert (out / "static/index.html").read_bytes() == (new / "index.html").read_bytes()
    assert (out / "static/assets/index-aaaaaaaa.js").read_text() == "aaaaaaaa"
    with pytest.raises(FileExistsError):
        stage(old, new, out, pin)
    with pytest.raises(ValueError, match="inventory changed"):
        stage(old, new, tmp_path / "stale", "0" * 64)
    for name in ("sw.js", "config.json", "assets/index-aaaaaaaa.js", "unreviewed.txt"):
        path = new / name
        path.write_text("unreviewed")
        with pytest.raises(ValueError, match="unversioned"):
            stage(old, new, tmp_path / "collision", pin)
        if name in ("sw.js", "config.json"):
            path.write_bytes((old / name).read_bytes())
        else:
            path.unlink()
    (new / "alias").symlink_to(old / "index.html")
    with pytest.raises(ValueError, match="Unexpected"):
        stage(old, new, tmp_path / "alias-out", pin)
