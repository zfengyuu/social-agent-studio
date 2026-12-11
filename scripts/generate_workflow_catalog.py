import argparse
import json
import re
from pathlib import Path

EXPECTED_IDS = tuple(f"W{number:03}" for number in range(1, 58))
PLATFORMS = {
    "facebook",
    "tiktok",
    "youtube",
    "threads",
    "instagram",
    "x",
    "reddit",
    "whatsapp",
    "google_flow",
}
PLATFORM_TITLE = {
    "facebook": "Facebook",
    "tiktok": "TikTok",
    "youtube": "YouTube",
    "threads": "Threads",
    "instagram": "Instagram",
    "x": "X",
    "reddit": "Reddit",
    "whatsapp": "WhatsApp",
    "google_flow": "Google Flow",
}
CATEGORIES = {"publish", "engage", "browse", "inbox", "account", "media"}
STATUSES = {"TODO", "IN_PROGRESS", "REVIEW", "DONE", "BLOCKED", "DEFERRED"}


def _field(frontmatter: str, key: str, source: Path) -> str:
    match = re.search(rf"^{re.escape(key)}:\s*(.*?)\s*$", frontmatter, re.MULTILINE)
    if not match or not match.group(1):
        raise ValueError(f"{source}: missing {key}")
    return match.group(1)


def _section(content: str, heading: str, source: Path) -> str:
    match = re.search(
        rf"^## {re.escape(heading)}\s*\n(.*?)(?=^## |\Z)",
        content,
        re.MULTILINE | re.DOTALL,
    )
    if not match:
        raise ValueError(f"{source}: missing section {heading}")
    paragraphs = [part.strip() for part in re.split(r"\n\s*\n", match.group(1)) if part.strip()]
    return re.sub(r"^(Observed reference:\s*)", "", paragraphs[0]).strip()


def _dependencies(frontmatter: str, source: Path) -> list[str]:
    raw = _field(frontmatter, "depends_on", source)
    if not (raw.startswith("[") and raw.endswith("]")):
        raise ValueError(f"{source}: depends_on must be a bracketed list")
    values = [part.strip() for part in raw[1:-1].split(",") if part.strip()]
    if any(not re.fullmatch(r"F\d{2}-\d{2}", value) for value in values):
        raise ValueError(f"{source}: invalid dependency ID")
    return values


def load_catalog(root: Path) -> list[dict[str, object]]:
    phase = root / "docs/phases/P05"
    files = sorted(phase.glob("W[0-9][0-9][0-9].md"))
    entries: list[dict[str, object]] = []
    seen: set[str] = set()
    for source in files:
        content = source.read_text(encoding="utf-8")
        header = re.match(r"\A---\n(.*?)\n---\n", content, re.DOTALL)
        if not header:
            raise ValueError(f"{source}: missing YAML frontmatter")
        frontmatter = header.group(1)
        workflow_id = _field(frontmatter, "id", source)
        if workflow_id in seen:
            raise ValueError(f"{source}: duplicate workflow ID {workflow_id}")
        seen.add(workflow_id)
        if not re.fullmatch(r"W\d{3}", workflow_id):
            raise ValueError(f"{source}: invalid workflow ID {workflow_id}")
        title_match = re.search(r"^# (W\d{3} - .+)$", content, re.MULTILINE)
        if not title_match or not title_match.group(1).startswith(f"{workflow_id} - "):
            raise ValueError(f"{source}: H1 title does not match {workflow_id}")
        platform = _field(frontmatter, "platform", source)
        if platform not in PLATFORMS:
            raise ValueError(f"{source}: unsupported platform {platform}")
        title_platform = title_match.group(1).split(" - ", 1)[1].split(":", 1)[0]
        if PLATFORM_TITLE[platform] != title_platform:
            raise ValueError(f"{source}: platform does not match title")
        category = _field(frontmatter, "catalog_category", source)
        if category not in CATEGORIES:
            raise ValueError(f"{source}: unsupported catalog_category {category}")
        status = _field(frontmatter, "status", source)
        if status not in STATUSES:
            raise ValueError(f"{source}: unsupported status {status}")
        entries.append(
            {
                "id": workflow_id,
                "title": title_match.group(1).split(" - ", 1)[1],
                "platform": platform,
                "catalogCategory": category,
                "status": status,
                "dependsOn": _dependencies(frontmatter, source),
                "objective": _section(content, "Objective and UX", source),
                "safeguards": _section(content, "Scope and safeguards", source),
                "sourcePath": f"docs/phases/P05/{source.name}",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": False,
                },
            }
        )
    actual = tuple(entry["id"] for entry in entries)
    if actual != EXPECTED_IDS:
        raise ValueError("workflow references must contain each ID W001 through W057 exactly once")
    return entries


def render_catalog(root: Path) -> str:
    return json.dumps(load_catalog(root), ensure_ascii=False, indent=2) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--output", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    output = args.output or root / "src-tauri/resources/workflow_catalog.json"
    expected = render_catalog(root)
    if args.check:
        actual = output.read_text(encoding="utf-8") if output.exists() else ""
        if actual != expected:
            print(f"{output} is missing or stale; run python3 scripts/generate_workflow_catalog.py")
            return 1
        print(f"workflow catalog is current ({len(load_catalog(root))} entries)")
        return 0
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(expected, encoding="utf-8")
    print(f"wrote {len(load_catalog(root))} workflow catalog entries to {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
