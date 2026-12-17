CREATE TABLE appointments(
 id serial PRIMARY KEY, name text NOT NULL, email text NOT NULL, date text NOT NULL, service text NOT NULL,message text,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','cancelled')),
 created_at text NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS'),
 starts_at bigint, ends_at bigint, buffer_minutes integer CHECK(buffer_minutes BETWEEN 0 AND 120),
 revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
 CHECK((starts_at IS NULL AND ends_at IS NULL) OR (starts_at IS NOT NULL AND ends_at IS NOT NULL AND ends_at>starts_at AND buffer_minutes IS NOT NULL)),
 EXCLUDE USING gist (int8range(starts_at,ends_at+buffer_minutes*60000,'[)') WITH &&)
 WHERE(status='confirmed' AND starts_at IS NOT NULL)
);
CREATE INDEX legacy_days ON appointments(date) WHERE status='confirmed' AND starts_at IS NULL;
CREATE TABLE booking_requests(key_hash text PRIMARY KEY,payload_hash text NOT NULL,appointment_id integer NOT NULL UNIQUE REFERENCES appointments ON DELETE CASCADE);
CREATE TABLE settings(id integer PRIMARY KEY CHECK(id=1),duration_minutes integer NOT NULL CHECK(duration_minutes BETWEEN 15 AND 480),buffer_minutes integer NOT NULL CHECK(buffer_minutes BETWEEN 0 AND 120));
INSERT INTO settings VALUES(1,90,15);
CREATE TABLE availability(date text PRIMARY KEY,start_time text NOT NULL,end_time text NOT NULL,blocked integer NOT NULL CHECK(blocked IN (0,1)),CHECK(start_time<end_time));
CREATE TABLE sessions(sid text PRIMARY KEY,data text NOT NULL,expires_at bigint NOT NULL);
CREATE INDEX expiry ON sessions(expires_at);
CREATE TABLE worker_state(id integer PRIMARY KEY CHECK(id=1),last_run bigint NOT NULL);
CREATE TABLE email_jobs(id serial PRIMARY KEY,appointment_id integer NOT NULL REFERENCES appointments,kind text NOT NULL CHECK(kind IN ('received','artist','confirmed','cancelled','reminder')),revision integer NOT NULL,due_at bigint NOT NULL,state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','processing','sent','cancelled','failed')),attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),lease_until bigint,token text,last_error text,sent_at bigint,UNIQUE(appointment_id,kind,revision));
CREATE INDEX jobs_due ON email_jobs(state,due_at,id);
