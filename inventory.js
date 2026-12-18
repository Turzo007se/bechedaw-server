import { Router } from "express";
import { c, id, tx, check, notify } from "./db.js";
import { listing } from "./validation.js";
import { signed, role } from "./auth.js";
import { search } from "./catalog.js";
export const inventory = Router();
inventory.use(signed);
inventory.get("/wishlist", async ({ u, query }, res) => {
  check(u.role !== "admin");
  res.json(await search(query, { _id: { $in: u.wishlist } }));
});
inventory.use(role("seller"));
inventory.get("/", async ({ u }, res) =>
  res.json(
    await c("listings")
      .find({ sellerId: u._id, status: { $ne: "removed" } })
      .sort({ _id: -1 })
      .toArray(),
  ),
);
inventory.post("/", async ({ u, body }, res) => {
  const data = await listing.parseAsync(body);
  data.categoryId = id(data.categoryId);
  const now = new Date(),
    fields = {
      ...data,
      sellerId: u._id,
      status: "pending",
      updatedAt: now,
      isFeatured: false,
    };
  await tx(async (opt) => {
    check(
      (
        await c("categories").updateOne(
          { _id: data.categoryId, isActive: true },
          { $set: { lastUsed: now } },
          opt,
        )
      ).matchedCount,
      "Choose an active category",
      400,
    );
    if (body._id) {
      const result = await c("listings").updateOne(
        {
          _id: id(body._id),
          sellerId: u._id,
          status: { $in: ["pending", "approved", "rejected"] },
        },
        { $set: fields },
        opt,
      );
      check(result.matchedCount, "Listing locked or unavailable", 409);
    } else
      await c("listings").insertOne(
        { ...fields, createdAt: now, views: 0 },
        opt,
      );
  });
  res.json({ ok: true });
});
export async function moderate(key, action, owner) {
  await tx(async (opt) => {
    const filter = {
      _id: key,
      ...(owner && { sellerId: owner }),
      status: { $in: ["pending", "approved", "rejected"] },
    };
    const item = await c("listings").findOne(filter, opt);
    check(item, "Listing locked or unavailable", 409);
    const fields = { updatedAt: new Date() };
    if (action === "feature") {
      check(item.status === "approved");
      fields.isFeatured = !item.isFeatured;
    } else {
      check(["approved", "rejected", "removed"].includes(action));
      fields.status = action;
      if (action === "approved") {
        fields.lastPrice = item.price;
        if (item.lastPrice > item.price)
          for (const uid of await c("users")
            .find({ wishlist: key }, opt)
            .project({ _id: 1 })
            .toArray())
            await notify(
              uid._id,
              item.title + " dropped to ৳" + item.price,
              opt,
            );
      }
      await notify(item.sellerId, item.title + " was " + action, opt);
    }
    await c("listings").updateOne(filter, { $set: fields }, opt);
  });
}
inventory.delete("/:id", async ({ params, u }, res) => {
  await moderate(id(params.id), "removed", u._id);
  res.json({ ok: true });
});
