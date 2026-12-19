import { z } from "zod";
import sharp from "sharp";
export const str = z.string().trim().min(1).max(250),
  desc = str.max(2000);
export const image = z
  .string()
  .max(950000)
  .refine(async (value) => {
    if (/^\/(?:[0-9]|1[0-6])\.jpg$/.test(value)) return true;
    if (value.length > 921000) return false;
    const match =
      /^data:image\/(png|jpeg|webp);base64,([a-zA-Z0-9+/]+=*)$/.exec(value);
    if (!match) return false;
    const data = Buffer.from(match[2], "base64");
    if (data.length > 690000 || data.toString("base64") !== match[2])
      return false;
    try {
      const decoder = sharp(data, {
        limitInputPixels: 20000000,
        failOn: "warning",
      });
      const meta = await decoder.metadata();
      if (meta.format !== match[1] || (meta.pages || 1) !== 1) return false;
      await decoder.resize(64, 64).raw().toBuffer();
      return true;
    } catch {
      return false;
    }
  }, "Upload a valid JPEG, PNG or WebP image up to 690 KB and 20 megapixels.");
export const business = z.object({
  businessName: str,
  businessDescription: desc,
  nidOrDocument: image,
});
export const account = z.object({
  email: z.email().toLowerCase(),
  name: str,
  password: z
    .string()
    .min(6)
    .max(128)
    .regex(/[a-z]/, "Include lowercase")
    .regex(/[A-Z]/, "Include uppercase"),
  image,
  role: z.enum(["user", "seller"]),
});
export const passwordChange = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password.").max(128),
    newPassword: account.shape.password,
  })
  .strict()
  .refine(
    ({ currentPassword, newPassword }) => currentPassword !== newPassword,
    "Choose a different password.",
  );
export const profile = z.object({
  name: str,
  image,
  phone: z.string().regex(/^[+\d ()-]{6,24}$|^$/),
  address: z.string().max(500),
});
export const category = z.object({
  name: str.max(50),
  image,
  description: desc,
  isActive: z.boolean(),
});
export const listing = z.object({
  title: str.max(100),
  description: desc,
  images: z.array(image).min(1).max(4),
  price: z.number().int().min(100).max(10000000),
  condition: z.enum(["new", "like-new", "used", "refurbished"]),
  location: str,
  categoryId: str,
});
export const regex = (s) => ({
  $regex: str.parse(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  $options: "i",
});
