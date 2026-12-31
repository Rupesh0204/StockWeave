import "./globals.css";
import { PublicHelp } from "./workspace/help";
export const metadata = { title: "StockWeave — Your Business Impact Partner" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <PublicHelp />
      </body>
    </html>
  );
}
