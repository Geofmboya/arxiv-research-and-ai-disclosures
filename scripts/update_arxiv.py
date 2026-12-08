"""Refresh the public all-arXiv metadata index and validate any manual reviews."""
import argparse
from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
import re
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET

FIRST_DAY = date(2026, 12, 4)
ENDPOINT = "https://export.arxiv.org/api/query"
PAGE_SIZE = 400
DAYS_OVERLAP = 5
NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "arxiv": "http://arxiv.org/schemas/atom",
    "os": "http://a9.com/-/spec/opensearch/1.1/",
}
IDENTIFIER = re.compile(r"(\d{4}\.\d{4,5})(v[1-9]\d*)?")
METADATA_HINT = re.compile(
    r"\b(?:AI[ -](?:disclos\w+|assistance|assisted|usage|declaration|statement|tools?)"
    r"|generative AI|use of AI|large language models?|ChatGPT|OpenAI|Claude (?:Opus|Sonnet|Haiku)"
    r"|GPT[ -]?[3456](?:\.\d+)?|GitHub Copilot)\b", re.IGNORECASE
)
DATA = Path(__file__).resolve().parents[1] / "site" / "data"
REVIEW_STATUSES = {"Use disclosed", "Non-use stated", "No statement located", "Ambiguous"}


def stamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def atom_text(node, path):
    return " ".join((node.findtext(path, default="", namespaces=NS)).split())


def paper_from_atom(entry):
    match = IDENTIFIER.fullmatch(atom_text(entry, "atom:id").rsplit("/", 1)[-1])
    if not match:
        raise ValueError(f"Unexpected arXiv entry {atom_text(entry, 'atom:id')!r}")
    ident, version = match.groups()
    categories = [node.attrib["term"] for node in entry.findall("atom:category", NS)]
    primary = entry.find("arxiv:primary_category", NS)
    published = stamp(atom_text(entry, "atom:published")).isoformat()
    revised = stamp(atom_text(entry, "atom:updated")).isoformat()
    title = atom_text(entry, "atom:title")
    if not title:
        raise ValueError(f"Missing title for {ident}")
    fields = {"title": title, "abstract": atom_text(entry, "atom:summary"), "Comments": atom_text(entry, "arxiv:comment")}
    hints = [name for name, value in fields.items() if METADATA_HINT.search(value)]
    return {
        "id": ident,
        "version": version or "",
        "title": title,
        "authors": [atom_text(node, "atom:name") for node in entry.findall("atom:author", NS)],
        "primary_category": primary.get("term", "") if primary is not None else "",
        "categories": categories,
        "published_utc": published,
        "updated_utc": revised,
        "abstract": fields["abstract"],
        "metadata_hints": hints,
    }


class Arxiv:
    def __init__(self):
        self.last_request = None

    def get(self, parameters):
        request = Request(ENDPOINT + "?" + urlencode(parameters), headers={
            "User-Agent": "arxiv-paper-tracker/2.0 (daily public metadata index)",
            "Accept": "application/atom+xml",
        })
        for attempt in range(3):
            if self.last_request is not None:
                time.sleep(max(0, 3.1 - (time.monotonic() - self.last_request)))
            self.last_request = time.monotonic()
            try:
                with urlopen(request, timeout=35) as response:
                    return ET.fromstring(response.read())
            except (URLError, TimeoutError) as exc:
                if isinstance(exc, HTTPError) and exc.code not in {429, 500, 502, 503, 504}:
                    raise
                if attempt == 2:
                    raise
                time.sleep(15 * (attempt + 1))

    def papers(self, first, last):
        cursor = 0
        expected = None
        unique = set()
        date_range = f"{first:%Y%m%d}0000 TO {last:%Y%m%d}2359"
        while True:
            feed = self.get({
                "search_query": f"submittedDate:[{date_range}]",
                "start": cursor,
                "max_results": PAGE_SIZE,
                "sortBy": "submittedDate",
                "sortOrder": "ascending",
            })
            total = int(atom_text(feed, "os:totalResults"))
            returned_cursor = int(atom_text(feed, "os:startIndex"))
            if expected is None:
                expected = total
            if total != expected or returned_cursor != cursor:
                raise RuntimeError("arXiv results changed during pagination. Rerun the workflow.")
            entries = feed.findall("atom:entry", NS)
            if len(entries) != min(PAGE_SIZE, total - cursor):
                raise RuntimeError("arXiv returned an incomplete page. Rerun the workflow.")
            for entry in entries:
                paper = paper_from_atom(entry)
                if paper["id"] in unique or not first <= stamp(paper["published_utc"]).date() <= last:
                    raise RuntimeError(f"Unstable arXiv result {paper['id']}. Rerun the workflow.")
                unique.add(paper["id"])
                yield paper
            cursor += len(entries)
            if cursor >= total:
                break


def validate_reviews(reviews, papers):
    if not isinstance(reviews, dict):
        raise ValueError("Reviews must be a JSON object keyed by arXiv ID.")
    for ident, review in reviews.items():
        if ident not in papers:
            raise ValueError(f"Review refers to unknown paper {ident}.")
        if review.get("status") not in REVIEW_STATUSES:
            raise ValueError(f"Invalid review status for {ident}.")
        if not re.fullmatch(r"v[1-9]\d*", review.get("version", "")):
            raise ValueError(f"Review must identify the arXiv version for {ident}.")
        page = review.get("pdf_page")
        if page is not None and (type(page) is not int or page < 1):
            raise ValueError(f"Invalid PDF page for {ident}.")
        if not review.get("note", "").strip():
            raise ValueError(f"Review must include a summary or location note for {ident}.")


def week_start(day):
    return (day - timedelta(days=day.weekday())).isoformat()


def write_json(path, value):
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n"
    if path.exists() and path.read_text(encoding="utf-8") == encoded:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as output:
        output.write(encoded)
    Path(output.name).replace(path)


def refresh(first_override=None):
    now = datetime.now(timezone.utc)
    path = DATA / "papers.json"
    week_dir = DATA / "weeks"
    prior = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    reviews = json.loads((DATA / "reviews.json").read_text(encoding="utf-8"))
    weeks = {week["start"]: week["count"] for week in prior.get("weeks", [])}
    loaded = {}

    def load_week(key):
        if key not in loaded:
            source = week_dir / f"{key}.json"
            rows = json.loads(source.read_text(encoding="utf-8")) if key in weeks else []
            loaded[key] = {paper["id"]: paper for paper in rows}
        return loaded[key]

    # On upgrade, backfill all dates covered by the former subject-only index.
    migrating = "papers" in prior
    start = now.date() - timedelta(days=DAYS_OVERLAP - 1)
    if prior.get("last_checked_utc") and not migrating:
        start = min(start, stamp(prior["last_checked_utc"]).date() - timedelta(days=2))
    if migrating:
        start = FIRST_DAY
        for paper in prior["papers"]:
            load_week(week_start(stamp(paper["published_utc"]).date()))[paper["id"]] = paper
    start = max(first_override or start, FIRST_DAY)
    if first_override and first_override > now.date():
        raise ValueError("The requested start date is in the future.")

    client = Arxiv()
    retrieved = 0
    first = start
    while first <= now.date():
        last = min(first + timedelta(days=1), now.date())
        for paper in client.papers(first, last):
            bucket = load_week(week_start(stamp(paper["published_utc"]).date()))
            existing = bucket.get(paper["id"])
            if not existing or paper["updated_utc"] >= existing["updated_utc"]:
                bucket[paper["id"]] = paper
            retrieved += 1
        first = last + timedelta(days=1)

    if not isinstance(reviews, dict):
        raise ValueError("Reviews must be a JSON object keyed by arXiv ID.")
    identified = {ident for bucket in loaded.values() for ident in reviews.keys() & bucket.keys()}
    if identified != reviews.keys():
        for key in weeks.keys() - loaded.keys():
            rows = json.loads((week_dir / f"{key}.json").read_text(encoding="utf-8"))
            identified.update(paper["id"] for paper in rows if paper["id"] in reviews)
            if identified == reviews.keys():
                break
    validate_reviews(reviews, identified)

    # Publish the manifest only after the complete refresh has been validated.
    week_dir.mkdir(exist_ok=True)
    for key, bucket in loaded.items():
        ordered = sorted(bucket.values(), key=lambda p: (p["published_utc"], p["id"]), reverse=True)
        if ordered:
            write_json(week_dir / f"{key}.json", ordered)
            weeks[key] = len(ordered)
    result = {
        "last_checked_utc": now.isoformat(timespec="seconds"),
        "weeks": [{"start": key, "count": weeks[key]} for key in sorted(weeks, reverse=True)],
    }
    write_json(path, result)
    print(f"Checked arXiv from {start.isoformat()} UTC. Retrieved {retrieved} records. Index contains {sum(weeks.values())} papers.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from", type=date.fromisoformat, dest="first", help="Override the UTC start day, YYYY-MM-DD, on or after 2026-12-04.")
    refresh(parser.parse_args().first)
