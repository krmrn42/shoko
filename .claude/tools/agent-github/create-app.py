#!/usr/bin/env python3
"""Create an agent's GitHub App from a manifest. Run by the owner, once per role. See README.md.

Usage: python3 -I .claude/tools/agent-github/create-app.py {lead|marketer|reviewer} [--name NAME]

GitHub's manifest flow: this script serves a page on 127.0.0.1 that posts the manifest to
github.com/settings/apps/new; the owner confirms the name and clicks "Create GitHub App";
GitHub redirects back here with a one-time code, which this script exchanges
(POST /app-manifests/{code}/conversions) for the app's id and private key.

Stores in ~/.config/shoko-agents/<role>/ (dir 700): app.pem (600) and app.json (no secrets).
The client secret and webhook secret the conversion also returns are discarded: nothing uses them.
Never prints a secret. Refuses to overwrite an existing app for the role.
"""
import argparse
import html
import http.server
import json
import os
import secrets
import sys
import time
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timezone

API = "https://api.github.com"
REPO = "krmrn42/shoko"

COMMON = {
    "metadata": "read",
    "contents": "write",
    "pull_requests": "write",
    "issues": "write",
    "checks": "read",
    "statuses": "read",
}
ROLES = {
    # Decided with the owner 2026-11-27 (issue #150, kb/decisions.md D27).
    "lead": {
        "name": "shoko-team-lead",
        "description": "The Shoko team lead agent and the agents it runs: branches, pull requests, issues, CI, merges.",
        "permissions": {**COMMON, "actions": "write", "workflows": "write"},
    },
    "marketer": {
        "name": "shoko-marketer",
        "description": "The Shoko marketer agent: its own branches and pull requests in kb/marketing and kb/launch, issues.",
        "permissions": {**COMMON, "actions": "read"},
    },
    # Decided with the owner 2026-11-27 (issue #212, kb/decisions.md D28). Approves or requests
    # changes, and nothing else: it cannot push, so the identity that approves never wrote the code.
    "reviewer": {
        "name": "shoko-reviewer",
        "description": "The Shoko merge-gate: its definition-of-done review of a pull request, as a GitHub review.",
        "permissions": {
            "metadata": "read",
            # GitHub counts an approval toward the ruleset only from someone who can push, so the
            # app has Contents write (#220: approved with read-only access, did not count). No
            # token ever carries it: token.sh and the Approvals workflow mint pull requests write
            # and contents read only.
            "contents": "write",
            "pull_requests": "write",
            "issues": "read",
            "checks": "read",
            "statuses": "read",
            "actions": "read",
        },
    },
}


def die(msg):
    print(f"create-app: error: {msg}", file=sys.stderr)
    sys.exit(1)


def api(method, path, body=None):
    req = urllib.request.Request(
        API + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "shoko-agent-github",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("role", choices=sorted(ROLES))
    ap.add_argument("--name", help="app name on GitHub (must be unique on GitHub)")
    args = ap.parse_args()
    role = ROLES[args.role]

    conf_root = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "shoko-agents")
    conf = os.path.join(conf_root, args.role)
    if os.path.exists(os.path.join(conf, "app.json")) or os.path.exists(os.path.join(conf, "app.pem")):
        die(f"{conf} already holds an app; move it away first if you mean to replace it")

    state = secrets.token_urlsafe(24)
    result = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):  # keep the one-time code out of the terminal
            pass

        def send(self, code, body):
            data = body.encode()
            self.send_response(code)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            url = urllib.parse.urlsplit(self.path)
            if url.path == "/":
                manifest = {
                    "name": args.name or role["name"],
                    "url": "https://stillshoko.com",
                    "description": role["description"],
                    "redirect_url": f"http://127.0.0.1:{port}/callback",
                    "hook_attributes": {"url": "https://stillshoko.com", "active": False},
                    "public": False,
                    "default_permissions": role["permissions"],
                    "default_events": [],
                }
                target = "https://github.com/settings/apps/new?state=" + urllib.parse.quote(state)
                self.send(200, f"""<!doctype html><meta charset="utf-8"><title>Create {html.escape(manifest['name'])}</title>
<body style="font-family:sans-serif;max-width:40em;margin:3em auto">
<h1>Create the {html.escape(args.role)} agent's GitHub App</h1>
<p>Permissions: {html.escape(', '.join(f'{k} {v}' for k, v in role['permissions'].items()))}. Private, no webhook.</p>
<form method="post" action="{html.escape(target)}">
<input type="hidden" name="manifest" value="{html.escape(json.dumps(manifest))}">
<button type="submit">Continue to GitHub</button></form></body>""")
            elif url.path == "/callback":
                q = urllib.parse.parse_qs(url.query)
                if q.get("state", [""])[0] != state or "code" not in q:
                    self.send(400, "<p>Wrong or missing state. Start again from the terminal.</p>")
                    return
                result["code"] = q["code"][0]
                self.send(200, "<p>Received. Return to the terminal.</p>")
            else:
                self.send(404, "<p>Not found</p>")

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    server.timeout = 30
    start = f"http://127.0.0.1:{port}/"
    print(f"Open {start} (opening it now). On GitHub, keep the permissions, then Create GitHub App.", file=sys.stderr)
    webbrowser.open(start)
    deadline = time.monotonic() + 900  # the manifest code itself is valid for one hour
    while "code" not in result and time.monotonic() < deadline:
        server.handle_request()
    server.server_close()
    if "code" not in result:
        die("no answer from GitHub within 15 minutes; nothing was stored. Run again.")

    app = api("POST", f"/app-manifests/{urllib.parse.quote(result['code'])}/conversions")
    slug = app["slug"]
    bot_login = f"{slug}[bot]"

    # The key exists only in this response: store it before any other call can fail (review L1).
    old = os.umask(0o077)
    try:
        os.makedirs(conf_root, mode=0o700, exist_ok=True)
        os.makedirs(conf, mode=0o700, exist_ok=True)
        os.chmod(conf, 0o700)
        fd = os.open(os.path.join(conf, "app.pem"), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(app["pem"])
    finally:
        os.umask(old)
    print(f"Key stored in {conf}/app.pem", file=sys.stderr)

    bot = None
    for attempt in range(6):  # the bot user can lag a few seconds behind the app
        try:
            bot = api("GET", "/users/" + urllib.parse.quote(bot_login))
            break
        except Exception as e:  # noqa: BLE001 - reported below
            last = e
            time.sleep(5)
    if bot is None:
        die(f"app {app['html_url']} was created and its key stored, but {bot_login} could not be looked up ({last}). "
            f"Write {conf}/app.json by hand from the README, or delete the app and {conf} and run again.")

    old = os.umask(0o077)
    try:
        meta = {
            "role": args.role,
            "app_id": app["id"],
            "slug": slug,
            "client_id": app["client_id"],
            "owner": app["owner"]["login"],
            "html_url": app["html_url"],
            "bot_login": bot_login,
            "bot_id": bot["id"],
            "bot_email": f"{bot['id']}+{bot_login}@users.noreply.github.com",
            "permissions": app.get("permissions", role["permissions"]),
            "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        fd = os.open(os.path.join(conf, "app.json"), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(meta, f, indent=2)
            f.write("\n")
    finally:
        os.umask(old)

    install = f"https://github.com/apps/{slug}/installations/new"
    print(f"Created {app['html_url']} (app id {app['id']}); key and app.json in {conf}", file=sys.stderr)
    print(f"Now install it on {REPO} only: {install} -> Only select repositories -> shoko", file=sys.stderr)
    webbrowser.open(install)


if __name__ == "__main__":
    main()
