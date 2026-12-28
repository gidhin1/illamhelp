"""Check the disposable realm's rendered sign-in and recovery pages without submitting forms."""
from html.parser import HTMLParser
from http.client import HTTPConnection, HTTPException
import re
import secrets
from urllib.parse import urlencode, urlsplit

OPTIONAL_REALM = "illamhelp-label-check"


class IssuerPage(HTMLParser):
    """Read only the pinned theme's resource marker, field types and label text."""

    def __init__(self, realm, port):
        super().__init__()
        self.themed = False
        self.in_form = False
        self.origin = f"http://127.0.0.1:{port}"
        self.actions = f"/realms/{realm}/login-actions/"
        self.inputs = []
        self.labels = []
        self.target = None
        self.text = []

    def local_path(self, url):
        # Compare the target but never retain its query, follow it or send any cookies.
        parts = urlsplit((url or "").partition("?")[0])
        if (parts.scheme or parts.netloc) and f"{parts.scheme}://{parts.netloc}" != self.origin:
            return ""
        return parts.path

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "link" and attrs.get("rel") in ("icon", "stylesheet"):
            path = self.local_path(attrs.get("href"))
            if re.match(r"^/resources/[^/]+/login/illamhelp/", path):
                self.themed = True
        self.control(tag, attrs)

    def handle_data(self, data):
        if self.target:
            self.text.append(data)

    def handle_endtag(self, tag):
        if self.target and tag == self.target[0]:
            self.labels.append((self.target[1], " ".join("".join(self.text).split())))
            self.text.clear()
            self.target = None
        if tag == "form":
            self.in_form = False

    def check_labels(self, messages, keys):
        if not self.themed:
            raise RuntimeError("The issuer did not render the IllamHelp login theme")
        # The compiler doubles ASCII apostrophes for the issuer's MessageFormat.
        catalog = dict(line.split("=", 1) for line in messages.read_text(encoding="utf-8").splitlines())
        if not all(catalog.get(key) for key in keys) or sorted(self.labels) != sorted(
                (key, catalog[key].replace("''", "'")) for key in keys):
            raise RuntimeError("Issuer controls differ from the generated English labels")


class LoginForm(IssuerPage):
    in_menu = False
    options = 0

    def control(self, tag, attrs):
        if tag == "form":
            self.in_form = attrs.get("id") == "kc-form-login"
        if tag == "select" and attrs.get("id") == "login-select-toggle":
            self.in_menu = True
            self.labels.append(("languages", attrs.get("aria-label") or ""))
        if tag == "option" and self.in_menu:
            self.options += 1
        if tag == "a":
            path = self.local_path(attrs.get("href"))
            if self.in_form and path == self.actions + "reset-credentials":
                self.target = (tag, "doForgotPassword")
            if not self.in_form and path == self.actions + "registration":
                self.target = (tag, "doRegister")
        if not self.in_form:
            return
        if tag == "input" and attrs.get("id") in ("username", "password"):
            self.inputs.append((attrs["id"], attrs.get("type") or ""))
        if tag == "label" and attrs.get("for") in ("username", "password"):
            self.target = (tag, "usernameOrEmail" if attrs["for"] == "username" else "password")
        if tag == "button" and attrs.get("id") == "kc-login" and attrs.get("type") == "submit":
            self.target = (tag, "doLogIn")

    def handle_endtag(self, tag):
        super().handle_endtag(tag)
        if tag == "select":
            self.in_menu = False


class RecoveryForm(IssuerPage):
    def control(self, tag, attrs):
        if tag == "h1" and attrs.get("id") == "kc-page-title":
            self.target = (tag, "emailForgotTitle")
        if tag == "div" and attrs.get("id") == "kc-info-wrapper":
            self.target = (tag, "emailInstruction")
        if tag == "form":
            self.in_form = (attrs.get("id") == "kc-reset-password-form" and
                            attrs.get("method") == "post" and
                            self.local_path(attrs.get("action")) == self.actions + "reset-credentials")
        if not self.in_form:
            return
        if tag == "input":
            self.inputs.append((attrs.get("id"), attrs.get("name"), attrs.get("type")))
        if tag == "label" and attrs.get("for") == "username":
            self.target = (tag, "usernameOrEmail")
        if tag == "button" and attrs.get("id") == "kc-form-buttons" and attrs.get("type") == "submit":
            self.target = (tag, "doSubmit")
        if tag == "a" and self.local_path(attrs.get("href")) == self.actions + "authenticate":
            self.target = (tag, "backToLogin")


def render(port, realm, endpoint, form):
    # Use the built-in realm console's callback. The staff client is direct-grant
    # only. Never enable its browser flow, follow redirects, or submit a form.
    query = urlencode({
        "client_id": "account-console", "scope": "openid", "response_type": "code",
        "redirect_uri": f"http://127.0.0.1:{port}/realms/{realm}/account/",
        "ui_locales": "en", "state": secrets.token_urlsafe(24),
        "code_challenge_method": "S256", "code_challenge": secrets.token_urlsafe(32),
    })
    conn = HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        conn.request("GET", f"/realms/{realm}/protocol/openid-connect/{endpoint}?" + query,
                     headers={"Accept": "text/html", "Accept-Language": "en"})
        response = conn.getresponse()
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise RuntimeError("Expected the disposable issuer to render a login page")
        page = response.read(1_048_577)
        if len(page) > 1_048_576:
            raise RuntimeError("Unexpected issuer login page size")
        form.feed(page.decode("utf-8"))
        form.close()
    except (HTTPException, OSError, ValueError):
        # A malformed HTTP response can include private data in the exception.
        raise RuntimeError("Could not read the disposable issuer login page") from None
    finally:
        conn.close()


def check_login(port, messages, *, optional=False):  # TC-LNG-004-A
    realm = OPTIONAL_REALM if optional else "illamhelp"
    form = LoginForm(realm, port)
    render(port, realm, "auth", form)
    if sorted(form.inputs) != [("password", "password"), ("username", "text")]:
        raise RuntimeError("Expected the two issuer login fields")
    keys = ["doLogIn", "password", "usernameOrEmail"]
    if optional:
        keys.extend(["doForgotPassword", "doRegister", "languages"])
        if form.options != 2:
            raise RuntimeError("Expected two languages in the disposable issuer menu")
    form.check_labels(messages, keys)


def check_recovery(port, messages):  # TC-LNG-004-A
    # Only the optional, empty fixture realm enables reset. No mailbox is involved.
    form = RecoveryForm(OPTIONAL_REALM, port)
    render(port, OPTIONAL_REALM, "forgot-credentials", form)
    if form.inputs != [("username", "username", "text")]:
        raise RuntimeError("Expected only the issuer recovery username field")
    form.check_labels(messages, ["emailForgotTitle", "usernameOrEmail", "doSubmit", "backToLogin", "emailInstruction"])
