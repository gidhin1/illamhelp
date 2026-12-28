"""TC-LNG-004-A. Check the login probe without credentials or a running issuer."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("issuer_login", ROOT / "tests/overload/issuer_login.py")
issuer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(issuer)
MESSAGES = ROOT / "charts/illamhelp-local-infra/files/keycloak/themes/illamhelp/login/messages/messages_en.properties"
FORM = """
<link rel="stylesheet" href="/resources/example/login/illamhelp/css/login.css">
<form id="kc-form-login">
  <label for="username">Username or email</label><input type="text" id="username">
  <label for="password">Password</label><input type="password" id="password">
  <button id="kc-login" type="submit"><span>Sign in</span></button>
</form>"""
LINK = "/realms/illamhelp-label-check/login-actions/"
EXTRA = FORM.replace("</form>", f'<a href="{LINK}reset-credentials">Forgot your password?</a></form>') + f"""
<a href="{LINK}registration?private-marker">Create account</a>
<select id="login-select-toggle" aria-label="Languages">
  <option>English</option><option>Deutsch</option>
</select>"""
RECOVERY = f"""
<link rel="stylesheet" href="/resources/example/login/illamhelp/css/login.css">
<h1 id="kc-page-title">Reset your password</h1>
<form id="kc-reset-password-form" method="post" action="http://127.0.0.1:8080{LINK}reset-credentials?private-marker">
  <label for="username"><span>Username or email</span></label>
  <input type="text" id="username" name="username">
  <button type="submit" id="kc-form-buttons">Continue</button>
  <a href="{LINK}authenticate?private-marker">Back to sign in</a>
</form>
<div id="kc-info-wrapper"><span>Enter your username or email to request a password reset link.</span></div>"""


class IssuerLoginTest(unittest.TestCase):
    def check_page(self, html, *, optional=False, recovery=False, status=200, messages=MESSAGES):
        with patch.object(issuer, "HTTPConnection") as client:
            connection = client.return_value
            response = connection.getresponse.return_value
            response.status = status
            response.headers.get_content_type.return_value = "text/html"
            response.read.return_value = html.encode()
            try:
                if recovery:
                    issuer.check_recovery(8080, messages)
                else:
                    issuer.check_login(8080, messages, optional=optional)
            finally:
                client.assert_called_once_with("127.0.0.1", 8080, timeout=10)
                connection.request.assert_called_once()
                self.assertEqual(connection.request.call_args.args[0], "GET")
                connection.close.assert_called_once()
                if recovery:
                    request = connection.request.call_args
                    target = urlsplit(request.args[1])
                    self.assertEqual(target.path,
                                     "/realms/illamhelp-label-check/protocol/openid-connect/forgot-credentials")
                    params = parse_qs(target.query)
                    self.assertEqual(params["client_id"], ["account-console"])
                    self.assertEqual(params["code_challenge_method"], ["S256"])
                    self.assertEqual(params["ui_locales"], ["en"])
                    self.assertEqual(params["redirect_uri"],
                                     ["http://127.0.0.1:8080/realms/illamhelp-label-check/account/"])
                    self.assertEqual(request.kwargs, {"headers": {"Accept": "text/html", "Accept-Language": "en"}})

    def test_compares_labels_on_the_intended_controls(self):  # TC-LNG-004-A
        self.check_page(FORM)
        self.check_page(EXTRA, optional=True)
        for old, new in (("/login/illamhelp/", "/login/default/"), ("Sign in", "Sign In"),
                         ('type="password"', 'type="text"'), ("Password", "private-marker"),
                         ("Username or email", "Username"), ("Languages", "Language"),
                         ("<option>English</option>", ""), ("registration?", "different?"),
                         ("Forgot your password?", "Forgot Password?")):
            with self.subTest(label=old):
                with self.assertRaises(RuntimeError) as caught:
                    self.check_page(EXTRA.replace(old, new) + "<p>Sign in</p>", optional=True)
                self.assertNotIn("private-marker", str(caught.exception))

    def test_rejects_redirects_oversized_pages_and_unexpected_actions(self):  # TC-LNG-004-A
        for status, page in [(302, FORM), (200, FORM + "x" * 1_048_576), (200, EXTRA)]:
            with self.assertRaises(RuntimeError):
                self.check_page(page, status=status)

    def test_compares_recovery_instructions_on_the_optional_realm_only(self):  # TC-LNG-004-A
        self.check_page(RECOVERY, recovery=True)
        for old, new in (("/login/illamhelp/", "/login/default/"), ("Reset your password", "Forgot password?"),
                         ('id="kc-page-title"', 'id="other"'), ('method="post"', 'method="get"'),
                         ("reset-credentials?", "registration?"), ("127.0.0.1:8080", "example.invalid"),
                         ('name="username"', 'name="other"'), ('type="text"', 'type="password"'),
                         ("Username or email", "Email"), ("Continue", "Submit"), ('type="submit"', 'type="button"'),
                         ("Back to sign in", "Login"), ("authenticate?", "another?"),
                         ("kc-info-wrapper", "other"), ("request a password reset link", "private-marker"),
                         ("</form>", '<input type="password"></form>')):
            with self.subTest(original=old):
                with self.assertRaises(RuntimeError) as caught:
                    self.check_page(RECOVERY.replace(old, new) + f"<p>{old}</p>", recovery=True)
                self.assertNotIn("private-marker", str(caught.exception))

    def test_recovery_never_follows_redirects_or_accepts_the_login_page(self):  # TC-LNG-004-A
        for status, page in ((302, RECOVERY), (200, FORM), (200, RECOVERY + "x" * 1_048_576)):
            with self.assertRaises(RuntimeError):
                self.check_page(page, status=status, recovery=True)

    def test_recovery_compares_rendered_apostrophes(self):  # TC-LNG-004-A
        messages = Mock()
        messages.read_text.return_value = MESSAGES.read_text(encoding="utf-8").replace("Continue", "Let''s continue")
        self.check_page(RECOVERY.replace("Continue", "Let&#39;s continue"), recovery=True, messages=messages)
        with self.assertRaises(RuntimeError):
            self.check_page(RECOVERY, recovery=True, messages=messages)
