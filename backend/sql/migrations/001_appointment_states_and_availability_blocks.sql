SET NAMES utf8mb4;
USE consultorio;

CREATE TABLE IF NOT EXISTS availability_blocks (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  doctor_id INT UNSIGNED NOT NULL,
  block_date DATE NOT NULL,
  start_time TIME NULL,
  end_time TIME NULL,
  reason VARCHAR(250),
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_block_doctor FOREIGN KEY (doctor_id) REFERENCES users(id),
  CONSTRAINT fk_block_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_block_time CHECK (
    (start_time IS NULL AND end_time IS NULL) OR
    (start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time)
  ),
  INDEX idx_availability_block_lookup (doctor_id, block_date, start_time, end_time)
);

ALTER TABLE appointments
  MODIFY status ENUM('scheduled', 'completed', 'cancelled', 'no_show',
                     'pending', 'confirmed', 'attended')
  NOT NULL DEFAULT 'pending';

UPDATE appointments SET status = 'confirmed' WHERE status = 'scheduled';
UPDATE appointments SET status = 'attended' WHERE status = 'completed';

ALTER TABLE appointments
  MODIFY status ENUM('pending', 'confirmed', 'cancelled', 'attended', 'no_show')
  NOT NULL DEFAULT 'pending';

ALTER TABLE notifications
  MODIFY type ENUM('booked', 'confirmed', 'rescheduled', 'cancelled', 'reminder')
  NOT NULL;
