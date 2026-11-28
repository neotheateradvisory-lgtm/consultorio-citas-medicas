SET NAMES utf8mb4;
USE consultorio;

ALTER TABLE appointments
  ADD COLUMN reschedule_required BOOLEAN NOT NULL DEFAULT FALSE AFTER status;
