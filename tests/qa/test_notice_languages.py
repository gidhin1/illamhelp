"""LNG-002 synthetic checks. No real notice text, approvals or member records."""
from hashlib import sha256
import unittest

from scripts import notice_languages as notices
from scripts import privacy_register as register


class NoticeLanguagesTest(unittest.TestCase):
    def test_notice_scope(self):  # TC-LNG-002-A
        tables = register.load(notices.DIRECTORY)
        rows = notices.read_scope()
        notices.validate(tables, rows)
        self.assertEqual(notices.LANGUAGES, {
            "en", "hi", "bn", "mr", "te", "ta", "gu", "ur", "kn", "or", "ml",
            "as", "brx", "doi", "ks", "kok", "mai", "mni", "ne", "pa", "sa", "sat", "sd",
        })
        for bad in (rows[1:], rows + rows[:1]):
            with self.assertRaises(ValueError):
                notices.validate(tables, bad)
        for field, value in [
            ("class_id", "unknown"), ("owner", "wrong role"), ("purpose", "new use"),
            ("authority", "new authority"), ("origin", "new origin"), ("point", ""),
            ("route", "aggregate"), ("evidence", "tbd"), ("copies", "unknown"),
            ("copies", rows[0]["copies"].split()[0]), ("copies", " ".join([rows[0]["copies"]] * 2)),
        ]:
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                notices.validate(tables, [{**rows[0], field: value}, *rows[1:]])
        tables["copies"]["new-copy"] = {"class_id": "support"}
        with self.assertRaises(ValueError):
            notices.validate(tables, rows)

    def test_notice_access(self):  # TC-LNG-002-B
        sources = {"notice": b"example disclosure", "request": b"example consent request"}
        texts = {(doc, lang): f"{doc}-{lang}".encode() for doc in sources for lang in notices.LANGUAGES}
        reviews = {
            notices.Review("telemetry", doc, lang, sha256(sources[doc]).hexdigest(), sha256(text).hexdigest())
            for (doc, lang), text in texts.items()
        }
        # Punjabi is a planned notice choice outside the eleven launch interfaces.
        shown = {doc: texts[doc, "pa"] for doc in sources}
        confirmed = {r for r in reviews if r.language == "pa"}
        request = {r for r in confirmed if r.document == "request"}
        current = dict(purpose="telemetry", choice="pa", shown=shown, sources=sources, texts=texts,
                       reviews=reviews, online=True, confirmed=confirmed)
        self.assertTrue(notices.consent_example(**current))
        for name, change in [
            ("offline", dict(online=False)), ("no action", dict(confirmed=set())),
            ("incomplete action", dict(confirmed=request)), ("unreviewed request", dict(reviews=reviews - request)),
            ("permission for a different purpose", dict(purpose="profile")),
            ("missing choice", dict(choice="")), ("unsupported choice", dict(choice="xx")),
            ("switch after display", dict(choice="en", shown={d: texts[d, "en"] for d in sources})),
            ("no reviews", dict(reviews=set())),
            ("English substitution", dict(shown={**shown, "notice": texts["notice", "en"]})),
        ]:
            with self.subTest(name=name):
                self.assertFalse(notices.consent_example(**{**current, **change}))
        for doc in sources:
            for lang in ("pa", "en", "ks"):
                key = (doc, lang)
                with self.subTest(document=doc, language=lang):
                    missing = texts.copy()
                    del missing[key]
                    self.assertFalse(notices.consent_example(**{**current, "texts": missing}))
                    stale = {**texts, key: b"unreviewed edit"}
                    display = {d: stale[d, "pa"] for d in sources}
                    self.assertFalse(notices.consent_example(**{**current, "shown": display, "texts": stale}))
            changed = {**sources, doc: b"changed policy"}
            self.assertFalse(notices.consent_example(**{**current, "sources": changed}))


if __name__ == "__main__":
    unittest.main()
