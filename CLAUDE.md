# Đạo diễn video dọc

Web app tĩnh trên GitHub Pages, chạy hoàn toàn trong Safari iOS 16.4+. Không server, không khoá API, không bước build.

Luồng: video thô → `transcript` → `cut_list` → (người dùng duyệt) → `edit_plan` → MP4.

## File
- `edit.js`: mọi quyết định, là hàm thuần, chạy được bằng Node.
- `audio.js`: đọc tiếng, dò khoảng nói, nhạc, âm hiệu, LUFS.
- `asr-core.js`, `asr-worker.js`: nhận dạng tiếng Việt, mốc từng từ.
- `app.js`: giao diện, tách người, vẽ khung, xuất.
- `nhac/`: công cụ ghép clip theo nhạc.

## Schema (thời gian tính bằng giây)
- transcript: `[{w, a, b, src}]`, `a`/`b` theo thời gian của video gốc.
- cut_list: `[{src, in, out, text}]`, là các đoạn được GIỮ.
- edit_plan: `[{t, type, params}]`, `t` theo thời gian của bản đã cắt.
  - `head`, `behind`: `{text, dur}`; `logo`: `{name, dur}`; `zoom`: `{to, mode: punch|slow}`.

## Quy tắc
- Luôn cho duyệt trước khi cắt. Câu giống trên 70% thì giữ lần nói sau.
- Đệm 0,15 giây mỗi đầu, fade 30 ms, không cụt chữ; nghe lại sau khi cắt.
- 2 đến 3 giây một thay đổi hình ảnh. Phụ đề 3 từ, từ đang nói màu vàng, không che mặt.
- 1080×1920, H.264 + AAC, -14 LUFS.
- Logo lấy từ bộ icon công khai trong `lib/logos.json` hoặc do người dùng thêm, không tự vẽ.
