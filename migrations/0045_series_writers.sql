-- شارة «كاتب»: النشر في السلاسل و النصوص الطويلة (حتى 20,000 حرف)
ALTER TABLE users ADD COLUMN can_series INTEGER NOT NULL DEFAULT 0;
