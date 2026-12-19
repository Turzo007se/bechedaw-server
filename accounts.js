import { Router } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { rateLimit } from "express-rate-limit";
import { auth, signed, approved } from "./auth.js";
import { c, id, tx, check } from "./db.js";
import { account, profile, business, passwordChange } from "./validation.js";
export const accounts = Router();
export async function register(body) {
  const { role, ...data } = await account.parseAsync(body),
    shop = role === "seller" ? await business.parseAsync(body) : null;
  check(
    !(await c("users").findOne({ email: data.email })),
    "Email already registered",
    409,
  );
  const { user } = await auth.api.signUpEmail({ body: data });
  const userId = id(user.id);
  await tx(async (opt) => {
    await c("users").updateOne(
      { _id: userId },
      {
        $set: {
          role,
          wishlist: [],
          isBanned: false,
          ...(shop && {
            sellerStatus: "pending",
            businessName: shop.businessName,
            businessDescription: shop.businessDescription,
          }),
        },
      },
      opt,
    );
    if (shop)
      await c("sellerApplications").insertOne(
        { ...shop, userId, status: "pending", createdAt: new Date() },
        opt,
      );
  });
  return userId;
}
accounts.post("/register", async (req, res) => {
  await register(req.body);
  res.json({ ok: true });
});
accounts.use(signed);
accounts.post(
  "/password",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    keyGenerator: (req) => String(req.u._id),
    message: {
      message: "Too many password attempts. Try again in 15 minutes.",
    },
  }),
  async (req, res) => {
    const fields = passwordChange.parse(req.body);
    const result = await auth.api.changePassword({
      headers: fromNodeHeaders(req.headers),
      body: { ...fields, revokeOtherSessions: true },
      asResponse: true,
    });
    if (!result.ok) {
      const error = await result.json().catch(() => ({}));
      return res.status(result.status).json({
        message:
          error.code === "INVALID_PASSWORD"
            ? "Your current password is incorrect."
            : "Could not change your password. Sign in again and retry.",
      });
    }
    // Better Auth rotates the current session when revoking the other sessions.
    for (const cookie of result.headers.getSetCookie())
      res.append("Set-Cookie", cookie);
    res.json({ ok: true });
  },
);
accounts.get("/me", async ({ u }, res) => {
  const app = await c("sellerApplications").findOne(
    { userId: u._id },
    { projection: { nidOrDocument: 0 } },
  );
  const notices = await c("notifications")
    .find({ userId: u._id })
    .sort({ _id: -1 })
    .limit(12)
    .toArray();
  res.json({ ...u, app, notices, canChangePassword: true });
});
accounts.post("/profile", async ({ u, body }, res) => {
  const fields = await profile.parseAsync(body);
  if (approved(u))
    Object.assign(fields, business.omit({ nidOrDocument: true }).parse(body));
  await c("users").updateOne(
    { _id: u._id },
    { $set: { ...fields, updatedAt: new Date() } },
  );
  res.json({ ok: true });
});
accounts.post("/apply", async ({ u, body }, res) => {
  check(u.role === "user" || u.sellerStatus === "rejected");
  const application = await business.parseAsync(body);
  await tx(async (opt) => {
    const old = await c("sellerApplications").findOne({ userId: u._id }, opt);
    check(
      !old || old.status === "rejected",
      "An application is already on file",
      409,
    );
    const history =
      old?.history ||
      (old?.reviewedAt
        ? [
            {
              status: old.status,
              reviewedAt: old.reviewedAt,
              reviewedBy: old.reviewedBy,
              businessName: old.businessName,
              submittedAt: old.createdAt,
            },
          ]
        : []);
    await c("sellerApplications").updateOne(
      { userId: u._id, status: { $nin: ["approved", "pending"] } },
      {
        $set: {
          ...application,
          history,
          status: "pending",
          createdAt: new Date(),
        },
        $unset: { reviewedAt: "", reviewedBy: "" },
      },
      { ...opt, upsert: true },
    );
    if (u.role === "seller")
      await c("users").updateOne(
        { _id: u._id },
        { $set: { sellerStatus: "pending" } },
        opt,
      );
  });
  res.json({ ok: true });
});
accounts.post("/save/:id", async ({ u, params }, res) => {
  check(u.role !== "admin");
  const key = id(params.id);
  check(
    await c("listings").findOne({ _id: key, status: "approved" }),
    "Unavailable",
    404,
  );
  await c("users").updateOne({ _id: u._id }, [
    {
      $set: {
        wishlist: {
          $cond: [
            { $in: [key, "$wishlist"] },
            { $setDifference: ["$wishlist", [key]] },
            { $setUnion: ["$wishlist", [key]] },
          ],
        },
      },
    },
  ]);
  res.json({ ok: true });
});
