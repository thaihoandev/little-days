# Clip dấu mốc và trải nghiệm xem ảnh

## Cách sử dụng

Trong **Thêm/Sửa dấu mốc**, chọn ảnh hoặc **Thêm một đoạn phim nhỏ**, viết tên và lưu. Một dấu mốc có tối đa sáu ảnh và hai clip. Nhận MP4, MOV hoặc WebM dài **1–10 giây**, tối đa **20 MB mỗi tệp**; máy chủ kiểm tra nội dung thật, không chỉ đuôi tệp. Clip được chuẩn hóa thành MP4 H.264/AAC, tối đa 720 px cạnh dài, 24 fps, tối đa 6 MiB sau tối ưu, kèm ảnh bìa WebP. Ảnh hiện có được giữ nguyên.

Trên card, clip tự phát không tiếng khi ít nhất 60% khung nằm trong vùng nhìn. Chỉ một clip phát tại một thời điểm. Nút loa bật tiếng; nút mở rộng mở clip trong popup có điều khiển phát và tải xuống. Clip dừng khi ra ngoài màn hình, chuyển tab hoặc mở dialog. Khi bật giảm chuyển động/tiết kiệm dữ liệu, người xem bấm phát chủ động. Trình duyệt có thể chặn tự phát; nút phát vẫn dùng được.

Ảnh card được ghép sát với khe 2 px, bỏ viền trắng/padding kiểu ảnh in cũ. Ảnh preview cắt từ tâm bằng cover, một khung bo góc chung; mở popup vẫn xem đủ ảnh. Hôm nay, Lịch và Timeline dùng cùng thành phần. Card một ảnh có một cột chiếm trọn chiều ngang; không giữ cột trống của bố cục nhiều ảnh. Popup nền tối có thanh ảnh nhỏ, phím mũi tên, nút tải xuống và nút xem ảnh gốc. Mặc định mở bản WebP tối đa 1280 px; giữ tối đa ba ảnh hiển thị/liền kề để chuyển nhanh. Thanh ảnh nhỏ chỉ dựng tối đa bảy mục gần vị trí đang xem. Tải xuống vẫn lấy bản ảnh đang lưu trên máy chủ, không lấy ảnh preview.

Nếu tải một phần thành công, các tệp đã lưu vẫn còn; form giữ lại tệp lỗi để thử lại. Gỡ clip dùng hộp xác nhận trong ứng dụng. Lịch sử giữ clip giống ảnh; khôi phục phiên bản lấy lại clip. Lịch sử/thùng rác tiếp tục tính dung lượng cho đến khi không còn tham chiếu hoặc xóa vĩnh viễn.

## Quyền, dữ liệu và vận hành

- Clip và ảnh bìa thuộc cùng chủ dấu mốc, dùng quyền không gian hiện tại cho mỗi request, kể cả HTTP Range, ETag, history và trash. URL API không phải URL Cloudinary công khai.
- Hai object `clips/<uuid>.mp4` và `.webp` được đăng ký vào owner operation và quota trước khi ghi. Upload receipt, CAS, lịch sử, cleanup, xóa tài khoản và backup đều xét cả hai object. Hai lần chọn tệp riêng không bị gộp vì cùng bytes. Dọn media của upload lỗi phải chờ cùng khóa của luồng ghi rồi mới kiểm tra tham chiếu hiện tại/lịch sử; khi chưa xác định được kết quả commit thì giữ media để đối soát sau.
- Chuẩn hóa clip chạy ngay trong API, không cần worker cloud hoặc biến môi trường mới. Một tác vụ chuẩn hóa chạy tại một thời điểm; nếu đang bận trả lỗi tạm thời, client thử lại có giới hạn. Clip đầu vào giới hạn 4K/8,4 megapixel, chuẩn hóa giới hạn tổng 70 giây và toàn lượt xử lý API/upload clip tối đa 110 giây trước khi ghi metadata, chừa khoảng dưới [proxy timeout 120 giây của Vercel](https://vercel.com/docs/limits#proxied-request-timeout). Mạng gửi tệp lên quá chậm vẫn có thể chạm timeout của proxy; receipt dùng để đối soát thay vì tải trùng. Bộ nhớ cache có giới hạn. Chưa đo tải đồng thời trên Render Free bằng dữ liệu thật.
- ZIP cá nhân có clip dùng manifest v2, đóng gói MP4 và ảnh bìa kèm checksum; nhập lại chuẩn hóa clip và tạo ID mới. ZIP không có clip vẫn v1. Như trước, ZIP cá nhân không gồm không gian chung, lịch sử hoặc thùng rác; backup hệ thống gồm chúng. Không tăng giới hạn ZIP 96 MiB/1.500 tệp.
- Session công bố `journalClipsVersion: 1` và `imagePreviewVersion: 1`. FE chỉ bật tải clip/bản preview mới khi API hỗ trợ. Deploy API và FE cùng bản; không hạ API về bản chưa hiểu clip rồi chạy cleanup/backup vì bản cũ không biết tham chiếu loại mới.
- Clip hiện thuộc dấu mốc, chưa trở thành phần tử video trong canvas, album hoặc recap MP4. Không đưa MP4 vào `assets` ảnh của editor. Trang Ảnh đã lưu tiếp tục là thư viện ảnh.

## Tối ưu ảnh

Đường ảnh dấu mốc đọc quyền và danh sách media trong một truy vấn SQL, thay cho dựng lại thông tin không gian/hồ sơ mỗi ảnh. Fixture chủ dữ liệu đo 5 → 1 truy vấn trên cả SQLite và PostgreSQL; không suy ra số truy vấn của mọi loại thành viên từ phép đo này. Quyền không được cache. Bản 480 px/1280 px chia sẻ lượt đọc nguồn đang chạy; cache nguồn tối đa 8 MiB trong hai giây, preview tối đa 16 MiB/64 mục trong năm phút, hai lượt chuyển ảnh đồng thời. Clip có cache byte riêng tối đa 12 MiB trong 30 giây để phục vụ các đoạn Range; quyền vẫn kiểm tra trước khi dùng byte cache hoặc trả 304.

Không chuyển media thành public CDN để lấy tốc độ. Cloudinary authenticated yêu cầu tạo derivative trước bằng eager transformation, không hỗ trợ biến đổi tùy ý ngay lúc truy cập; `private_download_url` không có lợi ích CDN cache. Đợt này dùng cơ chế preview riêng hiện có, không thay storage hay quota bằng các derivative chưa được theo dõi. [Tài liệu Cloudinary về quyền media](https://cloudinary.com/documentation/control_access_to_media).

Phương án muted/playsInline, poster và chỉ tải video nhìn thấy dựa trên [hướng dẫn autoplay của MDN](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay) và [hướng dẫn tải video của Chrome](https://developer.chrome.com/docs/modern-web-guidance/guides/performance/lazy-load-video-and-audio).

## Kiểm chứng

`tests/journal-clips.test.ts` dùng ảnh màu và MP4 tổng hợp, kiểm tra chuẩn hóa thật, receipt, quyền, thu hồi, lịch sử, ZIP, quota references, backup/restore SQLite và purge. PostgreSQL QA còn giữ transaction ghi đang chạy trong khi phía gọi đã nhận lỗi, kiểm tra cả ảnh và clip không bị dọn trước khi COMMIT hoàn tất. Test preview kiểm tra hai kích thước chỉ đọc một nguồn. `media-experience` trong pilot QA kiểm tra upload bằng form, card, tạm dừng khi mở popup/giảm chuyển động, ảnh tối ưu, viewport 1440/390/320 px, Range 206/416 và từ chối tài khoản khác. Có fixture ảnh dọc riêng để kiểm tra một ảnh chiếm trọn chiều ngang, crop từ tâm và không còn viền/padding ảnh cũ ở lịch; so kiểu ảnh và giới hạn overflow theo chiều rộng container responsive. Các test này không gửi dữ liệu người dùng sang dịch vụ thật.

Fixture ảnh màu 2400 × 1600: nguồn JPEG 22.770 byte, thumbnail 398 byte, preview 2.110 byte; hai kích thước đọc nguồn **một lần**. Đây là ảnh tổng hợp dễ nén, không đại diện mức giảm cho ảnh chụp thật. Fixture clip hai giây 800 × 600 thành 720 × 540, khoảng 3,4 KB MP4 và 448 byte ảnh bìa. Thời gian cục bộ không gồm mạng, cold start hoặc Cloudinary production. Trạng thái suite/deploy thực tế được ghi trong bàn giao, không suy ra từ các con số fixture.
