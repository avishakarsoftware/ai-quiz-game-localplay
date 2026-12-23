"""Stage a local-only web upgrade alongside earlier cached application chunks.

Requires a separately verified full prior inventory. The original index is
saved outside the serving directory. No network, in-place edits or deployment.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re


def inventory(root):
    if not root.is_dir() or root.is_symlink():
        raise ValueError("Expected a regular directory")
    result = {}
    for path in root.rglob("*"):
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise ValueError("Unexpected static entry")
        if path.is_file():
            result[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return result


def fingerprint(files):
    data = json.dumps(files, sort_keys=True, separators=(",", ":")) + "\n"
    return hashlib.sha256(data.encode()).hexdigest()


def stage(prior, fresh, output, expected):
    old, new = inventory(prior), inventory(fresh)
    if fingerprint(old) != expected:
        raise ValueError("Prior static inventory changed")
    for root in (prior, fresh):
        if root.resolve() in output.resolve().parents:
            raise ValueError("Output must be separate from input trees")
    for tree in (old, new):
        if not {"index.html", "config.json", "sw.js"} <= tree.keys():
            raise ValueError("Missing stable files")
    for name in new:
        if name == "index.html" or old.get(name) == new[name]:
            continue
        if name in old or not re.fullmatch(r"assets/[\w.-]+-[\w-]{8,}\.(js|css|woff2)", name):
            raise ValueError(f"Review changed or unversioned static file {name}")
    for tree, root in ((old, prior), (new, fresh)):
        refs = re.findall(r'(?:src|href)="/(assets/[^"]+)"', (root / "index.html").read_text())
        if not any(ref.endswith(".js") for ref in refs) or not set(refs) <= tree.keys():
            raise ValueError("Client entry does not resolve")
    output.mkdir(mode=0o700)
    static = output / "static"
    for name in old.keys() | new.keys():
        target = static / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(((fresh if name in new else prior) / name).read_bytes())
    previous = output / "prior-index.html"
    previous.write_bytes((prior / "index.html").read_bytes())
    staged = inventory(static)
    if staged != old | new or hashlib.sha256(previous.read_bytes()).hexdigest() != old["index.html"]:
        raise ValueError("Static inventory changed during staging")
    receipt = {"prior": expected, "staged": fingerprint(staged), "files": staged}
    (output / "manifest.json").write_text(json.dumps(receipt, sort_keys=True, indent=2) + "\n")
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prior", type=Path)
    parser.add_argument("fresh", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--prior-sha256", required=True)
    args = parser.parse_args()
    result = stage(args.prior, args.fresh, args.output, args.prior_sha256)
    print(len(result["files"]), "staged files", result["staged"])
