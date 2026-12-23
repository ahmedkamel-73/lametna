-- غرفة اللمة الأسبوعية: كل حلقة ليها غرفة صوتية بتتفتح تلقائيًا في ميعادها
ALTER TABLE nadwa_episodes ADD COLUMN room_code TEXT;
