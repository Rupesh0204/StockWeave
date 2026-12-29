import "./globals.css";
export const metadata = { title: "StockWeave — Impact Analyzer" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-50 text-slate-950">{children}</body>
    </html>
  );
}
