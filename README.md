# Đạo diễn video dọc

Tự edit video người nói 9:16 ngay trong Safari trên iPhone (iOS 16.4 trở lên): nghe tiếng Việt, bỏ khoảng lặng, từ đệm và câu nói lặp, thêm chữ, logo, zoom, thay nền, phụ đề, rồi xuất MP4. Video không rời khỏi máy.

Thành phần dùng kèm:
- Mediabunny và @mediabunny/aac-encoder 1.66.8 (MPL-2.0; aac-encoder chứa mã FFmpeg, LGPL-2.1)
- ONNX Runtime Web 1.31.1 (MIT)
- MediaPipe Tasks Vision 1.5.0 cùng mô hình selfie segmenter và BlazeFace (Apache-2.0)
- Mô hình nghe tiếng Việt zzasdf/viet_iter3_pseudo_label (Apache-2.0), bản ONNX của sherpa-onnx, tải từ Hugging Face khi dùng
- Biểu tượng từ Lobe Icons (MIT) và Simple Icons (CC0). Logo thuộc về chủ sở hữu của chúng.
