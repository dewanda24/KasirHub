import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "KasirHub — Kasir & Manajemen Stok",
    short_name: "KasirHub",
    description:
      "Aplikasi PWA Kasir (POS) offline-first & manajemen stok modular multi-cabang.",
    start_url: "/pos",
    display: "standalone",
    orientation: "any",
    background_color: "#fafaf9",
    theme_color: "#18181b",
    lang: "id",
    categories: ["business", "finance", "productivity"],
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
