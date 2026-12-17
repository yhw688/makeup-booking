-- A fresh namespace for every committed calendar change, including direct imports.
CREATE TABLE calendar_version (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  version uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO calendar_version DEFAULT VALUES;

CREATE FUNCTION invalidate_calendar() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE calendar_version SET version = gen_random_uuid() WHERE singleton;
  RETURN NULL;
END;
$$;

CREATE TRIGGER appointments_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE
  ON appointments FOR EACH STATEMENT EXECUTE FUNCTION invalidate_calendar();
CREATE TRIGGER availability_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE
  ON availability FOR EACH STATEMENT EXECUTE FUNCTION invalidate_calendar();
CREATE TRIGGER settings_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE
  ON settings FOR EACH STATEMENT EXECUTE FUNCTION invalidate_calendar();
