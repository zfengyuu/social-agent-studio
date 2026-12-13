# Đối chiếu LOHA Agents và Social Agent Studio

**Ngày xem:** 13/12/2026.
**Nguồn:** [demo LOHA](https://lohaagent.com/demo), trang giới thiệu, hướng dẫn sử dụng, chính sách bảo mật và điều khoản. Khung demo tự ghi rõ đây là dữ liệu mẫu và không có nội dung nào được đăng hoặc gửi đi.

## LOHA công bố và cho xem điều gì

- LOHA mô tả sản phẩm là ứng dụng desktop cho macOS và Windows. Trang giới thiệu nói mỗi profile có vùng riêng cho browser storage, cookie, proxy và fingerprint; đồng thời tuyên bố họ có engine C++ thay đổi fingerprint trình duyệt. Đây là tuyên bố của nhà cung cấp; lần khảo sát này không xác minh mã nguồn hay hiệu quả kỹ thuật.
- Luồng thao tác được thể hiện là: tạo profile → gán proxy → chọn workflow → chọn profile chạy hoặc đặt lịch → xem nhật ký và lỗi. Hướng dẫn của họ có video về profile/proxy, automation, chạy hàng loạt, viết nội dung AI và giao việc cho Agent.
- Demo thể hiện nội dung AI đi qua hàng đợi duyệt của con người trước khi chạy. Một kế hoạch mẫu chia việc thành chuẩn bị, nội dung, xuất bản và chăm sóc khách hàng; giao diện cảnh báo rằng duyệt kế hoạch trong app cài đặt sẽ thực hiện việc thật trên các tài khoản đã chọn.
- Chính sách bảo mật của LOHA nói dữ liệu vận hành nằm trên máy người dùng, máy chủ của họ dùng để xác thực tài khoản/giấy phép, còn lưu lượng tới mạng xã hội, AI và proxy đi thẳng từ máy người dùng đến các nhà cung cấp đó. Điều khoản mô tả app điều khiển trình duyệt theo workflow/lệnh do người dùng thiết lập.
- Demo cũng có các mục anti-detect/fingerprint, mô phỏng hành vi, tương tác hàng loạt và seeding. Tài liệu này chỉ ghi nhận chúng là chức năng quan sát được. Social Agent Studio không được sao chép cơ chế né phát hiện, tương tác giả, gửi tin không mong muốn hoặc ghi/xuất bản hàng loạt thiếu ủy quyền.

Nguồn: [Giới thiệu LOHA](https://lohaagent.com/about), [demo](https://lohaagent.com/demo), [hướng dẫn](https://lohaagent.com/huong-dan), [chính sách bảo mật](https://lohaagent.com/legal/privacy-policy), [điều khoản](https://lohaagent.com/legal/terms-of-service).

## Những gì demo không chứng minh

Đây là mô phỏng trên web với tài khoản, số lượt chạy, nội dung và trạng thái mẫu. Trong lần xem này không kết nối tài khoản thật và không chạy thao tác mạng xã hội. Trang công khai không đưa mã nguồn, giao thức runtime hay kết quả kiểm thử độc lập. Vì vậy cần phân biệt thứ nhìn thấy trong demo với tuyên bố về app cài trên máy; không coi cả hai là bằng chứng độc lập về khả năng vận hành, tuân thủ nền tảng hay độ an toàn tài khoản.

## Social Agent Studio hiện làm được gì

Social Agent Studio là ứng dụng local-first dùng Tauri, React, dịch vụ Rust, SQLite và Playwright sidecar. Đã có quản lý workspace/profile, session và lease trình duyệt, cấu hình proxy cục bộ, duyệt/cấp extension theo hash, job đọc dữ liệu, lịch chạy job đọc, nhật ký hoạt động, sổ ghi nhận phê duyệt cục bộ và màn tổng quan workspace.

Phạm vi thực thi hiện hẹp hơn demo quảng bá của LOHA:

- Danh mục workflow F02 là tài liệu tham khảo; F02-04 chỉ chạy job `profile_read` có giới hạn. Scheduler chỉ phát job đọc đó khi app đang mở.
- F02-05 lưu phê duyệt cục bộ cho payload/hành động đã định kiểu, nhưng chưa thực thi bài đăng hay trả lời trên mạng xã hội; chưa có bộ thực thi ghi social production.
- F03-01 có cấu hình provider và probe cố định; lần ping thật do chủ app chủ động bấm vẫn đang chờ. Company/product knowledge và agent chat chưa hoàn thành, nên các bước AI phụ thuộc vẫn đang chặn.
- Đọc Facebook và xuất bản Facebook nằm sau các cổng pilot/ủy quyền riêng. Checklist cục bộ không chứng minh quyền truy cập của nền tảng.

## Mẫu UX an toàn nên áp dụng

1. Làm rõ bước kế tiếp bằng vài shortcut dẫn tới route thực sự có chức năng.
2. Đưa việc lỗi hoặc chờ duyệt vào hàng đợi, kèm nguồn, phạm vi, thời hạn và cách khôi phục an toàn.
3. Hiển thị trạng thái chạy và hoạt động gần đây từ dữ liệu đã lưu; phân biệt rõ “không có dữ liệu” với “không tải được”.
4. Cho xem trước phạm vi kế hoạch trước khi chạy; phân biệt nháp, được duyệt cục bộ, đã xếp hàng, đang chạy, thành công, thất bại và chưa rõ kết quả.
5. Giữ trạng thái profile, cấu hình mạng, quyền thao tác và sức khỏe runtime trên đúng màn hình quản lý của chúng.

Đây là mẫu UX để tham khảo, không phải cam kết sao chép toàn bộ chức năng LOHA. Feature contract và dependency hiện có vẫn là nguồn quyết định triển khai. Không thêm stealth/fingerprint, tương tác giả, ghi social hàng loạt hay thao tác bên ngoài tự động nếu chưa có feature được review và ủy quyền cụ thể.
