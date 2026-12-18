import { Router } from "express";
import { c, id, tx, check, notify } from "./db.js";
import { category } from "./validation.js";
import { signed, role } from "./auth.js";
import { moderate } from "./inventory.js";
export const admin = Router();
admin.use(signed, role("admin"));
admin.get("/people", async (req, res) => {
  const users = await c("users")
    .aggregate([
      {
        $lookup: {
          from: "sellerApplications",
          localField: "_id",
          foreignField: "userId",
          as: "apps",
        },
      },
      { $set: { app: { $first: "$apps" } } },
      { $unset: "apps" },
    ])
    .toArray();
  res.json(users);
});
for (const name of ["listings", "categories", "reviews"])
  admin.get("/" + name, async (req, res) =>
    res.json(
      await c(name)
        .find(name === "reviews" ? { removed: { $ne: true } } : {})
        .sort({ _id: -1 })
        .toArray(),
    ),
  );
admin.post("/people/:id", async ({ u, params, body }, res) => {
  const userId = id(params.id),
    action = body.action;
  await tx(async (opt) => {
    const user = await c("users").findOne(
      { _id: userId, role: { $ne: "admin" } },
      opt,
    );
    check(user);
    const fields = { updatedAt: new Date() };
    if (action === "ban") fields.isBanned = !user.isBanned;
    else {
      const promote = action === "promote";
      check(
        promote
          ? user.role === "user"
          : ["approved", "rejected"].includes(action),
      );
      const status = promote ? "approved" : action;
      const previous = await c("sellerApplications").findOne({ userId }, opt);
      const reviewedAt = new Date();
      const app = await c("sellerApplications").findOneAndUpdate(
        { userId, status: promote ? { $ne: "approved" } : "pending" },
        {
          $set: { status, reviewedBy: u._id, reviewedAt },
          $push: {
            history: {
              status,
              reviewedAt,
              reviewedBy: u._id,
              submittedAt: previous?.createdAt || reviewedAt,
              businessName: previous?.businessName || user.name,
            },
          },
          $setOnInsert: { createdAt: new Date() },
        },
        { ...opt, returnDocument: "after", upsert: promote },
      );
      check(app, "Already reviewed", 409);
      if (status === "approved")
        Object.assign(fields, {
          role: "seller",
          sellerStatus: status,
          businessName: app.businessName || user.name,
          businessDescription: app.businessDescription || "Community seller",
        });
      else if (user.role === "seller") fields.sellerStatus = status;
      await notify(userId, "Seller application " + status, opt);
    }
    await c("users").updateOne({ _id: userId }, { $set: fields }, opt);
  });
  res.json({ ok: true });
});
admin.post("/listings/:id", async ({ params, body }, res) => {
  await moderate(id(params.id), body.action);
  res.json({ ok: true });
});
admin.post("/categories", async ({ body }, res) => {
  const fields = await category.parseAsync(body);
  if (body._id)
    await c("categories").updateOne({ _id: id(body._id) }, { $set: fields });
  else await c("categories").insertOne({ ...fields, createdAt: new Date() });
  res.json({ ok: true });
});
admin.delete("/categories/:id", async ({ params }, res) => {
  const key = id(params.id);
  await tx(async (opt) => {
    check(
      !(await c("listings").findOne({ categoryId: key }, opt)),
      "Category has listings",
      409,
    );
    await c("categories").deleteOne({ _id: key }, opt);
  });
  res.json({ ok: true });
});
admin.delete("/reviews/:id", async ({ params }, res) => {
  await c("reviews").updateOne(
    { _id: id(params.id) },
    { $set: { removed: true } },
  );
  res.json({ ok: true });
});
