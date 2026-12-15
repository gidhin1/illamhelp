"""Private GitHub QA workspace. Authentication stays with the local gh CLI."""
import json
import os
import re
import subprocess
import time

OWNER = "gidhin1"
REPO = "gidhin1/illamhelp"
REPO_ID = "R_kgDORVVUEg"
BOARD = "PVT_kwHOAfolZM4Bv6_H"
READINESS = "PVT_kwHOAfolZM4Bv63K"
URL = "https://github.com/users/gidhin1/projects/2"
BASE = "https://github.com/" + REPO
API = "users/gidhin1/projectsV2/"
STATUS = ["New", "Triaged", "Confirmed", "In Progress", "In Review",
          "Ready for Retest", "Verified", "Closed", "Reopened"]
PLATFORMS = ["Web", "Admin", "Android", "iPhone", "API", "Shared", "Cross-platform"]
SEVERITY = ["S1", "S2", "S3", "S4"]
PRIORITY = ["P0", "P1", "P2", "P3"]
FIELDS = {
    "Kind": ["Defect", "Run", "Gate"],
    "Severity": SEVERITY, "Priority": PRIORITY, "Platform": PLATFORMS,
    "Gate": [f"GAT-{i:03}" for i in range(1, 17)],
    "Outcome": ["Not run", "Partial", "Failed", "Blocked", "Review needed"],
    "Run": None, "Case": None, "Evidence summary": None,
}
VIEWS = [
    ("QA overview", "", "Kind"),
    ("Test runs", "kind:Run", "Platform"),
    ("Failed tests", "kind:Run outcome:Failed", "Platform"),
    ("Blocked tests", "kind:Run outcome:Blocked", "Platform"),
    ("Bug tracker", "kind:Defect", None),
    ("Critical defects", "kind:Defect severity:S1,S2 -status:Closed", "Severity"),
    ("Regression", "kind:Defect status:Reopened,Confirmed,\"Ready for Retest\"", "Platform"),
    ("Retesting", 'kind:Defect status:"Ready for Retest",Verified', "Status"),
    ("Automation coverage", "kind:Run", "Outcome"),
    ("Platform coverage", "kind:Run,Defect", "Platform"),
    ("Security and privacy", "gate:GAT-002,GAT-003,GAT-004,GAT-006,GAT-007,GAT-008,GAT-010", "Gate"),
    ("Release quality", "kind:Gate", "Outcome"),
]
GUIDE = """## Private QA workspace

Use **Test runs** to locate an execution and **Bug tracker** for confirmed defects. Evidence summaries count distinct variants in one build. The local dashboard has case details and history. No project view provides additional access restrictions.

Keep raw logs, screenshots, sign-in links and personal data out of this project. Use opaque proof references. Use the repository’s private defect form or the QA tool after confirming a failure. Check for an existing defect first.

S1 means critical, S2 major, S3 moderate and S4 minor. Priority describes scheduling separately. For critical incidents stop the affected activity and follow the response procedure.

Record change references without automatic closing keywords. A merge only makes a fix available. Verify the affected case in the same environment and variant on the fixed build with an independent reviewer. Reopen failures. A release still requires an independent decision by the accountable role.

[Production readiness](https://github.com/users/gidhin1/projects/1/views/10) · [Execution rules](https://github.com/gidhin1/illamhelp/blob/main/docs/qa/execution.md)
"""


def api(path, payload=None, method=None):
    """Use stdin rather than command arguments for private bodies. Never echo response bodies on failure."""
    args = ["gh", "api", "--hostname", "github.com", path, "-H", "X-GitHub-Api-Version: 2026-03-10"]
    if method:
        args += ["-X", method]
    if payload is not None:
        args += ["--input", "-"]
    proc = subprocess.run(args, input=json.dumps(payload) if payload is not None else None,
                          capture_output=True, text=True, timeout=90)
    if proc.returncode:
        status = re.search(r"HTTP \d+", proc.stderr)
        raise ValueError(f"GitHub request failed at {path} ({status[0] if status else 'check gh permissions'}). "
                         "Check saved state before retrying.")
    obj = json.loads(proc.stdout) if proc.stdout else None
    if isinstance(obj, dict) and obj.get("errors"):
        raise ValueError("GitHub GraphQL request failed. Verify permissions and the project schema.")
    return obj


def gql(query, **params):
    return api("graphql", {"query": query, "variables": params})["data"]


def inspect():
    result = gql("""query {
      repository(owner:"gidhin1",name:"illamhelp"){id isPrivate hasIssuesEnabled}
      user(login:"gidhin1"){qa:projectV2(number:2){...board} ready:projectV2(number:1){...board}}
    }
    fragment board on ProjectV2 {
      id public closed readme repositories(first:50){nodes{id}}
      items(first:1){totalCount} views(first:50){nodes{number name layout filter}}
      fields(first:60){nodes{
        ... on ProjectV2Field{id name databaseId dataType}
        ... on ProjectV2SingleSelectField{id name databaseId dataType options{id name}}
      }}
    }""")
    repo = result.get("repository") or {}
    if repo.get("id") != REPO_ID or repo.get("isPrivate") is not True or not repo.get("hasIssuesEnabled"):
        raise ValueError("Expected private IllamHelp repository with Issues enabled.")
    user = result.get("user") or {}
    boards = {}
    for key, expected, number in [("qa", BOARD, 2), ("ready", READINESS, 1)]:
        b = user.get(key) or {}
        if b.get("id") != expected or b.get("public") is not False or b.get("closed") is not False:
            raise ValueError("Expected private, open IllamHelp boards. No write allowed.")
        b["number"] = number
        b["fields"] = {f["name"]: f for f in b["fields"]["nodes"] if f}
        b["views"] = {v["name"]: v for v in b["views"]["nodes"]}
        boards[key] = b
    return boards


def options(values):
    colors = ["RED", "ORANGE", "YELLOW", "BLUE", "PURPLE", "PINK", "GREEN", "GRAY"]
    return [dict(name=name, description=name, color=colors[i % len(colors)]) for i, name in enumerate(values)]


def setup():
    """Provision only missing metadata on the existing private projects."""
    boards = inspect()
    board = boards["qa"]
    if not board["readme"]:
        gql("""mutation($body:String!, $id:ID!){updateProjectV2(input:{projectId:$id,public:false,
            readme:$body,shortDescription:"IllamHelp test execution, defect triage and verified retests"}){
            projectV2{public}}}""", id=BOARD, body=GUIDE)
    if REPO_ID not in [r["id"] for r in board["repositories"]["nodes"]]:
        gql("""mutation($p:ID!,$r:ID!){linkProjectV2ToRepository(input:{projectId:$p,repositoryId:$r}){
            repository{id}}}""", p=BOARD, r=REPO_ID)
    status = board["fields"]["Status"]
    old = {x["name"]: x["id"] for x in status["options"]}
    if list(old) != STATUS:
        if board["items"]["totalCount"] or set(old) != {"Todo", "In Progress", "Done"}:
            raise ValueError("Unexpected project statuses. Preserve existing work and review.")
        values = options(STATUS)
        for value in values:
            previous = {"New": "Todo", "Closed": "Done"}.get(value["name"], value["name"])
            if previous in old:
                value["id"] = old[previous]
        gql("""mutation($id:ID!,$o:[ProjectV2SingleSelectFieldOptionInput!]!){
             updateProjectV2Field(input:{fieldId:$id,singleSelectOptions:$o}){
               projectV2Field{... on ProjectV2SingleSelectField{name}}}}""", id=status["id"], o=values)
    for b, fields in ((board, FIELDS), (boards["ready"], {"QA evidence": None})):
        for name, choices in fields.items():
            if name in b["fields"]:
                continue
            data = dict(projectId=b["id"], name=name, dataType="SINGLE_SELECT" if choices else "TEXT")
            if choices:
                data["singleSelectOptions"] = options(choices)
            gql("""mutation($input:CreateProjectV2FieldInput!){createProjectV2Field(input:$input){
                projectV2Field{__typename}}}""", input=data)
            time.sleep(1)
    board = inspect()["qa"]
    ids = {name: f["databaseId"] for name, f in board["fields"].items()}
    for name, rule, group in VIEWS:
        if name in board["views"]:
            continue
        columns = ["Title", "Status", "Priority", "Severity", "Platform", "Case", "Gate", "Run"]
        if "kind:Defect" not in rule:
            columns = ["Title", "Kind", "Outcome", "Evidence summary", "Platform", "Gate", "Run"]
        payload = dict(name=name, layout="board" if not group else "table",
                       visible_fields=[ids[c] for c in columns])
        if group:
            payload["group_by"] = [ids[group]]
        else:
            payload["vertical_group_by"] = [ids["Status"]]
        if rule:
            payload["filter"] = rule
        api(API+"2/views", payload, "POST")
        time.sleep(1)
    existing = {x["name"] for x in api(f"repos/{REPO}/labels?per_page=100")}
    if "qa-defect" not in existing:
        api(f"repos/{REPO}/labels", dict(name="qa-defect", color="b54429",
            description="Private QA defect requiring independent retest"), "POST")
    p = inspect()["qa"]
    if any((p["views"].get(n, {}).get("filter") or "") != q or n not in p["views"] for n, q, _ in VIEWS):
        raise ValueError("Check the saved QA views.")
    print(URL, len(VIEWS), "verified views", len(FIELDS), "QA fields")


def inventory(board):
    """Include archived items for duplicate checks. Stop on non-private or missing data."""
    cursor = None
    result = {}
    while True:
        node = gql("""query($id:ID!,$cursor:String){
          node(id:$id){... on ProjectV2{public items(first:40,after:$cursor){
            pageInfo{hasNextPage endCursor} nodes{id fullDatabaseId isArchived
              content{__typename ... on DraftIssue{id title body}
                ... on Issue{id number title state repository{id isPrivate}}}
              fieldValues(first:40){nodes{
                 ... on ProjectV2ItemFieldSingleSelectValue{name field{... on ProjectV2SingleSelectField{name}}}
                 ... on ProjectV2ItemFieldTextValue{text field{... on ProjectV2Field{name}}}
              }}}}}}}""",id=board["id"],cursor=cursor)["node"]
        if node["public"] is not False:
            raise ValueError("Board privacy changed")
        page = node["items"]
        for item in page["nodes"]:
            content = item.get("content") or {}
            if content.get("__typename") == "Issue" and content["repository"] == {"id":REPO_ID,"isPrivate":True}:
                key = "#" + str(content["number"])
            elif content.get("__typename") == "DraftIssue":
                match = re.match(r"^\[(GAT-\d{3}|RUN-[0-9a-f]{16})\] ", content["title"])
                if not match:
                    continue
                key = match[1]
            else:
                continue
            if key in result:
                raise ValueError("Duplicate project key " + key)
            item["fields"] = {f["field"]["name"]:f.get("name",f.get("text"))
                              for f in item["fieldValues"]["nodes"] if f.get("field")}
            result[key] = item
        if not page["pageInfo"]["hasNextPage"]:
            return result
        cursor = page["pageInfo"]["endCursor"]


def update(board, item, values):
    """Only write explicit, changed fields. Preserve notes, assignees and unrelated fields."""
    changes = []
    if item.get("isArchived"):
        raise ValueError("Review archived item before updating")
    for name, value in values.items():
        if item["fields"].get(name) == value:
            continue
        col = board["fields"][name]
        if col["dataType"] == "SINGLE_SELECT":
            ids = {o["name"]:o["id"] for o in col["options"]}
            if value not in ids:
                raise ValueError(f"Unknown {name} option")
            value = ids[value]
        changes.append({"id":col["databaseId"],"value":value})
    if changes:
        api(f"{API}{board['number']}/items/{item['fullDatabaseId']}", {"fields":changes}, "PATCH")
        time.sleep(1)


def draft(board, current, key, headline, text, values):
    item = current.get(key)
    if not item:
        item = gql("""mutation($input:AddProjectV2DraftIssueInput!){
          addProjectV2DraftIssue(input:$input){projectItem{fullDatabaseId}}}""",
          input=dict(projectId=board["id"],title=f"[{key}] {headline}",body=text)
        )["addProjectV2DraftIssue"]["projectItem"]
        item["fields"] = {}
        time.sleep(1)
    update(board,item,values)
    return item["fullDatabaseId"]


def track_issue(number, fields, *, defect):
    """Recheck the binding after lookup or creation, before touching either system."""
    board = inspect()["qa"]
    if (type(number) is not int or number <= 0 or fields.get("Status") not in STATUS
            or fields["Status"] != defect["status"]
            or any(fields.get(k) != v for k, v in _identity(defect).items())):
        raise ValueError("Defect fields do not match the confirmed record")
    issue, item = _binding(defect, inventory(board), number)
    if issue["state"] == "closed" and fields["Status"] not in {"Closed", "Reopened"}:
        raise ValueError("Issue already closed. Review the failed retest before reopening.")
    if not item:
        item = gql("""mutation($input:AddProjectV2ItemByIdInput!){
           addProjectV2ItemById(input:$input){item{fullDatabaseId}}}""",
           input={"projectId":BOARD,"contentId":issue["node_id"]})["addProjectV2ItemById"]["item"]
        item["fields"] = {}
    update(board,item,fields)
    desired = "closed" if fields["Status"] == "Closed" else "open"
    if issue["state"] != desired:
        latest = _issue(defect, number)
        if latest["node_id"] != issue["node_id"]:
            raise ValueError("Issue changed during board update")
        if latest["state"] != desired:
            api(f"repos/{REPO}/issues/{number}", {"state":desired}, "PATCH")
    return f"{BASE}/issues/{number}"


def _identity(defect):
    return {"Case": defect["case"], "Platform": defect["platform"], "Gate": defect["gate"],
            "Run": defect["ref"], "Kind": "Defect"}


def _matches_form(issue, defect):
    """Match complete, unambiguous form answers, never substrings in free text."""
    if issue["title"].startswith("[QA-"):
        return False
    expected = {"Case ID": defect["case"], "Run reference": defect["ref"],
                "Requirement ID": defect["case"][3:10], "Platform": defect["platform"],
                "Test variant": defect["variant"]}
    body = (issue.get("body") or "").replace("\r\n", "\n")
    sections = re.split(r"^### ([^\n]+)\n", body, flags=re.M)
    answers = {}
    for heading, value in zip(sections[1::2], sections[2::2]):
        if heading in expected:
            if heading in answers:
                return False
            answers[heading] = value.strip()
    return answers == expected


def find_issue(key, *, defect=None):
    """Scan all pages, including closed issues. Never silently choose the first hit."""
    if not re.fullmatch(r"QA-[a-f0-9]{16}", key):
        raise ValueError("Invalid QA defect key")
    inspect()
    found = None
    for page in range(1,101):
        rows = api(f"repos/{REPO}/issues?state=all&labels=qa-defect&per_page=100&page={page}")
        for row in rows:
            if "pull_request" in row:
                continue
            if row["title"].startswith(f"[{key}]") or (defect and _matches_form(row, defect)):
                if found is not None:
                    raise ValueError("Duplicate QA defect identity. Reconcile the issues before syncing.")
                if type(row.get("number")) is not int or row["number"] <= 0:
                    raise ValueError("Invalid issue number")
                found = row["number"]
        if len(rows) < 100:
            return found
    raise ValueError("Cannot establish defect uniqueness")


def _title(defect):
    return f"[{defect['key']}] {defect['case']} failed on {defect['platform']}"


def _heading(defect):
    case = defect["case"]
    return (f"**Requirement** {case[3:10]} · **Case** {case} · **Gate** {defect['gate']}\n\n"
            f"**Platform** {defect['platform']} · **Impact** ")


def _issue(defect, number):
    issue = api(f"repos/{REPO}/issues/{number}")
    if (issue.get("number") != number or "pull_request" in issue or not issue.get("node_id")
            or issue.get("repository_url") != f"https://api.github.com/repos/{REPO}"
            or issue.get("state") not in {"open", "closed"}
            or not any(label["name"] == "qa-defect" for label in issue["labels"])):
        raise ValueError("Expected a QA defect in the private repository")
    if issue["title"] == _title(defect):
        body = (issue.get("body") or "").replace("\r\n", "\n")
        refs = re.findall(r"^Restricted run reference (\S+)\.", body, flags=re.M)
        if not body.startswith(_heading(defect)) or refs != [defect["ref"]]:
            raise ValueError("Generated QA issue no longer matches the original failure")
    elif defect.get("number") != number or not _matches_form(issue, defect):
        raise ValueError("Use confirm --issue with the matching private QA form")
    return issue


def _binding(defect, current, expected=None):
    number = find_issue(defect["key"], defect=defect)
    supplied = defect.get("number")
    if supplied is not None and (type(supplied) is not int or supplied <= 0 or supplied != number):
        raise ValueError("Linked issue does not match the unique QA defect")
    if expected is not None and expected != number:
        raise ValueError("Issue identity changed before sync")
    for key, card in current.items():
        title = card.get("content", {}).get("title", "")
        if key != f"#{number}" and title.startswith(f"[{defect['key']}]"):
            raise ValueError("Conflicting QA board issue")
    if number is None:
        return None, None
    issue = _issue(defect, number)
    item = current.get(f"#{number}")
    if item and (item.get("isArchived") or item.get("content", {}).get("id") != issue["node_id"]
                 or any(item["fields"].get(k) not in (None, "", v) for k, v in _identity(defect).items())):
        raise ValueError("QA board identity conflicts with the confirmed defect")
    return issue, item


def issue_number(defect):
    current = inventory(inspect()["qa"])
    issue, _ = _binding(defect, current)
    if issue:
        return issue["number"]
    run = current.get(defect["ref"])
    link = URL
    if run and run["fields"].get("Kind") == "Run" and run["fields"].get("Run") == defect["ref"]:
        link += f"?pane=issue&itemId={int(run['fullDatabaseId'])}"
    body = (f"{_heading(defect)}{defect['severity']} · **Priority** {defect['priority']}\n\n"
            f"Restricted run reference {defect['ref']}. [Private QA workspace]({link}). "
            "Use the case procedure and redacted evidence in the QA workspace. "
            "Record the containment, change and retest references before closure. Keep personal data and raw logs out of this issue.\n\n"
            f"[Traceability]({BASE}/blob/main/docs/qa/traceability.csv) · [Test procedure]({BASE}/blob/main/docs/qa/execution.md)")
    return api(f"repos/{REPO}/issues", dict(title=_title(defect),
                                         body=body, labels=["qa-defect"]), "POST")["number"]
