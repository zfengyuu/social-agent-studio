from pathlib import Path
from collections import Counter
import re

ROOT = Path(__file__).resolve().parents[1]
PHASE_NAMES = {
    "P00": "Foundation",
    "P01": "Profiles and browser",
    "P02": "Automation runtime",
    "P03": "AI and knowledge",
    "P04": "Facebook pilot and content",
    "P05": "Expansion and ads",
    "P06": "Advanced operations",
}
rows = {}
for path in sorted((ROOT / "docs/phases").glob("P*/*.md")):
    text = path.read_text(encoding="utf-8")
    match = re.match(r"^---\n(.*?)\n---\n# (.*?)\n", text, re.S)
    if not match:
        continue
    metadata = dict(line.split(": ", 1) for line in match.group(1).splitlines())
    objective_match = re.search(r"^## Objective and UX\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    objective = " ".join(line.strip() for line in objective_match.group(1).splitlines() if line.strip()) if objective_match else "See the feature specification."
    dependencies = [item.strip() for item in metadata["depends_on"].strip("[]").split(",") if item.strip()]
    title = match.group(2).split(" - ", 1)[-1]
    rows[metadata["id"]] = {
        "phase": metadata["phase"],
        "status": metadata["status"],
        "title": title,
        "objective": objective.replace("|", "\\|"),
        "dependencies": dependencies,
        "path": path.relative_to(ROOT / "docs").as_posix(),
    }

pending = {feature_id: row for feature_id, row in rows.items() if row["status"] != "DONE"}
counts = Counter("core" if feature_id.startswith("F") else "workflow" for feature_id in pending)
lines = [
    "# UI và chức năng chưa hoàn tất",
    "",
    "**Ngày rà soát:** 2026-12-13",
    "**Mục đích:** một danh sách duy nhất để thấy màn hình nào chỉ có giao diện xem trước và các chức năng nào còn chờ implement/acceptance.",
    "",
    "## Phạm vi UI đã bổ sung",
    "",
    "Mười route trước đây dùng chung placeholder đã được thiết kế thành các màn hình riêng: Inbox, Content, Posts, Analysis, Agent, Office, Brain, Products, Skills và Ads. Toàn bộ 25 route điều hướng/chi tiết hiện dùng page frame và nhịp spacing thống nhất theo ADR-050; các trang vẫn giữ bố cục tác vụ riêng. Mười màn hình trên vẫn là UI preview theo ADR-023; các feature frontmatter vẫn giữ trạng thái BLOCKED/DEFERRED/IN_PROGRESS. “Có màn hình” không đồng nghĩa “đã hoạt động”. Không có dữ liệu mạng, gửi tin, xuất bản, chạy agent, lưu nháp, chạy quảng cáo hay chi tiêu nào được giả lập thành thành công.",
    "",
    "| Màn hình | Feature scope | Chức năng đang chờ nối hoặc nghiệm thu |",
    "|---|---|---|",
    "| Inbox | F04-10, F04-11 | Hội thoại thật, handoff khóa quyền AI, gửi reply, CRM/consent/retention và export được cấp quyền. |",
    "| Content | F04-04, F05-01 | Draft lưu bền vững và revision bất biến, xác thực/đính kèm media, import folder và quản lý inventory. |",
    "| Posts | F04-09 | Calendar/history từ dữ liệu thật, local schedule có worker, publish state xác thực và liên kết run evidence. |",
    "| Analysis | F04-03 | Đọc nguồn được cấp quyền, phân tích có citation, uncertainty và facts được duyệt; không có metrics demo giả. |",
    "| Agent | F03-06 | Provider-backed chat được lưu, validated plans, allowlisted tools, run/cancel và job status thật. |",
    "| Office | F06-02 | Role/task state lấy từ queue thật, permission scope và multi-agent coordination. |",
    "| Brain | F03-02, F06-01 | Company profile và memory lưu theo revision, approval, source/provenance, undo và deletion. |",
    "| Products | F03-03 | Product/FAQ/keyword/media data lưu revision; draft price không được dùng làm fact. |",
    "| Skills | F03-08 | Skill versioning, approval/rollback và enablement theo tool permissions. |",
    "| Ads | F05-09, F05-10, F05-11 | Draft persistence, Meta reporting, paused resources và activation guard; mọi external activation/spend vẫn gated. |",
    "",
    "Các nút hành động bên ngoài và thao tác yêu cầu persistence phải disabled hoặc hiện rõ là chưa kết nối. Filter/tab/form state chỉ chạy trong màn hình. Nội dung ví dụ phải được gắn nhãn sample/preview; metric hoặc trạng thái thật không được bịa.",
    "",
    "### Verification và performance snapshot",
    "",
    "- `npm test -- --reporter=dot`: 29 test files, 208 tests passed.",
    "- `node scripts/e2e-ui-previews.mjs`: 10/10 preview routes and their local tab/filter/form interactions passed; the all-route smoke resolved 25 navigation/detail routes; disabled-write checks passed; 0 browser errors and 0 external requests.",
    "- Build output: entry chunk 490.65 kB raw / 154.22 kB gzip; stylesheet 88.10 kB raw / 14.95 kB gzip. Each preview route remains code-split (5.31–20.95 kB raw in this build).",
    "- Route-open timing in the final E2E run was 315–803 ms on local Chromium; this is a smoke measurement, not a release performance threshold or a native app benchmark.",
    "",
    "## Tất cả feature chưa hoàn tất theo frontmatter",
    "",
    f"Roadmap có **{counts['core']} feature chính** và **{counts['workflow']} workflow reference** chưa DONE. Bảng sau được tổng hợp từ per-feature frontmatter; trạng thái và dependency chính thức vẫn ở từng feature file và `docs/ROADMAP.md`.",
]
for phase, name in PHASE_NAMES.items():
    phase_rows = [(feature_id, row) for feature_id, row in sorted(pending.items()) if row["phase"] == phase]
    lines += ["", f"### {phase} — {name}", ""]
    if not phase_rows:
        lines.append("Không còn feature chờ trong phase này.")
        continue
    lines += [
        "| ID | Feature | Status | Dependency chưa DONE | Chức năng / lý do còn chờ |",
        "|---|---|---|---|---|",
    ]
    for feature_id, row in phase_rows:
        unresolved = [dep for dep in row["dependencies"] if rows[dep]["status"] != "DONE"]
        dependencies = ", ".join(unresolved) if unresolved else "—"
        lines.append(f"| {feature_id} | [{row['title']}]({row['path']}) | {row['status']} | {dependencies} | {row['objective']} |")

lines += [
    "",
    "## Cách xử lý backlog",
    "",
    "- Không đánh dấu DONE chỉ vì màn hình đã được vẽ hoặc UI preview test đã qua.",
    "- Mỗi feature phải giải quyết dependency theo thứ tự, hoàn thành backend/persistence/authorization tương ứng, rồi chạy đầy đủ acceptance criteria tại feature doc.",
    "- Khi một acceptance/verification check thất bại, ghi command, observed result, root cause, remediation và retest outcome ngay trong feature doc; giữ failure chưa xử lý ở trạng thái nhìn thấy được.",
    "- Sau mỗi thay đổi status, cập nhật feature frontmatter rồi chạy `python3 scripts/track.py` để đồng bộ `docs/ROADMAP.md` và `python3 scripts/generate-ui-gaps.py` để làm mới danh sách này.",
    "- Social/ads external write cần actor-target authorization rõ ràng; ads activation cần exact approved spend scope. Không dùng preview để chứng minh một platform/API action đã chạy.",
]
(ROOT / "docs/UI_FUNCTIONALITY_GAPS.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
print(f"Updated docs/UI_FUNCTIONALITY_GAPS.md: {counts['core']} core features and {counts['workflow']} workflow references are not DONE.")
