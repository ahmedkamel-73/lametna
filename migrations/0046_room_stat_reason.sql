-- سبب النتيجة في إحصاءات الغرف: ميكروفون مرفوض أو سوكيت، و حالة «مفيش أقران» مش فشل اتصال
ALTER TABLE room_conn_stats ADD COLUMN reason TEXT NOT NULL DEFAULT '';
