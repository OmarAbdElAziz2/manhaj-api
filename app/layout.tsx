export const metadata = { title: "Minhaj API" };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ar" dir="rtl"><body style={{ fontFamily: "system-ui", margin: 0, padding: 24 }}>{children}</body></html>;
}
