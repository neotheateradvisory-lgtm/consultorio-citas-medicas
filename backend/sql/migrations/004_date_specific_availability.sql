SET NAMES utf8mb4;
SET time_zone = '-05:00';
USE consultorio;

CREATE TABLE IF NOT EXISTS date_availabilities (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  doctor_id INT UNSIGNED NOT NULL,
  available_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_date_availability_doctor FOREIGN KEY (doctor_id) REFERENCES users(id),
  CONSTRAINT chk_date_availability_time CHECK (end_time > start_time),
  INDEX idx_date_availability_lookup (doctor_id, available_date, is_active, start_time)
);

INSERT INTO date_availabilities (doctor_id, available_date, start_time, end_time)
SELECT a.doctor_id, dates.available_date,
       a.start_time,
       a.end_time
FROM availabilities a
JOIN (
  SELECT DATE_ADD(
           DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY),
           INTERVAL offsets.day_offset DAY
         ) AS available_date
  FROM (
    SELECT 0 AS day_offset UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL
    SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6
  ) offsets
) dates
  ON DAYOFWEEK(dates.available_date) - 1 = a.day_of_week
WHERE a.is_active = TRUE
  AND dates.available_date >= CURDATE()
  AND NOT EXISTS (
    SELECT 1
    FROM date_availabilities existing
    WHERE existing.doctor_id = a.doctor_id
      AND existing.available_date = dates.available_date
      AND existing.start_time = a.start_time
      AND existing.end_time = a.end_time
  );

UPDATE availabilities SET is_active = FALSE WHERE is_active = TRUE;
