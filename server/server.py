#!/usr/bin/env python3
"""Birthday tracker — laptop sync server.

Stdlib only. Serves the web UI + REST API on the LAN and keeps the source of
truth in data/birthdays.db (seeded once from data/seed.json).

Run:  python3 server/server.py [--port 8787] [--host 0.0.0.0]
"""

import argparse
import json
import mimetypes
import os
import re
import sqlite3
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
DB_PATH = os.path.join(DATA_DIR, "birthdays.db")
SEED_PATH = os.path.join(DATA_DIR, "seed.json")
WEB_DIR = os.path.join(ROOT, "web")

DATE_RE = re.compile(r"^\d{2}-\d{2}$")
KINDS = {"birthday", "anniversary", "memorial", "pet", "other"}
LOCK = threading.Lock()


def now_ms():
    return int(time.time() * 1000)


def db():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db():
    os.makedirs(DATA_DIR, exist_ok=True)
    with db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS birthdays (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                date TEXT NOT NULL,
                ordinal INTEGER,
                year INTEGER,
                groups TEXT NOT NULL DEFAULT '[]',
                kind TEXT NOT NULL DEFAULT 'birthday',
                notes TEXT NOT NULL DEFAULT '',
                raw TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0,
                rev INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
            """
        )
        row = conn.execute("SELECT COUNT(*) AS n FROM birthdays").fetchone()
        if row["n"] == 0:
            seed = json.load(open(SEED_PATH, encoding="utf-8"))
            base = now_ms() - len(seed["birthdays"]) * 1000
            rev = 0
            for i, b in enumerate(seed["birthdays"]):
                rev += 1
                conn.execute(
                    "INSERT INTO birthdays (id, name, date, ordinal, year, groups, kind,"
                    " notes, raw, source, updated_at, deleted, rev)"
                    " VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?)",
                    (
                        b["id"], b["name"], b["date"], b.get("ordinal"), b.get("year"),
                        json.dumps(b.get("groups", [])), b.get("kind", "birthday"),
                        b.get("notes", ""), b.get("raw", ""), b.get("source", ""),
                        base + i * 1000, rev,
                    ),
                )
            conn.execute(
                "INSERT OR REPLACE INTO meta (key, value) VALUES ('rev', ?)", (str(rev),)
            )
            print(f"seeded {len(seed['birthdays'])} birthdays from seed.json", flush=True)
        else:
            conn.execute("INSERT OR IGNORE INTO meta (key, value) VALUES ('rev', '0')")


def get_rev(conn):
    row = conn.execute("SELECT value FROM meta WHERE key='rev'").fetchone()
    return int(row["value"]) if row else 0


def bump_rev(conn):
    rev = get_rev(conn) + 1
    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('rev', ?)", (str(rev),))
    return rev


def row_to_dict(r):
    return {
        "id": r["id"],
        "name": r["name"],
        "date": r["date"],
        "ordinal": r["ordinal"],
        "year": r["year"],
        "groups": json.loads(r["groups"]),
        "kind": r["kind"],
        "notes": r["notes"],
        "raw": r["raw"],
        "source": r["source"],
        "updatedAt": r["updated_at"],
        "deleted": bool(r["deleted"]),
        "rev": r["rev"],
    }


def validate(rec, partial=False):
    if not partial or "name" in rec:
        if not isinstance(rec.get("name"), str) or not rec["name"].strip():
            raise ValueError("name is required")
    if not partial or "date" in rec:
        if not isinstance(rec.get("date"), str) or not DATE_RE.match(rec["date"]):
            raise ValueError("date must be MM-DD")
        m, d = map(int, rec["date"].split("-"))
        if not (1 <= m <= 12 and 1 <= d <= 31):
            raise ValueError("date out of range")
    for k in ("ordinal", "year"):
        if k in rec and rec[k] is not None and not isinstance(rec[k], int):
            raise ValueError(f"{k} must be int or null")
    if "kind" in rec and rec["kind"] not in KINDS:
        raise ValueError(f"kind must be one of {sorted(KINDS)}")
    if "groups" in rec and not isinstance(rec["groups"], list):
        raise ValueError("groups must be a list")


def apply_change(conn, rec, default_updated=None):
    """Idempotent LWW upsert. Returns 'inserted' | 'updated' | 'stale'."""
    validate(rec)
    existing = conn.execute(
        "SELECT * FROM birthdays WHERE id=?", (rec["id"],)
    ).fetchone()
    incoming_ts = int(rec.get("updatedAt") or default_updated or now_ms())
    if existing and incoming_ts < existing["updated_at"]:
        return "stale"
    rev = bump_rev(conn)
    name = rec.get("name", existing["name"] if existing else "").strip()
    conn.execute(
        """
        INSERT INTO birthdays (id, name, date, ordinal, year, groups, kind, notes,
                               raw, source, updated_at, deleted, rev)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET
            name=excluded.name, date=excluded.date, ordinal=excluded.ordinal,
            year=excluded.year, groups=excluded.groups, kind=excluded.kind,
            notes=excluded.notes, raw=excluded.raw, source=excluded.source,
            updated_at=excluded.updated_at, deleted=excluded.deleted, rev=excluded.rev
        """,
        (
            rec["id"],
            name,
            rec.get("date", existing["date"] if existing else "01-01"),
            rec.get("ordinal", existing["ordinal"] if existing else None),
            rec.get("year", existing["year"] if existing else None),
            json.dumps(rec.get("groups", json.loads(existing["groups"]) if existing else [])),
            rec.get("kind", existing["kind"] if existing else "birthday"),
            rec.get("notes", existing["notes"] if existing else ""),
            rec.get("raw", existing["raw"] if existing else ""),
            rec.get("source", existing["source"] if existing else ""),
            incoming_ts,
            1 if rec.get("deleted") else 0,
            rev,
        ),
    )
    return "updated" if existing else "inserted"


def apply_delete(conn, rec_id, ts=None):
    existing = conn.execute(
        "SELECT * FROM birthdays WHERE id=?", (rec_id,)
    ).fetchone()
    if not existing:
        return "missing"
    if existing["deleted"]:
        return "already"
    incoming_ts = int(ts or now_ms())
    if incoming_ts < existing["updated_at"]:
        return "stale"
    rev = bump_rev(conn)
    conn.execute(
        "UPDATE birthdays SET deleted=1, updated_at=?, rev=? WHERE id=?",
        (incoming_ts, rev, rec_id),
    )
    return "deleted"


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "BirthdaySync/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    # ---- plumbing -----------------------------------------------------
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")

    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        data = body if isinstance(body, bytes) else body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False))

    def _read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n == 0:
            return {}
        raw = self.rfile.read(n)
        try:
            return json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ValueError("invalid JSON body")

    # ---- routing ------------------------------------------------------
    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        url = urlparse(self.path)
        path = url.path
        try:
            if path == "/api/health":
                with db() as conn:
                    n = conn.execute(
                        "SELECT COUNT(*) AS n FROM birthdays WHERE deleted=0"
                    ).fetchone()["n"]
                    self._json(200, {"ok": True, "rev": get_rev(conn), "count": n,
                                     "serverTime": now_ms()})
            elif path == "/api/state":
                with db() as conn:
                    rows = conn.execute(
                        "SELECT * FROM birthdays WHERE deleted=0 ORDER BY date, name"
                    ).fetchall()
                    self._json(200, {
                        "rev": get_rev(conn),
                        "serverTime": now_ms(),
                        "birthdays": [row_to_dict(r) for r in rows],
                    })
            elif path == "/api/sync":
                since = int(parse_qs(url.query).get("since", ["0"])[0] or 0)
                with db() as conn:
                    rows = conn.execute(
                        "SELECT * FROM birthdays WHERE rev > ?", (since,)
                    ).fetchall()
                    upserts, deletes = [], []
                    for r in rows:
                        d = row_to_dict(r)
                        (deletes if d["deleted"] else upserts).append(d)
                    self._json(200, {
                        "rev": get_rev(conn),
                        "serverTime": now_ms(),
                        "upserts": upserts,
                        "deletes": deletes,
                    })
            elif path.startswith("/api/birthdays/"):
                rec_id = path.rsplit("/", 1)[1]
                with db() as conn:
                    r = conn.execute(
                        "SELECT * FROM birthdays WHERE id=? AND deleted=0", (rec_id,)
                    ).fetchone()
                    if not r:
                        self._json(404, {"error": "not found"})
                    else:
                        self._json(200, row_to_dict(r))
            else:
                self._serve_static(path)
        except Exception as e:  # noqa: BLE001 — surface as JSON error
            self._json(500, {"error": str(e)})

    def do_POST(self):
        url = urlparse(self.path)
        try:
            body = self._read_json()
        except ValueError as e:
            self._json(400, {"error": str(e)})
            return
        try:
            if url.path == "/api/sync":
                changes = body.get("changes") or []
                deletes = body.get("deletes") or []
                applied = {"inserted": 0, "updated": 0, "stale": 0,
                           "deleted": 0, "missing": 0, "already": 0}
                with db() as conn:
                    for rec in changes:
                        if not isinstance(rec, dict) or "id" not in rec:
                            continue
                        applied[apply_change(conn, rec)] += 1
                    for rec_id in deletes:
                        applied[apply_delete(conn, str(rec_id), body.get("clientTime"))] += 1
                    rows = conn.execute(
                        "SELECT * FROM birthdays WHERE deleted=0 ORDER BY date, name"
                    ).fetchall()
                    payload = {
                        "rev": get_rev(conn),
                        "serverTime": now_ms(),
                        "birthdays": [row_to_dict(r) for r in rows],
                        "applied": applied,
                    }
                self._json(200, payload)  # after `with` → committed before responding
            elif url.path == "/api/birthdays":
                if "id" not in body:
                    body["id"] = "u" + uuid.uuid4().hex[:12]
                body.setdefault("updatedAt", now_ms())
                with db() as conn:
                    res = apply_change(conn, body)
                    code = 201 if res == "inserted" else 200
                    payload = {"result": res, "rev": get_rev(conn)}
                self._json(code, payload)
            else:
                self._json(404, {"error": "not found"})
        except ValueError as e:
            self._json(400, {"error": str(e)})
        except Exception as e:  # noqa: BLE001
            self._json(500, {"error": str(e)})

    def do_PUT(self):
        url = urlparse(self.path)
        if not url.path.startswith("/api/birthdays/"):
            self._json(404, {"error": "not found"})
            return
        rec_id = url.path.rsplit("/", 1)[1]
        try:
            body = self._read_json()
            body["id"] = rec_id
            body.setdefault("updatedAt", now_ms())
            with db() as conn:
                res = apply_change(conn, body)
                payload = {"result": res, "rev": get_rev(conn)}
            self._json(200, payload)
        except ValueError as e:
            self._json(400, {"error": str(e)})
        except Exception as e:  # noqa: BLE001
            self._json(500, {"error": str(e)})

    def do_DELETE(self):
        url = urlparse(self.path)
        if not url.path.startswith("/api/birthdays/"):
            self._json(404, {"error": "not found"})
            return
        rec_id = url.path.rsplit("/", 1)[1]
        try:
            with db() as conn:
                res = apply_delete(conn, rec_id)
                payload = {"result": res, "rev": get_rev(conn)}
            self._json(200, payload)
        except Exception as e:  # noqa: BLE001
            self._json(500, {"error": str(e)})

    # ---- static -------------------------------------------------------
    def _serve_static(self, path):
        if path == "/":
            path = "/index.html"
        rel = os.path.normpath(path.lstrip("/"))
        full = os.path.join(WEB_DIR, rel)
        if not (os.path.abspath(full) + os.sep).startswith(os.path.abspath(WEB_DIR) + os.sep):
            self._json(403, {"error": "forbidden"})
            return
        if not os.path.isfile(full):
            self._json(404, {"error": "not found"})
            return
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as f:
            self._send(200, f.read(), ctype)


def lan_ips():
    import socket
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips and not ip.startswith("127."):
                ips.append(ip)
    except OSError:
        pass
    return ips


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8787)
    args = ap.parse_args()

    init_db()
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    ips = lan_ips()
    print(f"birthday server on http://{args.host}:{args.port}", flush=True)
    for ip in ips:
        print(f"  LAN URL: http://{ip}:{args.port}", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    with LOCK:
        main()
