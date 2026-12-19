import test from "node:test";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:4000/api";
const request = (path, data, headers = {}) =>
  fetch(base + path, {
    method: data ? "POST" : "GET",
    headers: {
      origin: "http://localhost:3000",
      "Content-Type": "application/json",
      ...headers,
    },
    body: data && JSON.stringify(data),
  });
async function login(role, password = "Market123") {
  const r = await request("/auth/sign-in/email", {
    email: role + "@example.com",
    password,
  });
  if (!r.ok) throw Error(await r.text());
  const cookie = r.headers
    .getSetCookie()
    .map((s) => s.split(";")[0])
    .join("; ");
  const { token } = await (
    await request("/auth/token", null, { cookie })
  ).json();
  return async (path, data, status = 200) => {
    const result = await request(path, data, {
      cookie,
      authorization: "Bearer " + token,
    });
    const body = await result.json();
    assert.equal(result.status, status, path + " " + (body.message || ""));
    return body;
  };
}
test("local simulation only", async () => {
  assert.equal((await (await request("/health")).json()).demo, true);
  const buyer = await login("buyer"),
    admin = await login("admin"),
    seller = await login("seller");
  const title = "Integration " + Date.now();
  const person = "applicant" + Date.now();
  const application = {
    name: person,
    email: person + "@example.com",
    role: "seller",
    password: "Market123",
    image: "/16.jpg",
    businessName: "Shop",
    businessDescription: "Second hand",
    nidOrDocument: "/15.jpg",
  };
  assert.equal((await request("/account/register", application)).status, 200);
  const pending = await login(person);
  await pending("/inventory", null, 403);
  const uid = (await pending("/account/me"))._id;
  await admin("/admin/people/" + uid, { action: "rejected" });
  await pending("/account/apply", application);
  await admin("/admin/people/" + uid, { action: "approved" });
  assert.deepEqual(
    (await pending("/account/me")).app.history.map((x) => x.status),
    ["rejected", "approved"],
  );
  await pending("/inventory");
  await buyer("/admin/people", null, 403);
  await buyer("/inventory", null, 403);
  assert.equal((await request("/orders")).status, 401);
  for (const role of [buyer, admin, seller]) await role("/analytics");
  const categoryId = (await buyer("/categories"))[0]._id;
  const data = {
    title,
    description: "Test product",
    images: ["/1.jpg"],
    categoryId,
    price: 1200,
    condition: "used",
    location: "Dhaka",
  };
  await seller("/inventory", data);
  await seller(
    "/inventory",
    { ...data, images: ["https://example.com/fake.txt"] },
    400,
  );
  await seller(
    "/inventory",
    { ...data, images: ["data:image/png;base64,ZmFrZQ=="] },
    400,
  );
  const key = (await seller("/inventory")).find((x) => x.title === title)._id;
  await buyer("/listings/" + key, null, 404);
  await admin("/admin/listings/" + key, { action: "approved" });
  assert.equal(
    (await buyer("/listings?q=" + encodeURIComponent(title) + "&max=1250"))
      .total,
    1,
  );
  await buyer("/account/save/" + key, {});
  const pay = "/checkout/" + key,
    address = { shippingAddress: "Dhaka, Bangladesh", price: 1200 };
  await buyer(pay, { ...address, price: 100 }, 409);
  await admin(pay, address, 403);
  await admin("/account/save/" + key, {}, 403);
  await buyer(pay, address);
  await buyer(pay, address, 409);
  const order = (await buyer("/orders")).find((x) => x.listingId === key);
  assert.equal(order.amount, 1200);
  const stats = (await admin("/analytics")).sellers.find(
    (s) => s._id === order.sellerId,
  );
  assert.ok(stats.orders >= 1 && stats.revenue >= 1200 && stats.listings >= 1);
  const path = "/orders/" + order._id;
  await pending(path, { action: "shipped" }, 403);
  await buyer(path, { action: "delivered" }, 403);
  await seller(path, { action: "shipped" });
  await buyer(path, { action: "delivered" });
  const feedback = { action: "review", rating: 5, comment: "Great!" };
  await buyer(path, feedback);
  await buyer(path, feedback, 409);
  await buyer(path, { action: "request" });
  await admin(path, { action: "refund" });
  assert.equal(
    (await buyer("/orders")).find((x) => x._id === order._id).paymentStatus,
    "refunded",
  );
  await admin("/admin/people/" + uid, { action: "ban" });
  await pending("/inventory", null, 403);
});

test("password changes require the owner, rotate sessions and preserve the account", async () => {
  assert.equal((await (await request("/health")).json()).demo, true);
  const person = "password" + Date.now();
  const currentPassword = "Before123",
    newPassword = "After123";
  const account = {
    name: "Password test",
    email: person + "@example.com",
    password: currentPassword,
    role: "user",
    image: "/16.jpg",
  };
  assert.equal((await request("/account/register", account)).status, 200);
  const first = await login(person, currentPassword);
  const second = await login(person, currentPassword);
  const before = await first("/account/me");
  const path = "/account/password";
  const body = { currentPassword, newPassword };
  assert.equal((await request(path, body)).status, 401);
  await first(path, { ...body, newPassword: "lowercase" }, 400);
  await first(path, { ...body, newPassword: currentPassword }, 400);
  await first(path, { ...body, userId: "another" }, 400);
  const wrong = await first(
    path,
    { ...body, currentPassword: "Wrong123" },
    400,
  );
  assert.match(wrong.message, /incorrect/);
  await first(path, body);
  await second("/account/me", null, 401);
  assert.equal(
    (
      await request("/auth/sign-in/email", {
        email: account.email,
        password: currentPassword,
      })
    ).status,
    401,
  );
  const updated = await login(person, newPassword);
  assert.equal((await updated("/account/me"))._id, before._id);
});
