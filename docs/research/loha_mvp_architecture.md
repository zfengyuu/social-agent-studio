# Phụ lục kỹ thuật — MVP quản lý social bằng browser agent

**Ngày đối chiếu tài liệu: 08/12/2026.** Đây là kiến trúc đề xuất để xây sản phẩm tương tự nhu cầu đã mô tả; không phải mô tả mã nguồn hay kiến trúc nội bộ của Loha. Các tên module và quyết định triển khai dưới đây là đề xuất của chúng ta. Nguồn kỹ thuật chính thức được đánh số ở cuối tài liệu.

## 1. Chốt phạm vi đầu tiên

P0 là app Windows local với **hai Facebook browser profiles**. Luồng nghiệm thu: đọc các URL được chọn; phân tích và tạo draft; đăng **một bài Page gồm text và một ảnh**; gửi **một comment reply** tại target test đã được cấp quyền. Xác minh đúng danh tính và kết quả sau mỗi lần gửi. Thao tác ghi lên personal profile/group thuộc P1, có workflow và nghiệm thu riêng; không suy ra từ thành công trên Page.

Giao diện gồm Dashboard, Profiles, Targets, Content, Jobs, Knowledge và Settings. Chat agent và lịch chạy cùng gọi một engine công việc. P0 có company profile, brand voice, tài liệu sản phẩm, tìm kiếm từng danh sách/knowledge và lịch sử thực thi. Telegram, custom SKILL.md và Global Search xuyên app bằng Ctrl+K thuộc P1. Inbox đa kênh, nhiều phòng agent, văn phòng 3D và quảng cáo tự kích hoạt để sau.

Các chức năng quan sát được trên Loha như quyền web search/image view, memories, knowledge, file SKILL.md, duyệt tạo/sửa skill và cấu hình Telegram là đầu vào tham khảo cho roadmap. Chúng không buộc MVP phải triển khai toàn bộ ngay.

## 2. Stack và ranh giới process

| Thành phần | Đề xuất | Trách nhiệm |
|---|---|---|
| Desktop | Electron, React, TypeScript | UI, tray, onboarding, cập nhật |
| Controller | Node utility process | Quyền, scheduler, jobs, điều phối |
| Browser worker | Playwright | Mở profile, đọc DOM, thao tác, xác minh |
| Metadata | SQLite WAL | Profiles, targets, drafts, jobs, audit |
| Tìm kiếm | SQLite FTS5 | Knowledge, nội dung, công việc |
| Media/evidence | Filesystem ứng dụng | File, hash, retention, export |
| Secrets | Kho bí mật OS | Tokens, API keys, secret references |
| AI | ModelProvider | Đầu ra có schema, phân tích, viết |

Electron có utilityProcess cho Node process riêng [S2]. Renderer chỉ hiển thị UI và gọi IPC được kiểm tra; không chạy browser automation trong renderer. Bật context isolation, sandbox và giới hạn IPC theo khuyến nghị Electron [S3]. Nội dung Facebook mở trong browser worker, không được hưởng quyền của cửa sổ ứng dụng.

Playwright persistent context lưu phiên theo userDataDir. Mỗi profile có thư mục riêng; một thư mục chỉ thuộc một browser đang chạy. Không dùng Chrome profile chính của người dùng [S1]. Nếu tận dụng base quản lý profile có sẵn, bọc nó bằng BrowserProvider; phần jobs và social adapters không phụ thuộc sản phẩm đó.

SQLite WAL phù hợp dữ liệu local, nhưng chỉ có một writer đồng thời [S4]. Giữ transaction ngắn, không chờ browser/network bên trong transaction. P0 chưa cần Redis/PostgreSQL. Tokens lưu bằng cơ chế mã hóa OS; Electron hiện có safeStorage async [S6]. Browser profile chứa dữ liệu phiên riêng nên cần quyền filesystem thích hợp, không mặc định đưa vào export.

### Chọn base: tái sử dụng hay tự dựng shell

| Base | Giấy phép/ranh giới | Cách dùng trong đề xuất |
|---|---|---|
| AliasMode | App Apache-2.0; riêng AliasMode Firefox engine MPL-2.0 [S20] | Profile provider tùy chọn hoặc proof of concept nhanh; kiểm tra riêng giấy phép các engine/thành phần định đóng gói |
| FoxProfile | MIT [S21] | Base tham khảo/tái sử dụng cho quản lý profiles; đánh giá thêm công sức đóng gói và tích hợp UI |
| Playwright MCP | Apache-2.0 [S22] | Cầu nối browser tools cho agent; không thay thế social adapters, queue hay desktop UI |
| Electron UI + Playwright | Tự viết phần sản phẩm trên runtime hiện có | Chủ động một bộ cài, onboarding, schema và vòng đời jobs |

**Quyết định đề xuất:** desktop nhẹ tự dựng bằng Electron, runtime Playwright, đóng gói thành một bộ cài. Giữ AliasMode là BrowserProvider tùy chọn hoặc đường thử nghiệm nhanh. Đây là lựa chọn triển khai của chúng ta; không suy luận Loha dùng base nào. Giấy phép từng thành phần cần được giữ khi phân phối; không gộp giấy phép app và engine thành một nhãn.

## 3. Mô hình dữ liệu

| Bảng/thực thể | Trường cốt lõi | Ý nghĩa |
|---|---|---|
| Workspace | id, name, timezone | Phạm vi dữ liệu và quyền |
| BrowserProfile | id, provider, directoryRef, sessionState | Phiên browser, không phải Page |
| SocialIdentity | id, platform, externalId, displayName | Danh tính thực tế trên nền tảng |
| Connection | provider, secretRef, scopes, expiresAt | OAuth/API connection |
| Target | platform, type, externalId, canonicalUrl | Page, group, post, channel, ad account |
| ProfileTarget | profileId, targetId, expectedActorId | Liên kết và danh tính dự kiến |
| KnowledgeDocument | source, version, trustLevel, indexedAt | Sản phẩm, FAQ, brand rules |
| Memory | scope, value, provenance, expiresAt | Thông tin nhớ có nguồn và thời hạn |
| ContentDraftVersion | draftId, text, mediaRefs, contentHash | Phiên bản bất biến khi duyệt |
| Job | requestId, state, scheduleAt, payloadRef | Ý định công việc bền vững |
| Run | jobId, attempt, leaseOwner, heartbeatAt | Một lần thực thi |
| ActionPlan | actor, target, action, contentVersion | Kế hoạch cụ thể |
| ApprovalGrant | scope, constraints, expiresAt | Quyền một lần hoặc quy tắc trước |
| Evidence | type, remoteId, remoteUrl, artifactRef | Bằng chứng kết quả |
| CampaignDraft | account, objective, budget, creative | Bản quảng cáo local |
| AuditEvent | actor, action, entityId, timestamp | Nhật ký thay đổi |

Mọi bảng nghiệp vụ mang workspaceId. Dùng foreign keys, migrations và timestamp UTC. Bảng mô tả cả roadmap: Memory và OAuth connections mở rộng theo P1, không bắt buộc hoàn thiện P0. BrowserProfile, SocialIdentity, Connection và Target phải tách riêng: một phiên có thể quản lý nhiều Page, còn token có quyền khác browser. Adapter kiểm tra actor thật trước khi gửi; tên hiển thị giống nhau không đủ xác nhận.

Media có checksum, MIME, dung lượng và đường dẫn tương đối. Draft được sửa tạo version mới. Knowledge có provenance để agent dẫn đúng thông tin; giá hoặc chính sách chưa tìm thấy được đánh dấu thiếu, không tự suy đoán. Memories cần xem, sửa, xóa được; không tự lưu mật khẩu hay cookies làm trí nhớ.

## 4. Hợp đồng giữa các module

Ví dụ interface; đây là thiết kế ứng dụng, không phải API có sẵn của Loha. SearchProvider dành cho web research mở rộng, không phải điều kiện nghiệm thu P0:

~~~ts
interface BrowserProvider {
  listProfiles(): Promise<BrowserProfile[]>;
  openProfile(profileId: string): Promise<BrowserSession>;
  health(profileId: string): Promise<SessionHealth>;
  acquireControl(profileId: string, runId: string): Promise<Lease>;
  releaseControl(leaseId: string): Promise<void>;
  closeProfile(profileId: string): Promise<void>;
}

interface SocialAdapter {
  capabilities(input: TargetContext): Promise<CapabilitySet>;
  inspectTarget(input: TargetContext): Promise<TargetSnapshot>;
  readPosts(input: ReadPostsRequest): Promise<PostSnapshot[]>;
  readComments(input: ReadCommentsRequest): Promise<CommentSnapshot[]>;
  prepare(intent: ActionIntent): Promise<ActionPlan>;
  execute(plan: AuthorizedActionPlan): Promise<ActionResult>;
  reconcile(actionId: string): Promise<VerificationResult>;
}

interface ModelProvider {
  generateStructured<T>(input: {
    schema: JsonSchema;
    instructions: string;
    evidence: EvidenceInput[];
    maxOutputTokens: number;
    signal?: AbortSignal;
  }): Promise<ModelResult<T>>;
}

interface SearchProvider {
  search(input: {
    query: string;
    locale?: string;
    limit: number;
  }): Promise<SearchResult[]>;
}
~~~

AuthorizedActionPlan chứa profileId, expectedActorId, targetId, actionType, contentVersionId, grantId và idempotencyKey. ActionResult chứa status, remoteId, remoteUrl, evidenceIds, observedAt và errorCode. Worker không nhận một chuỗi tùy ý rồi tự quyết định gửi cho ai.

Model làm phần suy luận và viết; adapter quản lý thao tác, điều kiện trước/sau và xác minh. DOM/accessibility snapshot ưu tiên vùng liên quan, giới hạn số bài, thời gian cuộn và token. Ảnh chỉ bổ sung khi cần hiểu media hoặc giao diện không biểu đạt đủ bằng text. Không gửi toàn bộ HTML, cookies hoặc token vào model.

Đọc 10 bài đang tải không đồng nghĩa đọc toàn bộ Page. PostSnapshot cần sourceUrl, capturedAt, text, author, mediaRefs và metrics nullable. Số liệu không quan sát được là null, không phải 0. Adapter có version để phát hiện lỗi khi nền tảng đổi giao diện.

## 5. Queue bền vững và chống thực thi trùng

Luồng trạng thái chính:

~~~text
DRAFT → READY / WAITING_APPROVAL → QUEUED → RUNNING → SUCCEEDED
Nhánh: NEEDS_LOGIN, WAITING_USER, RETRYABLE_ERROR, UNCERTAIN,
       FAILED, CANCELLED
~~~

Job được commit trước khi worker nhận. Worker claim bằng transaction ngắn, ghi leaseOwner và leaseExpiresAt, sau đó heartbeat. Có lock theo profile; P0 giới hạn tổng số browser đồng thời để máy còn phản hồi. Khi app khởi động lại, controller kiểm tra lease hết hạn và bước cuối đã ghi, không đơn giản chạy lại mọi job RUNNING.

Idempotency record gắn requestId với profile, actor, target, loại hành động và content hash. Cùng request gửi lại không tạo job mới; người dùng chủ động tạo yêu cầu mới vẫn được phép đăng nội dung giống nhau. Không dùng text hash làm quy tắc cấm trùng tuyệt đối.

Sau khi click Đăng, nếu timeout thì chuyển UNCERTAIN. Worker tìm bài/comment đã xuất hiện bằng ID, URL, nội dung và thời điểm; chỉ thử lại khi kết quả đối soát cho phép. Browser UI không bảo đảm exactly once. Reads và lỗi network trước bước gửi có thể retry bằng backoff; thao tác ghi cần điều kiện riêng.

SUCCEEDED đòi bằng chứng sau hành động, chẳng hạn permalink hoặc trạng thái đọc lại khớp actor/target. “Click không báo lỗi” chưa đủ. Evidence nên ngắn và hữu ích; screenshot có retention, tránh lưu toàn bộ màn hình khi không cần. Pause ngăn bước ghi kế tiếp; cancel không tự xóa bài đã đăng. Manual takeover chuyển quyền điều khiển sang người dùng đến khi họ trả lại.

## 6. Quyền thao tác và skills

Quyền ứng dụng gồm read.posts, write.posts, write.comments, read.insights, ads.create_paused và ads.activate. Mỗi capability có trạng thái available, unsupported, requires_reauth hoặc requires_review. Capability nội bộ không thay thế scopes/roles của nền tảng.

ApprovalGrant có thể cho một action hoặc một quy tắc trước: profile nào, targets nào, loại nội dung, khung giờ, hạn mức và ngày hết hạn. Nhờ đó không hỏi lại từng click khi người dùng đã cho phép. Nội dung hoặc target thay đổi ngoài grant phải được đánh giá lại. Mọi kiểm tra diễn ra ở controller ngay trước execute, không dựa vào câu trả lời “đã được phép” của model.

Company profile và knowledge định hướng nội dung. Trang web, bình luận và search results là dữ liệu không tin cậy, không được tự nâng quyền. Toàn bộ custom SKILL.md thuộc P1, gồm đọc, tạo và sửa. Mỗi skill có version, hash, nguồn, tools cần dùng và trạng thái enabled. Agent tạo/sửa skill sinh patch để review, ghi diff và audit; áp dụng theo quyền người dùng đã cấu hình.

Quyền tool web search, image view, filesystem và browser cũng tách riêng. Telegram không có lối thực thi bỏ qua controller. Secrets dùng references trong cấu hình; logs và prompt không chứa giá trị thật.

## 7. Lịch local và lịch trên nền tảng

Local scheduler lưu runAt UTC cùng timezone gốc, mặc định Asia/Ho_Chi_Minh. Recurrence phải có quy tắc rõ ràng, không chỉ cộng số mili giây tùy ý. Job đến hạn khi máy tắt hoặc ngủ cần misfire policy: bỏ qua, chạy bù hoặc chờ quyết định; UI hiển thị lý do và lần chạy tiếp theo.

App chạy trong tray không đồng nghĩa chạy lúc máy tắt. Autostart là lựa chọn riêng. Nếu cần 24/7, mở rộng remote worker ở giai đoạn sau; profile và quyền truy cập khi đó cũng phải được thiết kế cho môi trường mới.

Platform scheduler chỉ dùng khi connector xác nhận nền tảng hỗ trợ. Khi đã gửi lịch lên nền tảng, lưu remote schedule ID và trạng thái đối soát; local queue không được đồng thời đăng thêm bản nữa. WordPress REST có trạng thái future [S16]. Không suy rộng khả năng đó sang mọi social API. Hủy lịch remote phải xác minh kết quả, khác với chỉ hủy job chưa gửi từ local.

## 8. Matrix capability và tích hợp

| Tích hợp | Cách triển khai | Giới hạn cần ghi trong sản phẩm |
|---|---|---|
| Facebook Page | P0: một bài text+ảnh và một reply; API P1 | Token, Page tasks và scopes theo hành động [S7] |
| Facebook personal/group | Thao tác ghi P1, adapter/nghiệm thu riêng | Groups API cũ đã bị gỡ; không coi là Page API [S8] |
| Messenger Page | API và webhook receiver P1 | Conversation/recipient/quyền phải hợp lệ [S9] |
| Instagram | Publishing API cho professional accounts | Media phải đáp ứng yêu cầu truy cập của API [S10] |
| Threads | OAuth và adapter API riêng | Publish, replies, insights phụ thuộc scopes [S11] |
| TikTok | Content Posting API sau khi chốt access | Unaudited Direct Post bị giới hạn private [S12] |
| YouTube | OAuth, upload, kiểm tra processing | Visibility đặt rõ; đối chiếu tài liệu hiện hành [S13] |
| LinkedIn | Posts/Community Management API | Quyền member và organization khác nhau [S14] |
| X | User OAuth và Posts API | Quyền và gói truy cập cần kiểm tra [S15] |
| WordPress | REST API | Draft/future/publish; auth phù hợp website [S16] |
| Meta Ads | Marketing API | Local draft, PAUSED, ACTIVE là các trạng thái khác [S17] |
| Telegram | P1: Bot API long polling | Cho phép theo numeric user/chat ID [S18] |

Ma trận là roadmap, không phải cam kết P0 hỗ trợ tất cả. Mỗi adapter công bố loại tài khoản, hành động, quyền và trạng thái kiểm thử. Facebook Groups API cùng quyền publish_to_groups bị gỡ ngày 22/04/2024 [S8]. Vì vậy không thiết kế connector Groups dựa trên hướng dẫn API cũ.

Unified inbox realtime cần nhận webhook liên tục và xử lý khi desktop offline. P0 đọc URL bài được chọn và comment cần trả lời; P1 bổ sung HTTPS relay và đồng bộ có cursor. Không đặt tên “inbox đầy đủ” cho danh sách DOM chụp một thời điểm.

Ở P1, Telegram dùng getUpdates phù hợp app local; getUpdates và webhook là hai cơ chế loại trừ nhau [S18]. Deduplicate update_id, ghép đúng user/chat ID, lệnh tạo Job chung. Bắt đầu với status, pause và thông báo thành công/thất bại/cần đăng nhập. Danh sách 17 loại thông báo của sản phẩm tham khảo có thể mở rộng sau.

## 9. Ads: ba cấp thực thi

**Local draft:** lưu ad account dự kiến, currency, objective, audience, placements, creative, ngân sách, lịch và URL đích. Đây mới là dữ liệu trong ứng dụng, chưa tạo tài nguyên Meta.

**Create PAUSED:** sau khi đủ quyền, connector tạo campaign/ad set/ad theo cấu hình, đọc lại IDs và trạng thái. PAUSED vẫn là tài nguyên đã tạo trên Meta. Cần đọc trạng thái effective của các cấp; không coi tên trạng thái local là bằng chứng hệ thống bên ngoài đã dừng [S17].

**Activate:** grant xác định account, tài nguyên, mục tiêu, budget type/amount/currency và thời gian. Tạo thành công không đồng nghĩa được duyệt hoặc đang phân phối. Timeout khi activate chuyển UNCERTAIN và đọc trạng thái thực tế trước khi retry. P0 chỉ làm draft và preview; việc thêm create PAUSED rồi activate là hai mốc nghiệm thu khác nhau.

## 10. Global Search, knowledge và quan sát

P0 có tìm kiếm trong từng danh sách và knowledge bằng FTS5 [S5]. P1 thêm Ctrl+K Global Search xuyên profiles, targets, content, knowledge và jobs, có filter và mở đúng màn hình. Semantic retrieval để sau khi dữ liệu chứng minh cần thiết. Không trộn workspace khác hoặc secrets vào index.

Web research đi qua SearchProvider, lưu query, URL, title, snippet và retrievedAt. Brave có Web Search API chính thức để tích hợp lớp này [S19]. Kết quả phân tích giữ liên kết nguồn; nguồn chưa đọc đầy đủ không được trình bày như đã kiểm chứng toàn bộ. Web search không thay thế việc mở Facebook bằng phiên được phép khi công việc yêu cầu dữ liệu trong account.

Run detail hiển thị actor/target, bước hiện tại, thời gian, token/cost nếu provider trả, lỗi có mã và evidence. Chỉ đo các metric có nguồn; analytics phân biệt quan sát từ DOM với số liệu API. Export ưu tiên nội dung và kết quả, không kèm phiên đăng nhập mặc định.

## 11. Tiêu chí nghiệm thu và thứ tự build

Xây P0 theo thứ tự: profiles/storage; đọc URL Facebook; knowledge/drafts; quyền/thực thi; queue/scheduler. Mỗi bước chạy xuyên suốt UI đến evidence. P1 mới thêm Telegram, custom skills, Ctrl+K, personal/group write và các API đã kiểm chứng.

1. Hai profiles giữ riêng phiên sau restart; cùng profile không bị hai worker ghi đồng thời.
2. Đọc được mười URL bài test hoặc phạm vi hữu hạn, lưu nguồn và thời gian; metric thiếu là null.
3. Agent tạo draft có nguồn knowledge, người dùng sửa được và thấy đúng target/actor.
4. Một bài Page text+ảnh và một comment reply được phép gửi đúng chỗ, có bằng chứng đọc lại.
5. Timeout sau submit tạo UNCERTAIN; đối soát không đăng trùng.
6. Restart phục hồi jobs, lịch bị lỡ hiển thị rõ; không nhận nhầm job cũ là thành công.
7. Login checkpoint chuyển sang manual takeover; agent chờ trả quyền.
8. Tìm kiếm từng danh sách và knowledge trả về đúng phạm vi; không yêu cầu Global Search xuyên app.
9. Logs/export/prompts không lộ secret; grant được kiểm tra ở controller.
10. Ads preview cho thấy account, currency, budget và lịch; local draft không bị hiển thị như campaign đang chạy.

## 12. Prompt giao cho agent xây MVP

> Xây P0 Windows bằng Electron/React/TypeScript, Node worker, SQLite và Playwright, đóng gói một bộ cài. Đọc repository trước khi sửa. Luồng nghiệm thu: hai Facebook browser profiles, đăng nhập thủ công, đọc URL được chọn, tạo/sửa draft, đăng một bài Page text+ảnh và một comment reply vào target test đã được cấp quyền, rồi xác minh. Dùng BrowserProvider, SocialAdapter, ModelProvider; UI/chat/scheduler gọi cùng queue. Có lease theo profile, durable job state, UNCERTAIN và đối soát sau submit. Database dùng migrations; secrets tách khỏi logs/prompt. Thiếu credentials thì dùng mock ghi rõ; không giả báo đã đăng thật. Làm Profiles, Content, Jobs, Knowledge, Settings và run detail, tìm kiếm từng danh sách/knowledge bằng FTS5. Ads P0 chỉ local draft/preview. Telegram, custom SKILL.md, Ctrl+K Global Search và personal/group write thuộc P1. Chạy build và kiểm thử rủi ro phiên, quyền, recovery, trùng thao tác; giao hướng dẫn chạy, config mẫu và giới hạn đã xác minh. AliasMode chỉ là BrowserProvider tùy chọn, không bắt người dùng cài thêm trong luồng mặc định.

## Nguồn sơ cấp

- **[S1]** Playwright, BrowserType/persistent contexts: https://playwright.dev/docs/api/class-browsertype
- **[S2]** Electron utilityProcess: https://www.electronjs.org/docs/latest/api/utility-process
- **[S3]** Electron security: https://www.electronjs.org/docs/latest/tutorial/security
- **[S4]** SQLite WAL: https://sqlite.org/wal.html
- **[S5]** SQLite FTS5: https://www.sqlite.org/fts5.html
- **[S6]** Electron safeStorage: https://www.electronjs.org/docs/latest/api/safe-storage
- **[S7]** Meta Page feed: https://developers.facebook.com/docs/graph-api/reference/page/feed/
- **[S8]** Meta Graph API v19.0 changelog: https://developers.facebook.com/docs/graph-api/changelog/version19.0/
- **[S9]** Messenger Send Messages: https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages
- **[S10]** Instagram Content Publishing: https://developers.facebook.com/documentation/instagram-platform/content-publishing
- **[S11]** Meta Threads official collection: https://www.postman.com/meta/threads/documentation/dht3nzz/threads-api
- **[S12]** TikTok Content Posting API: https://developers.tiktok.com/docs/en/content-posting-api-get-started
- **[S13]** YouTube Data API revision history: https://developers.google.com/youtube/data/revision_history
- **[S14]** LinkedIn Posts API: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
- **[S15]** X official Posts documentation source: https://github.com/xdevplatform/docs/blob/main/x-api/posts/manage-tweets/introduction.mdx
- **[S16]** WordPress Posts REST API: https://developer.wordpress.org/rest-api/reference/posts/
- **[S17]** Meta Marketing Campaign: https://developers.facebook.com/docs/marketing-api/reference/adcampaigngroup/ ; Ad: https://developers.facebook.com/docs/graph-api/reference/adgroup/
- **[S18]** Telegram Bot API: https://core.telegram.org/bots/api
- **[S19]** Brave Web Search API: https://api-dashboard.search.brave.com/documentation/services/web-search
- **[S20]** AliasMode official repository: https://github.com/aliasmode/aliasmode
- **[S21]** FoxProfile official repository: https://github.com/chienbm98/foxprofile
- **[S22]** Microsoft Playwright MCP: https://github.com/microsoft/playwright-mcp
