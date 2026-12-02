"""Keep resumable, per-scene visual review history outside the deployed site."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def fingerprints(root):
    files = {}
    for directory, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d not in {"node_modules", "__pycache__"}]
        for name in names:
            path = Path(directory, name)
            if not name.startswith(".") and not path.is_symlink() and path.is_file():
                files[path.relative_to(root).as_posix()] = digest(path)
    return files


def delta(before, after):
    return {
        "added": sorted(after.keys() - before.keys()),
        "modified": sorted(k for k in before.keys() & after.keys() if before[k] != after[k]),
        "removed": sorted(before.keys() - after.keys()),
    }


def scene_evidence(scene):
    world = json.loads((scene / "world.json").read_text(encoding="utf-8"))
    sources = json.loads((scene / "sources.json").read_text(encoding="utf-8"))
    resources = ["index.html", *world.get("facadeAtlases", [])]
    resources.extend(m["file"] for m in world.get("landmarks", []))
    for resource in [world.get("titlePhoto"), world.get("overhead", {}).get("image"),
                     *(world.get("paving", {}).get(k) for k in ("color", "normal"))]:
        if resource:
            resources.append(resource)
    return {
        "title": world["title"], "terrain": sources.get("terrain", {}).get("mode"),
        "buildingCoverage": sources.get("buildingCoverage"),
        "groundCloseup": bool(world.get("paving")),
        "streetSources": sources.get("streetViews", {}).get("sources", []),
        "missingSceneFiles": [f for f in resources if not (scene / f).is_file()],
    }


def work_items(db, number):
    groups = {"userRequests": [], "agentPlan": []}
    for item_id, origin, text, state, note in db.execute(
        "SELECT id, origin, text, state, note FROM item WHERE pass_id=? ORDER BY id", (number,)
    ):
        groups[origin].append({"id": item_id, "text": text, "state": state, "note": note})
    return groups


def snapshot(scene, viewer):
    current = fingerprints(scene)
    if viewer:
        viewer = Path(viewer)
        if not (viewer / "viewer.js").is_file():
            raise ValueError("--viewer must point to the shared viewer directory.")
        current.update({"shared-viewer/" + k: v for k, v in fingerprints(viewer).items()})
    return current


def run(args):
    scene = args.scene.resolve()
    history = (args.history or scene.with_name("." + scene.name + ".maploom3d")).resolve()
    if history == scene or scene in history.parents:
        raise ValueError("Keep review history outside the served scene.")
    evidence = scene_evidence(scene)
    database = history / "passes.sqlite"
    if args.action == "status" and not database.exists():
        return {"lastPass": None, "openPass": None, "evidence": evidence}
    history.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(database) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS pass (id INTEGER PRIMARY KEY, focus TEXT, baseline TEXT, outcome TEXT, final TEXT, viewer TEXT)")
        if "viewer" not in {col[1] for col in db.execute("PRAGMA table_info(pass)")}:
            db.execute("ALTER TABLE pass ADD COLUMN viewer TEXT")
        db.execute("""CREATE TABLE IF NOT EXISTS item (
            id INTEGER PRIMARY KEY, pass_id INTEGER NOT NULL, origin TEXT NOT NULL, text TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'open', note TEXT NOT NULL DEFAULT '',
            UNIQUE(pass_id, origin, text))""")
        active = db.execute("SELECT id, focus, baseline, viewer FROM pass WHERE outcome IS NULL ORDER BY id DESC LIMIT 1").fetchone()
        last = db.execute("SELECT id, outcome, final, viewer FROM pass WHERE outcome IS NOT NULL ORDER BY id DESC LIMIT 1").fetchone()
        viewer = str(args.viewer.resolve()) if args.viewer else None
        previous = {"number": last[0], **json.loads(last[1]), **work_items(db, last[0])} if last else None
        if args.action == "status":
            return {"lastPass": previous, "openPass": active[0] if active else None,
                    "openWork": work_items(db, active[0]) if active else None,
                    "changesSinceLastPass": delta(json.loads(last[2]), snapshot(scene, last[3] or viewer)) if last else None,
                    "evidence": evidence}
        if args.action == "begin":
            if not active:
                viewer = viewer or (last[3] if last else None)
                number = db.execute("INSERT INTO pass(focus,baseline,viewer) VALUES(?,?,?)",
                                    (args.focus, json.dumps(snapshot(scene, viewer)), viewer)).lastrowid
                if last:
                    db.execute("""INSERT INTO item(pass_id,origin,text,note)
                        SELECT ?,origin,text,note FROM item
                        WHERE pass_id=? AND state IN ('open','deferred') ORDER BY id""", (number, last[0]))
                active = (number, args.focus, None)
            for origin, entries in (("userRequests", args.request), ("agentPlan", args.planned)):
                for entry in entries:
                    if not entry.strip():
                        raise ValueError("Describe the requested change or planned repair.")
                    db.execute("INSERT OR IGNORE INTO item(pass_id,origin,text) VALUES(?,?,?)",
                               (active[0], origin, entry.strip()))
            directory = history / f"pass-{active[0]:03d}"
            directory.mkdir(exist_ok=True)
            return {"number": active[0], "focus": active[1], "capturesDirectory": str(directory),
                    **work_items(db, active[0]), "previous": previous, "evidence": evidence}
        if not active:
            raise ValueError("Begin a pass on this scene before recording the result.")
        if args.action == "item":
            if not args.note.strip():
                raise ValueError("Record the verification evidence or reason for deferral.")
            updated = db.execute("UPDATE item SET state=?, note=? WHERE id=? AND pass_id=?",
                                 (args.state, args.note, args.id, active[0]))
            if not updated.rowcount:
                raise ValueError("That item does not belong to the open pass.")
            return {"number": active[0], **work_items(db, active[0])}
        before = json.loads(active[2])
        included_viewer = any(k.startswith("shared-viewer/") for k in before)
        if included_viewer and not (active[3] or viewer):
            raise ValueError("Supply the --viewer path from this older pass to compare its shared files.")
        current = snapshot(scene, (active[3] or viewer) if included_viewer else None)
        changes = delta(before, current)
        if args.result == "improved" and not any(changes.values()):
            raise ValueError("The inspected files are identical. Record an unchanged pass or verify the files being edited.")
        report = {"focus": active[1], "result": args.result, "summary": args.summary,
                  "checks": args.check, "remaining": args.remaining, "changes": changes}
        db.execute("UPDATE pass SET outcome=?, final=? WHERE id=?", (json.dumps(report), json.dumps(current), active[0]))
        return {"number": active[0], **report, **work_items(db, active[0])}


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    actions = p.add_subparsers(dest="action", required=True)
    for name in ("status", "begin", "item", "finish"):
        cmd = actions.add_parser(name)
        cmd.add_argument("scene", type=Path)
        cmd.add_argument("--history", type=Path, help="Optional persistent review directory outside the site")
        cmd.add_argument("--viewer", type=Path, help="Include a viewer shared outside the scene directory")
        if name == "begin":
            cmd.add_argument("--focus", default="Improve the most visible evidenced defect on the walking route")
            cmd.add_argument("--request", action="append", default=[], help="User's requested refinement, repeatable")
            cmd.add_argument("--planned", action="append", default=[], help="Agent's independently selected repair, repeatable")
        if name == "item":
            cmd.add_argument("--id", type=int, required=True)
            cmd.add_argument("--state", choices=["verified", "deferred", "unchanged", "withdrawn"], required=True)
            cmd.add_argument("--note", required=True, help="What verified the repair, why it is deferred, or why it was closed")
        if name == "finish":
            cmd.add_argument("--result", choices=["improved", "partial", "unchanged"], required=True)
            cmd.add_argument("--summary", required=True)
            cmd.add_argument("--check", action="append", required=True)
            cmd.add_argument("--remaining", action="append", default=[])
    return p


if __name__ == "__main__":
    try:
        print(json.dumps(run(parser().parse_args()), ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError, sqlite3.Error) as exc:
        sys.exit(f"Maploom3D review: {exc}")
