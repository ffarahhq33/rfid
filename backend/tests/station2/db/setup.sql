\set ON_ERROR_STOP on

DO $$
BEGIN
  IF current_database() <> 'rfid_station2_test' THEN
    RAISE EXCEPTION 'Refusing to modify non-test database';
  END IF;
END $$;

INSERT INTO stations (station_id, station_name, site)
VALUES
  (0, 'RFID Registration', 'PK'),
  (1, 'PK Store', 'PK'),
  (2, 'PK Dispatch', 'PK'),
  (3, 'SDY Receiving', 'SDY'),
  (4, 'SDY Store', 'SDY'),
  (5, 'RFID Reset & Return', 'SDY')
ON CONFLICT (station_id) DO NOTHING;

INSERT INTO storage_locations
  (location_id, location_code, location_name, site, active)
OVERRIDING SYSTEM VALUE
VALUES
  (1, 'PK-ROLL', 'PK Roll Storage Area', 'PK', TRUE),
  (2, 'SDY-ROLL', 'SDY Roll Storage Area', 'SDY', TRUE),
  (3, 'PK-A01', 'PK Storage A01', 'PK', TRUE),
  (4, 'PK-A02', 'PK Storage A02', 'PK', TRUE),
  (5, 'PK-A03', 'PK Storage A03', 'PK', TRUE),
  (6, 'SDY-B01', 'SDY Storage B01', 'SDY', TRUE),
  (7, 'SDY-B02', 'SDY Storage B02', 'SDY', TRUE),
  (8, 'SDY-B03', 'SDY Storage B03', 'SDY', TRUE)
ON CONFLICT (location_id) DO NOTHING;

INSERT INTO station2_scan_session (id, state)
VALUES (1, 'IDLE')
ON CONFLICT (id) DO NOTHING;
