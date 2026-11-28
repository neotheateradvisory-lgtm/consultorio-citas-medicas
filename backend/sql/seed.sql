SET NAMES utf8mb4;
SET time_zone = '-05:00';

USE consultorio;

-- Local-only demo account; change the password before using shared environments.
-- Password: Demo123!
INSERT INTO users (full_name, email, password_hash, role, specialty)
VALUES (
  CONVERT(0x41646D696E69737472616369C3B36E USING utf8mb4),
  'admin@consultorio.local',
  '$2b$12$FAGl.n9BaOJ2vGP5Re9Cm.SzKNW/kmRkXxUd4N32o6pl7EaOFgg0S',
  'admin',
  NULL
)
ON DUPLICATE KEY UPDATE email = VALUES(email);

INSERT INTO users (full_name, email, password_hash, role, specialty)
VALUES (
  CONVERT(0x4472612E204C61757261204DC3A96E64657A USING utf8mb4),
  'laura@consultorio.local',
  '$2b$12$FAGl.n9BaOJ2vGP5Re9Cm.SzKNW/kmRkXxUd4N32o6pl7EaOFgg0S',
  'doctor',
  'Medicina general'
)
ON DUPLICATE KEY UPDATE email = VALUES(email);

SET @doctor_id = (SELECT id FROM users WHERE email = 'laura@consultorio.local');
INSERT INTO date_availabilities (doctor_id, available_date, start_time, end_time)
SELECT @doctor_id, dates.available_date, '09:00:00', '17:00:00'
FROM (
  SELECT DATE_ADD(
           DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY),
           INTERVAL offsets.day_offset DAY
         ) AS available_date
  FROM (
    SELECT 0 AS day_offset UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL
    SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6
  ) offsets
) dates
WHERE @doctor_id IS NOT NULL
  AND dates.available_date >= CURDATE()
  AND WEEKDAY(dates.available_date) BETWEEN 0 AND 4
  AND NOT EXISTS (
    SELECT 1 FROM date_availabilities
    WHERE doctor_id = @doctor_id
      AND available_date = dates.available_date
  );
