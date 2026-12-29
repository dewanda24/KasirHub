import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Katalog Produk 21+ — KasirHub",
  description: "Katalog read-only ketersediaan stok untuk pelanggan berusia 21+.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default function KatalogLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
