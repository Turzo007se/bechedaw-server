import express from "express";
import { rateLimit } from "express-rate-limit";
import { ZodError } from "zod";
import { env, local } from "./db.js";
import { signed, handle } from "./auth.js";
import { accounts } from "./accounts.js";
import { catalog } from "./catalog.js";
import { inventory } from "./inventory.js";
import { admin } from "./admin.js";
import { orders } from "./orders.js";
import { analytics } from "./analytics.js";
import { assistant } from "./assistant.js";
import { checkout, demo, webhook, reconcile } from "./checkout.js";
import { seed } from "./seed.js";
await seed();
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.post("/api/webhook", express.raw({ type: "application/json" }), webhook);
const limit = rateLimit({
  windowMs: 60000,
  limit: 30,
  message: { message: "Too many attempts. Try again shortly." },
});
app.use(
  ["/api/auth/sign-in", "/api/account/register", "/api/assistant"],
  limit,
);
app.all(
  ["/api/auth/sign-in/email", "/api/auth/sign-out", "/api/auth/token"],
  handle,
);
app.use(express.json({ limit: "5mb" }));
app.get("/api/health", (req, res) => res.json({ demo }));
app.post("/api/assistant", assistant);
app.use("/api", catalog);
app.use("/api/account", accounts);
app.use("/api/inventory", inventory);
app.use("/api/admin", admin);
app.use("/api/orders", orders);
app.get("/api/analytics", signed, analytics);
app.use("/api/checkout", checkout);
app.use((req, res) => res.status(404).json({ message: "Page not found" }));
app.use((err, req, res, next) => {
  const status =
    err instanceof ZodError
      ? 400
      : err.code === 11000
        ? 409
        : err.statusCode || Number(err.status) || 500;
  if (status >= 500) console.error(err.name, err.message);
  res
    .status(status)
    .json({
      message:
        err.issues?.[0]?.message ||
        (status === 409
          ? "Duplicate record or action no longer available"
          : status === 500
            ? "Unable to complete this request."
            : err.message),
    });
});
app.listen(env.PORT || 4000, local ? "127.0.0.1" : "0.0.0.0", () =>
  console.log("Marketplace API ready"),
);
setInterval(
  () => reconcile().catch((e) => console.error(e.message)),
  60000,
).unref();
