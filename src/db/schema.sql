-- MediCare Server MySQL / TiDB Schema
-- Note: Auth tables (`user`, `session`, `account`, `verification`) are managed by Better Auth + Drizzle in `medicare-client`.

CREATE TABLE IF NOT EXISTS `doctor_chamber` (
  `id` varchar(36) NOT NULL,
  `name` varchar(255) NOT NULL,
  `specialty` varchar(255) NOT NULL,
  `chamberName` varchar(255) NOT NULL,
  `chamberAddress` varchar(500) NOT NULL,
  `image` text NULL,
  `hours` varchar(255) NOT NULL,
  `phone` varchar(50) NOT NULL,
  `consultationFee` int NOT NULL DEFAULT 500,
  `closedDays` json NULL,
  `slots` json NOT NULL,
  PRIMARY KEY (`id`)
);

CREATE TABLE IF NOT EXISTS `appointments` (
  `id` varchar(36) NOT NULL,
  `patientId` varchar(36) NULL,
  `patientProfileId` varchar(36) NULL,
  `patientName` varchar(255) NOT NULL,
  `patientPhone` varchar(50) NULL,
  `doctorId` varchar(36) NOT NULL,
  `doctorName` varchar(255) NOT NULL,
  `date` varchar(20) NOT NULL,
  `time` varchar(20) NOT NULL,
  `token` varchar(50) NULL,
  `visitType` enum('new', 'follow-up') NOT NULL DEFAULT 'new',
  `reason` text NULL,
  `location` varchar(255) NULL,
  `consultationFee` int NOT NULL DEFAULT 500,
  `source` varchar(50) NULL,
  `status` varchar(50) NOT NULL DEFAULT 'confirmed',
  `paymentStatus` varchar(20) NOT NULL DEFAULT 'unpaid',
  `createdAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `unique_date_time` (`date`, `time`),
  INDEX `idx_appointments_patientId` (`patientId`),
  INDEX `idx_appointments_date` (`date`)
);

CREATE TABLE IF NOT EXISTS `prescriptions` (
  `id` varchar(36) NOT NULL,
  `appointmentId` varchar(36) NOT NULL,
  `patientId` varchar(36) NULL,
  `patientName` varchar(255) NOT NULL,
  `doctorName` varchar(255) NOT NULL DEFAULT '',
  `date` varchar(20) NOT NULL DEFAULT '',
  `chiefComplaint` text NULL,
  `diagnosis` text NULL,
  `medicines` json NOT NULL,
  `labTests` json NULL,
  `advice` text NULL,
  `followUpDate` varchar(20) NULL,
  `createdAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `idx_prescriptions_appointmentId` (`appointmentId`),
  INDEX `idx_prescriptions_patientId` (`patientId`)
);

CREATE TABLE IF NOT EXISTS `desk_patients` (
  `id` varchar(36) NOT NULL,
  `name` varchar(255) NOT NULL,
  `phone` varchar(50) NOT NULL,
  `age` int NULL,
  `gender` varchar(30) NULL,
  `patientCode` varchar(30) NOT NULL,
  `authUserId` varchar(36) NULL,
  `accountStatus` varchar(30) NOT NULL DEFAULT 'unclaimed',
  `createdAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `unique_desk_patient_phone` (`phone`)
);

CREATE TABLE IF NOT EXISTS `patient_profiles` (
  `id` varchar(36) NOT NULL,
  `userId` varchar(36) NOT NULL,
  `name` varchar(255) NOT NULL DEFAULT '',
  `phone` varchar(50) NOT NULL DEFAULT '',
  `age` varchar(20) NOT NULL DEFAULT '',
  `gender` varchar(30) NOT NULL DEFAULT '',
  `bloodGroup` varchar(10) NOT NULL DEFAULT '',
  `height` varchar(30) NOT NULL DEFAULT '',
  `weight` varchar(30) NOT NULL DEFAULT '',
  `allergies` text NULL,
  `updatedAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `unique_patient_userId` (`userId`)
);
