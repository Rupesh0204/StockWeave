import { useRef, useEffect, useState } from "react";
import Image from "next/image";
import { browser } from "../../lib/browser";
import type { Product } from "./catalog-data";
const bucket = () => browser().storage.from("stockweave-products");
async function compress(file: File) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 5 * 1024 * 1024
  )
    throw Error("Choose a JPEG, PNG or WebP under 5 MB.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob && blob.size <= 2097152 && blob.type === "image/webp"
          ? resolve(blob)
          : reject(Error("Try a smaller image.")),
      "image/webp",
      0.85,
    ),
  );
}
export async function uploadImage(org: string, id: string, file: File) {
  const image = await compress(file);
  const { error } = await bucket().upload(org + "/" + id + ".webp", image, {
    upsert: true,
    contentType: "image/webp",
    cacheControl: "0",
  });
  if (error) throw error;
}
export async function removeImage(org: string, id: string) {
  const { error } = await bucket().remove([org + "/" + id + ".webp"]);
  if (error) throw error;
}
export default function ProductImage({
  org,
  product,
}: {
  org: string;
  product: Product;
}) {
  const placeholder = useRef<HTMLSpanElement>(null);
  const [visible, show] = useState(false);
  const [image, set] = useState({ key: "", url: "" });
  const key = [org, product.id, product.revision].join("/");
  const src = image.key === key && product.hasImage ? image.url : "";
  useEffect(() => {
    if (visible || !product.hasImage) return;
    const target = placeholder.current;
    if (!target || typeof IntersectionObserver === "undefined") {
      show(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((x) => x.isIntersecting)) {
          show(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [product.hasImage, visible]);
  useEffect(() => {
    if (!product.hasImage || !visible) return;
    let cancelled = false,
      url = "";
    bucket()
      .download(org + "/" + product.id + ".webp")
      .then(({ data }) => {
        if (!cancelled && data) {
          url = URL.createObjectURL(data);
          set({ key, url });
        }
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [org, product.id, product.hasImage, key, visible]);
  return src ? (
    <Image
      className="productPhoto"
      src={src}
      alt={product.name}
      width={54}
      height={54}
      unoptimized
    />
  ) : (
    <span ref={placeholder} className="productPhoto" aria-hidden="true">
      {product.name.slice(0, 2).toUpperCase()}
    </span>
  );
}
