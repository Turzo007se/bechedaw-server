import { c, local, env } from "./db.js";
import { register } from "./accounts.js";
export async function seed() {
  const categories = [
    "Electronics",
    "Furniture",
    "Vehicles",
    "Fashion",
    "Books",
    "Appliances",
  ];
  if (!(await c("categories").countDocuments()))
    await c("categories").insertMany(
      categories.map((name, i) => ({
        name,
        image: "/" + [1, 2, 3, 4, 7, 8][i] + ".jpg",
        description: "Explore " + name,
        isActive: true,
        createdAt: new Date(),
      })),
    );
  if (!local) {
    if (
      env.ADMIN_EMAIL &&
      env.ADMIN_PASSWORD &&
      !(await c("users").countDocuments())
    ) {
      const key = await register({
        name: "Administrator",
        role: "user",
        email: env.ADMIN_EMAIL,
        password: env.ADMIN_PASSWORD,
        image: "/16.jpg",
      });
      await c("users").updateOne({ _id: key }, { $set: { role: "admin" } });
    }
    if (
      !env.DEMO_PASSWORD ||
      (await c("users").countDocuments()) !== 1 ||
      !(await c("users").findOne({ role: "admin" }))
    )
      return;
  }
  for (const [i, role] of ["admin", "buyer", "seller"].entries()) {
    if (!local && i === 0) continue;
    const email = role + "@example.com";
    if (await c("users").findOne({ email })) continue;
    const key = await register({
      role: "user",
      name: ["Nadia Karim", "Arif Islam", "Rafi Ahmed"][i],
      email,
      password: local ? "Market123" : env.DEMO_PASSWORD,
      image: "/" + (14 + i) + ".jpg",
    });
    if (i !== 1)
      await c("users").updateOne(
        { _id: key },
        {
          $set:
            i === 0
              ? { role }
              : {
                  role,
                  sellerStatus: "approved",
                  businessName: "Rafi’s Finds",
                  businessDescription: "Curated second-hand items in Dhaka",
                },
        },
      );
  }
  if (await c("listings").countDocuments()) return;
  const sellerId = (await c("users").findOne({ email: "seller@example.com" }))
    ._id;
  const cats = await c("categories").find().toArray();
  const rows = [
    [
      1,
      "Wireless over-ear headphones",
      4500,
      0,
      "Soft cushions and clear sound. Includes charging cable.",
    ],
    [
      2,
      "Scandinavian lounge chair",
      8200,
      1,
      "Upholstered seat with natural wood legs.",
    ],
    [
      3,
      "City commuter bicycle",
      14500,
      2,
      "Lightweight frame with recently serviced brakes.",
    ],
    [
      4,
      "Minimalist wristwatch",
      3200,
      3,
      "Clean dial, comfortable strap and fresh battery.",
    ],
    [
      5,
      "Android smartphone",
      23500,
      0,
      "Unlocked phone with original charger.",
    ],
    [6, "Nike running shoes", 4900, 3, "Size 42, worn on a few short runs."],
    [7, "Paperback novel", 550, 4, "Clean pages with light wear on the spine."],
    [
      8,
      "Coffee brewing set",
      2900,
      5,
      "Everything you need for a slow morning brew.",
    ],
    [
      9,
      "Slim notebook computer",
      38500,
      0,
      "8 GB memory and a fast solid-state drive.",
    ],
    [10, "Velvet sofa", 21000, 1, "Roomy seating with removable cushions."],
    [
      11,
      "Polaroid instant camera",
      7600,
      0,
      "Classic body with working flash.",
    ],
    [12, "Everyday backpack", 1600, 3, "Padded straps and a laptop pocket."],
    [13, "DSLR camera kit", 27000, 0, "Standard zoom lens and spare battery."],
  ];
  await c("listings").insertMany(
    rows.map(([pic, title, price, cat, description], i) => ({
      title,
      price,
      lastPrice: price,
      categoryId: cats[cat]._id,
      description,
      sellerId,
      location: ["Dhanmondi, Dhaka", "Banani, Dhaka", "Chattogram", "Sylhet"][
        i % 4
      ],
      images: ["/" + pic + ".jpg"],
      condition: ["like-new", "used", "used", "new", "refurbished"][i % 5],
      status: "approved",
      isFeatured: i < 4,
      views: 30 - i,
      createdAt: new Date(Date.now() - i * 86400000),
      updatedAt: new Date(),
    })),
  );
}
