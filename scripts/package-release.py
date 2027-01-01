"""Create the desktop archive from a verified, unpersonalized public build."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import stat
import subprocess
import tempfile
import zipfile

PLUGIN = Path(__file__).resolve().parents[1]
DOCUMENTS = ("readme.txt", "LICENSE", "LICENSE-T3", "NOTICE")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load(file: Path) -> dict:
    return json.loads(file.read_text(encoding="utf-8"))


def validate(source: Path, receipt: dict) -> dict:
    if (receipt.get("publicBranding") is not True or receipt.get("privateBuild") is not False
            or receipt.get("managed") != 0 or receipt.get("dist") != "apps/web/dist"):
        raise ValueError("Use the public command without local groups.")
    if load(source / ".topic-sidebar-install.json").get("managed") != 0:
        raise ValueError("Local group references are not allowed.")
    web = source / "apps/web"
    groups = web / "src/components/topic-sidebar/managed-topics.ts"
    if groups.read_text(encoding="utf-8").strip() != "export const managedTopics = [] as const;":
        raise ValueError("Expected an empty managed-topic list.")
    tool = PLUGIN / "scripts/desktop-release.mjs"
    upstream = json.loads(subprocess.check_output(["node", str(tool), "check", str(source)]))
    verified = json.loads(subprocess.check_output(["node", str(tool), "verify", str(web / "dist")]))
    if not all(receipt.get(key) == value for key, value in verified.items()):
        raise ValueError("Frontend changed after the public build.")
    if upstream["version"] != verified["version"]:
        raise ValueError("The build and the reported source version differ.")
    subprocess.run(["node", "--input-type=module", "-e",
                    'import {checkPublicAssets} from "./scripts/public-frontend.mjs";checkPublicAssets(process.argv[1]);',
                    str(web / "dist")], cwd=PLUGIN, check=True)
    return {"plugin": "Topic Desk", "pluginVersion": load(PLUGIN / "package.json")["version"],
            "hostVersion": upstream["version"], "sourceCommit": upstream["upstream"],
            "unofficial": True, "personalGroups": 0, "dist": verified}


def write_file(archive: zipfile.ZipFile, name: str, data: bytes) -> None:
    record = zipfile.ZipInfo(name, date_time=(2027, 1, 1, 0, 0, 0))
    record.create_system = 3
    record.external_attr = (stat.S_IFREG | 0o644) << 16
    archive.writestr(record, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=7)


def package(source: Path, receipt: Path, output: Path) -> None:
    metadata = validate(source, load(receipt))
    dist = source / "apps/web/dist"
    name = "Topic-Desk-" + metadata["pluginVersion"]
    filename = name + "-for-" + metadata["hostVersion"] + ".zip"
    output.mkdir(parents=True, exist_ok=True)
    if any((output / key).exists() for key in (filename, "SHA256SUMS")):
        raise FileExistsError("Select a fresh release directory.")
    entries = sorted(file for file in dist.rglob("*") if file.is_file())
    if len(entries) != metadata["dist"]["fileCount"]:
        raise ValueError("Asset count changed during packaging.")
    with tempfile.TemporaryDirectory(dir=output) as temp:
        path = Path(temp) / filename
        with zipfile.ZipFile(path, "x") as bundle:
            for doc in DOCUMENTS:
                write_file(bundle, name + "/" + doc, (PLUGIN / doc).read_bytes())
            write_file(bundle, name + "/release.json", (json.dumps(metadata, indent=2) + "\n").encode())
            for file in entries:
                if file.is_symlink() or file.resolve() != file:
                    raise ValueError("Input contains a symbolic link.")
                relative = file.relative_to(dist).as_posix()
                write_file(bundle, name + "/dist/" + relative, file.read_bytes())
        with zipfile.ZipFile(path) as check:
            if check.testzip() or len(set(check.namelist())) != len(entries) + len(DOCUMENTS) + 1:
                raise ValueError("Archive verification failed.")
            for file in entries:
                inside = name + "/dist/" + file.relative_to(dist).as_posix()
                if check.read(inside) != file.read_bytes():
                    raise ValueError("Archive differs from " + inside)
        digest = sha256(path.read_bytes())
        path.rename(output / filename)
        with (output / "SHA256SUMS").open("x", encoding="utf-8") as receipt_out:
            receipt_out.write(digest + "  " + filename + "\n")
    print(json.dumps({"file": filename, "bytes": (output / filename).stat().st_size,
                      "sha256": digest, "distFiles": len(entries)}))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("receipt", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    package(args.source.resolve(), args.receipt.resolve(), args.output.resolve())
