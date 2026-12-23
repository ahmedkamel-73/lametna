-- تسجيل طريقة الصوت في إحصاءات الغرفة: sfu أو mesh، عشان نتأكد إن الـSFU شغال فعلاً
ALTER TABLE room_conn_stats ADD COLUMN mode TEXT NOT NULL DEFAULT '';
