// src/middleware/auth.js
import { createRemoteJWKSet, jwtVerify } from "jose";

const AUTH_URL = (
  process.env.AUTH_URL ||
  process.env.CLIENT_URL ||
  "http://localhost:3000"
).replace(/\/+$/, "");
const JWKS = createRemoteJWKSet(new URL(`${AUTH_URL}/api/auth/jwks`));

/**
 * Verify Better Auth JWT Bearer token from the Authorization header.
 */
export async function verifyAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).send({ message: "Unauthorized: token missing." });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).send({ message: "Unauthorized: token missing." });
  }

  try {
    const { payload } = await jwtVerify(token, JWKS);
    req.user = payload;
    next();
  } catch (err) {
    console.error("JWT verification failed:", err.message);
    return res
      .status(401)
      .send({ message: "Unauthorized: invalid or expired token." });
  }
}

/**
 * Restrict route access to specific user roles.
 */
export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    const role = req.user?.role;
    if (!role || !allowedRoles.includes(role)) {
      return res
        .status(403)
        .send({ message: "Forbidden: insufficient permissions." });
    }
    next();
  };
}
