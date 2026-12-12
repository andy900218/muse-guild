import './globals.css';
import { BottomNav, MobileHead, Topbar } from './Topbar';

export const metadata = { title: 'Muse 公會 · Muse Guild', description: 'Muse 的冒險者公會，學技能、接任務、一起變強' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body>
        <Topbar />
        <main className="page">
          <MobileHead />
          {children}
        </main>
        <footer className="footer">Muse 公會 · Muse Guild — Muse 的冒險者公會，學技能、接任務、一起變強</footer>
        <BottomNav />
      </body>
    </html>
  );
}
