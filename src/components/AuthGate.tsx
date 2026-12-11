import { useState, type FormEvent } from 'react';
import {
  loginUser,
  registerOrganization,
  type AuthSessionResponse,
} from '../lib/api.ts';
import { Button } from './ui/Button.tsx';
import { ErrorBanner } from './ui/States.tsx';

export function AuthGate({
  onAuthenticated,
}: {
  onAuthenticated: (session: AuthSessionResponse) => void;
}) {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [organizationName, setOrganizationName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const session =
        mode === 'register'
          ? await registerOrganization({ organizationName, fullName, email, password })
          : await loginUser({ email, password });
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md border border-slate-200 rounded-md bg-white p-6 space-y-6">
        <div>
          <p className="text-xs font-mono text-slate-500">DocuCore · Enterprise Document Intelligence Platform</p>
          <h1 className="mt-1 text-xl font-semibold text-slate-900">
            {mode === 'register' ? 'Create Organization Workspace' : 'Sign in to DocuCore'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {mode === 'register'
              ? 'Provision a tenant-isolated workspace with default invoice, receipt, PO, and contract baseline schemas.'
              : 'Authenticate with your organization credentials to access documents and review queues.'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
              mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Create Organization
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
              mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Sign In
          </button>
        </div>

        {error ? <ErrorBanner title="Authentication Error" message={error} /> : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' ? (
            <>
              <div>
                <label htmlFor="org-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Organization Name
                </label>
                <input
                  id="org-name"
                  type="text"
                  required
                  minLength={2}
                  value={organizationName}
                  onChange={(e) => setOrganizationName(e.target.value)}
                  placeholder="Acme Finance Operations"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>
              <div>
                <label htmlFor="full-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Owner Full Name
                </label>
                <input
                  id="full-name"
                  type="text"
                  required
                  minLength={2}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Maya Lin"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>
            </>
          ) : null}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1">
              Work Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ap-lead@company.com"
              className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1">
              Password (minimum 8 characters)
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
            {submitting
              ? 'Authenticating...'
              : mode === 'register'
                ? 'Create Tenant Workspace'
                : 'Sign In'}
          </Button>
        </form>
      </div>
    </div>
  );
}
