import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { jwt } from "better-auth/plugins";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { createLocalJWKSet, jwtVerify } from "jose";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { db, c, id, check, env, origin, local } from "./db.js";
let secret = env.BETTER_AUTH_SECRET;
if (local && !secret) {
  const path = ".data/local-secret";
  if (!existsSync(path))
    writeFileSync(path, randomBytes(48).toString("hex"), {
      mode: 0o600,
      flag: "wx",
    });
  secret = readFileSync(path, "utf8");
}
export const auth = betterAuth({
  baseURL: origin,
  secret,
  database: mongodbAdapter(db, { transaction: false }),
  user: { modelName: "users" },
  emailAndPassword: { enabled: true, minPasswordLength: 6, autoSignIn: false },
  plugins: [
    jwt({
      jwt: {
        definePayload: ({ user, session }) => ({
          sub: user.id,
          sid: session.id,
        }),
      },
    }),
  ],
});
export const handle = toNodeHandler(auth);
export async function signed(req, res, next) {
  let payload;
  try {
    const keys = await auth.api.getJwks();
    ({ payload } = await jwtVerify(
      (req.headers.authorization || "").replace(/^Bearer /, ""),
      createLocalJWKSet(keys),
      { issuer: origin, audience: origin },
    ));
    const current = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (
      !current ||
      current.session.id !== payload.sid ||
      current.user.id !== payload.sub
    )
      throw Error();
  } catch {
    return res.status(401).json({ message: "Please sign in again." });
  }
  req.u = await c("users").findOne({ _id: id(payload.sub) });
  check(req.u?.role && !req.u.isBanned, "Account unavailable");
  next();
}
export const approved = (u) =>
  u.role === "seller" && u.sellerStatus === "approved";
export const role = (r) => (req, res, next) => {
  check(r === "seller" ? approved(req.u) : req.u.role === r);
  next();
};
