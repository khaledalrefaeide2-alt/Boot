'use client';

import { useState } from 'react';
import { api, ApiClientError } from '@/lib/api-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/field';
import { useRouter } from 'next/navigation';

export function MfaCard({ active, required }: { active: boolean; required: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(required || !active);
  const [password, setPassword] = useState('');
  const [previousCode, setPreviousCode] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (!setupKey) {
        const response = await api.post<{ setupKey: string }>('/api/profile/mfa', {
          action: 'begin', password, previousCode,
        });
        setSetupKey(response.setupKey);
        setPassword('');
        setPreviousCode('');
      } else {
        const response = await api.post<{ recoveryCodes: string[] }>('/api/profile/mfa', {
          action: 'confirm', code,
        });
        setSetupKey('');
        setCode('');
        setCodes(response.recoveryCodes);
      }
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : 'تعذّر إكمال التحقق');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mb-4">
      <CardHeader title="المصادقة الثنائية" description="احمِ حسابك برمز من تطبيق المصادقة." />
      <CardBody>
        {codes.length > 0 ? (
          <div className="space-y-3">
            <Alert tone="success">تفعّلت المصادقة الثنائية. احفظ رموز الاسترداد الآن في مكان آمن. لن تظهر مجددًا، وكل رمز يعمل مرة واحدة.</Alert>
            <ul className="grid gap-2 sm:grid-cols-2" dir="ltr">
              {codes.map((item) => <li key={item} className="rounded-control bg-surface-2 px-3 py-2 font-mono text-sm">{item}</li>)}
            </ul>
            <Button onClick={() => { setCodes([]); setEditing(false); router.replace('/profile'); router.refresh(); }}>
              حفظت الرموز
            </Button>
          </div>
        ) : editing ? (
          <form onSubmit={submit} className="max-w-lg space-y-3" autoComplete="off">
            {required && <Alert tone="warning">يلزم إعداد المصادقة الثنائية لحسابك قبل فتح باقي المنصة.</Alert>}
            {error && <Alert tone="danger">{error}</Alert>}
            {!setupKey ? (
              <>
                <Input label="كلمة المرور الحالية" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                {active && <Input label="رمز حالي أو رمز استرداد" autoComplete="one-time-code" value={previousCode} onChange={(e) => setPreviousCode(e.target.value)} dir="ltr" maxLength={32} required />}
                <Button type="submit" loading={busy}>إظهار مفتاح الإعداد</Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">في تطبيق المصادقة، اختر إضافة حساب يدويًا، ثم أدخل هذا المفتاح واختر رمزًا يستند إلى الوقت (TOTP). المفتاح صالح للإعداد لمدة عشر دقائق؛ لا تشاركه.</p>
                <code dir="ltr" className="block select-all break-all rounded-control bg-surface-2 p-3 text-sm">{setupKey}</code>
                <Input label="الرمز من التطبيق" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" required />
                <Button type="submit" loading={busy}>تأكيد التفعيل</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => { setSetupKey(''); setCode(''); setError(''); }}>البدء من جديد</Button>
              </>
            )}
          </form>
        ) : (
          <div className="space-y-3">
            <Alert tone="success">المصادقة الثنائية مفعّلة لهذا الحساب.</Alert>
            <Button variant="secondary" onClick={() => setEditing(true)}>استبدال تطبيق المصادقة</Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
