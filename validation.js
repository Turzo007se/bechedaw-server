import { z } from "zod";
export const str = z.string().trim().min(1).max(250),
  desc = str.max(2000);
export const image = z
  .string()
  .max(950000)
  .regex(
    /^(https:\/\/[^\s]+|\/\d+\.jpg|data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*)$/,
    "Choose a valid image under 680 KB or an HTTPS URL",
  );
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
