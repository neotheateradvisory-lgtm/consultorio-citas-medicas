SET NAMES utf8mb4;

CREATE DATABASE IF NOT EXISTS consultorio
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE consultorio;

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'doctor', 'patient') NOT NULL DEFAULT 'patient',
  phone VARCHAR(30),
  specialty VARCHAR(120),
  appointment_duration_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_temporarily_unavailable BOOLEAN NOT NULL DEFAULT FALSE,
  unavailability_reason VARCHAR(250),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_users_role_active (role, is_active)
);

CREATE TABLE IF NOT EXISTS availabilities (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  doctor_id INT UNSIGNED NOT NULL,
  day_of_week TINYINT UNSIGNED NOT NULL COMMENT '0=domingo, 6=sábado',
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT fk_availability_doctor FOREIGN KEY (doctor_id) REFERENCES users(id),
  CONSTRAINT chk_availability_day CHECK (day_of_week BETWEEN 0 AND 6),
  CONSTRAINT chk_availability_time CHECK (end_time > start_time),
  INDEX idx_availability_lookup (doctor_id, day_of_week, is_active)
);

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

CREATE TABLE IF NOT EXISTS appointments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  patient_id INT UNSIGNED NOT NULL,
  doctor_id INT UNSIGNED NOT NULL,
  appointment_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  status ENUM('pending', 'confirmed', 'cancelled', 'attended', 'no_show') NOT NULL DEFAULT 'pending',
  reschedule_required BOOLEAN NOT NULL DEFAULT FALSE,
  reason VARCHAR(500),
  diagnosis TEXT,
  reminder_1h_sent BOOLEAN NOT NULL DEFAULT FALSE,
  unavailability_notice_sent_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_appointment_patient FOREIGN KEY (patient_id) REFERENCES users(id),
  CONSTRAINT fk_appointment_doctor FOREIGN KEY (doctor_id) REFERENCES users(id),
  CONSTRAINT chk_appointment_time CHECK (end_time > start_time),
  INDEX idx_appointment_doctor_slot (doctor_id, appointment_date, status, start_time, end_time),
  INDEX idx_appointment_patient (patient_id, appointment_date)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  appointment_id INT UNSIGNED NULL,
  type ENUM('booked', 'confirmed', 'rescheduled', 'cancelled', 'reminder', 'availability') NOT NULL,
  message VARCHAR(500) NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notification_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_notification_appointment FOREIGN KEY (appointment_id) REFERENCES appointments(id)
    ON DELETE SET NULL,
  INDEX idx_notification_user_read (user_id, is_read, created_at)
);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  notification_id INT UNSIGNED NOT NULL,
  channel ENUM('email', 'sms') NOT NULL,
  recipient VARCHAR(254) NOT NULL,
  message VARCHAR(1000) NOT NULL,
  status ENUM('pending', 'processing', 'sent', 'failed') NOT NULL DEFAULT 'pending',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  available_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  locked_until DATETIME NULL,
  last_error VARCHAR(500) NULL,
  sent_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_delivery_notification FOREIGN KEY (notification_id) REFERENCES notifications(id)
    ON DELETE CASCADE,
  UNIQUE KEY uq_delivery_notification_channel (notification_id, channel),
  INDEX idx_delivery_queue (status, available_at, locked_until, id)
);
