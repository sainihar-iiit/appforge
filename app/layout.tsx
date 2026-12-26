import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AppForge — Make something people love",
  description: "Turn your app idea into a beautiful first draft with AppForge. No code required.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body style={{ margin: 0, padding: 0 }}>
        {children}
      </body>
    </html>
  );
}
