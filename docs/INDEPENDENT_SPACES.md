# Nhiều không gian độc lập

Cập nhật 14/12/2026. Một tài khoản có thể quản lý tối đa 10 không gian chung, mỗi không gian có tên và danh sách thành viên riêng; ngoài ra vẫn có Không gian riêng của tài khoản.

## Cách sử dụng

1. Vào **Dòng thời gian → Chia sẻ dòng thời gian**.
2. Nhập **Tên không gian mới**, bấm **Tạo không gian**. Không gian vừa tạo chỉ có bạn; dữ liệu chỉ chia sẻ sau khi người nhận chấp nhận lời mời.
3. Chọn không gian trong **Đang quản lý không gian** để đổi tên, gửi lời mời email hoặc tạo QR cho đúng không gian đó.
4. Người nhận mở lời mời trong ứng dụng và chủ động chấp nhận. Mỗi không gian hỗ trợ tối đa 10 thành viên được mời/chờ chấp nhận, ngoài người quản lý.
5. Dùng bộ chọn trên dòng thời gian hoặc **Lưu vào dòng thời gian** khi tạo dấu mốc để chọn nơi lưu. Thành viên có thể cùng thêm/sửa dấu mốc, ảnh, clip và kế hoạch. Chỉ người quản lý đổi tên, mời/thu hồi thành viên hoặc chuyển dấu mốc sang không gian khác do mình quản lý.
6. Người tham gia bật/tắt **Hiện trên lịch của tôi** độc lập cho từng không gian; tắt tùy chọn này không rời nhóm và không mất dữ liệu.

Câu hỏi, Lọ điều thương, nhịp yêu thương, bản đồ, recap và thông báo cộng tác theo từng không gian. Mời một người vào nhóm A không mở quyền nhóm B, kể cả khi cùng một người quản lý. Không gian riêng và album cá nhân không tự chia sẻ. Album recap đã sao chép thành sổ cá nhân tiếp tục độc lập như trước.

## Dữ liệu và quyền truy cập cũ

API tự nâng cấp metadata của không gian chung cũ theo transaction khi khởi động. Không gian cũ giữ nguyên ID, tên, thành viên, trạng thái lời mời, lựa chọn lịch, dấu mốc/ảnh/clip, lịch sử và đường dẫn đã có. ID cũ là ID tương thích; các không gian mới có UUID riêng.

Migration ghi `ownerId` và `spaceId` rõ ràng, dùng CAS và marker để chạy lại an toàn. Không sao chép hoặc xóa media. Grant ID và thời điểm tham gia được giữ nguyên, nên epoch của nội dung đang khóa trong câu hỏi/lọ không bị đổi chỉ vì nâng cấp. Nội dung riêng tư không chuyển sang nhóm.

Dấu mốc mới của một không gian có namespace `space-journal`; thành viên mới có `space-grant`/`space-member-index`, QR nhóm mới có `space-pair`. API cũ không hiểu các namespace này nên không vô tình mở dữ liệu nhóm mới qua quyền của nhóm cũ khi FE/API triển khai lệch thời điểm. Session có capability `independentSpacesVersion: 1`; FE chỉ hiện chức năng tạo/đổi tên khi API đã hỗ trợ.

Storage owner vẫn là tài khoản quản lý để giữ quota, upload receipt, backup, lịch sử và quy trình xóa tài khoản hiện có. **Quản lý xóa tài khoản thì các không gian họ quản lý bị xóa**, bao gồm dấu mốc do thành viên đóng góp; xóa tài khoản thành viên không xóa không gian của người quản lý. Ảnh do thành viên gửi vào lọ thuộc ledger của người gửi; khi metadata bị xóa, cleanup mồ côi xử lý theo retention hiện có. Không bổ sung tính năng chuyển chủ hoặc xóa cả không gian trong đợt này.

## Vận hành và kiểm chứng

Không thêm biến môi trường, dịch vụ cloud hoặc phí. Triển khai API cùng FE; giữ Render `checksPass`. Không rollback API về phiên bản cũ rồi tiếp tục ghi/xóa dữ liệu nhiều không gian; rollback cần kế hoạch tương thích dữ liệu, không đổi namespace bằng tay.

Kiểm thử liên quan:

- `tests/independent-spaces.test.ts`: bảo toàn dữ liệu cũ/epoch/media/history, migration idempotent/rollback, nhóm khác nhau cùng người quản lý, QR, quyền hiện tại/thu hồi, chuyển nhóm/CAS, backup/restore và xóa tài khoản.
- `node --import tsx scripts/pilot-qa.ts independent-spaces`: tạo/đổi tên/mời/chấp nhận/chuyển nhóm, quyền quản lý và hiển thị desktop/mobile.
- PostgreSQL QA bổ sung cùng suite độc lập vào `npm run test:postgres`; dữ liệu QA/schema riêng, không dùng tài khoản hay ảnh thật.

Đã chạy unit SQLite toàn bộ (203 đạt, 1 bỏ qua theo điều kiện có sẵn), suite mới có 6 kiểm thử migration/isolation/CAS/lifecycle; UI tạo/đổi tên/mời/chấp nhận/chuyển không gian đạt trên desktop 1440 px và mobile 390 px. PostgreSQL và các bước build/API/production được đối chiếu riêng trong kết quả tác vụ.

CI và phiên bản deploy được báo riêng khi bàn giao; các kiểm thử tự động không thay thế xác nhận bằng người dùng thật.
