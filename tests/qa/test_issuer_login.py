"""TC-LNG-004-A. Check the login probe without credentials or a running issuer."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch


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


class IssuerLoginTest(unittest.TestCase):
    def check_page(self, html, *, optional=False, status=200):
        with patch.object(issuer, "HTTPConnection") as client:
            connection = client.return_value
            response = connection.getresponse.return_value
            response.status = status
            response.headers.get_content_type.return_value = "text/html"
            response.read.return_value = html.encode()
            try:
                issuer.check_login(8080, MESSAGES, optional=optional)
            finally:
                client.assert_called_once_with("127.0.0.1", 8080, timeout=10)
                connection.request.assert_called_once()
                self.assertEqual(connection.request.call_args.args[0], "GET")
                connection.close.assert_called_once()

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
