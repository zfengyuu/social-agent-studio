# UI và chức năng chưa hoàn tất

**Ngày rà soát:** 2026-12-13
**Mục đích:** một danh sách duy nhất để thấy màn hình nào chỉ có giao diện xem trước và các chức năng nào còn chờ implement/acceptance.

## Phạm vi UI đã bổ sung

Mười route trước đây dùng chung placeholder đã được thiết kế thành các màn hình riêng: Inbox, Content, Posts, Analysis, Agent, Office, Brain, Products, Skills và Ads. Toàn bộ 25 route điều hướng/chi tiết hiện dùng page frame và nhịp spacing thống nhất theo ADR-050; các trang vẫn giữ bố cục tác vụ riêng. Mười màn hình trên vẫn là UI preview theo ADR-023; các feature frontmatter vẫn giữ trạng thái BLOCKED/DEFERRED/IN_PROGRESS. “Có màn hình” không đồng nghĩa “đã hoạt động”. Không có dữ liệu mạng, gửi tin, xuất bản, chạy agent, lưu nháp, chạy quảng cáo hay chi tiêu nào được giả lập thành thành công.

| Màn hình | Feature scope | Chức năng đang chờ nối hoặc nghiệm thu |
|---|---|---|
| Inbox | F04-10, F04-11 | Hội thoại thật, handoff khóa quyền AI, gửi reply, CRM/consent/retention và export được cấp quyền. |
| Content | F04-04, F05-01 | Draft lưu bền vững và revision bất biến, xác thực/đính kèm media, import folder và quản lý inventory. |
| Posts | F04-09 | Calendar/history từ dữ liệu thật, local schedule có worker, publish state xác thực và liên kết run evidence. |
| Analysis | F04-03 | Đọc nguồn được cấp quyền, phân tích có citation, uncertainty và facts được duyệt; không có metrics demo giả. |
| Agent | F03-06 | Provider-backed chat được lưu, validated plans, allowlisted tools, run/cancel và job status thật. |
| Office | F06-02 | Role/task state lấy từ queue thật, permission scope và multi-agent coordination. |
| Brain | F03-02, F06-01 | Company profile và memory lưu theo revision, approval, source/provenance, undo và deletion. |
| Products | F03-03 | Product/FAQ/keyword/media data lưu revision; draft price không được dùng làm fact. |
| Skills | F03-08 | Skill versioning, approval/rollback và enablement theo tool permissions. |
| Ads | F05-09, F05-10, F05-11 | Draft persistence, Meta reporting, paused resources và activation guard; mọi external activation/spend vẫn gated. |

Các nút hành động bên ngoài và thao tác yêu cầu persistence phải disabled hoặc hiện rõ là chưa kết nối. Filter/tab/form state chỉ chạy trong màn hình. Nội dung ví dụ phải được gắn nhãn sample/preview; metric hoặc trạng thái thật không được bịa.

### Verification và performance snapshot

- `npm test -- --reporter=dot`: 29 test files, 208 tests passed.
- `node scripts/e2e-ui-previews.mjs`: 10/10 preview routes and their local tab/filter/form interactions passed; the all-route smoke resolved 25 navigation/detail routes; disabled-write checks passed; 0 browser errors and 0 external requests.
- Build output: entry chunk 490.65 kB raw / 154.22 kB gzip; stylesheet 88.10 kB raw / 14.95 kB gzip. Each preview route remains code-split (5.31–20.95 kB raw in this build).
- Route-open timing in the final E2E run was 315–803 ms on local Chromium; this is a smoke measurement, not a release performance threshold or a native app benchmark.

## Tất cả feature chưa hoàn tất theo frontmatter

Roadmap có **36 feature chính** và **57 workflow reference** chưa DONE. Bảng sau được tổng hợp từ per-feature frontmatter; trạng thái và dependency chính thức vẫn ở từng feature file và `docs/ROADMAP.md`.

### P00 — Foundation

Không còn feature chờ trong phase này.

### P01 — Profiles and browser

Không còn feature chờ trong phase này.

### P02 — Automation runtime

Không còn feature chờ trong phase này.

### P03 — AI and knowledge

| ID | Feature | Status | Dependency chưa DONE | Chức năng / lý do còn chờ |
|---|---|---|---|---|
| F03-01 | [Model provider configuration](phases/P03/F03-01.md) | IN_PROGRESS | — | Set one provider, model, test connection, display errors and usage. |
| F03-02 | [Company profile and rules](phases/P03/F03-02.md) | BLOCKED | F03-01 | Company form, tone, contacts, policies; save draft then approve. |
| F03-03 | [Product knowledge and FAQ](phases/P03/F03-03.md) | BLOCKED | F03-02 | Product list, facts/prices, FAQ, keywords, images, pending questions; approve revision. |
| F03-04 | [Document ingestion](phases/P03/F03-04.md) | BLOCKED | F03-03 | Import text/file and approved public URL; preview extracted text and source. |
| F03-05 | [Knowledge search and global data search](phases/P03/F03-05.md) | BLOCKED | F03-04 | Search profile, job, content and approved knowledge; show source and link. |
| F03-06 | [Agent chat and plans](phases/P03/F03-06.md) | BLOCKED | F03-01, F03-03 | Chat, plan review, run status and cancel; read/draft modes first. |
| F03-07 | [Tool registry and permissions](phases/P03/F03-07.md) | BLOCKED | F03-06 | Manage read, draft and write rights; show tool calls and approval requirement. |
| F03-08 | [Skills manager](phases/P03/F03-08.md) | BLOCKED | F03-07 | Create/edit skill, compare versions, approve update, enable/disable. |
| F03-09 | [Web search connector](phases/P03/F03-09.md) | BLOCKED | F03-07, F03-04 | Optional search provider; show result URL, date and source snippets. |

### P04 — Facebook pilot and content

| ID | Feature | Status | Dependency chưa DONE | Chức năng / lý do còn chờ |
|---|---|---|---|---|
| F04-02 | [Read Facebook Page posts and comments](phases/P04/F04-02.md) | BLOCKED | — | On a manually linked, locally read-ready Facebook Page, let the user provide a Page access token in a masked field and explicitly read a bounded page of posts. The user may then request top-level comments for a post returned by that Page read and inspect the selected source fields. No automatic requests run on page load. |
| F04-03 | [Analyze posts with citations](phases/P04/F04-03.md) | BLOCKED | F04-02, F03-03, F03-07 | Show post sources alongside topic, customer question and suggested response. |
| F04-04 | [Content studio and revisions](phases/P04/F04-04.md) | BLOCKED | F03-03 | Create/edit article, caption and reply; attach local media; preview target. |
| F04-05 | [AI writing and response drafts](phases/P04/F04-05.md) | BLOCKED | F04-04, F04-03 | Generate drafts from selected knowledge and observed posts; revise or reject. |
| F04-06 | [Approval inbox](phases/P04/F04-06.md) | BLOCKED | F04-05 | Tabs for posts and replies; inspect source, edit, approve or reject. |
| F04-07 | [Publish one Facebook Page post](phases/P04/F04-07.md) | BLOCKED | F04-06 | Select Page, approved text and one image; preflight, publish and verify permalink. |
| F04-08 | [Reply to one Facebook comment](phases/P04/F04-08.md) | BLOCKED | F04-06, F04-02 | Select actual customer comment on authorized surface; preview reply then submit. |
| F04-09 | [Publishing calendar and history](phases/P04/F04-09.md) | BLOCKED | F04-07 | List and week/month views; local schedule vs platform-confirmed; error filters. |
| F04-10 | [Inbox and human handoff](phases/P04/F04-10.md) | BLOCKED | F04-08, F04-03 | Inbox tabs AI draft, needs human, all; reply and transfer ownership. |
| F04-11 | [CRM and consent](phases/P04/F04-11.md) | BLOCKED | F04-10 | Lead record and follow-up notes; export only authorized data. |
| F04-12 | [Dashboard and organic analytics](phases/P04/F04-12.md) | BLOCKED | F04-09 | Actual jobs, profile health, posts, observed metrics; filters by period/platform. |
| F04-13 | [Pilot acceptance gate](phases/P04/F04-13.md) | BLOCKED | F04-07, F04-08, F04-12, F03-06 | Two profiles; read, draft, approve, publish and reply; record observed evidence. |

### P05 — Expansion and ads

| ID | Feature | Status | Dependency chưa DONE | Chức năng / lý do còn chờ |
|---|---|---|---|---|
| F05-01 | [Content folder library](phases/P05/F05-01.md) | BLOCKED | F04-13 | Import local content folders, media, captions; shared or per profile; inventory states. |
| F05-02 | [Personal and group publishing](phases/P05/F05-02.md) | BLOCKED | F04-13 | Choose explicit authorized destination and identity, preview; check group rules. |
| F05-03 | [Group research and review](phases/P05/F05-03.md) | BLOCKED | F04-13 | Import or discover relevant permitted groups, score with reason, manually approve targets. |
| F05-04 | [Multi-platform adapter foundation](phases/P05/F05-04.md) | BLOCKED | F04-13 | Platform capability matrix and account setup flows for TikTok, YouTube, Threads, Instagram, X, Reddit, WhatsApp. |
| F05-05 | [Platform native scheduling](phases/P05/F05-05.md) | BLOCKED | F04-09, F05-04 | Select native scheduler where permitted; show platform confirmation separately. |
| F05-06 | [Telegram notification connector](phases/P05/F05-06.md) | BLOCKED | F04-13 | Configure bot/chat, send test, choose event types; read-only status messages initially. |
| F05-07 | [AI media generation](phases/P05/F05-07.md) | BLOCKED | F04-04, F03-01 | Choose approved image provider, prompt and reference images; preview before attach. |
| F05-08 | [WordPress connector](phases/P05/F05-08.md) | BLOCKED | F05-04 | Add site, least-privilege application password, test, create draft; publish with approval. |
| F05-09 | [Ads local draft studio](phases/P05/F05-09.md) | BLOCKED | F04-13 | Preview creative, objective, ad account, audience, currency, budget, schedule; no activation. |
| F05-10 | [Meta Ads reporting and paused resources](phases/P05/F05-10.md) | BLOCKED | F05-09 | Connect permitted account, import metrics, create reviewed PAUSED resources. |
| F05-11 | [Ads activation guard](phases/P05/F05-11.md) | BLOCKED | F05-10 | Show exact account, creative, budget, dates and approval before activation. |
| W001 | [Facebook: Xuất bản bài AI đã duyệt vào group theo sản phẩm](phases/P05/W001.md) | BLOCKED | F04-13, F05-02 | Observed reference: Chọn hồ sơ sản phẩm, số bài tối đa mỗi lượt và trần bài trên mỗi group trong bảy ngày; lấy nội dung từ hàng đợi được duyệt. |
| W002 | [Facebook: Đăng status từ kho file](phases/P05/W002.md) | BLOCKED | F04-13, F05-01 | Observed reference: Chọn thư mục dùng chung hoặc riêng từng profile, xem tồn kho; có tùy chọn chia sẻ sang nhóm đã tham gia. Mô tả form nêu mỗi lượt dùng một caption rồi chuyển sang khu vực đã dùng. |
| W003 | [Facebook: Đăng nội dung vào danh sách group chỉ định](phases/P05/W003.md) | BLOCKED | F04-13, F05-02 | Observed reference: Nhận nội dung gõ tay hoặc file văn bản, danh sách nhóm, ảnh/video; chia nhóm tuần tự hoặc theo tài khoản đã tham gia; có nguồn nhập từ kho group. |
| W004 | [Facebook: Đăng nội dung AI đã duyệt lên trang cá nhân](phases/P05/W004.md) | BLOCKED | F04-13, F05-02 | Observed reference: Chọn sản phẩm, giới hạn số bài/lượt; có lựa chọn chia sẻ bài sang nhóm đã tham gia. |
| W005 | [Facebook: Dùng danh tính Page đăng vào group theo link](phases/P05/W005.md) | BLOCKED | F04-13, F05-02 | Observed reference: Chọn Page do tài khoản quản lý, tập nhóm, nguồn caption và media; có cách phân phối nhóm giữa các tài khoản. |
| W006 | [Facebook: Đưa bài AI đã duyệt lên tường Page](phases/P05/W006.md) | BLOCKED | F04-13 | Observed reference: Chọn sản phẩm và Page, số bài/lượt; giao diện có lựa chọn chia sẻ tiếp vào nhóm. |
| W007 | [Facebook: Dùng Page đưa bài AI đã duyệt vào group](phases/P05/W007.md) | BLOCKED | F04-13, F05-02 | Observed reference: Chọn sản phẩm, Page, lượng bài mỗi lượt và tần suất tối đa của từng nhóm. |
| W008 | [Facebook: Vận hành kho bài riêng cho từng Page](phases/P05/W008.md) | BLOCKED | F04-13, F05-01 | Observed reference: Quét Page thuộc profile, bật/tắt từng Page, chọn nguồn caption, đọc thư mục ảnh/video/album và cấu hình lịch riêng; chi tiết tại mục 5. |
| W009 | [Facebook: AI phản hồi bình luận bằng danh tính Page](phases/P05/W009.md) | BLOCKED | F04-13 | Observed reference: Form mô tả mở hộp thư Business Suite; chọn Page, nhận biết sản phẩm, giới hạn bài cần xem, số phản hồi, độ mới của bình luận và chế độ tạo nháp. |
| W010 | [Facebook: AI chăm sóc Messenger của Page](phases/P05/W010.md) | BLOCKED | F04-13, F04-10 | Observed reference: Chọn Page và sản phẩm hoặc nhận biết sản phẩm tự động; giới hạn khách/vòng, phút chạy, tuổi tin nhắn; có câu trả lời khi nhận số điện thoại và khi chuyển cho người phụ trách. |
| W011 | [Facebook: Hẹn bài Fanpage từ thư mục với mô tả vẫn lên khi tắt máy](phases/P05/W011.md) | BLOCKED | F04-13, F05-05 | Observed reference: Tên mẫu xác nhận ý định chức năng; biểu mẫu quan sát chưa đủ để xác nhận trường lịch, giao thức hoặc cơ chế lưu lịch từ xa. |
| W012 | [Facebook: Tham gia group dưới danh tính Page](phases/P05/W012.md) | BLOCKED | F04-13, F05-02 | Observed reference: Chọn Page, nhóm từ kho hoặc danh sách link, số nhóm/ngày; có chế độ chỉ kiểm tra trạng thái. |
| W013 | [Facebook: Thực hiện hành động trên các bài Facebook chỉ định](phases/P05/W013.md) | DEFERRED | F04-13 | Observed reference: Nhận URL thủ công, file hoặc nguồn CSV; có tập câu bình luận, nút tạo bằng AI, chọn cảm xúc và bật/tắt hành động. Tên mẫu nhắc cả chia sẻ nhưng nhánh đã mở chỉ hiện rõ phản ứng và bình luận. |
| W014 | [Facebook: Duyệt bảng tin Facebook theo phiên](phases/P05/W014.md) | DEFERRED | F04-13 | Observed reference: Chỉ định số phút và tỷ lệ thích bài. Đây là mẫu được hãng xếp vào nhóm duy trì hoạt động tài khoản. |
| W015 | [Facebook: Phân tích nhu cầu trong group rồi soạn bình luận theo sản phẩm](phases/P05/W015.md) | BLOCKED | F04-13, F04-03 | Observed reference: Có từ khóa, ngưỡng phù hợp, đọc ảnh, phạm vi quét theo ngày/số bài, trần bình luận, vị trí link, khoảng quét lại và chế độ nháp. Có nhánh đọc/trả lời bình luận dưới các bài liên quan. |
| W016 | [Facebook: Phân tích và bình luận trong group nhập bằng link](phases/P05/W016.md) | BLOCKED | F04-13, F04-03 | Observed reference: Tương tự mục 15 nhưng nguồn nhóm là danh sách trực tiếp và có số nhóm mỗi tài khoản mỗi lượt. |
| W017 | [Facebook: AI trả lời bình luận liên quan tài khoản Facebook](phases/P05/W017.md) | BLOCKED | F04-13 | Observed reference: Form mô tả xử lý bình luận mới, trả lời/nhắc tên qua thông báo, nhận biết sản phẩm, giới hạn độ mới và số phản hồi; có thử nháp và lựa chọn xử lý bình luận của tài khoản nội bộ. |
| W018 | [Facebook: AI xử lý Messenger cá nhân](phases/P05/W018.md) | BLOCKED | F04-13, F04-10 | Observed reference: Đọc hội thoại và tùy chọn tin nhắn chờ; tư vấn từ sản phẩm; chuyển trường hợp không trả lời được, muốn mua hoặc khiếu nại cho người; có giới hạn thời lượng và chế độ nháp. |
| W019 | [Facebook: Phản hồi trên bài group đã được app đăng](phases/P05/W019.md) | DEFERRED | F04-13 | Observed reference: Lọc sản phẩm, chọn bài đã xuất bản, giới hạn tuổi bài, số tài khoản/bài và số bình luận mỗi lượt; có thử nháp. Đây là chức năng tương tác nhiều tài khoản được demo mô tả, chưa kiểm chứng thực tế. |
| W020 | [Facebook: Gửi Messenger theo danh sách người nhận](phases/P05/W020.md) | DEFERRED | F04-13 | Observed reference: Nhận danh sách hoặc CSV, kiểm tra mục hợp lệ, nội dung, lượng người/lượt, phân phối danh sách giữa tài khoản và khoảng nghỉ giữa tin. |
| W021 | [Facebook: Tham gia nhóm gắn với hồ sơ sản phẩm](phases/P05/W021.md) | DEFERRED | F04-13 | Observed reference: Có số tài khoản tương tác cần phân công cho mỗi nhóm, số nhóm/lượt và chế độ chỉ đọc trạng thái; tên mẫu nêu AI hỗ trợ câu hỏi tham gia. |
| W022 | [TikTok: Xuất bản video từ thư mục](phases/P05/W022.md) | BLOCKED | F05-04, F05-01 | Observed reference: Dùng kho chung hoặc riêng theo profile, theo dõi số bài còn lại, mở kho và tạo cấu trúc mẫu. |
| W023 | [TikTok: Duyệt luồng For You theo phiên](phases/P05/W023.md) | DEFERRED | F05-04 | Observed reference: Điều chỉnh thời lượng và tỷ lệ thả tim video. |
| W024 | [TikTok: Tương tác video từ danh sách URL](phases/P05/W024.md) | DEFERRED | F05-04 | Observed reference: Chọn thích, bình luận, lưu; nhận link và tập câu bình luận từ ô nhập hoặc file, có nguồn CSV. |
| W025 | [TikTok: AI trả lời bình luận dưới video của tài khoản](phases/P05/W025.md) | BLOCKED | F05-04 | Observed reference: Chọn số video mới cần kiểm tra, tuổi bình luận và lượng phản hồi; nhận biết sản phẩm, bỏ qua một số phản hồi trùng/nội bộ theo mô tả form; có chế độ nháp. |
| W026 | [TikTok: Bình luận trong buổi phát trực tiếp](phases/P05/W026.md) | DEFERRED | F05-04 | Observed reference: Đầu vào là URL LIVE đang hoạt động và tập câu bình luận; chưa thấy cấu hình đầy đủ mọi tình huống buổi live kết thúc. |
| W027 | [YouTube: Đăng video từ kho lên kênh](phases/P05/W027.md) | BLOCKED | F05-04, F05-01 | Observed reference: Có công khai/không công khai/riêng tư, lựa chọn hẹn trong Studio, tag, playlist, thông báo người đăng ký, khai báo nội dung AI/chỉnh sửa, nội dung trẻ em và ID kênh khi một tài khoản có nhiều kênh. |
| W028 | [YouTube: Xem và tương tác với video chỉ định](phases/P05/W028.md) | DEFERRED | F05-04 | Observed reference: Nhận URL, thời gian xem, lựa chọn thích, bình luận, đăng ký và tập câu bình luận. Form có một phần điều khiển cảm xúc dùng chung không phù hợp hoàn toàn YouTube; không suy ra nền tảng hỗ trợ những cảm xúc đó. |
| W029 | [Threads: Đăng nội dung Threads từ thư mục](phases/P05/W029.md) | BLOCKED | F05-04, F05-01 | Observed reference: Dùng kho chung hoặc riêng profile, kiểm tra hàng chờ và trạng thái file. |
| W030 | [Threads: Xuất bản bài AI đã duyệt theo sản phẩm](phases/P05/W030.md) | BLOCKED | F05-04 | Observed reference: Chọn hồ sơ sản phẩm và số bài tối đa mỗi lượt. |
| W031 | [Threads: Tương tác bài Threads theo URL](phases/P05/W031.md) | DEFERRED | F05-04 | Observed reference: Bật thích, trả lời hoặc đăng lại; nhập tập câu và có nút tạo câu bằng AI. |
| W032 | [Threads: Duyệt bảng tin Threads theo phiên](phases/P05/W032.md) | DEFERRED | F05-04 | Observed reference: Đặt thời lượng và tỷ lệ thích bài. |
| W033 | [Threads: AI trả lời dưới bài của tài khoản Threads](phases/P05/W033.md) | BLOCKED | F05-04 | Observed reference: Có giới hạn bài cần xem, số trả lời, tuổi nội dung, thử nháp và nhận diện sản phẩm; mô tả loại trừ xử lý lượt nhắc tên ngoài bài của mình. |
| W034 | [Threads: Tương tác bài Threads đã được app xuất bản](phases/P05/W034.md) | DEFERRED | F05-04 | Observed reference: Chọn sản phẩm/bài, giới hạn số tài khoản và lượt trả lời, tuổi bài; có chế độ chỉ ghi dự thảo vào nhật ký. |
| W035 | [Threads: Thu thập nội dung Threads ra CSV](phases/P05/W035.md) | BLOCKED | F05-04 | Observed reference: Chọn đọc bài theo hồ sơ, trả lời dưới bài hoặc kết quả từ khóa; danh sách đích, số mục tối đa và thư mục xuất. |
| W036 | [Instagram: Đăng ảnh, nhiều ảnh hoặc Reel từ thư mục](phases/P05/W036.md) | BLOCKED | F05-04, F05-01 | Observed reference: Chọn kho theo tài khoản hoặc kho dùng chung và kiểm tra số nội dung còn lại. |
| W037 | [Instagram: Đăng nội dung Instagram do AI soạn và đã duyệt](phases/P05/W037.md) | BLOCKED | F05-04 | Observed reference: Chọn sản phẩm và lượng bài/lượt. |
| W038 | [Instagram: Duyệt feed, Reels hoặc Story theo phiên](phases/P05/W038.md) | DEFERRED | F05-04 | Observed reference: Chọn một bề mặt hoặc kết hợp, thời lượng; có tùy chọn bình luận AI theo nội dung đang xem. |
| W039 | [Instagram: Tương tác bài Instagram từ link](phases/P05/W039.md) | DEFERRED | F05-04 | Observed reference: Bật thích, lưu, bình luận hoặc theo dõi tác giả; dùng tập câu hoặc tạo bằng AI. |
| W040 | [Instagram: AI trả lời bình luận dưới bài Instagram của mình](phases/P05/W040.md) | BLOCKED | F05-04 | Observed reference: Chọn số bài mới cần xem, số phản hồi, tuổi bình luận, nhận biết sản phẩm và thử nháp. Mô tả form có đọc lại trang để xác nhận phản hồi. |
| W041 | [Instagram: Khởi tạo phiên Threads thông qua Instagram cho nhiều profile](phases/P05/W041.md) | BLOCKED | F05-04 | Observed reference: Đây là mẫu nằm trong tab Instagram; chưa thấy các trường riêng ngoài cấu hình đợt chạy ở trạng thái khảo sát. |
| W042 | [X: Xuất bản chữ, ảnh, video hoặc chuỗi bài từ thư mục](phases/P05/W042.md) | BLOCKED | F05-04, F05-01 | Observed reference: Cho phép tách bài dài thành thread hoặc báo lỗi nếu vượt giới hạn một bài; có lựa chọn ghim bài vừa đăng. |
| W043 | [X: Đưa nội dung AI đã duyệt lên X](phases/P05/W043.md) | BLOCKED | F05-04 | Observed reference: Chọn hồ sơ sản phẩm; không thấy thêm trường riêng trong nhánh đã mở. |
| W044 | [X: Duyệt timeline X theo phiên](phases/P05/W044.md) | DEFERRED | F05-04 | Observed reference: Có thời lượng, tỷ lệ thích và chủ đề tìm bổ sung. |
| W045 | [X: Thích hoặc đăng lại bài X theo link](phases/P05/W045.md) | DEFERRED | F05-04 | Observed reference: Danh sách URL cùng lựa chọn từng loại hành động. |
| W046 | [X: Tìm bài rồi soạn phản hồi AI](phases/P05/W046.md) | BLOCKED | F05-04, F04-03 | Observed reference: Nguồn từ khóa, luồng đề xuất hoặc tài khoản đang theo dõi; chọn trả lời hay quote, số câu mỗi lượt và chế độ chỉ ghi nháp vào log. |
| W047 | [X: Quản lý bài X thuộc tài khoản](phases/P05/W047.md) | BLOCKED | F05-04 | Observed reference: Nhận danh sách URL, chọn ghim, bỏ ghim hoặc xóa. Không thực hiện các thao tác đó trong khảo sát. |
| W048 | [Reddit: Đăng bài từ thư mục tới subreddit](phases/P05/W048.md) | BLOCKED | F05-04, F05-01 | Observed reference: Mỗi bài gắn một sub; có danh sách đích dự phòng, dùng sub đã tham gia, đích hồ sơ cá nhân và ánh xạ flair theo sub. |
| W049 | [Reddit: Xuất bản bài Reddit do AI soạn và đã duyệt](phases/P05/W049.md) | BLOCKED | F05-04 | Observed reference: Chọn hồ sơ sản phẩm; các tham số xuất bản khác chưa lộ ở nhánh khảo sát. |
| W050 | [Reddit: Duyệt nội dung Reddit theo phiên](phases/P05/W050.md) | DEFERRED | F05-04 | Observed reference: Chọn Home, Popular, danh sách sub hoặc phối hợp; có thời lượng và tỷ lệ thích. |
| W051 | [Reddit: Soạn bình luận AI cho bài mới trong các sub](phases/P05/W051.md) | BLOCKED | F05-04, F04-03 | Observed reference: Danh sách sub, từ khóa, hồ sơ nội dung, số bình luận, tuổi bài; có ba chế độ: nháp, chờ duyệt hoặc đăng trực tiếp. |
| W052 | [Reddit: Tham gia subreddit theo danh sách](phases/P05/W052.md) | BLOCKED | F05-04 | Observed reference: Nhận tên hoặc link; mô tả cho phép để trống để cập nhật danh sách sub hiện có. |
| W053 | [WhatsApp: Liên kết WhatsApp Web vào profile](phases/P05/W053.md) | BLOCKED | F05-04 | Observed reference: Hỗ trợ luồng QR, tên mẫu và mô tả nhắc mã ghép thiết bị; đặt thời gian chờ, cần cửa sổ nhìn thấy để người dùng hoàn tất. |
| W054 | [WhatsApp: Gửi tin tới danh sách số điện thoại](phases/P05/W054.md) | DEFERRED | F05-04 | Observed reference: Nhập tay/CSV, nhận diện số hợp lệ, mã quốc gia, nội dung, số người/lượt, phân phối giữa tài khoản và khoảng nghỉ. |
| W055 | [WhatsApp: AI trả lời hội thoại WhatsApp](phases/P05/W055.md) | BLOCKED | F05-04, F04-10 | Observed reference: Chọn sản phẩm hoặc tự nhận biết; giới hạn khách/vòng, phút chạy và tuổi tin; thử nháp, câu xác nhận khi có số điện thoại và chuyển người xử lý. |
| W056 | [WhatsApp: Mở và đọc WhatsApp theo phiên](phases/P05/W056.md) | DEFERRED | F05-04 | Observed reference: Có thời lượng, lựa chọn đọc kênh công khai và trần kênh theo dõi mỗi ngày. |
| W057 | [Google Flow: Tạo ảnh cho bài nháp bằng profile Flow](phases/P05/W057.md) | DEFERRED | F05-07 | Observed reference: Chọn số bài/lượt, một đến bốn ảnh/bài, tỷ lệ vuông/ngang/dọc; có chế độ chỉ kiểm tra đăng nhập. Giao diện còn có tùy chọn xử lý dấu Gemini trên ảnh. Kết quả được mô tả là gắn vào bài nháp để duyệt; chưa kiểm tra tạo ảnh thật. |

### P06 — Advanced operations

| ID | Feature | Status | Dependency chưa DONE | Chức năng / lý do còn chờ |
|---|---|---|---|---|
| F06-01 | [Company memory and revision history](phases/P06/F06-01.md) | BLOCKED | F03-04, F03-08, F04-13 | Review proposed memories, pin verified facts, undo changes. |
| F06-02 | [Multi-agent roles and office](phases/P06/F06-02.md) | BLOCKED | F04-13, F03-08 | CEO/Media/Marketing/CSKH role cards; real task status; office visual optional. |
| F06-03 | [Backup restore and updates](phases/P06/F06-03.md) | BLOCKED | F04-13 | Export encrypted settings/DB/media snapshot, restore dry run, update checks. |
| F06-04 | [Commercial entitlement review](phases/P06/F06-04.md) | DEFERRED | F06-03 | Optional license, plan and billing screens only if commercial direction chosen. |

## Cách xử lý backlog

- Không đánh dấu DONE chỉ vì màn hình đã được vẽ hoặc UI preview test đã qua.
- Mỗi feature phải giải quyết dependency theo thứ tự, hoàn thành backend/persistence/authorization tương ứng, rồi chạy đầy đủ acceptance criteria tại feature doc.
- Khi một acceptance/verification check thất bại, ghi command, observed result, root cause, remediation và retest outcome ngay trong feature doc; giữ failure chưa xử lý ở trạng thái nhìn thấy được.
- Sau mỗi thay đổi status, cập nhật feature frontmatter rồi chạy `python3 scripts/track.py` để đồng bộ `docs/ROADMAP.md` và `python3 scripts/generate-ui-gaps.py` để làm mới danh sách này.
- Social/ads external write cần actor-target authorization rõ ràng; ads activation cần exact approved spend scope. Không dùng preview để chứng minh một platform/API action đã chạy.
