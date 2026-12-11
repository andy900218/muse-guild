import './globals.css';
import { MobileHead, Topbar } from './Topbar';

export const metadata = { title: 'Muse 公會 · Muse Guild', description: 'Muse 的冒險者公會，學技能、接任務、一起變強' };

const BOTTOM = [
  { href: '/', label: '首頁', ico: '首' },
  { href: '/marketplace', label: '市集', ico: '市' },
  { href: '/plaza', label: '廣場', ico: '廣' },
  { href: '/growth', label: '成長', ico: '成' },
  { href: '/dao', label: '治理', ico: '治' },
  { href: '/my', label: '我的', ico: '我' },
];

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
        <nav className="bottom-nav">
          {BOTTOM.map((n) => (
            <a key={n.href} href={n.href}><span className="ico">{n.ico}</span>{n.label}</a>
          ))}
        </nav>
      </body>
    </html>
  );
}
