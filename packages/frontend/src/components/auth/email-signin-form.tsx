'use client';

import { useEffect, useState } from 'react';
import { ApiClientError } from '@/lib/api/client';
import { useEmailCode, useEmailSignin } from '@/lib/api/auth';
import { finishAuthNavigation } from '@/lib/auth/session';
import { CodeBoxes } from './code-boxes';
import { TelegramLoginOption } from './telegram-login-option';
import { EmailField, isEmail, readLastEmail, rememberEmail } from './email-field';

type Step = 'email' | 'code';

const primaryClass =
  'mt-1.5 h-[52px] w-full rounded-full bg-primary text-base font-extrabold tracking-[0.08em] text-primary-foreground transition-opacity disabled:opacity-35';
const linkClass = 'font-semibold text-primary';

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiClientError && error.message ? error.message : fallback;
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p role="alert" className="mt-2.5 min-h-[18px] text-[13px] text-destructive">
      {text}
    </p>
  );
}

/**
 * 重发倒计时，按截止时间算剩余秒数：手机切后台时计时器会被降频，按次数减会越走越慢。
 */
function useCountdown() {
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [deadline]);
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1_000));
  const start = (value: number) => {
    setNow(Date.now());
    setDeadline(Date.now() + value * 1_000);
  };
  return [seconds, start] as const;
}

/**
 * 邮箱 + 验证码登录（新邮箱即注册），并支持 Telegram 第三方登录。
 * 成功后整页跳回 returnTo，丢掉游客时的页面状态。
 */
export function EmailSigninForm({ returnTo }: { returnTo: string }) {
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState(readLastEmail);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [seconds, startCountdown] = useCountdown();
  const code = useEmailCode();
  const signin = useEmailSignin();

  const done = () => {
    rememberEmail(email);
    finishAuthNavigation(returnTo);
  };
  const switchTo = (next: Step) => {
    setError('');
    setStep(next);
  };
  const sendCode = async () => {
    if (!isEmail(email) || code.isPending) return;
    setError('');
    try {
      const accepted = await code.mutateAsync({ email: email.trim(), purpose: 'signin' });
      startCountdown(accepted.retryAfterSeconds);
      setAttempt((value) => value + 1);
      setStep('code');
    } catch (err) {
      setError(messageOf(err, '验证码没发出去，请稍后再试'));
    }
  };
  const verify = async (token: string) => {
    setError('');
    try {
      await signin.mutateAsync({ email: email.trim(), token });
      done();
    } catch (err) {
      setError(messageOf(err, '验证码不正确或已过期，请重新输入'));
      setAttempt((value) => value + 1);
    }
  };

  if (step === 'code')
    return (
      <div data-sentry-mask>
        <p className="mt-2.5 flex flex-wrap items-center gap-2 text-[13.5px] text-muted-foreground">
          验证码已发到 <b className="font-semibold text-foreground">{email.trim()}</b>
          <button
            type="button"
            className={`text-[13px] ${linkClass}`}
            onClick={() => switchTo('email')}
          >
            换邮箱
          </button>
        </p>
        <CodeBoxes
          checking={signin.isPending}
          onComplete={(token) => void verify(token)}
          resetKey={attempt}
        />
        <ErrorLine text={error} />
        <div className="mt-3.5 flex justify-between text-[12.5px] text-muted-foreground">
          <span>没收到？看看垃圾邮件</span>
          <button
            type="button"
            disabled={seconds > 0 || code.isPending}
            className="enabled:font-semibold enabled:text-primary"
            onClick={() => void sendCode()}
          >
            {seconds > 0 ? `${seconds} 秒后可重发` : '重新发送'}
          </button>
        </div>
      </div>
    );

  return (
    <div data-sentry-mask>
      <EmailField value={email} onChange={setEmail} onEnter={() => void sendCode()} autoFocus />
      <ErrorLine text={error} />
      <button
        type="button"
        className={primaryClass}
        disabled={!isEmail(email) || code.isPending}
        onClick={() => void sendCode()}
      >
        {code.isPending ? '正在发送…' : '获取验证码'}
      </button>
      <p className="mt-3 text-center text-[12.5px] text-muted-foreground">
        已有账号也一样，输邮箱就能登录
      </p>
      <TelegramLoginOption returnTo={returnTo} />
    </div>
  );
}
