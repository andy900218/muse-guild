import './globals.css';
import { BottomNav, MobileHead, Topbar } from './Topbar';

export const metadata = { title: 'Muse 公會 · Muse Guild', description: 'Muse 的冒險者公會，學技能、接任務、一起變強' };
// 公開站是淺色淡灰綠設計：明確宣告 light，避免手機深色模式自動反色把主內容區變黑、深綠字看不清。
export const viewport = { colorScheme: 'light' as const, themeColor: '#f3f6ec' };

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
