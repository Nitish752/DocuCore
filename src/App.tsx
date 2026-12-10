import { useCallback, useEffect, useState } from 'react';
import { LogOut, Menu, RefreshCw, X } from 'lucide-react';
import type { SystemHealthResponse } from '../shared/types.ts';
import {
  WORKSPACE_GROUPS,
  WORKSPACES,
  type WorkspaceId,
} from '../shared/workspaces.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { Button } from './components/ui/Button.tsx';
import { setMemorySessionToken, type AuthSessionResponse } from './lib/api.ts';
import { WorkspaceContent } from './workspaces/WorkspaceContent.tsx';

export default function App() {
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [activeId, setActiveId] = useState<WorkspaceId>('dashboard');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);

  const activeWorkspace =
    WORKSPACES.find((w) => w.id === activeId) ?? WORKSPACES[0];

  const fetchHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const response = await fetch('/api/v1/health');
      const data = (await response.json()) as SystemHealthResponse;
      if (!response.ok && response.status !== 503) {
        throw new Error(`Unexpected health check status: ${response.status}`);
      }
      setHealth(data);
    } catch (err) {
      setHealthError(
        err instanceof Error ? err.message : 'Unable to reach /api/v1/health',
      );
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchHealth();
  }, [fetchHealth]);

  const handleSelectWorkspace = (id: WorkspaceId) => {
    setActiveId(id);
    setMobileNavOpen(false);
  };

  const handleSelectDoc = (docId: string, navigateTo?: WorkspaceId) => {
    setSelectedDocId(docId);
    if (navigateTo) {
      setActiveId(navigateTo);
    }
  };

  const handleSignOut = () => {
    setMemorySessionToken(null);
    setSession(null);
    setSelectedDocId(null);
    setActiveId('dashboard');
  };

  if (!session) {
    return <AuthGate onAuthenticated={(s) => setSession(s)} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Primary Workspace Navigation"
        className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-slate-200 bg-white"
      >
        <div className="h-14 px-5 border-b border-slate-200 flex items-center">
          <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
            EDIP Platform
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {WORKSPACE_GROUPS.map((group) => (
            <div key={group}>
              <h2 className="px-2.5 mb-1.5 text-xs font-semibold text-slate-500">
                {group}
              </h2>
              <ul className="space-y-0.5">
                {WORKSPACES.filter((w) => w.group === group).map((item) => {
                  const isActive = item.id === activeId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectWorkspace(item.id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`w-full text-left px-2.5 py-2 rounded-md text-sm transition-colors duration-150 whitespace-nowrap truncate focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                          isActive
                            ? 'bg-blue-50 text-blue-800 font-semibold'
                            : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 font-medium'
                        }`}
                      >
                        {item.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">{session.organization.name}</p>
            <p className="text-[11px] text-slate-500 truncate">
              {session.user.fullName} · {session.user.role}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            aria-label="Sign out"
            className="p-2 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30"
            aria-hidden="true"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside
            aria-label="Mobile Navigation"
            className="relative z-50 w-72 max-w-[85vw] bg-white border-r border-slate-200 flex flex-col h-full"
          >
            <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900 whitespace-nowrap">
                EDIP Platform
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 rounded-md text-slate-600 hover:bg-slate-100 min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              {WORKSPACE_GROUPS.map((group) => (
                <div key={group}>
                  <h2 className="px-2.5 mb-1.5 text-xs font-semibold text-slate-500">
                    {group}
                  </h2>
                  <ul className="space-y-0.5">
                    {WORKSPACES.filter((w) => w.group === group).map((item) => {
                      const isActive = item.id === activeId;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => handleSelectWorkspace(item.id)}
                            aria-current={isActive ? 'page' : undefined}
                            className={`w-full text-left px-2.5 py-2.5 rounded-md text-sm transition-colors whitespace-nowrap truncate ${
                              isActive
                                ? 'bg-blue-50 text-blue-800 font-semibold'
                                : 'text-slate-700 hover:bg-slate-100 font-medium'
                            }`}
                          >
                            {item.label}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-600 truncate">{session.user.email}</span>
              <Button size="sm" variant="ghost" onClick={handleSignOut}>Sign out</Button>
            </div>
          </aside>
        </div>
      ) : null}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-8 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-md text-slate-600 hover:bg-slate-100 min-h-[40px] min-w-[40px] flex items-center justify-center shrink-0"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <nav aria-label="Breadcrumb" className="text-sm text-slate-500 truncate whitespace-nowrap">
              <span className="font-medium text-slate-700">EDIP</span>
              <span className="mx-2 text-slate-300" aria-hidden="true">/</span>
              <span className="hidden sm:inline">{activeWorkspace.group}</span>
              <span className="hidden sm:inline mx-2 text-slate-300" aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900">{activeWorkspace.label}</span>
            </nav>
          </div>

          <div className="shrink-0">
            <Button
              variant="primary"
              size="sm"
              onClick={fetchHealth}
              disabled={healthLoading}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${healthLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh Health</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 px-4 lg:px-6 py-6 max-w-[1440px] w-full mx-auto">
          <div className="mb-6">
            <h1 className="text-xl font-semibold text-slate-900">
              {activeWorkspace.label}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {activeWorkspace.description}
            </p>
          </div>

          <WorkspaceContent
            workspace={activeWorkspace}
            session={session}
            health={health}
            healthLoading={healthLoading}
            healthError={healthError}
            selectedDocId={selectedDocId}
            onSelectDoc={handleSelectDoc}
            onRefreshHealth={fetchHealth}
            onNavigate={handleSelectWorkspace}
          />
        </main>
      </div>
    </div>
  );
}
