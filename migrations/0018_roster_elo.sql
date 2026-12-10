-- Rating of the player as given by the roster source (e-soupiska, agent's draft). Not authoritative (chess.cz is);
-- only a hint to pick the right chess.cz record for a player without LOK among same-named candidates.
ALTER TABLE roster_players ADD COLUMN elo_lok INTEGER;
ALTER TABLE roster_players ADD COLUMN elo_fide INTEGER;
