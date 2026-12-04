#!/usr/bin/env python3
# Its dependencies, for `uv run` (and `freehand`), which installs them on first use. The same as
# its requirements file, for pip.
# /// script
# requires-python = ">=3.10"
# dependencies = ["google-api-python-client>=2.150", "google-auth>=2.35"]
# ///
"""Download the notebooks that changed in Google Drive since the last time, ready for read-pages.py.

    python3 skills/read/fetch-notebooks.py --folder <Drive folder id> --state <dir> --out <dir> [--all] [--exclude a.note,b.note]

Lists the `.note` files in the notebooks folder (for a Supernote, `Supernote/Note`), compares each
one's Drive modified time with the one recorded in `<state>/_drive.json`, and downloads only the
ones that changed into `--out`. It prints each downloaded path, one per line, records the new
times, and, in GitHub Actions, writes `changed=true` or `changed=false` to the step's output so later
steps can be skipped. `--all` downloads every notebook again. Conflict copies the e-ink device makes
(`_CONFLICT_` in the name) are skipped.

Credentials, read-only: a Google service account that the notebooks folder is shared with (as a
Viewer). In GitHub Actions, sign it in without a key through Workload Identity Federation
(google-github-actions/auth), or put a key's JSON in GOOGLE_SERVICE_ACCOUNT_JSON. Locally,
`gcloud auth application-default login` works too.

Needs: pip install -r skills/read/requirements.txt -r skills/read/requirements-fetch.txt
"""
import argparse
import io
import json
import os
import sys
from pathlib import Path

SCOPES = ["https://www.googleapis.com/auth/drive.readonly"]


def drive_service():
    import google.auth
    from google.oauth2 import service_account
    from googleapiclient.discovery import build

    raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON")
    if raw:
        creds = service_account.Credentials.from_service_account_info(json.loads(raw), scopes=SCOPES)
    else:
        creds, _ = google.auth.default(scopes=SCOPES)  # keyless in Actions, or gcloud's login locally
    return build("drive", "v3", credentials=creds, cache_discovery=False)


def list_folder(svc, folder_id):
    files, token = [], None
    while True:
        resp = svc.files().list(
            q=f"'{folder_id}' in parents and trashed = false",
            fields="nextPageToken, files(id, name, modifiedTime, size)",
            pageSize=200, pageToken=token, supportsAllDrives=True, includeItemsFromAllDrives=True,
        ).execute()
        files += resp.get("files", [])
        token = resp.get("nextPageToken")
        if not token:
            return files


def download(svc, f, folder):
    from googleapiclient.http import MediaIoBaseDownload

    path = Path(folder) / f["name"]
    with io.FileIO(path, "wb") as fh:
        dl = MediaIoBaseDownload(fh, svc.files().get_media(fileId=f["id"]), chunksize=32 * 1024 * 1024)
        done = False
        while not done:
            _, done = dl.next_chunk()
    return path


def set_output(changed):
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a") as f:
            f.write(f"changed={'true' if changed else 'false'}\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--folder", required=True, help="the notebooks folder's Drive id")
    ap.add_argument("--state", required=True, help="the read-pages.py state folder")
    ap.add_argument("--out", required=True, help="where to download changed notebooks")
    ap.add_argument("--all", action="store_true", help="download every notebook again")
    ap.add_argument("--exclude", default="", help="comma-separated notebook names never to read")
    a = ap.parse_args()

    excluded = {e.strip().lower() for e in a.exclude.split(",") if e.strip()}
    record = Path(a.state) / "_drive.json"
    known = json.loads(record.read_text()) if record.exists() else {}
    svc = drive_service()

    todo = [f for f in list_folder(svc, a.folder)
            if f["name"].endswith(".note") and "_CONFLICT_" not in f["name"] and f["name"].lower() not in excluded
            and (a.all or known.get(f["id"], {}).get("modifiedTime") != f["modifiedTime"])]
    if not todo:
        print("nothing changed in Drive", file=sys.stderr)
        set_output(False)
        return
    set_output(True)
    Path(a.out).mkdir(parents=True, exist_ok=True)
    for f in todo:
        print(f"downloading {f['name']} ({int(f.get('size', 0)) / 1e6:.1f} MB)", file=sys.stderr)
        print(download(svc, f, a.out))
        known[f["id"]] = {"name": f["name"], "modifiedTime": f["modifiedTime"]}
    record.parent.mkdir(parents=True, exist_ok=True)
    record.write_text(json.dumps(known, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
