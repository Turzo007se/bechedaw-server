import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import { mkdirSync } from "node:fs";
export const env = process.env,
  local = !env.MONGODB_URI && env.NODE_ENV !== "production",
  origin = env.APP_URL || "http://localhost:3000";
let uri = env.MONGODB_URI;
if (local) {
  mkdirSync(".data", { recursive: true });
  const { MongoMemoryServer } = await import("mongodb-memory-server-core");
  const mongo = await MongoMemoryServer.create({
    instance: {
      dbPath: ".data",
      port: 27177,
      portGeneration: false,
      replSet: "testset",
      storageEngine: "wiredTiger",
    },
  });
  uri = mongo.getUri();
  const init = await new MongoClient(uri, { directConnection: true }).connect();
  try {
    await init.db("admin").command({
      replSetInitiate: {
        _id: "testset",
        members: [{ _id: 0, host: "127.0.0.1:27177" }],
      },
    });
  } catch (e) {
    if (e.code !== 23) throw e;
  }
  await init.close();
  uri += "?replicaSet=testset";
}
if (
  !uri ||
  (!local &&
    (!env.APP_URL ||
      !env.BETTER_AUTH_SECRET ||
      env.BETTER_AUTH_SECRET.length < 32))
)
  throw Error(
    "Set MONGODB_URI, APP_URL and a persistent BETTER_AUTH_SECRET (32+ characters)",
  );
async function connectDatabase() {
  for (let attempt = 1; ; attempt++) {
    const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 12000 });
    try {
      return await mongo.connect();
    } catch (error) {
      await mongo.close();
      if (local || error.name !== "MongoServerSelectionError") throw error;
      console.error("MongoDB connection unavailable. Retrying in 15 seconds.");
      if (env.RAILWAY_SERVICE_ID && attempt % 10 === 1) {
        // Only request our public address, without sending any database information.
        try {
          const response = await fetch("https://checkip.amazonaws.com", {
            signal: AbortSignal.timeout(5000),
          });
          const address = (await response.text()).trim();
          if (/^\d{1,3}(\.\d{1,3}){3}$/.test(address))
            console.info("API outbound IPv4 for Atlas access list:", address);
        } catch {
          console.warn("Could not check outbound address.");
        }
      }
      await new Promise(resolve => setTimeout(resolve, 15000));
    }
  }
}
const client = await connectDatabase();
export const db = client.db(env.DB_NAME || "bechedaw"),
  c = (name) => db.collection(name);
export const tx = (fn) =>
  client.withSession((s) => s.withTransaction(() => fn({ session: s })));
export function check(ok, message = "Access denied", status = 403) {
  if (!ok) throw Object.assign(Error(message), { status });
}
export function id(v) {
  check(typeof v === "string" && /^[a-f0-9]{24}$/i.test(v), "Invalid ID", 400);
  return new ObjectId(v);
}
export const same = (a, b) => String(a) === String(b);
for (const [name, field] of Object.entries({
  users: "email",
  categories: "name",
  reviews: "orderId",
  payments: "transactionId",
  sellerApplications: "userId",
}))
  await c(name).createIndex({ [field]: 1 }, { unique: true });
await c("listings").createIndex({ status: 1, createdAt: -1 });
export async function notify(userId, message, opt = {}) {
  await c("notifications").insertOne(
    { userId, message, createdAt: new Date() },
    opt,
  );
}
