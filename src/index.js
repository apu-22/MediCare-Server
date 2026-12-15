//initialize express project
import crypto from "crypto";
import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { pool } from "./db/db.js";
import { requireRole, verifyAuth } from "./middleware/auth.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(express.json());

const allowedOrigins = ["http://localhost:3000", process.env.CLIENT_URL].filter(
  Boolean,
);

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  }),
);

//helper function to format prescription data
function formatPrescription(row) {
  if (!row) return null;
  return {
    ...row,
    medicines:
      typeof row.medicines === "string"
        ? JSON.parse(row.medicines)
        : row.medicines || [],
    labTests:
      typeof row.labTests === "string"
        ? JSON.parse(row.labTests)
        : row.labTests || [],
  };
}

// Healthcheck endpoint
app.get("/", (req, res) => {
  res.send("Welcome to MediCare!");
});

// Get doctor chamber details and available slots
app.get("/doctor", async (req, res) => {
  try {
    const [doctors] = await pool.query(
      "SELECT *, id AS _id FROM doctor_chamber",
    );

    const parsed = doctors.map((doc) => ({
      ...doc,
      closedDays:
        typeof doc.closedDays === "string"
          ? JSON.parse(doc.closedDays)
          : doc.closedDays || [],
      slots:
        typeof doc.slots === "string" ? JSON.parse(doc.slots) : doc.slots || [],
    }));

    res.send(parsed);
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to fetch doctor." });
  }
});

// Update doctor chamber profile, closed days, or slots
app.patch("/doctor/:id", verifyAuth, requireRole("doctor"), async (req, res) => {
  try {
    const { id } = req.params;
    const updatedDoctor = req.body;

    if (!id) {
      return res.status(400).send({ message: "Invalid doctor ID." });
    }

    const allowedFields = [
      "name",
      "specialty",
      "chamberName",
      "chamberAddress",
      "image",
      "hours",
      "phone",
      "consultationFee",
      "closedDays",
      "slots",
    ];

    const jsonFields = new Set(["closedDays", "slots"]);
    const setClauses = [];
    const params = [];

    for (const field of allowedFields) {
      if (updatedDoctor[field] !== undefined) {
        setClauses.push(`${field} = ?`);
        params.push(
          jsonFields.has(field)
            ? JSON.stringify(updatedDoctor[field])
            : updatedDoctor[field],
        );
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).send({ message: "No valid fields to update." });
    }

    params.push(id);

    const [result] = await pool.query(
      `UPDATE doctor_chamber SET ${setClauses.join(", ")} WHERE id = ?`,
      params,
    );

    if (result.affectedRows === 0) {
      return res.status(404).send({ message: "Doctor not found." });
    }

    res.send({
      acknowledged: true,
      matchedCount: result.affectedRows,
      modifiedCount: result.changedRows,
    });
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to update doctor." });
  }
});

// Get appointments (optionally filtered by date or patientId)
app.get("/appointments", verifyAuth, async (req, res) => {
  try {
    const { date, patientId } = req.query;

    const conditions = [];
    const params = [];

    if (date) {
      conditions.push("date = ? AND status != ?");
      params.push(date, "cancelled");
    }
    if (patientId) {
      conditions.push("patientId = ?");
      params.push(patientId);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const [appointments] = await pool.query(
      `SELECT *, id AS _id FROM appointments ${whereClause} ORDER BY createdAt DESC`,
      params,
    );

    res.send(appointments);
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to fetch appointments." });
  }
});

// Book a new appointment (prevent duplicate date & time, resolve visitType)
app.post("/appointment", verifyAuth, async (req, res) => {
  const appointment = req.body;

  if (!appointment?.date || !appointment?.time) {
    return res.status(400).send({ message: "Date and time are required." });
  }

  try {
    // 1. Check if slot already booked
    const [existing] = await pool.query(
      "SELECT id FROM appointments WHERE date = ? AND time = ? AND status != ? LIMIT 1",
      [appointment.date, appointment.time, "cancelled"],
    );

    if (existing.length > 0) {
      return res
        .status(409)
        .send({ message: "This time slot is already booked." });
    }

    // 2. Resolve visitType (new vs follow-up)
    let resolvedVisitType =
      appointment.visitType === "follow-up" ? "follow-up" : "new";

    if (
      appointment.patientId &&
      appointment.source !== "walk_in" &&
      appointment.source !== "phone_call"
    ) {
      const [priorVisit] = await pool.query(
        "SELECT id FROM appointments WHERE patientId = ? AND status != ? LIMIT 1",
        [appointment.patientId, "cancelled"],
      );
      resolvedVisitType = priorVisit.length > 0 ? "follow-up" : "new";
    }

    const consultationFee = resolvedVisitType === "follow-up" ? 300 : 500;
    const id = crypto.randomUUID();

    // 3. Insert into MySQL
    await pool.query(
      `INSERT INTO appointments (
        id, patientId, patientProfileId, patientName, patientPhone,
        doctorId, doctorName, date, time, token,
        visitType, reason, location, consultationFee,
        source, status, paymentStatus
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        appointment.patientId || null,
        appointment.patientProfileId || null,
        appointment.patientName,
        appointment.patientPhone || null,
        appointment.doctorId,
        appointment.doctorName,
        appointment.date,
        appointment.time,
        appointment.token || null,
        resolvedVisitType,
        appointment.reason || null,
        appointment.location || null,
        consultationFee,
        appointment.source || null,
        appointment.status || "confirmed",
        appointment.paymentStatus || "unpaid",
      ],
    );

    res.status(201).send({ acknowledged: true, insertedId: id, _id: id });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res
        .status(409)
        .send({ message: "This time slot is already booked." });
    }
    console.error(err);
    res.status(500).send({ message: "Failed to book appointment." });
  }
});

// Update appointment fields (e.g. status, paymentStatus, date, time)
app.patch("/appointment/:id", verifyAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;

    if (!id) {
      return res.status(400).send({ message: "Invalid appointment ID." });
    }

    // Only allow valid columns to be updated
    const allowedFields = [
      "status",
      "paymentStatus",
      "date",
      "time",
      "token",
      "visitType",
      "reason",
      "consultationFee",
    ];

    const setClauses = [];
    const params = [];

    for (const field of allowedFields) {
      if (updates[field] !== undefined) {
        setClauses.push(`${field} = ?`);
        params.push(updates[field]);
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).send({ message: "No valid fields to update." });
    }

    params.push(id);

    const [result] = await pool.query(
      `UPDATE appointments SET ${setClauses.join(", ")} WHERE id = ?`,
      params,
    );

    if (result.affectedRows === 0) {
      return res.status(404).send({ message: "Appointment not found." });
    }

    res.send({
      acknowledged: true,
      matchedCount: result.affectedRows,
      modifiedCount: result.changedRows,
    });
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to update appointment." });
  }
});

// Get prescriptions (optionally filtered by patientId or appointmentId)
app.get("/prescriptions", verifyAuth, async (req, res) => {
  try {
    const { patientId, appointmentId } = req.query;

    const conditions = [];
    const params = [];

    if (patientId) {
      conditions.push("patientId = ?");
      params.push(patientId);
    }
    if (appointmentId) {
      conditions.push("appointmentId = ?");
      params.push(appointmentId);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const [rows] = await pool.query(
      `SELECT *, id AS _id FROM prescriptions ${whereClause} ORDER BY createdAt DESC`,
      params,
    );

    res.send(rows.map(formatPrescription));
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to fetch prescriptions." });
  }
});

// Create a new prescription for an appointment
app.post("/prescriptions", verifyAuth, requireRole("doctor"), async (req, res) => {
  const prescription = req.body;

  if (!prescription?.appointmentId || !prescription?.patientName) {
    return res
      .status(400)
      .send({ message: "Appointment ID and patient name are required." });
  }

  try {
    const id = crypto.randomUUID();

    await pool.query(
      `INSERT INTO prescriptions (
        id, appointmentId, patientId, patientName, doctorName, date,
        chiefComplaint, diagnosis, medicines, labTests, advice, followUpDate
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        prescription.appointmentId,
        prescription.patientId || null,
        prescription.patientName,
        prescription.doctorName || "",
        prescription.date || "",
        prescription.chiefComplaint ?? "",
        prescription.diagnosis ?? "",
        JSON.stringify(
          Array.isArray(prescription.medicines) ? prescription.medicines : [],
        ),
        JSON.stringify(
          Array.isArray(prescription.labTests) ? prescription.labTests : [],
        ),
        prescription.advice ?? "",
        prescription.followUpDate ?? "",
      ],
    );

    res.status(201).send({ acknowledged: true, insertedId: id, _id: id });
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to save prescription." });
  }
});

// Update an existing prescription by ID
app.patch("/prescriptions/:id", verifyAuth, requireRole("doctor"), async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).send({ message: "Invalid prescription ID." });
    }

    const {
      chiefComplaint,
      diagnosis,
      medicines,
      labTests,
      advice,
      followUpDate,
    } = req.body;

    const [result] = await pool.query(
      `UPDATE prescriptions
       SET chiefComplaint = ?,
           diagnosis = ?,
           medicines = ?,
           labTests = ?,
           advice = ?,
           followUpDate = ?
       WHERE id = ?`,
      [
        chiefComplaint ?? "",
        diagnosis ?? "",
        JSON.stringify(Array.isArray(medicines) ? medicines : []),
        JSON.stringify(Array.isArray(labTests) ? labTests : []),
        advice ?? "",
        followUpDate ?? "",
        id,
      ],
    );

    if (result.affectedRows === 0) {
      return res.status(404).send({ message: "Prescription not found." });
    }

    const [rows] = await pool.query(
      "SELECT *, id AS _id FROM prescriptions WHERE id = ? LIMIT 1",
      [id],
    );

    res.send(formatPrescription(rows[0]));
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to update prescription." });
  }
});

// Search walk-in / desk patient profile by phone number
app.get("/desk-patients/search", verifyAuth, requireRole("doctor", "receptionist"), async (req, res) => {
  try {
    const phone = String(req.query.phone || "").trim();
    if (!phone) {
      return res.send(null);
    }

    const [rows] = await pool.query(
      "SELECT *, id AS _id FROM desk_patients WHERE phone = ? LIMIT 1",
      [phone],
    );

    res.send(rows[0] || null);
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to search patient." });
  }
});

// Create a walk-in / desk patient profile (or return existing by phone)
app.post("/desk-patients", verifyAuth, requireRole("doctor", "receptionist"), async (req, res) => {
  const { name, phone, age, gender } = req.body;
  const cleanPhone = String(phone || "").trim();
  const cleanName = String(name || "").trim();

  if (!cleanName || !cleanPhone) {
    return res
      .status(400)
      .send({ message: "Patient name and phone number are required." });
  }

  try {
    const [existing] = await pool.query(
      "SELECT *, id AS _id FROM desk_patients WHERE phone = ? LIMIT 1",
      [cleanPhone],
    );

    if (existing.length > 0) {
      return res.status(200).send(existing[0]);
    }

    const id = crypto.randomUUID();
    const patientCode = `MC-${Math.floor(10000 + Math.random() * 90000)}`;
    const parsedAge = age ? Number(age) : null;
    const cleanGender = gender || null;

    await pool.query(
      `INSERT INTO desk_patients (
        id, name, phone, age, gender, patientCode, authUserId, accountStatus
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        cleanName,
        cleanPhone,
        parsedAge,
        cleanGender,
        patientCode,
        null,
        "unclaimed",
      ],
    );

    const [created] = await pool.query(
      "SELECT *, id AS _id FROM desk_patients WHERE id = ? LIMIT 1",
      [id],
    );

    res.status(201).send(created[0]);
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      const [existing] = await pool.query(
        "SELECT *, id AS _id FROM desk_patients WHERE phone = ? LIMIT 1",
        [cleanPhone],
      );
      if (existing.length > 0) {
        return res.status(200).send(existing[0]);
      }
    }
    console.error(err);
    res.status(500).send({ message: "Failed to create patient profile." });
  }
});

// Get all users with receptionist role
app.get("/receptionists", verifyAuth, requireRole("doctor"), async (req, res) => {
  try {
    const [receptionists] = await pool.query(
      "SELECT id, id AS _id, name, email, image, role FROM `user` WHERE role = ?",
      ["receptionist"],
    );

    res.send(receptionists);
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to fetch receptionists." });
  }
});

// Assign receptionist role to a registered user by email
app.patch("/receptionists/assign", verifyAuth, requireRole("doctor"), async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || "")
      .trim()
      .toLowerCase();

    if (!cleanEmail) {
      return res.status(400).send({ message: "Email address is required." });
    }

    const [rows] = await pool.query(
      "SELECT id, name, email, image, role FROM `user` WHERE LOWER(email) = ? LIMIT 1",
      [cleanEmail],
    );

    const user = rows[0];
    if (!user) {
      return res
        .status(404)
        .send({ message: "No registered user found with this email." });
    }

    if (user.role === "doctor") {
      return res
        .status(400)
        .send({ message: "Cannot change a doctor account to receptionist." });
    }

    await pool.query("UPDATE `user` SET role = ? WHERE id = ?", [
      "receptionist",
      user.id,
    ]);

    res.send({
      _id: user.id,
      id: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
      role: "receptionist",
    });
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to assign receptionist role." });
  }
});

// Remove receptionist role (revert user back to patient)
app.patch("/receptionists/:id/remove", verifyAuth, requireRole("doctor"), async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).send({ message: "Invalid user ID." });
    }

    const [result] = await pool.query(
      "UPDATE `user` SET role = ? WHERE id = ?",
      ["patient", id],
    );

    if (result.affectedRows === 0) {
      return res.status(404).send({ message: "Receptionist not found." });
    }

    res.send({
      acknowledged: true,
      matchedCount: result.affectedRows,
      modifiedCount: result.changedRows,
    });
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to remove receptionist." });
  }
});

// Get patient profile by auth userId
app.get("/patient-profile", verifyAuth, async (req, res) => {
  try {
    const userId = String(req.query.userId || "").trim();
    if (!userId) {
      return res.send(null);
    }

    const [rows] = await pool.query(
      "SELECT *, id AS _id FROM patient_profiles WHERE userId = ? LIMIT 1",
      [userId],
    );

    res.send(rows[0] || null);
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to fetch patient profile." });
  }
});

// Create or update patient profile by auth userId (upsert)
app.put("/patient-profile", verifyAuth, async (req, res) => {
  try {
    const {
      userId,
      name,
      phone,
      age,
      gender,
      bloodGroup,
      height,
      weight,
      allergies,
    } = req.body;

    if (!userId) {
      return res.status(400).send({ message: "User ID is required." });
    }

    const id = crypto.randomUUID();
    const cleanName = String(name || "").trim();
    const cleanPhone = String(phone || "").trim();
    const cleanAge = age ? String(age).trim() : "";
    const cleanGender = gender || "";
    const cleanBloodGroup = bloodGroup || "";
    const cleanHeight = height ? String(height).trim() : "";
    const cleanWeight = weight ? String(weight).trim() : "";
    const cleanAllergies = allergies ? String(allergies).trim() : "";

    await pool.query(
      `INSERT INTO patient_profiles (
        id, userId, name, phone, age, gender, bloodGroup, height, weight, allergies
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        phone = VALUES(phone),
        age = VALUES(age),
        gender = VALUES(gender),
        bloodGroup = VALUES(bloodGroup),
        height = VALUES(height),
        weight = VALUES(weight),
        allergies = VALUES(allergies)`,
      [
        id,
        userId,
        cleanName,
        cleanPhone,
        cleanAge,
        cleanGender,
        cleanBloodGroup,
        cleanHeight,
        cleanWeight,
        cleanAllergies,
      ],
    );

    const [rows] = await pool.query(
      "SELECT *, id AS _id FROM patient_profiles WHERE userId = ? LIMIT 1",
      [userId],
    );

    res.send(rows[0] || null);
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to save patient profile." });
  }
});

// Get aggregated patient directory with appointment & prescription history
app.get("/doctor/patients", verifyAuth, requireRole("doctor"), async (req, res) => {
  try {
    const [
      [appointments],
      [rawPrescriptions],
      [onlineProfiles],
      [deskPatients],
    ] = await Promise.all([
      pool.query(
        "SELECT *, id AS _id FROM appointments ORDER BY createdAt DESC",
      ),
      pool.query(
        "SELECT *, id AS _id FROM prescriptions ORDER BY createdAt DESC",
      ),
      pool.query("SELECT *, id AS _id FROM patient_profiles"),
      pool.query("SELECT *, id AS _id FROM desk_patients"),
    ]);

    const prescriptions = rawPrescriptions.map(formatPrescription);

    const onlineByUserId = new Map(onlineProfiles.map((p) => [p.userId, p]));
    const deskById = new Map(deskPatients.map((p) => [String(p._id), p]));
    const deskByPhone = new Map(deskPatients.map((p) => [p.phone, p]));

    const rxByApptId = new Map();
    for (const rx of prescriptions) {
      if (rx.appointmentId) rxByApptId.set(rx.appointmentId, rx);
    }

    const patientMap = new Map();

    for (const appt of appointments) {
      const key =
        appt.patientId ||
        appt.patientProfileId ||
        appt.patientPhone ||
        `name:${appt.patientName}`;

      if (!patientMap.has(key)) {
        const onlineProfile = appt.patientId
          ? onlineByUserId.get(appt.patientId)
          : null;
        const deskProfile =
          (appt.patientProfileId && deskById.get(appt.patientProfileId)) ||
          (appt.patientPhone && deskByPhone.get(appt.patientPhone)) ||
          null;

        patientMap.set(key, {
          key,
          name: onlineProfile?.name || deskProfile?.name || appt.patientName,
          phone:
            onlineProfile?.phone ||
            deskProfile?.phone ||
            appt.patientPhone ||
            "",
          age:
            onlineProfile?.age ||
            (deskProfile?.age ? String(deskProfile.age) : ""),
          gender: onlineProfile?.gender || deskProfile?.gender || "",
          bloodGroup: onlineProfile?.bloodGroup || "",
          allergies: onlineProfile?.allergies || "",
          patientCode: deskProfile?.patientCode || "",
          type: appt.patientId ? "Online" : "Walk-in",
          appointments: [],
          prescriptions: [],
        });
      }

      const entry = patientMap.get(key);
      entry.appointments.push(appt);

      const rx = rxByApptId.get(String(appt._id));
      if (rx) {
        entry.prescriptions.push(rx);
      }
    }

    res.send(Array.from(patientMap.values()));
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "Failed to load patients." });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server is running on port ${PORT}`);
});
