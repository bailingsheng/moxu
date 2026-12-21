import React, { useState } from 'react';
import { ArrowRight, Lock, Moon, Sun } from 'lucide-react';
import { api } from '../api';
import moxuIcon from '../assets/moxu-icon.png';

interface LoginScreenProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAuthenticated: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  theme,
  onToggleTheme,
  onAuthenticated,
}) => {
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) {
      setError('请输入访问口令');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await api.loginWithToken(trimmed);
      onAuthenticated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <button
        type="button"
        className="btn-icon auth-theme-toggle"
        onClick={onToggleTheme}
        title={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
      >
        {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
      </button>

      <form className="auth-card" onSubmit={handleSubmit}>
        <div className="auth-brand">
          <img src={moxuIcon} alt="墨序" className="auth-brand-icon" />
          <div className="auth-brand-title">墨序 · Moxu</div>
          <div className="auth-brand-sub">私有自托管工作台 · 请输入访问口令解锁</div>
        </div>

        <div className="field">
          <div className="auth-input-wrap">
            <Lock size={14} className="auth-input-icon" />
            <input
              type="password"
              className="auth-input"
              placeholder="输入访问口令..."
              autoFocus
              autoComplete="current-password"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                if (error) setError('');
              }}
            />
          </div>
          {error && <div className="auth-error">{error}</div>}
        </div>

        <button type="submit" className="btn-primary-full" disabled={submitting}>
          <span>{submitting ? '正在验证...' : '进入工作台'}</span>
          {!submitting && <ArrowRight size={14} />}
        </button>

        <div className="auth-footnote">
          会话通过 HttpOnly 签名 Cookie 保持 30 天，可在偏好设置中随时退出。
        </div>
      </form>
    </div>
  );
};
