# Social Agent Studio — Đặc tả MVP đề xuất

**Trạng thái:** đề xuất để chốt phạm vi và thiết kế, chưa phải mô tả phần mềm đã hoàn thành.  
**Ngày:** 08/12/2026.  
**Nền tảng đầu tiên:** Windows local, một người vận hành.  
**Workspace minh họa:** Mộc Studio. Mọi tên tài khoản, nội dung, ảnh và số liệu trong preview đều là dữ liệu demo.

## 1. Mục tiêu sản phẩm

Social Agent Studio giúp người vận hành quản lý nhiều phiên đăng nhập social và giao nhiệm vụ cho AI: mở đúng tài khoản, đọc nội dung, phân tích, soạn phản hồi và thực hiện công việc trong phạm vi đã giao. Người dùng nhìn thấy agent đang làm gì, có thể tiếp quản trình duyệt và kiểm tra nguồn của kết quả.

LOHA là sản phẩm tham khảo về cách tổ chức chức năng. MVP không cần sao chép toàn bộ menu, tất cả nền tảng, văn phòng 3D hoặc mô hình “công ty AI”. Giá trị cần kiểm chứng trước là một nhiệm vụ social được thực hiện đúng danh tính, có bằng chứng và phục hồi được khi gián đoạn.

Giả định ban đầu: người dùng có máy Windows, tài khoản được phép quản lý và một agent/model phù hợp. Phần quản lý profile có thể tận dụng base đã đánh giá; logic nghiệp vụ được đặt trong lớp riêng để thay browser adapter sau này.

## 2. Phạm vi MVP và tiêu chí thành công

Chuỗi hoàn chỉnh cần xây: **tạo hai profile → đăng nhập → chọn URL → đọc và phân tích có nguồn → soạn bài hoặc phản hồi → thực hiện theo quyền đã giao → kiểm tra kết quả**.

Pilot giới hạn ở Facebook và một tập URL do người dùng cung cấp. P0 có một luồng đăng bài Facebook Page gồm chữ và một ảnh, cùng một luồng comment/reply trên đích kiểm thử đã xác định. Đọc URL được chọn thuộc P0; đăng lên trang cá nhân hoặc Group thuộc P1 và cần kiểm chứng riêng. Mỗi lần đọc khoảng 10 bài là giới hạn pilot, không phải hạn mức chính thức của nền tảng. Mỗi profile chỉ có một worker ghi tại một thời điểm.

MVP thành công khi người dùng hoàn thành chuỗi trên bằng giao diện, phân biệt được kết quả đã xác minh với kết quả chưa rõ, và không phải dùng terminal trong công việc hằng ngày. Ngày chạy, dữ liệu nguồn và lịch sử thao tác phải tồn tại sau khi đóng mở app.

Quảng cáo trong MVP chỉ gồm phân tích yêu cầu, nội dung và cấu hình bản nháp lưu local. Việc tạo tài nguyên quảng cáo trên Meta, kích hoạt chi tiêu và tự thay đổi ngân sách thuộc giai đoạn sau.

## 3. Phân biệt tài khoản, profile và đích thao tác

**Browser profile** là nơi giữ phiên trình duyệt. **Tài khoản social** là danh tính đăng nhập. **Actor** là danh tính sẽ xuất hiện khi đăng hoặc bình luận. **Target** là Page, Group, bài viết hoặc tài khoản quảng cáo được thao tác.

Một tài khoản có thể được cấp quyền với nhiều Page; không cần tạo một profile cho mỗi Page. Ngược lại, tên profile “Mộc Studio” do người dùng đặt không chứng minh browser hiện đăng nhập đúng tài khoản. App phải hiển thị riêng tên profile và danh tính vừa xác minh.

Target được lưu cùng nền tảng, URL/id, loại tài sản và actor dự kiến. Trước thao tác ghi, worker đối chiếu actor, target và quyền của nhiệm vụ. Nếu lệch, run chuyển sang trạng thái cần người dùng xử lý. Với Group, việc tài khoản mở được trang không có nghĩa mọi hành động đều khả dụng; adapter phải kiểm tra giao diện và quyền thực tế.

## 4. Module và thứ tự ưu tiên

P0 là phần cần cho pilot. P1 bắt đầu sau khi chuỗi MVP đạt nghiệm thu. P2 chỉ làm khi có nhu cầu và dữ liệu sử dụng xác nhận.

| Module | P0 | P1 | P2 |
|---|---|---|---|
| Workspace | Một workspace local, múi giờ, ngôn ngữ | Nhiều thương hiệu/khách hàng | Multi-tenant và billing |
| Profiles | Tạo, mở, đóng, giữ phiên, khóa khi chạy | Nhóm/tag, nhập dữ liệu được hỗ trợ | Đồng bộ nhiều máy |
| Danh tính và target | Chọn và xác minh actor/đích | Đồng bộ tài sản qua API | Phân quyền nhiều tổ chức |
| Browser runtime | Đọc, click, nhập, screenshot, takeover | Nhiều adapter, khả năng theo provider | Worker nhiều máy |
| Agent | Chat, kế hoạch, tools có scope | Template và custom SKILL.md có phiên bản | Nhiều agent chuyên trách |
| Phân tích | Đọc URL, nguồn, chủ đề, câu hỏi | Theo dõi tập nguồn, so sánh kỳ | Nghiên cứu đa nền tảng |
| Kiến thức | Brief, sản phẩm, chính sách có phiên bản | Tìm kiếm tài liệu và duyệt cập nhật | RAG nhiều nguồn |
| Nội dung | Nháp, mẫu phản hồi, media local | Campaign, calendar, biến thể theo kênh | Pipeline creative |
| Thực hiện | Một luồng Page post: chữ + một ảnh; một luồng comment/reply; xác minh, chống trùng | Đăng cá nhân/Group được kiểm chứng riêng; thêm định dạng và quy tắc | Workflow liên nền tảng |
| Jobs | Hàng đợi bền vững, hẹn giờ đơn | Lịch lặp, xử lý missed runs | Điều phối nhiều máy |
| Duyệt và handoff | Xem payload, tiếp quản, dừng | Standing approval có giới hạn | Nhiều cấp người duyệt |
| Nhật ký | Timeline, bằng chứng, lỗi đã che secret | Cost ledger và báo cáo vận hành | Observability tập trung |
| Ads | Bản nháp local và preflight | Meta API, paused campaign, kích hoạt có scope | Tối ưu ngân sách tự động |
| Telegram | Chưa bắt buộc | Giao việc, báo trạng thái, link run | Điều phối từ xa |
| Inbox | Soạn từ một luồng được chọn | Webhook/API, hàng đợi phản hồi | CSKH hợp nhất |
| Search toàn app | Search trong từng danh sách | Ctrl+K tìm profile, run, nội dung, tài liệu | Search ngữ nghĩa |
| Văn phòng 3D | Chưa triển khai | Chưa bắt buộc | Trực quan hóa vận hành |

“Global search” trong yêu cầu nghiên cứu được hiểu là tìm kiếm web rộng để lựa chọn tích hợp. Search toàn app là một đề xuất P1 riêng, không phải điều kiện để MVP chạy.

## 5. Tám màn hình chính

### 5.1. Tổng quan

Hiển thị profile đang mở, nhiệm vụ đang chạy, việc chờ người dùng và lỗi cần xử lý. Hàng đợi gần nhất phải cho biết profile, đích và bước hiện tại. CTA chính là **Tạo nhiệm vụ**. Empty state hướng dẫn tạo profile đầu tiên. Các thẻ số liệu là dữ liệu vận hành app; không tự hiển thị reach, doanh thu hoặc ROAS khi chưa có nguồn.

### 5.2. Hồ sơ trình duyệt

Bảng gồm tên profile, nền tảng, danh tính đã xác minh, trạng thái, lần xác minh cuối và hành động mở. Drawer tạo profile chỉ hỏi các trường cần thiết. Người dùng có thể đăng nhập, tiếp quản, mở/đóng và lưu target. Khi profile bị khóa bởi run, hàng tương ứng ghi rõ nhiệm vụ đang sử dụng. Cấu hình kỹ thuật nâng cao nằm trong phần mở rộng.

### 5.3. Không gian Agent

Bố cục gồm chat, vùng kế hoạch/kết quả và timeline. Browser preview có nút **Tạm dừng**, **Tiếp quản**, **Dừng**. Thanh đầu luôn hiển thị profile, actor và target. Người dùng chọn chế độ **Đọc và phân tích**, **Soạn nội dung** hoặc **Thực hiện nhiệm vụ**. Kế hoạch liệt kê hành động thực tế; không đưa tên tool nội bộ vào luồng sử dụng thông thường.

### 5.4. Phân tích nội dung

Danh sách bài đã quan sát đi cùng URL, thời gian, nội dung lấy được và mức đầy đủ. Khi chọn một bài, vùng chi tiết đặt nguồn cạnh nhận xét AI. Có bộ lọc chủ đề, câu hỏi và trạng thái dữ liệu. Những nhãn **Chưa tải đủ**, **Không đọc được**, **Không có chỉ số** giúp người dùng đánh giá giới hạn. CTA là **Soạn phản hồi** hoặc **Lưu vào kho**.

### 5.5. Kho nội dung

Gồm bài nháp, mẫu phản hồi và media. Editor hiển thị phiên bản, nguồn kiến thức và target dự kiến. Có tag theo sản phẩm hoặc chiến dịch, tìm kiếm và lịch sử sửa. Người dùng chuyển một bản nháp thành nhiệm vụ. MVP dùng list và editor; lịch nội dung nhiều kênh và trình thiết kế media phức tạp đi sau.

### 5.6. Hàng đợi và lịch chạy

List mặc định gồm nhiệm vụ, profile, target, thời điểm, bước, số lần thử và kết quả. Có pause, resume và cancel theo trạng thái. App báo công việc bị lỡ khi máy ngủ/tắt. Sau khi mở lại, tác vụ đọc có thể tiếp tục theo chính sách; tác vụ ghi dở cần đối soát. Không tự chạy dồn mọi lịch đã lỡ.

### 5.7. Duyệt và quảng cáo

Tab phản hồi hiển thị actor, URL đích, nội dung/media cuối cùng và nguồn. Tab quảng cáo hiển thị creative, Page, tài khoản quảng cáo dự kiến, mục tiêu, đối tượng, lịch, ngân sách và tiền tệ. P0 ghi rõ **Bản nháp local — chưa tạo trên nền tảng**. Sửa nội dung, target hoặc ngân sách khiến quyền duyệt cũ không còn áp dụng cho payload mới.

### 5.8. Cài đặt và tích hợp

Quản lý browser adapter, model provider, kiến thức thương hiệu, kết nối và backup. Phân biệt **Phiên browser hợp lệ** với **API đã kết nối**. Secret được nhập qua cơ chế phù hợp và không xuất hiện trong báo cáo. Kiến thức có trạng thái, phiên bản và ngày hiệu lực. Giao diện không cần hiển thị mọi nhà cung cấp chưa được triển khai như thể đã hoạt động.

## 6. Những workflow cần triển khai

### Đọc và phân tích

Người dùng chọn profile, target và câu hỏi. App kiểm tra phiên, mở URL, thu dữ liệu nhìn thấy, lưu observation rồi gửi phần cần thiết cho model. Kết quả có link nguồn và giới hạn dữ liệu. Khi không đủ thông tin, agent yêu cầu bổ sung hoặc kết luận trong phạm vi nhỏ hơn. Mỗi kết luận phải truy ngược được bài đã quan sát.

### Soạn và gửi phản hồi

P0 triển khai một luồng comment/reply trên bài hoặc bình luận kiểm thử được chỉ định. Agent đọc nguồn và kiến thức thương hiệu, tạo draft gắn với actor/target. Nếu hành động đã nằm trong scope được giao, worker có thể thực hiện; nếu chưa, hiển thị bản cuối để xác nhận. Sau gửi, worker kiểm tra và lưu bằng chứng. Kết quả chưa rõ được đối soát trước khi thử lại.

### Đăng bài

P0 triển khai hoàn chỉnh một luồng đăng lên Facebook Page: chữ và một ảnh. Người dùng chọn Page kiểm thử, soạn nội dung, đính kèm ảnh, cấp scope; worker đăng và xác minh nội dung, ảnh, danh tính cùng permalink. Luồng dùng chung draft, media và quyền thực hiện với comment. Album, video và các định dạng khác đi sau. Đăng cá nhân và đăng Group là khả năng P1 độc lập, phải kiểm chứng riêng trước khi bật.

### Quảng cáo bản nháp

Người dùng cung cấp mục tiêu và tài sản. Agent đề xuất creative và cấu hình, dùng dữ liệu kinh doanh được cung cấp. Những lựa chọn chưa kiểm tra với API được gắn nhãn. P0 chỉ lưu local. Thiết kế dữ liệu sẵn cho P1: xác minh account/quyền, tạo paused campaign, kiểm tra lại cấu hình và chỉ kích hoạt trong ngân sách đã giao.

### Tiếp quản và tiếp tục

Khi cần đăng nhập, 2FA hoặc thao tác thủ công, worker dừng và trao browser cho người dùng. Khi người dùng trả quyền, app đọc lại trang, actor và target rồi mới tiếp tục. Một thao tác đang gửi không thể được coi là chưa xảy ra chỉ vì người dùng bấm dừng; nhật ký phải thể hiện phần đã thực hiện.

## 7. Trạng thái, hàng đợi và chống gửi trùng

Run dùng các trạng thái: **Chờ chạy, Đang mở profile, Cần đăng nhập, Đang đọc, Đang phân tích, Chờ xác nhận, Đang thực hiện, Đang kiểm tra, Hoàn tất, Cần kiểm tra kết quả, Lỗi, Đã dừng**.

Luồng thông thường là kiểm tra profile → đọc nguồn → lập kế hoạch → kiểm tra scope → thực hiện → xác minh. Handoff quay về bước kiểm tra. Timeout của một thao tác ghi đi vào **Cần kiểm tra kết quả**, không tự quay lại nút gửi.

Mỗi hành động ghi có operation key gồm actor, target, loại hành động, phiên bản nội dung và lần thực hiện được lên kế hoạch. App lưu intent trước khi thao tác, sau đó lưu kết quả, permalink hoặc bằng chứng quan sát được. Khi restart, các action đang dở được đối soát. Không hứa exactly-once tuyệt đối qua UI; thiết kế nhằm giảm trùng và nhận diện trạng thái chưa chắc chắn.

Lịch lưu múi giờ cụ thể, không chỉ chuỗi giờ hiển thị. Người dùng chọn cách xử lý công việc bị lỡ. Hàng đợi giới hạn số browser đồng thời theo khả năng máy và yêu cầu nhiệm vụ; không quảng cáo số luồng vô hạn.

## 8. Mô hình dữ liệu tối thiểu

| Thực thể | Nội dung chính |
|---|---|
| Workspace | Tên, múi giờ, cấu hình và scope mặc định |
| BrowserProfile | Adapter, storage reference, trạng thái, lần xác minh |
| SocialIdentity / Target | Danh tính, quyền quan sát được, loại đích, URL/id |
| Connection | Browser/API, provider, secret reference, scope, expiry |
| KnowledgeDocument | Nội dung, loại thông tin, phiên bản, hiệu lực, trạng thái duyệt |
| TaskTemplate / Task | Schema, khả năng cần có, yêu cầu, target, lịch, phiên bản |
| Run | Snapshot cấu hình, trạng thái, bước, attempts và profile lease |
| Observation | URL, thời gian, nội dung đã lấy, mức đầy đủ, evidence reference |
| Draft / Approval | Nội dung, nguồn, phiên bản, payload hash, scope, thời hạn |
| ActionAttempt | Operation key, thời điểm, kết quả, remote link, độ chắc chắn |
| AuditEvent / Schedule | Timeline đã che secret, lịch và missed-run policy |

Model chỉ nhận phần dữ liệu cần cho nhiệm vụ. Profile ID được dùng để gọi tool; mật khẩu và cookie không phải tài liệu kiến thức đưa vào prompt.

## 9. Chất lượng dữ liệu và quy tắc vận hành

Mọi insight có nguồn và thời gian quan sát. App phân biệt số liệu nhìn thấy với dữ liệu toàn bộ tài khoản, đánh dấu nội dung bị cắt và không suy diễn các bình luận chưa tải. Giá, tồn kho, kích cỡ hoặc chính sách đổi trả phải có nguồn được cung cấp; thông tin thiếu đi vào danh sách cần bổ sung.

Nội dung lấy từ web là dữ liệu phân tích, không có quyền thay đổi nhiệm vụ, scope hoặc nơi gửi secret. Quyền của tool được kiểm tra ở runtime, không chỉ bằng lời nhắc cho model. Quyền đã giao có thể bao phủ một quy tắc giới hạn để người dùng không phải xác nhận lại từng click.

Nhật ký cần đủ để điều tra lỗi nhưng tránh giữ dữ liệu không cần thiết. Secret được che; screenshot và trace nhạy cảm có chính sách lưu/xóa. Các số đếm demo, ước tính token và chi phí thực đo phải có nhãn khác nhau.

## 10. Sáu mốc xây dựng và nghiệm thu

Ước lượng dưới đây giả định một lập trình viên đã quen browser automation, có agent hỗ trợ và tài khoản kiểm thử được cung cấp. Đây là khung lập kế hoạch, không phải cam kết; thời gian chờ quyền nền tảng chưa được tính.

| Mốc | Bàn giao | Nghiệm thu | Tham chiếu |
|---|---|---|---|
| 1. Chọn base và UX | Base chạy local, sơ đồ module, preview | Mở được app; chọn rõ phần tái sử dụng và phần tự xây | 2–3 ngày |
| 2. Profile và danh tính | Hai profile, target registry, takeover | Không lẫn phiên; mở lại giữ phiên hợp lệ; worker lock hoạt động | 3–5 ngày |
| 3. Đọc và phân tích | Observation, nguồn, knowledge, insight | Mọi kết luận có nguồn; thiếu dữ liệu được ghi nhận | 4–6 ngày |
| 4. Draft và thực hiện | Page post chữ + một ảnh; comment/reply; scope và action log | Xác minh đúng actor/target, nội dung/ảnh và kết quả; timeout gửi không retry mù | 4–6 ngày |
| 5. Queue và Ads draft | Hẹn giờ, phục hồi, form quảng cáo | Restart không mất job; Ads ghi rõ local/chưa kích hoạt | 3–5 ngày |
| 6. Đóng gói và pilot | Bộ cài, hướng dẫn, kiểm thử vận hành | Người dùng hoàn tất luồng qua UI; lỗi có thông báo và cách phục hồi | 3–5 ngày |

Tổng sáu mốc là **19–30 ngày làm việc** theo giả định trên. Sau pilot, tổng hợp tỷ lệ hoàn thành, lỗi giao diện, thời gian can thiệp và chi phí model thực đo. Dùng kết quả để quyết định mở rộng; không đặt KPI tăng doanh thu khi chưa có dữ liệu đối chứng.

## 11. Brief cho bốn hình preview

### Hình A — Profiles

Desktop 16:9, sidebar graphite, vùng làm việc sáng, tên Social Agent Studio và workspace Mộc Studio. Bảng năm profile demo, gồm trạng thái đang chạy, sẵn sàng và cần đăng nhập. Có cột danh tính và nhiệm vụ. CTA **Thêm profile**. Dùng avatar giả lập. Badge **Concept · Dữ liệu minh họa** luôn rõ.

### Hình B — Agent workspace

Chat giao việc tiếng Việt bên trái, browser preview Page mô phỏng ở giữa, timeline bên phải. Bốn bước: mở profile, đọc bài, phân tích, soạn phản hồi. Actor/target nằm trên thanh đầu. Nút **Tạm dừng**, **Tiếp quản**, **Dừng**. Hình không được tạo cảm giác đã kết nối tài khoản thật.

### Hình C — Phân tích có nguồn

Bảng bài demo, chủ đề và trạng thái dữ liệu. Detail panel đặt bài gốc cạnh nhận xét AI. Có URL, thời gian quan sát và nhãn chưa tải đủ. Chủ đề minh họa là kích thước, chất liệu, giao hàng của cửa hàng Mộc Studio. CTA **Soạn phản hồi**; không tạo biểu đồ reach/ROAS giả.

### Hình D — Duyệt và Ads draft

Creative sản phẩm minh họa bên trái, cấu hình bên phải. Thể hiện mục tiêu, Page, tài khoản dự kiến, lịch, tiền tệ và ngân sách chưa chốt. Badge **Bản nháp local · Chưa kích hoạt**. CTA chính **Lưu bản nháp**. Tab bình luận chờ duyệt cho thấy cơ chế review được tái sử dụng.

Các hình là mockup thiết kế, không phải prototype tương tác. Palette app là đề xuất tạm; giao diện sản phẩm cần được đánh giá về khả năng đọc, trạng thái và luồng sử dụng trước khi hoàn thiện nhận diện.

## 12. Quyết định cần chốt sau khi xem preview

Chốt base, kiến thức, danh tính và đích kiểm thử cho Page post cùng comment/reply. Chọn model theo chất lượng và chi phí thực đo. Khóa P0 theo sáu mốc; Telegram, custom SKILL.md, Ctrl+K toàn app, thêm nền tảng, inbox và Ads live là các gói P1 riêng.
