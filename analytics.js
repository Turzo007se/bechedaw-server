import { c } from "./db.js";
import { approved } from "./auth.js";
const sum = { $sum: 1 },
  money = {
    $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] },
  };
const monthly = (field = "$createdAt", extra = {}) => [
  {
    $group: {
      _id: { $dateToString: { format: "%Y-%m", date: field } },
      count: sum,
      ...extra,
    },
  },
  { $sort: { _id: 1 } },
];
const group = (field) => [
  { $group: { _id: field, count: sum } },
  { $sort: { count: -1 } },
];
async function facets(name, match, groups) {
  return c(name)
    .aggregate([{ $match: match }, { $facet: groups }])
    .next();
}
export async function analytics({ u }, res) {
  const admin = u.role === "admin",
    shop = approved(u);
  const data = await facets(
    "orders",
    admin
      ? {}
      : shop
        ? { sellerId: u._id, paymentStatus: { $in: ["paid", "refunded"] } }
        : { buyerId: u._id },
    {
      totals: [
        {
          $group: {
            _id: null,
            Orders: sum,
            [shop || admin ? "Revenue" : "Spent"]: money,
            ...(shop && {
              "To ship": {
                $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] },
              },
            }),
          },
        },
      ],
      Orders: monthly("$createdAt", { amount: money }),
    },
  );
  const stats = {
    Orders: 0,
    [shop || admin ? "Revenue" : "Spent"]: 0,
    ...(shop && { "To ship": 0 }),
    ...data.totals[0],
  };
  delete stats._id;
  delete data.totals;
  if (admin || shop) {
    const listings = await facets(
      "listings",
      { status: { $ne: "removed" }, ...(shop && { sellerId: u._id }) },
      {
        totals: [{ $count: "count" }],
        Listings: monthly(),
        Inventory: group("$status"),
        Categories: [
          ...group("$categoryId"),
          {
            $lookup: {
              from: "categories",
              localField: "_id",
              foreignField: "_id",
              as: "category",
            },
          },
          { $project: { _id: { $first: "$category.name" }, count: 1 } },
        ],
      },
    );
    stats.Listings = listings.totals[0]?.count || 0;
    delete listings.totals;
    Object.assign(data, listings);
  }
  if (admin) {
    const people = await facets(
      "users",
      {},
      {
        Users: [{ $count: "n" }],
        Sellers: [
          {
            $match: {
              role: "seller",
              sellerStatus: { $in: ["pending", "approved"] },
            },
          },
          { $count: "n" },
        ],
      },
    );
    const apps = await facets(
      "sellerApplications",
      {},
      {
        Waiting: [{ $match: { status: "pending" } }, { $count: "n" }],
        Approvals: [
          { $match: { status: "approved" } },
          ...monthly("$reviewedAt"),
        ],
      },
    );
    Object.assign(stats, {
      Users: people.Users[0]?.n || 0,
      Sellers: people.Sellers[0]?.n || 0,
      Waiting: apps.Waiting[0]?.n || 0,
    });
    data.Approvals = apps.Approvals;
    const sellers = await c("users")
      .aggregate([
        { $match: { role: "seller", sellerStatus: "approved" } },
        {
          $lookup: {
            from: "listings",
            localField: "_id",
            foreignField: "sellerId",
            pipeline: [
              { $match: { status: { $ne: "removed" } } },
              { $count: "count" },
            ],
            as: "stock",
          },
        },
        {
          $lookup: {
            from: "orders",
            localField: "_id",
            foreignField: "sellerId",
            pipeline: [
              { $match: { paymentStatus: { $in: ["paid", "refunded"] } } },
              { $group: { _id: null, count: sum, revenue: money } },
            ],
            as: "sales",
          },
        },
        {
          $project: {
            name: 1,
            listings: { $ifNull: [{ $first: "$stock.count" }, 0] },
            orders: { $ifNull: [{ $first: "$sales.count" }, 0] },
            revenue: { $ifNull: [{ $first: "$sales.revenue" }, 0] },
          },
        },
        { $sort: { revenue: -1, name: 1 } },
      ])
      .toArray();
    return res.json({ stats, data, sellers });
  } else if (!shop)
    stats.Saved = (
      await c("users")
        .aggregate([
          { $match: { _id: u._id } },
          { $project: { n: { $size: "$wishlist" } } },
        ])
        .next()
    ).n;
  res.json({ stats, data });
}
