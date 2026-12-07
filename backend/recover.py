"""Restore lost audio by replaying the URLs recorded in library/sources.tsv."""
import argparse
from pathlib import Path

import db
import library


def recover(manifest: Path | None = None, force: bool = False) -> dict:
    path = Path(manifest) if manifest else db.DB_PATH.parent / "sources.tsv"
    if not path.is_file():
        raise FileNotFoundError(path)

    restored, skipped, failed = [], [], []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        parts = [p.strip() for p in line.split("\t")]
        if len(parts) < 3:
            continue
        track_id, title, url = parts[0], parts[1], parts[2]
        if not url:
            skipped.append({"id": track_id, "title": title, "reason": "no source URL"})
            continue
        if not force:
            try:
                library.track_path(track_id)
                skipped.append({"id": track_id, "title": title, "reason": "audio present"})
                continue
            except library.DownloadError:
                pass
        try:
            track = library.download(url, track_id=track_id)
            library.save_meta(track)
            library.track_path(track_id)
            restored.append(track_id)
        except Exception as e:
            failed.append({"id": track_id, "title": title, "reason": str(e)})

    return {"restored": restored, "skipped": skipped, "failed": failed}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, help="source TSV (default: library/sources.tsv)")
    parser.add_argument("--force", action="store_true", help="re-download even if audio exists")
    args = parser.parse_args()

    result = recover(args.manifest, args.force)
    print(f"Restored: {len(result['restored'])}")
    print(f"Skipped:  {len(result['skipped'])}")
    for item in result["skipped"]:
        print(f"  {item['id']} ({item['reason']})")
    print(f"Failed:   {len(result['failed'])}")
    for item in result["failed"]:
        print(f"  {item['id']}: {item['reason']}")


if __name__ == "__main__":
    main()
