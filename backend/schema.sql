PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS stations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, line TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS findings (
  id INTEGER PRIMARY KEY, station_id INTEGER NOT NULL REFERENCES stations(id),
  found_on TEXT NOT NULL, location TEXT NOT NULL, storage TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS finding_station_date ON findings(station_id, found_on);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, finding_id INTEGER NOT NULL REFERENCES findings(id),
  parent_id INTEGER REFERENCES items(id), name TEXT NOT NULL, description TEXT NOT NULL,
  category TEXT NOT NULL, color TEXT NOT NULL, photo TEXT, available INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY, owner TEXT NOT NULL, description TEXT NOT NULL,
  lost_on TEXT, lost_until TEXT, station_id INTEGER REFERENCES stations(id),
  station_to_id INTEGER REFERENCES stations(id),
  photo TEXT, status TEXT NOT NULL DEFAULT 'Ищем вещь',
  item_id INTEGER REFERENCES items(id)
);
CREATE INDEX IF NOT EXISTS request_owner ON requests(owner);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES requests(id),
  sender TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
