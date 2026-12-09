import React, { useState } from 'react';
import { AlertCircle, Eye, EyeOff, Lock, LogIn, ShieldCheck, User } from 'lucide-react';
import type { UserRole } from '../types/aices';

interface LoginViewProps {
  onLogin: (username: string, password: string) => Promise<void>;
  sessionMessage?: string | null;
}

const DEMO_ACCOUNTS: Array<{
  username: string;
  password: string;
  role: UserRole;
  label: string;
  scope: string;
}> = [
  {
    username: 'admin',
    password: 'admin123',
    role: 'ADMIN',
    label: 'Admin',
    scope: 'Full access + User Management',
  },
  {
    username: 'scheduler',
    password: 'scheduler123',
    role: 'MAIN_SCHEDULER',
    label: 'Main Scheduler',
    scope: 'Optimizer, Workspace, Master Data & Library',
  },
  {
    username: 'instructor',
    password: 'instructor123',
    role: 'INSTRUCTOR',
    label: 'Instructor',
    scope: 'Read-only Finalized Schedules (Dr. R. Mendoza)',
  },
];

export const LoginView: React.FC<LoginViewProps> = ({ onLogin, sessionMessage }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setError('Please enter both username and password.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      await onLogin(trimmedUser, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const applyDemoCredentials = (demoUser: string, demoPass: string) => {
    setUsername(demoUser);
    setPassword(demoPass);
    setError(null);
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-slate-900 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Left Institutional Context Panel */}
        <div className="lg:col-span-5 bg-slate-900 text-white p-7 sm:p-9 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-teal-600/20 border border-teal-500/40 flex items-center justify-center text-teal-400 shrink-0">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect
                    x="2"
                    y="2"
                    width="20"
                    height="20"
                    rx="4"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                  <path d="M2 8.5H22" stroke="currentColor" strokeWidth="1.5" />
                  <path d="M9.5 8.5V22" stroke="currentColor" strokeWidth="1.5" />
                  <rect x="12" y="11" width="7.5" height="4" rx="1" fill="currentColor" />
                  <rect
                    x="4.5"
                    y="11"
                    width="3"
                    height="8"
                    rx="0.8"
                    fill="currentColor"
                    fillOpacity="0.4"
                  />
                </svg>
              </div>
              <div>
                <div className="text-base font-bold tracking-tight leading-none">
                  AI-CES <span className="text-teal-400 font-semibold">v1</span>
                </div>
                <div className="text-xs text-slate-400 mt-1">
                  College of Computer Studies
                </div>
              </div>
            </div>

            <div className="mt-8 space-y-3">
              <h1 className="text-xl font-bold tracking-tight text-white leading-snug">
                Class Schedule Generator &amp; Conflict Resolution
              </h1>
              <p className="text-xs leading-relaxed text-slate-300">
                Columban College, Inc. academic operations workspace for BSCS and BSIT
                timetabling, faculty load balancing, room matrix generation, and published
                schedule distribution.
              </p>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-800 space-y-2.5 text-xs text-slate-300">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              Role-Based Access
            </div>
            <div className="space-y-1.5 text-[11px] text-slate-400 leading-relaxed">
              <p>
                <span className="text-slate-200 font-medium">Admin:</span> Full system
                access and account management.
              </p>
              <p>
                <span className="text-slate-200 font-medium">Main Scheduler:</span>{' '}
                Optimization, draft workspace, master data, and publishing.
              </p>
              <p>
                <span className="text-slate-200 font-medium">Instructor:</span> Read-only
                access to finalized teaching schedules and exports.
              </p>
            </div>
          </div>
        </div>

        {/* Right Sign-In Form */}
        <div className="lg:col-span-7 p-7 sm:p-9 flex flex-col justify-center">
          <div className="mb-6">
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              Sign in to your account
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Enter your AI-CES credentials to continue.
            </p>
          </div>

          {sessionMessage && !error && (
            <div
              role="status"
              className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{sessionMessage}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-username"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Username
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. admin, scheduler, or instructor"
                  disabled={isSubmitting}
                  className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  disabled={isSubmitting}
                  className="w-full h-10 pl-9 pr-10 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full h-10 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4 shrink-0" />
              <span>{isSubmitting ? 'Signing in...' : 'Sign In'}</span>
            </button>
          </form>

          {/* Subtle Demo Credentials Helper */}
          <div className="mt-7 pt-5 border-t border-slate-200">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Demo Credentials
              </span>
              <span className="text-[11px] text-slate-400">
                Click a role to autofill
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {DEMO_ACCOUNTS.map((acct) => (
                <button
                  key={acct.username}
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => applyDemoCredentials(acct.username, acct.password)}
                  className="text-left p-2.5 rounded-lg border border-slate-200 bg-slate-50/80 hover:bg-teal-50/70 hover:border-teal-300 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-slate-900">
                    {acct.label}
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-teal-800">
                    {acct.username} / {acct.password}
                  </div>
                  <div className="mt-1 text-[10px] text-slate-500 leading-snug">
                    {acct.scope}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
