-- API token restricted to one competition (token for an AI agent). NULL = all of the user's data.
-- Deleting the competition deletes its tokens.
ALTER TABLE api_tokens ADD COLUMN competition_id TEXT REFERENCES competitions(id) ON DELETE CASCADE;
