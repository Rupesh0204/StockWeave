import "./globals.css";
export const metadata = { title: "StockWeave — Your Business Impact Partner" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
