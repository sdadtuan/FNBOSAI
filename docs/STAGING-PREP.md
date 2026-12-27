# Chuẩn bị Staging FNBOSAI — Đợt 1

Tài liệu này chỉ chuẩn bị quy trình. **Không tạo tài nguyên trên server và không deploy** cho đến khi có lệnh "OK deploy".

## Phạm vi local hiện tại

| Thành phần | Giá trị |
| --- | --- |
| Database | `fnbosai_dev` cổng host **5434** |
| API | **4100** |
| Web | **3201** |
| Print simulator | **4110** |
| User migration/owner | `fnbosai` |
| User ứng dụng | `fnbosai_app` (chỉ `fnbosai_dev`) |

Không dùng cổng 5432 / 5433 / 3200 và không đụng `RNOSAI` / `PTTSHOP`.

## Việc cần làm khi được phép deploy Staging

1. Tạo máy chủ Staging riêng, database `fnbosai_staging`, user migration và user ứng dụng tách biệt.
2. User ứng dụng: `NOSUPERUSER`, không phải owner bảng; `audit_logs` chỉ `SELECT` + `INSERT`.
3. Đặt secret qua biến môi trường trên server, không commit `.env`.
4. Chạy migration bằng user migration, chạy app bằng user ứng dụng.
5. Seed chỉ khi Staging còn trống; không copy dữ liệu production nếu chưa có quy trình.

## Checklist backup

- [ ] `pg_dump` định dạng custom trước mỗi migration.
- [ ] Lưu file vào thư mục backup ngoài repo, ví dụ `/Users/quoctuan/Documents/fnbosai-backups/`.
- [ ] Ghi tên file, thời điểm, commit Git và tên migration sắp chạy.
- [ ] Kiểm tra file dump khác 0 byte và `pg_restore --list` đọc được.
- [ ] Không đưa file dump vào Git.

Lệnh mẫu local:

```bash
mkdir -p /Users/quoctuan/Documents/fnbosai-backups
docker exec <fnbosai-postgres> pg_dump -U fnbosai -d fnbosai_dev -Fc \
  > /Users/quoctuan/Documents/fnbosai-backups/fnbosai_dev-pre-<step>-<timestamp>.dump
```

## Checklist khôi phục

- [ ] Dừng API/web Staging, giữ DB.
- [ ] Tạo database trống cùng tên hoặc restore đè sau khi xác nhận.
- [ ] `pg_restore --clean --if-exists` từ bản dump đã chọn.
- [ ] Chạy `prisma migrate deploy` nếu dump cũ hơn code.
- [ ] Kiểm tra đăng nhập 2 tenant, một bill POS, một báo cáo ngày.
- [ ] Mục tiêu rollback dưới 10 phút.

## Cổng Staging dự kiến (khi được phép)

Giữ tách biệt với local: không tái sử dụng 5434 / 4100 / 3201 / 4110 trên máy đang chạy local nếu cùng host. Chốt số cổng khi có "OK deploy".
