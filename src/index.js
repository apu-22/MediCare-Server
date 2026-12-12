//initialize express project

import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { MongoClient, ObjectId } from "mongodb";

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

const client = new MongoClient(process.env.MONGODB_URL);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

const clientDB = await connectToMongoDB();
const db = clientDB.db("medicare");

const doctorChamber = db.collection("doctorChamber");
const appointmentsCollection = db.collection("appointments");
const prescriptionsCollection = db.collection("prescriptions");
const deskPatientsCollection = db.collection("desk-patients");
const usersCollection = db.collection("user");
const patientProfilesCollection = db.collection("patient-profiles");

// Ensure unique phone number for patient profiles
deskPatientsCollection
  .createIndex({ phone: 1 }, { unique: true })
  .catch((err) => console.error("Patient index skipped:", err.message));
// Prevent duplicate bookings at database level for same date & time
appointmentsCollection
  .createIndex({ date: 1, time: 1 }, { unique: true })
  .catch((err) => console.error("Index creation skipped:", err.message));

app.get("/", (req, res) => {
  res.send("Welcome to MediCare!");
});

//get doctor
app.get("/doctor", async (req, res) => {
  const doctors = await doctorChamber.find().toArray();
  res.send(doctors);
});

//update doctor
app.patch("/doctor/:id", async (req, res) => {
  const id = req.params.id;
  const updatedDoctor = req.body;
  const result = await doctorChamber.updateOne(
    { _id: new ObjectId(id) },
    { $set: updatedDoctor },
  );
  res.send(result);
});

//get appointments (optionally filtered by date or patientId)
app.get("/appointments", async (req, res) => {
  const { date, patientId } = req.query;
  const query = {};

  if (date) {
    query.date = date;
    query.status = { $ne: "cancelled" };
  }
  if (patientId) {
    query.patientId = patientId;
  }

  const appointments = await appointmentsCollection
    .find(query)
    .sort({ createdAt: -1 })
    .toArray();
  res.send(appointments);
});

//post appointment (prevent duplicate booking for same date & time)
app.post("/appointment", async (req, res) => {
  const appointment = req.body;

  if (!appointment?.date || !appointment?.time) {
    return res.status(400).send({ message: "Date and time are required." });
  }

  try {
    const existing = await appointmentsCollection.findOne({
      date: appointment.date,
      time: appointment.time,
      status: { $ne: "cancelled" },
    });

    if (existing) {
      return res
        .status(409)
        .send({ message: "This time slot is already booked." });
    }

    let resolvedVisitType =
      appointment.visitType === "follow-up" ? "follow-up" : "new";

    if (
      appointment.patientId &&
      appointment.source !== "walk_in" &&
      appointment.source !== "phone_call"
    ) {
      const priorVisit = await appointmentsCollection.findOne({
        patientId: appointment.patientId,
        status: { $ne: "cancelled" },
      });
      resolvedVisitType = priorVisit ? "follow-up" : "new";
    }

    const consultationFee = resolvedVisitType === "follow-up" ? 300 : 500;

    const newAppointment = {
      ...appointment,
      visitType: resolvedVisitType,
      consultationFee,
      status: appointment.status || "confirmed",
      createdAt: new Date(),
    };

    const result = await appointmentsCollection.insertOne(newAppointment);
    res.status(201).send(result);
  } catch (err) {
    if (err.code === 11000) {
      return res
        .status(409)
        .send({ message: "This time slot is already booked." });
    }
    res.status(500).send({ message: "Failed to book appointment." });
  }
});

//update appointment status (e.g. cancel, check-in, complete)
app.patch("/appointment/:id", async (req, res) => {
  const { id } = req.params;

  if (!ObjectId.isValid(id)) {
    return res.status(400).send({ message: "Invalid appointment ID." });
  }

  const updates = req.body;
  const result = await appointmentsCollection.updateOne(
    { _id: new ObjectId(id) },
    { $set: updates },
  );

  if (result.matchedCount === 0) {
    return res.status(404).send({ message: "Appointment not found." });
  }

  res.send(result);
});

//get prescriptions (optionally filtered by patientId or appointmentId)
app.get("/prescriptions", async (req, res) => {
  const { patientId, appointmentId } = req.query;
  const query = {};

  if (patientId) {
    query.patientId = patientId;
  }
  if (appointmentId) {
    query.appointmentId = appointmentId;
  }

  const prescriptions = await prescriptionsCollection
    .find(query)
    .sort({ createdAt: -1 })
    .toArray();
  res.send(prescriptions);
});

//create prescription
app.post("/prescriptions", async (req, res) => {
  const prescription = req.body;

  if (!prescription?.appointmentId || !prescription?.patientName) {
    return res
      .status(400)
      .send({ message: "Appointment ID and patient name are required." });
  }

  try {
    const newPrescription = {
      ...prescription,
      createdAt: new Date(),
    };

    const result = await prescriptionsCollection.insertOne(newPrescription);
    res.status(201).send(result);
  } catch {
    res.status(500).send({ message: "Failed to save prescription." });
  }
});

//search patient profile by phone number
app.get("/desk-patients/search", async (req, res) => {
  const phone = String(req.query.phone || "").trim();
  if (!phone) {
    return res.send(null);
  }

  const patient = await deskPatientsCollection.findOne({ phone });
  res.send(patient || null);
});

//create shadow / walk-in patient profile
app.post("/desk-patients", async (req, res) => {
  const { name, phone, age, gender } = req.body;
  const cleanPhone = String(phone || "").trim();
  const cleanName = String(name || "").trim();

  if (!cleanName || !cleanPhone) {
    return res
      .status(400)
      .send({ message: "Patient name and phone number are required." });
  }

  try {
    const existing = await deskPatientsCollection.findOne({ phone: cleanPhone });
    if (existing) {
      return res.status(200).send(existing);
    }

    const patientCode = `MC-${Math.floor(10000 + Math.random() * 90000)}`;
    const newPatient = {
      name: cleanName,
      phone: cleanPhone,
      age: age ? Number(age) : null,
      gender: gender || null,
      patientCode,
      authUserId: null,
      accountStatus: "unclaimed",
      createdAt: new Date(),
    };

    const result = await deskPatientsCollection.insertOne(newPatient);
    res.status(201).send({ _id: result.insertedId, ...newPatient });
  } catch {
    res.status(500).send({ message: "Failed to create patient profile." });
  }
});

//get all receptionists
app.get("/receptionists", async (req, res) => {
  const receptionists = await usersCollection
    .find({ role: "receptionist" })
    .project({ name: 1, email: 1, image: 1, role: 1 })
    .toArray();
  res.send(receptionists);
});

//assign receptionist role by email
app.patch("/receptionists/assign", async (req, res) => {
  const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
  if (!cleanEmail) {
    return res.status(400).send({ message: "Email address is required." });
  }

  const user = await usersCollection.findOne({ email: cleanEmail });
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

  await usersCollection.updateOne(
    { _id: user._id },
    { $set: { role: "receptionist" } },
  );

  res.send({
    _id: user._id,
    name: user.name,
    email: user.email,
    image: user.image,
    role: "receptionist",
  });
});

//remove receptionist role (revert to patient)
app.patch("/receptionists/:id/remove", async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
    return res.status(400).send({ message: "Invalid user ID." });
  }

  const result = await usersCollection.updateOne(
    { _id: new ObjectId(id) },
    { $set: { role: "patient" } },
  );

  if (result.matchedCount === 0) {
    return res.status(404).send({ message: "Receptionist not found." });
  }

  res.send(result);
});

//get patient profile by auth userId
app.get("/patient-profile", async (req, res) => {
  const userId = String(req.query.userId || "").trim();
  if (!userId) {
    return res.send(null);
  }

  const profile = await patientProfilesCollection.findOne({ userId });
  res.send(profile || null);
});

//create or update patient profile
app.put("/patient-profile", async (req, res) => {
  const { userId, name, phone, age, gender, bloodGroup, height, weight, allergies } =
    req.body;

  if (!userId) {
    return res.status(400).send({ message: "User ID is required." });
  }

  const profileData = {
    userId,
    name: String(name || "").trim(),
    phone: String(phone || "").trim(),
    age: age ? String(age).trim() : "",
    gender: gender || "",
    bloodGroup: bloodGroup || "",
    height: height ? String(height).trim() : "",
    weight: weight ? String(weight).trim() : "",
    allergies: allergies ? String(allergies).trim() : "",
    updatedAt: new Date(),
  };

  await patientProfilesCollection.updateOne(
    { userId },
    { $set: profileData },
    { upsert: true },
  );

  const saved = await patientProfilesCollection.findOne({ userId });
  res.send(saved);
});

//update an existing prescription
app.patch("/prescriptions/:id", async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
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

  const updates = {
    chiefComplaint: chiefComplaint ?? "",
    diagnosis: diagnosis ?? "",
    medicines: Array.isArray(medicines) ? medicines : [],
    labTests: Array.isArray(labTests) ? labTests : [],
    advice: advice ?? "",
    followUpDate: followUpDate ?? "",
    updatedAt: new Date(),
  };

  const result = await prescriptionsCollection.updateOne(
    { _id: new ObjectId(id) },
    { $set: updates },
  );

  if (result.matchedCount === 0) {
    return res.status(404).send({ message: "Prescription not found." });
  }

  const updated = await prescriptionsCollection.findOne({
    _id: new ObjectId(id),
  });
  res.send(updated);
});

//get aggregated patient directory with appointment & prescription history
app.get("/doctor/patients", async (req, res) => {
  try {
    const [appointments, prescriptions, onlineProfiles, deskPatients] =
      await Promise.all([
        appointmentsCollection.find().sort({ createdAt: -1 }).toArray(),
        prescriptionsCollection.find().sort({ createdAt: -1 }).toArray(),
        patientProfilesCollection.find().toArray(),
        deskPatientsCollection.find().toArray(),
      ]);

    const onlineByUserId = new Map(
      onlineProfiles.map((p) => [p.userId, p]),
    );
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
          age: onlineProfile?.age || (deskProfile?.age ? String(deskProfile.age) : ""),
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
  } catch {
    res.status(500).send({ message: "Failed to load patients." });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server is running on port ${PORT}`);
});
