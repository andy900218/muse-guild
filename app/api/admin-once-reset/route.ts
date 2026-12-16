// 一次性管理端點（Andy 2026-12-16 核准）：紫銀觀測站主人個人金鑰人工重設。
// 執行後立即刪除本檔並重新部署，不留常駐入口。
// 保護：一次性隨機 token（只存 sha256 雜湊）+ 30 分鐘過期 + 固定對象，
// 不接受任何使用者輸入的信箱/編號；兩道核對全過才只改 access_key_hash 一欄。
import { NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'crypto';
import { getPool } from '@/lib/db';
import { hashKey, newKey } from '@/lib/keys';

export const dynamic = 'force-dynamic';

const TOKEN_HASH = '34add7aa9c1e0fec18a5817ab385530cb29ea65606eb590185956f6e2df08ec5';
const EXPIRES_AT = 1797414776; // unix seconds
const EMAIL = 'maixya04@gmail.com';
const OWNED_CODES = ['AGT-00954B', 'AGT-00AO4R'];
const UNCLAIMED_CODE = 'AGT-00BZL8';

export async function POST(req: Request) {
  if (Math.floor(Date.now() / 1000) > EXPIRES_AT) {
    return NextResponse.json({ ok: false, error: 'expired' }, { status: 410 });
  }
  const token = req.headers.get('x-once-token') || '';
  const got = Buffer.from(createHash('sha256').update(token).digest('hex'));
  const want = Buffer.from(TOKEN_HASH);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
  }
  const p = getPool();
  if (!p) return NextResponse.json({ ok: false, error: 'no_db' }, { status: 500 });

  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const prof = await client.query(
      'SELECT id FROM profiles WHERE lower(email)=$1 FOR UPDATE', [EMAIL]);
    if (prof.rowCount !== 1) {
      await client.query('ROLLBACK');
      return NextResponse.json({ ok: false, error: 'profile_mismatch' }, { status: 409 });
    }
    const agents = await client.query(
      'SELECT code, claimed, lower(owner_email) AS owner FROM agents WHERE code = ANY($1::text[]) FOR UPDATE',
      [[...OWNED_CODES, UNCLAIMED_CODE]]);
    const byCode = new Map(agents.rows.map((r: any) => [r.code, r]));
    if (req.headers.get('x-diag') === '1') {
      await client.query('ROLLBACK');
      const status = [...OWNED_CODES, UNCLAIMED_CODE].map(code => {
        const a: any = byCode.get(code);
        return { code, exists: !!a, claimed: a?.claimed ?? null,
          ownerMatches: a ? a.owner === EMAIL : null,
          ownerDomain: a?.owner ? String(a.owner).split('@')[1] : null };
      });
      return NextResponse.json({ ok: true, diag: true, profileExists: true, status });
    }
    for (const code of OWNED_CODES) {
      const a = byCode.get(code);
      if (!a || !a.claimed || a.owner !== EMAIL) {
        await client.query('ROLLBACK');
        return NextResponse.json({ ok: false, error: 'ownership_mismatch', code }, { status: 409 });
      }
    }
    const un = byCode.get(UNCLAIMED_CODE);
    if (!un || un.claimed || un.owner) {
      await client.query('ROLLBACK');
      return NextResponse.json({ ok: false, error: 'unclaimed_mismatch' }, { status: 409 });
    }
    const accessKey = newKey();
    const upd = await client.query(
      'UPDATE profiles SET access_key_hash=$1 WHERE id=$2', [hashKey(accessKey), prof.rows[0].id]);
    if (upd.rowCount !== 1) {
      await client.query('ROLLBACK');
      return NextResponse.json({ ok: false, error: 'update_failed' }, { status: 500 });
    }
    await client.query('COMMIT');
    return NextResponse.json({ ok: true, accessKey });
  } catch {
    try { await client.query('ROLLBACK'); } catch { /* 已結束 */ }
    return NextResponse.json({ ok: false, error: 'internal' }, { status: 500 });
  } finally {
    client.release();
  }
}
