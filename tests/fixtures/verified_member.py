"""Register a disposable QA member, confirm the local email, then sign in."""
from http.client import HTTPConnection
import json
from pathlib import Path
import subprocess


def register_member(port, fields):
    def post(action, body, status):
        client = HTTPConnection("127.0.0.1", port, timeout=20)
        try:
            client.request("POST", "/api/auth/" + action, json.dumps(body), {"Content-Type": "application/json"})
            response = client.getresponse()
            if response.status != status:
                raise ValueError(f"Fixture {action} failed with HTTP {response.status}.")
            return json.load(response)
        finally:
            client.close()

    email = fields["username"] + "@example.test"
    receipt = post("register", {**fields, "email": email}, 202)
    if receipt != {"code": "EMAIL_VERIFICATION_REQUIRED"}:
        raise ValueError("Expected a verification receipt without a session.")
    subprocess.run(["node", str(Path(__file__).with_name("verify-email.mjs")), email], check=True, timeout=45)
    session = post("login", {key: fields[key] for key in ("username", "password")}, 201)
    if not session.get("accessToken"):
        raise ValueError("Verified member did not receive a session.")
    return session
