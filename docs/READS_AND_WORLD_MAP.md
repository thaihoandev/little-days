# Request Hôm nay và bản đồ toàn cầu

## Nguyên nhân và thay đổi — 02/12/2026

- Khi mở `/`, dashboard đã mount rồi mới redirect sang `/today`; `entryKey` mới làm mount lần nữa. Bây giờ chờ redirect trước khi mount dashboard, không bỏ cơ chế khôi phục vị trí khi điều hướng.
- Gộp GET **đang chạy** có cùng đường dẫn. Mỗi người gọi có bản JSON độc lập và quyền hủy riêng; chỉ hủy upstream khi mọi người gọi đã hủy. Kết quả không được giữ sau khi request hoàn tất; tối đa 64 nhóm được theo dõi. Đổi tài khoản, mutation hoặc lỗi quyền xóa nhóm dùng chung để request mới không nhập vào phiên cũ.
- `/journal-state` vẫn là fingerprint nhỏ và vẫn xác minh quyền hiện tại mỗi lần tái sử dụng cache. Lúc mở dashboard, `?sharing=1` cho phép gửi kèm metadata chia sẻ vốn đã được tính, tránh gọi `/timeline-sharing` thêm lần nữa. API cũ không có trường `sharing` thì frontend dùng đường đọc cũ. Polling nền không lấy metadata này khi nội dung chưa đổi.
- `TimelineSharing.state` đọc grant/index, account, profile và metadata không gian theo lô, loại tài khoản đang xóa/tombstone và kiểm tra lại actor trước khi trả. Không cache quyền giữa request; đường ghi, CAS và `access` không đổi. Hồ sơ thành viên thứ ba, cờ hiện trên lịch, không gian riêng và thu hồi vẫn nằm trong fingerprint/quyền tương ứng.

Hai request `holidays` trong tháng cuối năm có thể là **hai năm khác nhau**, không phải cùng dữ liệu bị gọi trùng. Nhịp yêu thương, recap và thông báo cũng là các dữ liệu khác nhau; không bỏ chúng chỉ để giảm số dòng Network.

## Đo fixture trước/sau

`node --import tsx scripts/benchmark-read-queries.ts` dùng SQLite riêng trong `test-results`, hai account giả, không đọc database production. Số truy vấn của `JournalService.state`, chưa gồm HTTP/session middleware:

| Trường hợp           | Trước | Sau |
| -------------------- | ----: | --: |
| Chưa chia sẻ         |     9 |   6 |
| Chủ không gian chung |    23 |   6 |
| Thành viên được mời  |    29 |   7 |

`node --import tsx scripts/pilot-qa.ts read-efficiency` dùng hai account đã xác minh qua mail fixture, bốn ghim quốc tế, tile fixture, desktop 1440 và mobile 390. Dùng `QA_READ_BASELINE=1` chỉ để ghi baseline trước sửa. Lượt baseline và lượt sau đầu tiên ghi nhận:

| GET khi vào Hôm nay từ `/`               | Trước | Sau |
| ---------------------------------------- | ----: | --: |
| `/journal`                               |     2 |   1 |
| `/timeline-sharing`                      |     2 |   0 |
| `/journal-state` (gộp cả biến thể query) |     3 |   2 |
| `/albums?summary=1`                      |     1 |   1 |

Mở/đóng form dấu mốc không làm tăng các request dashboard trong fixture. Hai lượt state còn lại phục vụ dashboard và recap, vẫn kiểm tra quyền. Có kiểm chứng fallback khi API không trả metadata chia sẻ.

Đây là số request/truy vấn trên fixture cục bộ, không phải trace tài khoản người dùng. Thời gian sẵn sàng một lượt không đủ kết luận về tốc độ production; chưa bao gồm mạng Render–Aiven, cold start, Cloudinary hoặc thiết bị thật. Không đổi database, hạn mức upload hay cache quyền để lấy con số nhanh hơn.

## Bản đồ và độ chính xác

- Mặc định mở **Bản đồ địa điểm**, dùng tọa độ được lưu ở mọi quốc gia, không giới hạn viewport ở Việt Nam. Không có ghim thì xem toàn thế giới; có ghim thì fit theo chúng. Khoảng kinh độ ngắn nhất giữ Fiji/Samoa gần nhau qua đường đổi ngày quốc tế. Ghép marker chỉ khi tọa độ thực trùng nhau, không làm tròn vị trí thành một điểm khác.
- Danh sách bên cạnh tìm **các ghim đã tải**, không gọi dịch vụ tìm địa chỉ. Chọn tên kỉ niệm để đưa bản đồ đến tọa độ đó; chỉ danh sách cuộn. Mobile giữ map và điều khiển trong modal.
- Nhãn địa điểm là tên gợi nhớ, không tự geocode. GPS yêu cầu độ chính xác cao và vị trí mới; hiển thị sai số thiết bị báo, người dùng có thể chỉnh ghim. Độ chính xác còn tùy thiết bị/quyền truy cập.
- Chọn thêm từ sơ đồ tỉnh chỉ gợi ý vùng xem. Tâm tỉnh không còn tự lưu thành vị trí kỉ niệm. Dữ liệu tọa độ đã lưu trước đây được giữ nguyên; mở sửa dấu mốc để điều chỉnh ghim nếu trước đây chọn nhầm.
- Sơ đồ 34 tỉnh Việt Nam còn là tab tùy chọn, có nguồn và giới hạn tại [nguồn bản đồ](VIETNAM_MAP_DATA.md). Không dùng nhãn để suy tỉnh cho một điểm bất kỳ trên biển/ngoài nước. Nhãn chính xác chỉ dự phòng cho mép đảo/bờ biển trong 3 km của polygon tỉnh tương ứng; không chọn tỉnh gần nhất từ toàn bộ danh mục. Kế hoạch tương lai vẫn không tính là dấu chân đã đi.
- Tile dùng OpenStreetMap hiện có, giữ attribution và cache HTTP trình duyệt; không thêm tải offline/prefetch, API key hoặc dịch vụ tính phí. Tile server nhận tọa độ tile hiển thị và origin theo cơ chế trình duyệt; ảnh, tên và nội dung kỉ niệm tiếp tục đi qua API riêng. Xem [Leaflet](https://leafletjs.com/reference.html) và [tile policy](https://operations.osmfoundation.org/policies/tiles/).

## Kiểm chứng

- `tests/pending-gets.test.ts`, `tests/validated-read.test.ts`: gộp request, clone riêng, abort độc lập, đổi actor/mutation, lỗi không được giữ lại, tái kiểm tra quyền và giới hạn cache.
- `tests/timeline-sharing.test.ts`: đối chiếu state theo lô với đường `space` có kiểm quyền, thay profile thành viên thứ ba, tài khoản đang xóa và thu hồi; chạy SQLite và PostgreSQL QA.
- `tests/map-geography.test.ts`, `tests/priority-3-features.test.ts`: tọa độ quốc tế, đường đổi ngày, tọa độ không hợp lệ, nhãn sai, đảo/bờ biển và danh mục hiện hành.
- UI `read-efficiency`, `journal-refresh`, `main-pages`, `priority-flows`: request, popup, GPS, pin/ảnh, zoom, ghim từ tỉnh, modal và desktop/mobile. API/build/production và PostgreSQL runner dùng fixture riêng; xem kết quả thực tế khi bàn giao, không coi danh sách suite là bằng chứng tất cả đã chạy.

Không cần thêm biến môi trường hoặc thay worker. Triển khai API/FE theo CI hiện có; frontend có fallback cho API chưa hỗ trợ hydration.
