-- LinkRouter initial schema. Requires PostgreSQL 13+ (gen_random_uuid is built in).

CREATE SEQUENCE sync_seq;

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  password_hash  text NOT NULL,
  display_name   text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
  role           text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  preferences    jsonb NOT NULL DEFAULT '{}'::jsonb,
  sync_enabled   boolean NOT NULL DEFAULT true,
  -- Bumped to invalidate every access token (password change, sign out everywhere).
  token_version  integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE refresh_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id    uuid NOT NULL,
  token_hash   bytea NOT NULL UNIQUE,
  device_name  text CHECK (device_name IS NULL OR char_length(device_name) <= 100),
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  replaced_by  uuid
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

CREATE TABLE password_resets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id);

CREATE TABLE application_catalogue (
  id                 text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9._-]*$'),
  name               text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  bundle_identifier  text,
  icon_url           text,
  description        text NOT NULL DEFAULT '',
  category           text NOT NULL DEFAULT 'Other',
  supported_domains  text[] NOT NULL DEFAULT '{}',
  known_schemes      text[] NOT NULL DEFAULT '{}',
  symbol             text,
  color              text,
  deep_links         jsonb NOT NULL DEFAULT '[]'::jsonb,
  compatibility      jsonb NOT NULL DEFAULT '[]'::jsonb,
  evidence           jsonb NOT NULL DEFAULT '[]'::jsonb,
  default_profile    jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX application_catalogue_domains_idx ON application_catalogue USING gin (supported_domains);
CREATE INDEX application_catalogue_schemes_idx ON application_catalogue USING gin (known_schemes);

CREATE TABLE routing_profiles (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The profile's own "id" field, unique per owner. Used by sync.
  client_id        text NOT NULL CHECK (char_length(client_id) BETWEEN 1 AND 100),
  application_id   text REFERENCES application_catalogue(id) ON DELETE SET NULL,
  name             text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description      text NOT NULL DEFAULT '',
  scheme           text NOT NULL,
  domains          text[] NOT NULL DEFAULT '{}',
  category         text,
  -- private: only the owner. unlisted: anyone with the id. public: listed in Discover.
  visibility       text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public')),
  current_version  integer NOT NULL DEFAULT 1 CHECK (current_version >= 1),
  verified         boolean NOT NULL DEFAULT false,
  hidden           boolean NOT NULL DEFAULT false,
  published_at     timestamptz,
  forked_from      uuid REFERENCES routing_profiles(id) ON DELETE SET NULL,
  download_count   integer NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  rating_count     integer NOT NULL DEFAULT 0 CHECK (rating_count >= 0),
  rating_sum       integer NOT NULL DEFAULT 0 CHECK (rating_sum >= 0),
  sync_seq         bigint NOT NULL DEFAULT nextval('sync_seq'),
  deleted_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, client_id),
  CHECK (visibility = 'private' OR published_at IS NOT NULL)
);
CREATE INDEX routing_profiles_owner_sync_idx ON routing_profiles (owner_id, sync_seq);
CREATE INDEX routing_profiles_public_recent_idx ON routing_profiles (published_at DESC)
  WHERE visibility = 'public' AND hidden = false AND deleted_at IS NULL;
CREATE INDEX routing_profiles_public_popular_idx ON routing_profiles (download_count DESC)
  WHERE visibility = 'public' AND hidden = false AND deleted_at IS NULL;
CREATE INDEX routing_profiles_application_idx ON routing_profiles (application_id);
CREATE INDEX routing_profiles_domains_idx ON routing_profiles USING gin (domains);

CREATE TABLE routing_profile_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id      uuid NOT NULL REFERENCES routing_profiles(id) ON DELETE CASCADE,
  version_number  integer NOT NULL CHECK (version_number >= 1),
  schema_version  integer NOT NULL CHECK (schema_version >= 1),
  profile_json    jsonb NOT NULL,
  changelog       text NOT NULL DEFAULT '' CHECK (char_length(changelog) <= 5000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, version_number)
);

CREATE TABLE profile_downloads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id      uuid NOT NULL REFERENCES routing_profiles(id) ON DELETE CASCADE,
  user_id         uuid REFERENCES users(id) ON DELETE SET NULL,
  version_number  integer NOT NULL,
  downloaded_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX profile_downloads_profile_idx ON profile_downloads (profile_id);
CREATE INDEX profile_downloads_user_idx ON profile_downloads (user_id, profile_id);

CREATE TABLE profile_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id  uuid NOT NULL REFERENCES routing_profiles(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating      smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  review      text NOT NULL DEFAULT '' CHECK (char_length(review) <= 2000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, user_id)
);

CREATE TABLE profile_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id       uuid NOT NULL REFERENCES routing_profiles(id) ON DELETE CASCADE,
  reporter_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  reason           text NOT NULL CHECK (reason IN ('malicious', 'broken', 'spam', 'inappropriate', 'copyright', 'other')),
  description      text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  resolution_note  text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz
);
CREATE INDEX profile_reports_status_idx ON profile_reports (status, created_at);
-- One open report per person per profile.
CREATE UNIQUE INDEX profile_reports_open_unique ON profile_reports (profile_id, reporter_id) WHERE status IN ('open', 'reviewing');

CREATE TABLE user_settings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  settings_json  jsonb NOT NULL DEFAULT '{}'::jsonb,
  version        integer NOT NULL DEFAULT 1,
  sync_seq       bigint NOT NULL DEFAULT nextval('sync_seq'),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_generations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind                 text NOT NULL CHECK (kind IN ('generate', 'explain', 'modify')),
  -- NULL when the user turned off generation history. The row still counts towards rate limits.
  request_description  text,
  generated_profile    jsonb,
  response             jsonb,
  generation_status    text NOT NULL CHECK (generation_status IN ('pending', 'succeeded', 'invalid', 'failed')),
  error                text,
  provider             text,
  model                text,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_generations_user_idx ON ai_generations (user_id, created_at DESC);
