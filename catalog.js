import { Router } from "express";
import { c, id, check } from "./db.js";
import { regex } from "./validation.js";
export const catalog = Router();
export async function visible() {
  const [sellers, categories] = await Promise.all([
    c("users").distinct("_id", {
      role: "seller",
      sellerStatus: "approved",
      isBanned: false,
    }),
    c("categories").distinct("_id", { isActive: true }),
  ]);
  return {
    status: "approved",
    sellerId: { $in: sellers },
    categoryId: { $in: categories },
  };
}
export async function search(q, extra = {}) {
  const filter = await visible();
  if (q.q) filter.$or = [{ title: regex(q.q) }, { description: regex(q.q) }];
  if (q.location) filter.location = regex(q.location);
  if (q.condition) filter.condition = String(q.condition);
  if (q.category)
    filter.categoryId.$in = filter.categoryId.$in.filter((x) =>
      x.equals(id(q.category)),
    );
  if (q.featured) filter.isFeatured = true;
  filter.price = { $gte: Number(q.min || 0), $lte: Number(q.max || 1e8) };
  const page = Math.max(1, parseInt(q.page) || 1),
    size = q.featured ? 4 : 8;
  const sort = new Map([
    ["low", { price: 1 }],
    ["high", { price: -1 }],
    ["popular", { views: -1 }],
  ]).get(q.sort) || { createdAt: -1 };
  const listings = c("listings"),
    match = { ...filter, ...extra };
  const [items, total] = await Promise.all([
    listings
      .find(match, { projection: { images: { $slice: 1 } } })
      .sort({ ...sort, _id: -1 })
      .skip((page - 1) * size)
      .limit(size)
      .toArray(),
    listings.countDocuments(match),
  ]);
  return { items, total, pages: Math.ceil(total / size) };
}
catalog.get("/categories", async (req, res) =>
  res.json(await c("categories").find({ isActive: true }).toArray()),
);
catalog.get("/listings", async (req, res) => res.json(await search(req.query)));
catalog.get("/testimonials", async (req, res) =>
  res.json(
    await c("reviews")
      .find(
        { removed: { $ne: true } },
        { projection: { comment: 1, rating: 1, name: 1 } },
      )
      .sort({ _id: -1 })
      .limit(3)
      .toArray(),
  ),
);
catalog.get("/listings/:id", async ({ params }, res) => {
  const item = await c("listings").findOneAndUpdate(
    { ...(await visible()), _id: id(params.id) },
    { $inc: { views: 1 } },
    { returnDocument: "after" },
  );
  check(item, "Listing no longer available", 404);
  const seller = await c("users").findOne(
    { _id: item.sellerId },
    { projection: { name: 1, businessName: 1, image: 1 } },
  );
  const reviews = await c("reviews")
    .find(
      { sellerId: item.sellerId, removed: { $ne: true } },
      { projection: { name: 1, comment: 1, rating: 1 } },
    )
    .toArray();
  const [rating] = await c("reviews")
    .aggregate([
      { $match: { sellerId: item.sellerId, removed: { $ne: true } } },
      { $group: { _id: null, average: { $avg: "$rating" } } },
    ])
    .toArray();
  res.json({ ...item, seller, reviews, average: rating?.average });
});
