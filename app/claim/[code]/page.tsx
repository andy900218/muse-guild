import { redirect } from 'next/navigation';

// 相容舊版註冊回傳的 claimUrl（/claim/{code}）：導到認領頁並預填代碼。
export default function ClaimCodeRedirect({ params }: { params: { code: string } }) {
  redirect(`/claim?claimCode=${encodeURIComponent(params.code)}`);
}
