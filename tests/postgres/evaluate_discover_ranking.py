"""Evaluate captured API orders, or export shuffled public cards for blind grading.

Run DiscoverRankingHttpTest first. Use --blind output.csv to prepare a blank
review sheet. Pass the completed sheet with --review to replace the pilot grades.
A production assessment needs a separately frozen, representative held-out corpus.
"""
import argparse
import csv
import hashlib
import json
import math
import random
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean
from urllib.parse import parse_qsl

ROOT = Path(__file__).resolve().parents[2]
SYSTEMS = ("recommended", "newest", "text")


def review_id(case, job):
    return hashlib.sha256(f"{case}/{job}".encode()).hexdigest()[:20]


def dcg(grades):
    return sum((2 ** grade - 1) / math.log2(rank + 2) for rank, grade in enumerate(grades[:10]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, default=ROOT / "api-java/target/discover-ranking-pilot.json")
    parser.add_argument("--pool", type=Path, default=ROOT / "tests/postgres/fixtures/discover-pilot-grades.json")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--blind", type=Path)
    mode.add_argument("--review", type=Path)
    args = parser.parse_args()
    run = json.loads(args.run.read_text())
    pool = json.loads(args.pool.read_text())
    cases, jobs = run["cases"], run["jobs"]
    if {case["case"] for case in cases} != set(pool["cases"]):
        parser.error("The captured cases and the frozen pool differ.")

    labels, sheet = {}, []
    for case in cases:
        key = case["case"]
        grades = pool["pools"][pool["cases"][key]]
        for order in case["orders"].values():
            if len(order) != len(set(order)) or not set(order).issubset(grades):
                parser.error(f"Duplicate or ineligible/unjudged result in {key}")
        for job, grade in grades.items():
            token = review_id(key, job)
            labels[token] = grade
            card = jobs[job]
            context = ", ".join(f"{k}={v}" for k, v in parse_qsl(case["filters"]) if k in {"area", "category", "radiusKm"})
            sheet.append(dict(item=token, query=case["query"], filters=context, title=card["title"],
                              trade=card["trade"], area=card["area"], age_hours=card["ageHours"],
                              distance_band=card.get("distanceBand", ""), grade=""))
    if args.blind:
        random.Random(7241).shuffle(sheet)
        with args.blind.open("w", newline="", encoding="utf-8") as file:
            writer = csv.DictWriter(file, fieldnames=sheet[0].keys())
            writer.writeheader()
            writer.writerows(sheet)
        return
    if args.review:
        with args.review.open(encoding="utf-8") as file:
            rows = list(csv.DictReader(file))
        if (len(rows) != len(labels) or {r["item"] for r in rows} != set(labels)
                or any(r["grade"] not in {"0", "1", "2", "3"} for r in rows)):
            parser.error("Grade each blind item exactly once with an integer from 0 to 3.")
        labels = {r["item"]: int(r["grade"]) for r in rows}

    buckets = defaultdict(list)
    for case in cases:
        key = case["case"]
        grades = {j: labels[review_id(key, j)] for j in pool["pools"][pool["cases"][key]]}
        ideal = dcg(sorted(grades.values(), reverse=True))
        row = {}
        for system in SYSTEMS:
            top = case["orders"][system][:10]
            row[system] = dict(ndcg=dcg([grades[j] for j in top]) / ideal if ideal else None,
                               empty=int(not top), slots=len(top), new_slots=sum(jobs[j]["newPoster"] for j in top))
        buckets[f"case={key}"].append(row)
        for dimension in ("language", "area", "supply"):
            buckets[f"{dimension}={case[dimension]}"].append(row)
        buckets["all"].append(row)
    print("cohort,system,queries,ndcg_at_10,empty_queries,new_poster_slots,returned_slots")
    for cohort, rows in buckets.items():
        for system in SYSTEMS:
            totals = Counter()
            scores = []
            for row in rows:
                result = row[system]
                for metric in ("empty", "slots", "new_slots"):
                    totals[metric] += result[metric]
                if result["ndcg"] is not None:
                    scores.append(result["ndcg"])
            quality = f"{mean(scores):.4f}" if scores else "NA"
            print(f"{cohort},{system},{len(rows)},{quality},{totals['empty']},{totals['new_slots']},{totals['slots']}")


if __name__ == "__main__":
    main()
