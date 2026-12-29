"""Seed the repeatable synthetic search pilot in a disposable test deployment."""
import argparse
import json
import time
import uuid
import os
import urllib.request
from pathlib import Path


def create_job(base_url, job):
    request = urllib.request.Request(
        base_url.rstrip("/") + "/jobs",
        data=json.dumps(job).encode(),
        headers={"Idempotency-Key": f"{int(time.time())}.{uuid.uuid4()}", "Content-Type": "application/json", "Authorization": "Bearer " + os.environ["BENCH_OWNER"]},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


PILOT = [
  ('plumbing','Kitchen tap repair','Ktchen tap repair','അടുക്കള ടാപ്പ് നന്നാക്കൽ','adukkala tappu','adukala tappu','Kochi',9.93,76.27),
  ('electrical','Replace ceiling fan','Replce ceiling fan','സീലിംഗ് ഫാൻ മാറ്റുക','ceiling fan maattuka','ceiling fan matuka','Thrissur',10.52,76.21),
  ('carpentry','Repair wooden cabinet','Repair woden cabinet','മര അലമാര നന്നാക്കൽ','mara alamara','mara almara','Kozhikode',11.25,75.78),
  ('painting','Paint balcony railing','Paint balcny railing','ബാൽക്കണി പെയിന്റിംഗ്','balkani painting','balkni painting','Kannur',11.87,75.37),
  ('cleaning','Clean bathroom tiles','Clean bathrom tiles','കുളിമുറി വൃത്തിയാക്കൽ','kulimuri vrithiyakkal','kulimuri vrithyakal','Palakkad',10.79,76.65),
  ('gardening','Trim garden hedge','Trim gardn hedge','തോട്ടത്തിലെ വേലി വെട്ടൽ','thottam veli','thotam veli','Alappuzha',9.49,76.33),
  ('appliance_repair','Fix washing machine','Fix wasing machine','വാഷിംഗ് മെഷീൻ നന്നാക്കൽ','washing machine shariyakkal','washing machne shariyakkal','Kollam',8.89,76.60),
  ('masonry','Repair cracked wall','Repair craked wall','ചുമർ വിള്ളൽ നന്നാക്കൽ','chumar villal','chumar vilal','Kottayam',9.59,76.52),
  ('pest_control','Remove termite nest','Remove termte nest','ചിതൽ കൂട് നീക്കം','chithal koodu','chital koodu','Manjeri',11.12,76.12),
  ('moving','Move household furniture','Move househld furniture','വീട്ടുപകരണങ്ങൾ മാറ്റുക','veettupakaranangal maattuka','veetupakaranangal matuka','Kasargod',12.50,74.99),
  ('cooking','Prepare vegetarian meals','Prepare vegetaran meals','സസ്യാഹാരം പാചകം','sasyaharam pachakam','sasyahram pachakam','Bengaluru',12.97,77.59),
  ('child_care','Evening childcare support','Evening childcre support','വൈകുന്നേരം കുട്ടികളെ നോക്കൽ','kuttikale nokkal','kuttiikale nokal','Chennai',13.08,80.27)
]

def seed_cases(base_url):
    return pilot_cases(lambda data: create_job(base_url, data)["id"])


def pilot_cases(create):
    cases = []
    for category, english, english_typo, malayalam, latin, latin_typo, city, lat, lon in PILOT:
        def job(title, visibility="public"):
            return create({
                "category": category,
                "title": title,
                "description": "A member needs help with this household task.",
                "locationText": "Private pilot address",
                "locationLabel": city,
                "locationLatitude": lat + 0.1,
                "locationLongitude": lon + 0.1,
                "visibility": visibility,
            })

        english_job = job(english)
        malayalam_job = job(malayalam)
        latin_job = job(latin)
        private_job = job(english, "connections_only")

        def case(language, name, text, relevant, member="viewer", **filters):
            cases.append({
                "id": f"{category}-{name}",
                "language": language,
                "token_env": f"BENCH_{member.upper()}",
                "query": ({"q": text} if text else {}) | filters,
                "relevant_ids": relevant,
                "forbidden_ids": [private_job] if member == "viewer" else [],
            })

        case("en", "exact", english, [english_job])
        case("en", "typo", english_typo, [english_job])
        case("en", "private", english, [private_job], "owner", visibility="connections_only")
        case("ml", "exact-ml", malayalam, [malayalam_job])
        case("ml", "nearby", malayalam, [malayalam_job], latitude=lat, longitude=lon, radiusKm=2)
        case("ml", "out-of-radius", malayalam, [], latitude=27.17, longitude=78.04, radiusKm=2)
        case("transliterated", "latin", latin, [latin_job])
        case("transliterated", "latin-typo", latin_typo, [latin_job])
        case("transliterated", "category-location", None, [english_job, malayalam_job, latin_job],
             category=category, locationText=city)
    return cases


def is_pilot(cases):
    """Rebuild the fixed regression with just its deployment-generated UUIDs."""
    try:
        relevant = {row["id"]: row["relevant_ids"] for row in cases}
        ids = [relevant[f"{category}-{name}"][0] for category, *_ in PILOT
               for name in ("exact", "exact-ml", "latin", "private")]
        if len(ids) != len(set(ids)) or any(str(uuid.UUID(key)) != key for key in ids):
            return False
        keys = iter(ids)
        return cases == pilot_cases(lambda _: next(keys))
    except (IndexError, KeyError, StopIteration, ValueError, TypeError, AttributeError):
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("legacy_api", help="API base URL for a disposable database and OpenSearch index")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_text(json.dumps(seed_cases(args.legacy_api), ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
