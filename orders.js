import { Router } from "express";
import { z } from "zod";
import { c, id, same, check, notify, tx } from "./db.js";
import { signed, approved } from "./auth.js";
import { refund } from "./checkout.js";
import { desc } from "./validation.js";
export const orders = Router();
orders.use(signed);
orders.get("/", async ({ u, query }, res) => {
  const match =
    u.role === "admin" && query.all
      ? {}
      : query.sales && approved(u)
        ? { sellerId: u._id, paymentStatus: { $in: ["paid", "refunded"] } }
        : { buyerId: u._id };
  res.json(
    await c("orders")
      .aggregate([
        { $match: match },
        { $sort: { _id: -1 } },
        {
          $lookup: {
            from: "payments",
            localField: "_id",
            foreignField: "orderId",
            as: "payments",
          },
        },
        { $set: { payment: { $first: "$payments" } } },
        {
          $unset: [
            "payments",
            "payment.gatewayResponse",
            ...(query.sales ? ["url", "sessionId"] : []),
          ],
        },
      ])
      .toArray(),
  );
});
orders.get("/reviews", async ({ u }, res) =>
  res.json(
    await c("reviews")
      .find({ reviewerId: u._id, removed: { $ne: true } })
      .sort({ _id: -1 })
      .toArray(),
  ),
);
orders.post("/:id", async ({ u, params, body }, res) => {
  const key = id(params.id),
    action = body.action;
  const order = await c("orders").findOne({ _id: key, paymentStatus: "paid" });
  check(order, "Paid order required", 409);
  const own = same(order.buyerId, u._id),
    seller = approved(u) && same(order.sellerId, u._id),
    now = new Date();
  if (action === "refund") {
    check(u.role === "admin");
    await refund(order);
  } else if (action === "review") {
    check(own && order.status === "delivered");
    const { sellerId, listingId, title } = order;
    await tx(async (opt) => {
      check(
        (
          await c("orders").updateOne(
            { _id: key, status: "delivered", reviewed: { $ne: true } },
            { $set: { reviewed: true } },
            opt,
          )
        ).modifiedCount,
        "Already reviewed",
        409,
      );
      await c("reviews").insertOne(
        {
          orderId: key,
          sellerId,
          listingId,
          title,
          name: u.name,
          reviewerId: u._id,
          rating: z.number().int().min(1).max(5).parse(body.rating),
          comment: desc.parse(body.comment),
          createdAt: now,
        },
        opt,
      );
    });
  } else if (action === "request") {
    check(own);
    await c("orders").updateOne(
      { _id: key },
      { $set: { refundRequested: true } },
    );
  } else {
    check(
      (seller && action === "shipped" && order.status === "confirmed") ||
        ((own || seller) &&
          action === "delivered" &&
          order.status === "shipped"),
    );
    check(
      (
        await c("orders").updateOne(
          { _id: key, status: order.status },
          {
            $set: { status: action, updatedAt: now },
            $push: { events: { status: action, at: now } },
          },
        )
      ).modifiedCount,
    );
    await notify(
      own ? order.sellerId : order.buyerId,
      order.title + " is " + action,
    );
  }
  res.json({ ok: true });
});
