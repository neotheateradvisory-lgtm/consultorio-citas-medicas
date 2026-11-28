SET NAMES utf8mb4;
USE consultorio;

ALTER TABLE users
  ADD COLUMN is_temporarily_unavailable BOOLEAN NOT NULL DEFAULT FALSE AFTER is_active,
  ADD COLUMN unavailability_reason VARCHAR(250) NULL AFTER is_temporarily_unavailable;

ALTER TABLE appointments
  ADD COLUMN unavailability_notice_sent_at DATETIME NULL AFTER reminder_1h_sent;

ALTER TABLE notifications
  MODIFY type ENUM('booked', 'confirmed', 'rescheduled', 'cancelled', 'reminder', 'availability') NOT NULL;
