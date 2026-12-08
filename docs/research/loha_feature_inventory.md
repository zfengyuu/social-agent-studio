# LOHA Agents: danh mục tính năng quan sát được và phạm vi đối chiếu

**Ngày khảo sát:** 08/12/2026. **Phiên bản giao diện demo:** 2.1.1. **Nguồn chính:** [demo công khai của LOHA Agents](https://lohaagent.com/demo).

Tài liệu này chuyển những gì quan sát được trên giao diện thành yêu cầu chức năng để tham khảo khi xây sản phẩm mới. Khảo sát gồm 132 lần quan sát, mở các khu vực điều hướng và 57 biểu mẫu workflow. Các lần quan sát có cả màn hình lặp lại khi mở tab, hộp thoại hoặc cấu hình phụ; không phải 132 màn hình độc lập.

**Đây là bản mô phỏng với dữ liệu mẫu.** Tên tài khoản, khách hàng, số lượt chạy, tương tác và lịch sử không phải kết quả thử nghiệm thực tế. Chưa đăng bài, gửi tin, chạy quảng cáo hay kiểm tra tài khoản mạng xã hội thật. Một số biểu mẫu chỉ hiện thêm tùy chọn sau khi chọn tài khoản, sản phẩm hoặc chế độ; khảo sát không bao phủ mọi nhánh điều kiện.

Mọi mô tả tính năng bên dưới, trừ nơi ghi rõ nguồn bổ sung hoặc suy luận, đều dựa trên DOM hiển thị của demo ngày 08/12/2026. Đây là mô tả chức năng bằng lời riêng, không phải mã nguồn, tài liệu nội bộ hay cam kết rằng bản cài đặt vận hành giống hoàn toàn bản mô phỏng.

## 1. Bản đồ 17 khu vực điều hướng

| STT | Khu vực | Vai trò và chức năng thấy được |
|---|---|---|
| 1 | Tổng quan | Điểm vào nhanh để tạo nội dung, chạy hàng loạt, thêm profile, xem lịch và duyệt bài; tình trạng nguồn AI, profile, lỗi cần xử lý và thống kê lượt chạy. |
| 2 | Tài khoản | Danh sách profile trình duyệt; nhãn nền tảng, thư mục, tag, trạng thái, khởi chạy/dừng, đăng nhập hàng loạt, cookie và cấu hình theo profile. |
| 3 | Proxy | Kho proxy, kiểm tra kết nối và độ trễ, vị trí, lần kiểm tra, lựa chọn proxy lỗi và gán cho profile. |
| 4 | Tiện ích | Nhập Chrome extension qua đường dẫn, file CRX hoặc thư mục; hiển thị thông tin phiên bản và gán extension cho profile. |
| 5 | Automation | Danh mục mẫu theo nền tảng, tạo đợt chạy, hẹn lịch, giới hạn chạy song song, chế độ ẩn và ghi thao tác để dùng lại. |
| 6 | Nhật ký hoạt động | Dòng thời gian hành động, kết quả theo tài khoản, đợt chạy hàng loạt, lịch sử từng lượt, bộ lọc và xuất CSV. |
| 7 | Tin nhắn | Hàng đợi cần người trả lời, các hội thoại đang được AI xử lý và danh sách khách tiềm năng có trạng thái chăm sóc. |
| 8 | Duyệt nội dung | Kiểm tra bài và bình luận AI trước khi xuất bản; sửa, viết lại, duyệt, bỏ; theo dõi nội dung lỗi hoặc hết hạn. |
| 9 | Kho nội dung | Quản lý thư mục bài và media theo kênh/profile; đếm còn bài, đã dùng, lỗi; viết nội dung AI vào kho hoặc gửi duyệt. |
| 10 | Danh sách bài đăng | Theo dõi vòng đời bài, lịch tuần/tháng và hiệu quả; lọc theo tài khoản, đích đăng, sản phẩm, nguồn và số liệu. |
| 11 | Kho group FB | Lưu group theo sản phẩm; tìm nhóm, đánh giá phù hợp, duyệt hoặc loại, theo dõi tài khoản đã tham gia và hoạt động. |
| 12 | Trợ lý AI | Chat, kế hoạch nhiều bước, phê duyệt hành động, cấu hình công ty AI, model, API key, Telegram, quyền công cụ và skill. |
| 13 | Văn phòng AI | Cảnh văn phòng thể hiện CEO và các phòng, trạng thái làm việc, việc cần người xử lý và góc nhìn theo phòng. |
| 14 | Bộ não công ty | Hồ sơ tổ chức, ghi nhớ, sự thật được ghim, trang tri thức, tài liệu nguồn, nhập web, tự học và lịch sử có hoàn tác. |
| 15 | Kiến thức cho Agent | Hồ sơ sản phẩm/chủ đề có tài liệu, giá, lợi ích, khách hàng, hỏi đáp, từ khóa, ảnh mẫu và phiên bản được duyệt. |
| 16 | Gói hiện tại | Quyền sử dụng, giới hạn tài khoản, thời hạn, mã thanh toán, gia hạn và nâng cấp. |
| 17 | Gói & giá | So sánh START, PRO, UNLIMIT theo chu kỳ mua và giới hạn profile; các con số trong demo không đủ để xác nhận giá thực thu. |

Nguồn đối chiếu cho nhóm chức năng tổng thể: [trang giới thiệu](https://lohaagent.com/about), [bảng giá](https://lohaagent.com/pricing) và [hướng dẫn](https://lohaagent.com/huong-dan). Danh sách trên đầy đủ hơn nội dung landing page vì bao gồm các tab và hộp thoại đã mở.

## 2. Profile, phiên đăng nhập và tài nguyên trình duyệt

### Profile và tài khoản mạng xã hội

Màn hình tài khoản cho phép tìm theo tên, tag và ghi chú; lọc quốc gia, thư mục hoặc nền tảng; đổi giữa lưới và danh sách; chọn nhiều profile. Mỗi profile hiển thị trạng thái sẵn sàng, đang chạy hoặc có sự cố, thời điểm dùng gần nhất và các nhãn nền tảng. Một profile có thể mang nhiều nhãn, vì vậy số profile không đồng nghĩa số tài khoản social.

Hộp thoại tạo profile có tên, quốc gia, hệ điều hành khai báo, thư mục, số lượng và tag. Có cấu hình proxy, kích thước màn hình, phiên bản trình duyệt, WebRTC; phần nâng cao hiển thị GPU WebGL, DPI, CPU, RAM, Canvas, audio, font, User Agent và ngôn ngữ. Có lựa chọn mô phỏng thao tác nhập và preset. Đây là **các điều khiển giao diện quan sát được**; khảo sát không kiểm chứng mức độ cô lập hoặc hiệu quả của cơ chế fingerprint.

Trang chi tiết có thông tin tạo/cập nhật, phiên bản, ID và các tab cấu hình; cho phép gán hoặc bỏ proxy, sửa tag, ghi chú, nhãn nền tảng và extension. Cookie có thể nhập theo Netscape hoặc JSON, nhận diện định dạng, đếm mục hợp lệ và xóa dữ liệu đã lưu.

Menu đăng nhập hàng loạt phân biệt Facebook, Instagram, X, Reddit và TikTok. Giao diện nêu các cách nhập thông tin đăng nhập hoặc phiên có sẵn tùy kênh; X và Reddit được trình bày dưới dạng cookie, WhatsApp có workflow liên kết riêng. Đây không phải xác nhận mọi hình thức đăng nhập sẽ được nền tảng chấp nhận. Nhãn Shopee xuất hiện trong danh sách nền tảng và dữ liệu bài đăng, nhưng không thấy template Shopee trong danh mục 57 mẫu được khảo sát.

### Giới hạn hoạt động

Có mức tổng công việc mỗi ngày theo nhóm tuổi tài khoản, thời gian giữa các việc và mốc chuyển từ tài khoản mới sang lâu năm. Tab theo nền tảng có hạn mức đăng tường, đăng nhóm, tham gia nhóm, bình luận và trả lời; phần tương tác có mức khởi đầu, trần, tốc độ tăng theo tuần và tùy chọn bỏ giới hạn ngày. Có giới hạn tham gia nhóm theo giờ và tỷ lệ công việc dành cho trả lời bình luận. Ngày tạo tài khoản có thể sửa hàng loạt. Các tham số này là thiết kế của app, không phải hạn mức chính thức của Facebook hay bảo đảm tài khoản không bị hạn chế.

### Proxy và extension

Kho proxy nhận nhiều dòng cấu hình, hỗ trợ tên gợi nhớ, kiểm tra trước khi lưu. Bảng quản lý thể hiện giao thức HTTP/SOCKS5, địa chỉ, vị trí, độ trễ, lỗi timeout, lần kiểm tra; dữ liệu mẫu có proxy đổi IP và thời điểm đổi gần nhất. Chưa mở mọi nhánh cấu hình đổi IP. Thư viện extension nhận Web Store URL, CRX và thư mục giải nén, hiển thị phiên bản/trạng thái, gán cho nhiều profile hoặc xóa.

## 3. Nền tảng thực thi workflow và lịch

Một đợt chạy có tên tùy chọn, mẫu công việc, tập profile, cấu hình đầu vào, số profile chạy đồng thời và lựa chọn hiển thị cửa sổ. Danh sách profile được lọc theo nhãn phù hợp; sự cố đăng xuất được cảnh báo và có thao tác bỏ profile lỗi khỏi đợt. Có thể chạy ngay hoặc lưu lịch.

Lịch hỗ trợ lặp theo phút, giờ, thời điểm trong ngày, ngày trong tuần, một lần hoặc biểu thức cron. Giao diện dự báo lần chạy kế tiếp, lưu cấu hình riêng theo nhóm lịch và có lịch cho từng tài khoản. Bảng lịch cho phép bật/tắt, sửa tên/giờ/tài khoản, xóa, xem lần trước/lần tới và số lỗi. Một cơ chế bổ sung duy trì lượng bài AI dự trữ: số bài/ngày, số ngày muốn chuẩn bị trước, giờ viết, tồn kho chờ đăng và nút viết ngay.

**Lịch chạy cục bộ cần app mở.** Demo nói chu kỳ có thể bị bỏ qua khi đóng app. Riêng một template Facebook mang mô tả xuất bản được khi tắt máy, và form YouTube có lựa chọn hẹn trên YouTube Studio. Không nên gộp các cơ chế này: lịch chạy browser trên máy khác với bài đã được gửi vào bộ lập lịch của nền tảng. Form Facebook riêng đó chưa lộ đủ tham số trong demo; chưa xác nhận cơ chế thực thi của nó. [FAQ sản phẩm Agents](https://lohatech.vn/san-pham/autobrowser) cũng nói lịch cục bộ cần máy bật; [FAQ sản phẩm LoHa Page riêng biệt](https://lohatech.vn/san-pham/loha-page) giải thích hai kiểu lịch, nhưng không chứng minh Agents dùng chung code.

Chức năng ghi thao tác cho chọn profile và đặt tên kịch bản, sau đó ghi lại hành động làm trong cửa sổ để chạy lại. Chưa xác nhận định dạng lưu, khả năng chỉnh bước, xử lý điều kiện hay chất lượng chọn phần tử.

## 4. Danh mục đủ 57 workflow quan sát được

**Cách đếm theo giao diện:** Facebook 21; TikTok 5; YouTube 2; Threads 7; Instagram 6; X 6; Reddit 5; WhatsApp 4 = 56 mẫu. Có thêm một mẫu tạo ảnh Google Flow trong bộ chọn chung, tổng cộng **57**. WordPress là tab cấu hình website riêng, không tính như một template trong 57 mẫu. Mẫu đăng nhập Threads bằng Instagram nằm trong nhóm Instagram của demo.

Các mục dưới dùng tên chức năng đã diễn đạt lại. Thông số chung như profile, chạy đồng thời, ẩn/hiện và lịch không lặp lại ở từng mục. “Có form” không đồng nghĩa đã thử thành công trên social thật.

### Facebook — 21 mẫu

1. **Xuất bản bài AI đã duyệt vào group theo sản phẩm.** Chọn hồ sơ sản phẩm, số bài tối đa mỗi lượt và trần bài trên mỗi group trong bảy ngày; lấy nội dung từ hàng đợi được duyệt.
2. **Đăng status từ kho file.** Chọn thư mục dùng chung hoặc riêng từng profile, xem tồn kho; có tùy chọn chia sẻ sang nhóm đã tham gia. Mô tả form nêu mỗi lượt dùng một caption rồi chuyển sang khu vực đã dùng.
3. **Đăng nội dung vào danh sách group chỉ định.** Nhận nội dung gõ tay hoặc file văn bản, danh sách nhóm, ảnh/video; chia nhóm tuần tự hoặc theo tài khoản đã tham gia; có nguồn nhập từ kho group.
4. **Đăng nội dung AI đã duyệt lên trang cá nhân.** Chọn sản phẩm, giới hạn số bài/lượt; có lựa chọn chia sẻ bài sang nhóm đã tham gia.
5. **Dùng danh tính Page đăng vào group theo link.** Chọn Page do tài khoản quản lý, tập nhóm, nguồn caption và media; có cách phân phối nhóm giữa các tài khoản.
6. **Đưa bài AI đã duyệt lên tường Page.** Chọn sản phẩm và Page, số bài/lượt; giao diện có lựa chọn chia sẻ tiếp vào nhóm.
7. **Dùng Page đưa bài AI đã duyệt vào group.** Chọn sản phẩm, Page, lượng bài mỗi lượt và tần suất tối đa của từng nhóm.
8. **Vận hành kho bài riêng cho từng Page.** Quét Page thuộc profile, bật/tắt từng Page, chọn nguồn caption, đọc thư mục ảnh/video/album và cấu hình lịch riêng; chi tiết tại mục 5.
9. **AI phản hồi bình luận bằng danh tính Page.** Form mô tả mở hộp thư Business Suite; chọn Page, nhận biết sản phẩm, giới hạn bài cần xem, số phản hồi, độ mới của bình luận và chế độ tạo nháp.
10. **AI chăm sóc Messenger của Page.** Chọn Page và sản phẩm hoặc nhận biết sản phẩm tự động; giới hạn khách/vòng, phút chạy, tuổi tin nhắn; có câu trả lời khi nhận số điện thoại và khi chuyển cho người phụ trách.
11. **Hẹn bài Fanpage từ thư mục với mô tả vẫn lên khi tắt máy.** Tên mẫu xác nhận ý định chức năng; biểu mẫu quan sát chưa đủ để xác nhận trường lịch, giao thức hoặc cơ chế lưu lịch từ xa.
12. **Tham gia group dưới danh tính Page.** Chọn Page, nhóm từ kho hoặc danh sách link, số nhóm/ngày; có chế độ chỉ kiểm tra trạng thái.
13. **Thực hiện hành động trên các bài Facebook chỉ định.** Nhận URL thủ công, file hoặc nguồn CSV; có tập câu bình luận, nút tạo bằng AI, chọn cảm xúc và bật/tắt hành động. Tên mẫu nhắc cả chia sẻ nhưng nhánh đã mở chỉ hiện rõ phản ứng và bình luận.
14. **Duyệt bảng tin Facebook theo phiên.** Chỉ định số phút và tỷ lệ thích bài. Đây là mẫu được hãng xếp vào nhóm duy trì hoạt động tài khoản.
15. **Phân tích nhu cầu trong group rồi soạn bình luận theo sản phẩm.** Có từ khóa, ngưỡng phù hợp, đọc ảnh, phạm vi quét theo ngày/số bài, trần bình luận, vị trí link, khoảng quét lại và chế độ nháp. Có nhánh đọc/trả lời bình luận dưới các bài liên quan.
16. **Phân tích và bình luận trong group nhập bằng link.** Tương tự mục 15 nhưng nguồn nhóm là danh sách trực tiếp và có số nhóm mỗi tài khoản mỗi lượt.
17. **AI trả lời bình luận liên quan tài khoản Facebook.** Form mô tả xử lý bình luận mới, trả lời/nhắc tên qua thông báo, nhận biết sản phẩm, giới hạn độ mới và số phản hồi; có thử nháp và lựa chọn xử lý bình luận của tài khoản nội bộ.
18. **AI xử lý Messenger cá nhân.** Đọc hội thoại và tùy chọn tin nhắn chờ; tư vấn từ sản phẩm; chuyển trường hợp không trả lời được, muốn mua hoặc khiếu nại cho người; có giới hạn thời lượng và chế độ nháp.
19. **Phản hồi trên bài group đã được app đăng.** Lọc sản phẩm, chọn bài đã xuất bản, giới hạn tuổi bài, số tài khoản/bài và số bình luận mỗi lượt; có thử nháp. Đây là chức năng tương tác nhiều tài khoản được demo mô tả, chưa kiểm chứng thực tế.
20. **Gửi Messenger theo danh sách người nhận.** Nhận danh sách hoặc CSV, kiểm tra mục hợp lệ, nội dung, lượng người/lượt, phân phối danh sách giữa tài khoản và khoảng nghỉ giữa tin.
21. **Tham gia nhóm gắn với hồ sơ sản phẩm.** Có số tài khoản tương tác cần phân công cho mỗi nhóm, số nhóm/lượt và chế độ chỉ đọc trạng thái; tên mẫu nêu AI hỗ trợ câu hỏi tham gia.

### TikTok — 5 mẫu

22. **Xuất bản video từ thư mục.** Dùng kho chung hoặc riêng theo profile, theo dõi số bài còn lại, mở kho và tạo cấu trúc mẫu.
23. **Duyệt luồng For You theo phiên.** Điều chỉnh thời lượng và tỷ lệ thả tim video.
24. **Tương tác video từ danh sách URL.** Chọn thích, bình luận, lưu; nhận link và tập câu bình luận từ ô nhập hoặc file, có nguồn CSV.
25. **AI trả lời bình luận dưới video của tài khoản.** Chọn số video mới cần kiểm tra, tuổi bình luận và lượng phản hồi; nhận biết sản phẩm, bỏ qua một số phản hồi trùng/nội bộ theo mô tả form; có chế độ nháp.
26. **Bình luận trong buổi phát trực tiếp.** Đầu vào là URL LIVE đang hoạt động và tập câu bình luận; chưa thấy cấu hình đầy đủ mọi tình huống buổi live kết thúc.

### YouTube — 2 mẫu

27. **Đăng video từ kho lên kênh.** Có công khai/không công khai/riêng tư, lựa chọn hẹn trong Studio, tag, playlist, thông báo người đăng ký, khai báo nội dung AI/chỉnh sửa, nội dung trẻ em và ID kênh khi một tài khoản có nhiều kênh.
28. **Xem và tương tác với video chỉ định.** Nhận URL, thời gian xem, lựa chọn thích, bình luận, đăng ký và tập câu bình luận. Form có một phần điều khiển cảm xúc dùng chung không phù hợp hoàn toàn YouTube; không suy ra nền tảng hỗ trợ những cảm xúc đó.

### Threads — 7 mẫu

29. **Đăng nội dung Threads từ thư mục.** Dùng kho chung hoặc riêng profile, kiểm tra hàng chờ và trạng thái file.
30. **Xuất bản bài AI đã duyệt theo sản phẩm.** Chọn hồ sơ sản phẩm và số bài tối đa mỗi lượt.
31. **Tương tác bài Threads theo URL.** Bật thích, trả lời hoặc đăng lại; nhập tập câu và có nút tạo câu bằng AI.
32. **Duyệt bảng tin Threads theo phiên.** Đặt thời lượng và tỷ lệ thích bài.
33. **AI trả lời dưới bài của tài khoản Threads.** Có giới hạn bài cần xem, số trả lời, tuổi nội dung, thử nháp và nhận diện sản phẩm; mô tả loại trừ xử lý lượt nhắc tên ngoài bài của mình.
34. **Tương tác bài Threads đã được app xuất bản.** Chọn sản phẩm/bài, giới hạn số tài khoản và lượt trả lời, tuổi bài; có chế độ chỉ ghi dự thảo vào nhật ký.
35. **Thu thập nội dung Threads ra CSV.** Chọn đọc bài theo hồ sơ, trả lời dưới bài hoặc kết quả từ khóa; danh sách đích, số mục tối đa và thư mục xuất.

### Instagram — 6 mẫu, gồm đăng nhập Threads

36. **Đăng ảnh, nhiều ảnh hoặc Reel từ thư mục.** Chọn kho theo tài khoản hoặc kho dùng chung và kiểm tra số nội dung còn lại.
37. **Đăng nội dung Instagram do AI soạn và đã duyệt.** Chọn sản phẩm và lượng bài/lượt.
38. **Duyệt feed, Reels hoặc Story theo phiên.** Chọn một bề mặt hoặc kết hợp, thời lượng; có tùy chọn bình luận AI theo nội dung đang xem.
39. **Tương tác bài Instagram từ link.** Bật thích, lưu, bình luận hoặc theo dõi tác giả; dùng tập câu hoặc tạo bằng AI.
40. **AI trả lời bình luận dưới bài Instagram của mình.** Chọn số bài mới cần xem, số phản hồi, tuổi bình luận, nhận biết sản phẩm và thử nháp. Mô tả form có đọc lại trang để xác nhận phản hồi.
41. **Khởi tạo phiên Threads thông qua Instagram cho nhiều profile.** Đây là mẫu nằm trong tab Instagram; chưa thấy các trường riêng ngoài cấu hình đợt chạy ở trạng thái khảo sát.

### X — 6 mẫu

42. **Xuất bản chữ, ảnh, video hoặc chuỗi bài từ thư mục.** Cho phép tách bài dài thành thread hoặc báo lỗi nếu vượt giới hạn một bài; có lựa chọn ghim bài vừa đăng.
43. **Đưa nội dung AI đã duyệt lên X.** Chọn hồ sơ sản phẩm; không thấy thêm trường riêng trong nhánh đã mở.
44. **Duyệt timeline X theo phiên.** Có thời lượng, tỷ lệ thích và chủ đề tìm bổ sung.
45. **Thích hoặc đăng lại bài X theo link.** Danh sách URL cùng lựa chọn từng loại hành động.
46. **Tìm bài rồi soạn phản hồi AI.** Nguồn từ khóa, luồng đề xuất hoặc tài khoản đang theo dõi; chọn trả lời hay quote, số câu mỗi lượt và chế độ chỉ ghi nháp vào log.
47. **Quản lý bài X thuộc tài khoản.** Nhận danh sách URL, chọn ghim, bỏ ghim hoặc xóa. Không thực hiện các thao tác đó trong khảo sát.

### Reddit — 5 mẫu

48. **Đăng bài từ thư mục tới subreddit.** Mỗi bài gắn một sub; có danh sách đích dự phòng, dùng sub đã tham gia, đích hồ sơ cá nhân và ánh xạ flair theo sub.
49. **Xuất bản bài Reddit do AI soạn và đã duyệt.** Chọn hồ sơ sản phẩm; các tham số xuất bản khác chưa lộ ở nhánh khảo sát.
50. **Duyệt nội dung Reddit theo phiên.** Chọn Home, Popular, danh sách sub hoặc phối hợp; có thời lượng và tỷ lệ thích.
51. **Soạn bình luận AI cho bài mới trong các sub.** Danh sách sub, từ khóa, hồ sơ nội dung, số bình luận, tuổi bài; có ba chế độ: nháp, chờ duyệt hoặc đăng trực tiếp.
52. **Tham gia subreddit theo danh sách.** Nhận tên hoặc link; mô tả cho phép để trống để cập nhật danh sách sub hiện có.

### WhatsApp — 4 mẫu

53. **Liên kết WhatsApp Web vào profile.** Hỗ trợ luồng QR, tên mẫu và mô tả nhắc mã ghép thiết bị; đặt thời gian chờ, cần cửa sổ nhìn thấy để người dùng hoàn tất.
54. **Gửi tin tới danh sách số điện thoại.** Nhập tay/CSV, nhận diện số hợp lệ, mã quốc gia, nội dung, số người/lượt, phân phối giữa tài khoản và khoảng nghỉ.
55. **AI trả lời hội thoại WhatsApp.** Chọn sản phẩm hoặc tự nhận biết; giới hạn khách/vòng, phút chạy và tuổi tin; thử nháp, câu xác nhận khi có số điện thoại và chuyển người xử lý.
56. **Mở và đọc WhatsApp theo phiên.** Có thời lượng, lựa chọn đọc kênh công khai và trần kênh theo dõi mỗi ngày.

### Google Flow — 1 mẫu bổ sung

57. **Tạo ảnh cho bài nháp bằng profile Flow.** Chọn số bài/lượt, một đến bốn ảnh/bài, tỷ lệ vuông/ngang/dọc; có chế độ chỉ kiểm tra đăng nhập. Giao diện còn có tùy chọn xử lý dấu Gemini trên ảnh. Kết quả được mô tả là gắn vào bài nháp để duyệt; chưa kiểm tra tạo ảnh thật.

## 5. Page và WordPress có cấu hình riêng

**Page là tài sản nằm dưới tài khoản quản lý.** Form đăng Page quét danh sách Page theo từng profile, hiện lần quét, bật/tắt cả profile hoặc từng Page và làm mới kết quả. Mỗi Page có thư mục, số ảnh/video/album, số bài chờ và đã đăng trong ngày. Caption có thể lấy từ tên file hoặc gắn nguồn caption riêng.

Hộp lịch Page cho chọn khoảng cách giữa các bài hoặc giờ cố định; có lựa chọn đăng bài đầu ngay, bỏ khung nghỉ và xem năm thời điểm kế tiếp. Thay đổi có thể áp cho một Page, mọi Page của profile hoặc tất cả Page đang bật. Giao diện nói việc sửa lịch sẽ xếp lại bài đang chờ và nhắc app cần mở. Đây là luồng khác với template hẹn Fanpage có mô tả hoạt động sau khi tắt máy.

**WordPress có sổ website kết nối.** Mỗi website gồm tên, URL, username và Application Password, nút kiểm tra kết nối, lựa chọn xuất bản hoặc lưu nháp. Có lịch lấy một bài từ kho theo các khoảng giờ/ngày/tuần, nút mở kho, thêm/xóa site và lưu cấu hình. UI thể hiện phương thức xác thực cụ thể này; chưa xác nhận code gọi API, xử lý media, phân loại, SEO metadata hoặc webhook.

## 6. Nội dung, kiến thức sản phẩm và bộ não tổ chức

### Chuỗi nội dung và phê duyệt

Kho nội dung có đường dẫn mặc định trên máy, mở/đổi vị trí, tạo thư mục theo profile và cấu trúc mẫu. Khi đổi vị trí, giao diện nói dữ liệu cũ không tự di chuyển. Có bộ đếm còn bài, đã đăng và lỗi theo kênh/profile. Hai đích của trình viết AI là gửi sang hàng đợi duyệt hoặc lưu caption vào kho.

Trình viết nhận ý tưởng, sản phẩm hoặc chủ đề, đích đăng, số bài/caption, link và nguồn ảnh. Ảnh có thể từ thư mục, không dùng ảnh hoặc tạo bằng Google Flow; ảnh Flow có thể riêng từng bài hoặc chung cả đợt và có ảnh tham chiếu. Có lựa chọn tự duyệt, không chỉ chế độ duyệt tay. Gán cứng tài khoản cho bài là tùy chọn nâng cao; UI cảnh báo bài có thể nằm chờ nếu tài khoản đó chưa sẵn sàng.

Hàng đợi duyệt phân biệt bài đăng và bình luận, hiển thị tài khoản, sản phẩm, đích, thời hạn, bài gốc và lý do AI lựa chọn. Có sửa trực tiếp, viết lại, duyệt/bỏ, chọn nhiều, trạng thái chờ, đã duyệt, đã đăng, lỗi và hết hạn. Không nên khẳng định Loha luôn yêu cầu duyệt: nhiều form phản hồi mô tả gửi trực tiếp khi bật, đồng thời cung cấp chế độ nháp.

### Kiến thức cho Agent: hồ sơ có phiên bản được duyệt

Có hai loại mục: sản phẩm và chủ đề chỉ dùng tương tác. Mỗi mục có tài liệu, thông tin cấu trúc, FAQ, từ khóa và ảnh mẫu; có đổi tên, lưu trữ, xóa, trạng thái đang dùng hoặc chờ duyệt. Khi sửa, UI nói AI tiếp tục dùng bản đã duyệt trước đó cho tới lúc bản mới được chấp nhận.

Thông tin cấu trúc bao gồm giới thiệu, mô tả, lời kêu gọi, các link liên hệ, tính năng/lợi ích, gói/giá/ghi chú, khách hàng mục tiêu, vấn đề của khách, điểm khác biệt, giọng văn và điều không được nói. Có dấu nguồn cạnh thông tin và phân biệt nhập tay với thông tin từ tài liệu.

Tài liệu có thể dán văn bản hoặc thêm file, theo dõi trích xuất, xóa nguồn và yêu cầu AI biên soạn. Demo có file PDF mẫu và ước tính số lần gọi/token. FAQ có bật/tắt, sửa/xóa, nguồn từ tài liệu/nhập tay/hội thoại; các câu khách hỏi mà AI chưa xử lý được được gom để người dùng bổ sung câu trả lời. Từ khóa chia thành tìm group và nhận diện bài có nhu cầu, có AI đề xuất. Đây là bằng chứng UI cho nhập và trích xuất tài liệu; không xác định thuật toán retrieval, embedding hoặc cơ sở dữ liệu vector.

### Bộ não công ty

Hồ sơ tổ chức có chín nhóm thông tin: tên, ngành, sản phẩm/dịch vụ, khách hàng, mục tiêu, giá trị/cách làm, phân công, liên hệ/giờ làm và quy tắc riêng. Có luồng để AI phỏng vấn người dùng rồi gửi hồ sơ duyệt. Giọng văn, điều không được hứa và dữ kiện được ghim có vùng riêng.

Ghi nhớ chia thành công ty/công việc và sở thích của người dùng, có sửa/xóa, hạn mức ký tự và ghim thành sự thật. Tri thức nhận file, nội dung dán, URL hoặc trang tự tạo; chia nhóm công ty, sản phẩm, quy trình/chính sách, bài học và tài liệu gốc; có ô hỏi thử, tìm và mở thư mục.

Tab hoạt động có tự học, tìm theo ý nghĩa với nhãn Gemini, kiểm tra tình trạng liên kết giữa trang, thay đổi gần đây, người/phòng tạo thay đổi và hoàn tác. Có khu kỹ năng chung của tổ chức. Các điều khiển này chứng minh sản phẩm thiết kế một lớp tri thức có quản trị; chưa chứng minh cách lập chỉ mục hay chất lượng trả lời.

## 7. Trợ lý, công ty AI, tích hợp và tìm kiếm

### Chat và phân công công việc

Chat có hội thoại mới, lịch sử và khung dùng chung trong app. Kế hoạch trình bày nhiệm vụ, các bước, tài khoản, thời điểm, hành động chuẩn bị/thực thi/lặp lại và nút duyệt hoặc từ chối. Ví dụ mẫu bao trùm tìm nhóm, chuẩn bị nội dung, đăng bài, trả lời và báo cáo. Kế hoạch mẫu không phải lịch đã chạy thành công.

Công ty AI có công tắc tổng, ba mức tự chủ và ngưỡng số tài khoản khiến công việc phải chờ duyệt. Có bốn phòng Media, Marketing, Nhân sự, Kinh doanh/CSKH, mỗi phòng bật/tắt và chọn model. CEO có giờ lập kế hoạch, giờ báo cáo, model riêng. Hàng đợi duyệt thể hiện hành động cụ thể như thay FAQ hoặc tạo lịch.

Văn phòng hiển thị vai trò, đang làm/rảnh/cần người xem, việc hiện tại, góc nhìn theo phòng và trang trí theo mùa. Nó là lớp theo dõi trực quan; chưa đủ bằng chứng về cơ chế nhiều agent thật sự chạy đồng thời hoặc giao tiếp nội bộ.

### Model, API và tạo ảnh

UI có cấu hình Groq, Gemini, OpenRouter, thêm/kiểm tra key và endpoint tùy chỉnh. Lựa chọn model của phòng gồm tự động, các mức Gemini, Mistral qua nguồn được ghi là xKiro và OpenRouter. Tổng quan liệt kê nguồn AI web như ChatGPT, Grok, DeepSeek, Kimi, Qwen, Perplexity; màn hình khác có trạng thái Gemini web. Đó là tên tích hợp xuất hiện, không xác nhận từng nguồn đều kết nối được.

Bảng mức dùng AI có số lượt và token hôm nay, token bảy ngày, trạng thái; chưa thấy chi phí quy đổi tiền. Giao diện nói key lưu tại máy và nội dung AI được gửi đến nhà cung cấp. Không nên mô tả toàn bộ xử lý là offline. Google Flow có tạo profile mới, gắn nhãn profile hiện có, mở đăng nhập, kiểm tra phiên, xử lý bài chờ ảnh và lịch lặp theo giờ.

### Quyền công cụ, skill và search

Ma trận quyền tách **chat trực tiếp** và **tự chạy**. Nhóm quyền gồm đọc dữ liệu app, tìm/đọc web, xem ảnh, xem tài khoản/lượt chạy/log, chạy workflow/tạo lịch, nội dung/duyệt, kho group và sửa profile/proxy. Một số quyền đọc luôn bật. Số công cụ hiển thị là số đếm mẫu, không phải danh sách API đã kiểm chứng.

Skill cá nhân có thêm, bật/tắt cho chat, xem/sửa, xóa; có khu skill cài sẵn. Demo thể hiện đề xuất tạo skill mới hoặc sửa SKILL.md, xem thay đổi và bỏ bản vá trong hàng đợi duyệt. Chưa xác nhận tải từ GitHub, chia sẻ marketplace, môi trường thực thi hoặc SDK skill.

**Có quyền tìm kiếm/đọc web và các ô tìm cục bộ.** Tìm profile, proxy, automation, bài đăng, nhật ký và hỏi thử tri thức đã thấy. **Chưa quan sát một Global Search duy nhất tìm xuyên toàn app.** Không suy ra công cụ web là Google, Brave, Tavily hoặc provider nào khác. Nhãn MCP xuất hiện trong bộ lọc log là dấu hiệu UI; chưa đủ xác nhận một MCP server công khai hay bộ công cụ cho agent ngoài.

### Telegram: 17 loại thông báo

Cấu hình có bật thông báo, Bot Token, Chat ID, lấy Chat ID, tin thử, hướng dẫn và dùng lại bot trợ lý. Có 17 nhóm sự kiện bật/tắt riêng:

| Nhóm | Các sự kiện quan sát được |
|---|---|
| Quan trọng — 6 | Sự cố và phần cần người xử lý; lượt chạy lỗi; Facebook yêu cầu xác minh; tài khoản bị giới hạn hành động; hội thoại cần người; khách để lại số điện thoại. |
| Thông thường — 7 | Lượt chạy thành công; kết thúc đợt nhiều tài khoản; kết quả lịch; báo cáo tin nhắn định kỳ; chuyển giai đoạn hoạt động tài khoản; proxy lỗi; app dừng bất thường. |
| Ít ưu tiên — 4 | Mở profile thủ công; nhập cookie/extension; hoàn tất phiên hoạt động trong ngày; báo cáo cuối ngày. |

Bot điều khiển công việc và bot thông báo có thể dùng chung theo UI. Cơ chế xác thực lệnh, phân quyền chat, webhook/long polling và độ tin cậy gửi chưa được kiểm tra.

## 8. Hộp thư, khách tiềm năng và đo lường

Hộp thư có ba lớp: cần người trả lời, mọi hội thoại và khách tiềm năng. Mỗi hội thoại gắn tài khoản, sản phẩm, tin gần nhất, số câu AI đã gửi và trạng thái. Có dừng/tiếp tục AI, đánh dấu spam, mở profile, chép link và xem tin. Danh sách khách có ngày, tên, điện thoại, địa chỉ, sản phẩm, ghi chú; trạng thái mới, đã liên hệ, xong hoặc rác; có CSV. Đây là CRM cơ bản, chưa thấy pipeline cơ hội, đơn hàng, thanh toán hay phân công nhân viên thật.

Danh sách bài theo dõi hẹn lịch, chờ duyệt, chờ đăng, đang đăng, đã đăng, nhóm giữ duyệt, lỗi và bỏ. Các trường hợp lỗi phân biệt chưa bấm đăng, đã bấm nhưng chưa thấy bài và không biết thao tác đã thực hiện hay chưa. Điều này hữu ích để thiết kế MVP tránh đăng trùng khi thử lại. Có tìm nhiều thuộc tính, lọc nguồn/đích/người đăng/sản phẩm, gộp cùng nội dung và sắp xếp theo thời gian hoặc hiệu quả.

Lịch bài có tuần/tháng, lọc nền tảng/profile, hiển thị bài cố định và lần chạy chọn nội dung lúc thực thi. Thống kê có đọc thủ công hoặc tự đọc, lượt thích/bình luận/chia sẻ/xem, mốc dữ liệu và đọc lại. Tab hiệu quả so theo profile, kênh hoặc giờ đăng, khoảng thời gian, số bài có dữ liệu, trung bình và bài tốt nhất. Một bài thiếu số liệu được phân biệt với giá trị bằng không. Không quan sát Ads spend, ROAS hoặc chuyển đổi doanh thu.

Nhật ký tách hành động, batch và run. Có lọc thời gian/tài khoản/chức năng/kết quả, tìm nội dung, CSV, liên kết bài đích; batch ghi tiến độ và số chạy đồng thời; run ghi thời gian bắt đầu/kết thúc, thời lượng, trạng thái và đường mở log app. Website quảng bá ảnh chụp bằng chứng từng lượt; trang run mẫu đã mở chỉ có thông tin cơ bản, nên chưa xác nhận màn hình xem trace/screenshot chi tiết trong demo.

## 9. Những điểm mới so với chỉ đọc website

| Khi chỉ đọc trang công khai | Khi kiểm tra sâu demo |
|---|---|
| Chỉ biết có nội dung và thông tin doanh nghiệp cho AI. | Thấy tài liệu nguồn, trích xuất, dữ liệu cấu trúc, FAQ chưa trả lời, bản nháp/bản được duyệt và dấu nguồn. |
| Công ty AI và văn phòng chủ yếu là tuyên bố marketing. | Có mức tự chủ, model theo phòng, giờ CEO, hàng đợi hành động, trạng thái nhân sự và cảnh văn phòng. |
| Chưa biết nguồn model và công cụ tìm kiếm. | Thấy các provider/key/endpoint, token usage, quyền web search và skill có bản vá cần duyệt. |
| Chỉ biết Telegram nhận việc/báo cáo. | Thấy cấu hình bot/chat và chính xác 17 loại thông báo. |
| Tưởng mọi lịch đều cần máy bật. | Có lịch cục bộ, lựa chọn hẹn trong YouTube và template Fanpage quảng bá xuất bản sau khi tắt máy; phải xác minh riêng. |
| Chưa thấy CRM và thống kê rõ. | Có hội thoại, lead CSV, lịch bài và đo tương tác; tất cả đang là dữ liệu mô phỏng. |

**Chưa quan sát:** Ads Manager, tạo campaign/ad set/ad, ngân sách, đấu giá, audience, Pixel/CAPI, tối ưu ROAS; Global Search xuyên app; tài liệu API ngoài; framework điều khiển browser; cấu trúc database; mã nguồn mở hoặc giấy phép cho phép fork. Tên ví dụ có chữ “Ads” trong ô tên profile không phải tính năng quảng cáo.

Website và demo cũng có một số khác biệt về nền tảng, giá, quyền theo gói, hệ điều hành và số liệu mẫu. Không nên dùng các con số giả lập làm benchmark. Để xây MVP, nên chuyển các chức năng hữu ích ở trên thành thiết kế và tiêu chí nghiệm thu độc lập, rồi kiểm thử riêng từng connector trên tài khoản được phép quản lý.

## 10. Nguồn

1. [Demo LOHA Agents — nguồn quan sát giao diện trực tiếp ngày 08/12/2026](https://lohaagent.com/demo).
2. [Trang chủ và quy trình giao việc](https://lohaagent.com/#how).
3. [Giới thiệu sản phẩm](https://lohaagent.com/about).
4. [Bảng giá và phạm vi tính năng được hãng quảng bá](https://lohaagent.com/pricing).
5. [Video hướng dẫn](https://lohaagent.com/huong-dan).
6. [Bài của hãng về AI agent](https://lohaagent.com/blog/ai-agent-la-gi) — phần kiến trúc tổng quát không phải tiết lộ kỹ thuật nội bộ.
7. [Bài của hãng về phản hồi Facebook](https://lohaagent.com/blog/tu-dong-tra-loi-tin-nhan-facebook).
8. [Bài của hãng về viết nội dung](https://lohaagent.com/blog/ai-viet-content-mang-xa-hoi).
9. [Bài của hãng về lên lịch đa nền tảng](https://lohaagent.com/blog/len-lich-dang-bai-da-nen-tang).
10. [FAQ sản phẩm LOHA Agents tại website công ty](https://lohatech.vn/san-pham/autobrowser) — có một số thông tin gói/phiên bản khác website mới.
11. [Chính sách dữ liệu](https://lohaagent.com/legal/privacy-policy).
12. [Điều khoản sản phẩm](https://lohaagent.com/legal/terms-of-service) — mô tả quyền sử dụng thương mại, không cung cấp bằng chứng về giấy phép nguồn mở.
