#!/usr/bin/env python3
"""Build an offline qualification or gamma image; this command never deploys or publishes.

The pinned base contains the retained gamma assets, including the 17 files absent
from its older bare image. A production packet still needs current production
asset/recovery captures and an independently qualified promotion decision.
"""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

BASE = "sha256:35601e821eceb39473c6ef6a4cd76a94d4ecf097abc1a9a987af07c80c3b59e0"
CONFIG = "sha256:14eda50a585fa996379bb5af1c7a95c848cf10075c1e0bffd960f554a2e2557b"
STATIC = "f7ee2ce7442fafd21d4e277084e60a76d8564a7a2ce356261172ad97c3b06aa8"
ROOT = Path(__file__).resolve().parents[1]
PROJECTION = """import pathlib,hashlib,json
p=pathlib.Path('/app')
source={f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(p.glob('*.py'))}
assets={f.relative_to(p/'static').as_posix():hashlib.sha256(f.read_bytes()).hexdigest()
        for f in sorted((p/'static').rglob('*')) if f.is_file()}
print(json.dumps({'source':source,'static':assets},sort_keys=True))
"""


def run(args, **kwargs):
    return subprocess.run(args, check=True, capture_output=True, text=True, **kwargs).stdout.strip()


def inspect(image):
    return run(["docker", "image", "inspect", "--format", "{{.Id}}", image])


def projection(image):
    return json.loads(run([
        "docker", "run", "--rm", "--read-only", "--network", "none",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--pids-limit", "64", "--memory", "256m", "--cpus", "0.5",
        "--entrypoint", "python", image, "-c", PROJECTION,
    ], timeout=45))


def digest_map(mapping):
    return hashlib.sha256((json.dumps(mapping, sort_keys=True, separators=(",", ":")) + "\n").encode()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    purpose = parser.add_mutually_exclusive_group(required=True)
    purpose.add_argument("--qualification", action="store_true")
    purpose.add_argument("--gamma", action="store_true", help="Label for gamma only. Never publish or switch here.")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    label = "gamma-only" if args.gamma else "qualification-only"
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False, mode=0o700)
    revision = run(["git", "-C", str(ROOT), "rev-parse", "HEAD"])
    if run(["git", "-C", str(ROOT), "status", "--porcelain", "--untracked-files=normal"]):
        raise SystemExit("Refusing a dirty candidate source tree")
    if inspect(BASE) not in (BASE, CONFIG):
        raise SystemExit("Cached base identity differs")
    before = projection(BASE)
    if len(before["static"]) != 46 or digest_map(before["static"]) != STATIC:
        raise SystemExit("Cached base assets differ")
    tracked = run(["git", "-C", str(ROOT), "ls-files", "backend"]).splitlines()
    sources = sorted(p for p in tracked if Path(p).parent.as_posix() == "backend" and p.endswith(".py"))
    hashes = {Path(p).name: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in sources}
    if not sources or not {"main.py", "socket_manager.py", "db.py", "supabase_db.py"} <= hashes.keys():
        raise SystemExit("Missing runtime source")
    suffix = revision[:12] + "-" + output.name.lower()
    tag = ("localplay-gamma:" if args.gamma else "localplay-qualification:") + suffix
    base_tag = "localplay-qualification-base:" + suffix
    for name in (tag, base_tag):
        existing = subprocess.run(["docker", "image", "inspect", "--format", "{{.Id}}", name], capture_output=True)
        if existing.returncode == 0:
            raise SystemExit("Refusing to replace an existing image tag")
    run(["docker", "tag", BASE, base_tag])
    with tempfile.TemporaryDirectory(prefix="localplay-context-", dir=output) as temp:
        context = Path(temp)
        runtime = context / "runtime"
        runtime.mkdir()
        for name in sources:
            shutil.copyfile(ROOT / name, runtime / Path(name).name)
        recipe = (
            "FROM " + base_tag + "\nCOPY runtime/ /app/\n"
            'LABEL org.opencontainers.image.revision="' + revision + '"\n'
            'LABEL localplay.artifact.purpose="' + label + '"\n'
        )
        (context / "Dockerfile").write_text(recipe)
        (output / "Dockerfile.recorded").write_text(recipe)
        with (output / "build.log").open("w") as log:
            subprocess.run([
                "docker", "build", "--network=none", "--pull=false", "--platform", "linux/amd64",
                "--provenance=false", "-t", tag, str(context),
            ], check=True, stdout=log, stderr=subprocess.STDOUT)
    image_id = inspect(tag)
    after = projection(image_id)
    if after["source"] != hashes or after["static"] != before["static"]:
        raise SystemExit("Candidate source or preserved assets differ")
    result = {
        "recorded_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "purpose": label + "; production capture and promotion gates remain open",
        "source_commit": revision, "image_descriptor": image_id, "local_tag": tag,
        "base_descriptor": BASE, "base_config": CONFIG, "base_local_tag": base_tag,
        "runtime_source_sha256": hashes, "static_sha256": after["static"],
        "static_map_sha256": STATIC, "static_files_preserved": 46,
        "network_during_build": "none", "remote_publication_or_deployment": False,
    }
    (output / "manifest.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({k: result[k] for k in (
        "source_commit", "image_descriptor", "purpose", "static_map_sha256", "static_files_preserved",
    )}))


if __name__ == "__main__":
    main()
