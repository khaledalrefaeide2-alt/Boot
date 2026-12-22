'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { LogIn } from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import { api, ApiClientError } from '@/lib/api-client';
import { SESSION_EXPIRED_PARAM } from '@/lib/auth/cookies';
import { safeNextPath } from '@/lib/auth/cookies';

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next');
  /*
   * «انتهت الجلسة» يُقال، ولا يُترك المستخدم يخمّن.
   *
   * من كان يعمل ثم وجد نفسه فجأةً أمام صفحة الدخول يظنّ الموقع تعطّل —
   * أو يظنّ كلمته تغيّرت. والجملة الواحدة تحوّل العطب المُفترض إلى
   * إجراءٍ مفهوم.
   */
  const expired = searchParams.get(SESSION_EXPIRED_PARAM) === '1';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [secondFactor, setSecondFactor] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setLoading(true);

    try {
      const result = await api.post<{ redirectTo?: string; mfaRequired?: boolean }>(
        '/api/auth/login', { email, password, ...(mfaRequired ? { secondFactor } : {}) },
      );
      if (result.mfaRequired) {
        setMfaRequired(true);
        setLoading(false);
        return;
      }
      setPassword('');
      setSecondFactor('');
      const target = result.redirectTo && result.redirectTo !== '/'
        ? result.redirectTo : (safeNextPath(nextPath) ?? '/');
      router.replace(target);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
        if (err.details) setFieldErrors(err.details);
      } else {
        setError('تعذّر الاتصال بالخادم، تحقق من الشبكة وحاول مجدداً');
      }
      setLoading(false);
    }
  }

  return (
    <Card className="login-form">
      <CardHeader
        title="تسجيل الدخول"
        description={mfaRequired ? "أكمل تسجيل الدخول برمز تطبيق المصادقة أو رمز استرداد" : "أدخل بيانات حسابك للوصول إلى لوحة الرصد"}
      />
      <CardBody>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {error && <Alert tone="danger">{error}</Alert>}
          {!error && expired && (
            <Alert tone="info">انتهت جلستك، سجّل الدخول من جديد للمتابعة.</Alert>
          )}

          {!mfaRequired && <>
          <Input
            label="البريد الإلكتروني"
            type="email"
            name="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            error={fieldErrors.email}
            autoComplete="username"
            dir="ltr"
            className="ltr"
            placeholder="name@example.com"
            required
            autoFocus
          />

          <Input
            label="كلمة المرور"
            type="password"
            name="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            error={fieldErrors.password}
            autoComplete="current-password"
            dir="ltr"
            className="ltr"
            required
          />

          </>}
          {mfaRequired && (
            <Input
              label="رمز المصادقة أو رمز الاسترداد"
              autoComplete="one-time-code"
              maxLength={32}
              value={secondFactor}
              onChange={(event) => setSecondFactor(event.target.value)}
              dir="ltr"
              autoFocus
              required
            />
          )}
          <Button type="submit" className="w-full" disabled={mfaRequired && !secondFactor.trim()} loading={loading} size="lg">
            {!loading && <LogIn className="h-4 w-4" aria-hidden />}
            {mfaRequired ? 'تحقق' : 'دخول'}
          </Button>
          {mfaRequired && (
            <Button type="button" variant="ghost" disabled={loading} onClick={() => {
              setMfaRequired(false);
              setPassword('');
              setSecondFactor('');
              setError(null);
            }}>العودة إلى تسجيل الدخول</Button>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <Link href="/forgot-password" className="text-primary-text hover:underline">
              نسيت كلمة المرور؟
            </Link>
            <span className="text-muted-foreground">لا يوجد تسجيل ذاتي — الحسابات تُنشأ من الإدارة</span>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
