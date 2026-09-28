-- A till with no line stores a grant, not a token: same signing key, a format small enough to read aloud.
ALTER TABLE licenses DROP CONSTRAINT IF EXISTS licenses_format_check;
ALTER TABLE licenses ADD CONSTRAINT licenses_format_check CHECK (format IN ('ulc1', 'jws', 'uca1'));
