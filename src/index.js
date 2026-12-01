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

    const newAppointment = {
      ...appointment,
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

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server is running on port ${PORT}`);
});
