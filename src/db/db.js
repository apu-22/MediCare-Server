// src/db/db.js
import dotenv from "dotenv";
import mysql from "mysql2/promise";

dotenv.config();

export const pool = mysql.createPool({
  uri: process.env.TIDB_DATABASE_URL,
  waitForConnections: true,
  connectionLimit: 10,
});

// Startup connection check
try {
  await pool.query("SELECT 1");
  console.log("You successfully connected to MySQL (TiDB)!");
} catch (err) {
  console.error("MySQL connection failed:", err);
}
