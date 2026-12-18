import Stripe from "stripe";
import { Router } from "express";
import { ObjectId } from "mongodb";
import { c, id, env, tx, origin, local, check, same, notify } from "./db.js";
import { visible } from "./catalog.js";
import { str } from "./validation.js";
import { signed } from "./auth.js";
const stripe = env.STRIPE_SECRET_KEY
  ? new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: "2025-03-31.basil" })
  : null;
export const demo = local && !stripe;
export const checkout = Router();
async function settle(orderId, paid, transactionId, gatewayResponse = {}) {
  await tx(async (opt) => {
    const order = await c("orders").findOne(
      { _id: orderId, status: "pending" },
      opt,
    );
    if (!order) return;
    const status = paid ? "confirmed" : "cancelled",
      paymentStatus = paid ? "paid" : "failed";
    const now = new Date();
    await c("orders").updateOne(
      { _id: orderId },
      {
        $set: { status, paymentStatus, updatedAt: now },
        $push: { events: { status, at: now } },
      },
      opt,
    );
    await c("payments").updateOne(
      { orderId },
      {
        $set: {
          status: paymentStatus,
          gatewayResponse,
          ...(transactionId && { transactionId }),
        },
      },
      opt,
    );
    check(
      (
        await c("listings").updateOne(
          { _id: order.listingId, reservation: orderId },
          {
            $set: { status: paid ? "sold" : "approved" },
            $unset: { reservation: "" },
          },
          opt,
        )
      ).modifiedCount,
    );
    if (paid) {
      await notify(order.sellerId, "New paid order for " + order.title, opt);
      await notify(order.buyerId, "Payment successful for " + order.title, opt);
    }
  });
}
async function verify(session) {
  const orderId = id(session.client_reference_id);
  const order = await c("orders").findOne({ _id: orderId });
  check(
    order &&
      session.id === order.sessionId &&
      session.amount_total === order.amount * 100 &&
      session.currency === "bdt",
  );
  const paid = session.payment_status === "paid";
  if (paid || session.status === "expired")
    await settle(orderId, paid, session.payment_intent, {
      session: session.id,
      status: session.payment_status,
    });
  return orderId;
}
export async function webhook(req, res) {
  check(stripe && env.STRIPE_WEBHOOK_SECRET);
  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      env.STRIPE_WEBHOOK_SECRET,
    );
  } catch {
    return res.sendStatus(400);
  }
  if (
    ["checkout.session.completed", "checkout.session.expired"].includes(
      event.type,
    )
  )
    await verify(event.data.object);
  res.sendStatus(200);
}
checkout.get("/return", async (req, res) => {
  check(stripe);
  const session = await stripe.checkout.sessions.retrieve(
    str.parse(req.query.session_id),
  );
  const orderId = await verify(session);
  res.redirect(origin + "/orders/" + orderId);
});
checkout.use(signed);
checkout.post("/:id", async ({ u, body, params }, res) => {
  check(u.role !== "admin");
  check(stripe || demo, "Checkout is not configured", 503);
  const shippingAddress = str.min(5).parse(body.shippingAddress),
    listingId = id(params.id),
    orderId = new ObjectId(),
    createdAt = new Date();
  const filter = await visible();
  const order = await tx(async (opt) => {
    const item = await c("listings").findOneAndUpdate(
      {
        ...filter,
        _id: listingId,
        price: body.price === Number(body.price) ? body.price : -1,
      },
      { $set: { status: "reserved", reservation: orderId } },
      opt,
    );
    check(
      item && !same(item.sellerId, u._id),
      "Listing unavailable or price changed",
      409,
    );
    const seller = await c("users").findOne({ _id: item.sellerId }, opt);
    const order = {
      _id: orderId,
      buyerId: u._id,
      buyer: u.name,
      sellerId: item.sellerId,
      seller: seller.name,
      listingId,
      amount: item.price,
      title: item.title,
      image: item.images[0],
      condition: item.condition,
      shippingAddress,
      status: "pending",
      paymentStatus: "unpaid",
      createdAt,
      updatedAt: createdAt,
      events: [{ status: "pending", at: createdAt }],
    };
    await c("orders").insertOne(order, opt);
    await c("payments").insertOne(
      {
        orderId,
        amount: item.price,
        status: "pending",
        transactionId: "pending_" + orderId,
        method: demo ? "Local simulation" : "Stripe",
        createdAt,
      },
      opt,
    );
    return order;
  });
  if (demo) {
    await settle(orderId, true, "demo_" + orderId);
    return res.json({ url: "/orders/" + orderId });
  }
  try {
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        payment_method_types: ["card"],
        client_reference_id: String(orderId),
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "bdt",
              unit_amount: order.amount * 100,
              product_data: { name: order.title },
            },
          },
        ],
        success_url:
          origin + "/api/checkout/return?session_id={CHECKOUT_SESSION_ID}",
        cancel_url: origin + "/orders/" + orderId,
        expires_at: Math.floor(Date.now() / 1000) + 1900,
      },
      { idempotencyKey: String(orderId) },
    );
    await c("orders").updateOne(
      { _id: orderId },
      { $set: { sessionId: session.id, url: session.url } },
    );
    res.json({ url: session.url });
  } catch (e) {
    await settle(orderId, false);
    throw e;
  }
});
checkout.post("/:id/cancel", async ({ params, u }, res) => {
  const order = await c("orders").findOne({
    _id: id(params.id),
    buyerId: u._id,
    status: "pending",
  });
  check(order?.sessionId && stripe);
  await verify(await stripe.checkout.sessions.expire(order.sessionId));
  res.json({ ok: true });
});
export async function refund(order) {
  const pay = await c("payments").findOne({
    orderId: order._id,
    status: "paid",
  });
  check(pay && order.refundRequested);
  const result =
    pay.method === "Local simulation" && demo
      ? { status: "succeeded", id: "local" }
      : await stripe.refunds.create(
          { payment_intent: pay.transactionId },
          { idempotencyKey: "refund_" + order._id },
        );
  check(result.status === "succeeded", "Refund not yet confirmed", 409);
  await tx(async (opt) => {
    check(
      (
        await c("orders").updateOne(
          { _id: order._id, paymentStatus: "paid" },
          {
            $set: {
              status: "refunded",
              paymentStatus: "refunded",
              updatedAt: new Date(),
            },
            $push: { events: { status: "refunded", at: new Date() } },
          },
          opt,
        )
      ).modifiedCount,
    );
    await c("payments").updateOne(
      { _id: pay._id },
      { $set: { status: "refunded", refundId: result.id } },
      opt,
    );
    await notify(order.buyerId, "Refund issued for " + order.title, opt);
  });
}
export async function reconcile() {
  if (!stripe) return;
  for await (const order of c("orders").find({
    status: "pending",
    sessionId: { $exists: true },
  }))
    await verify(await stripe.checkout.sessions.retrieve(order.sessionId));
}
