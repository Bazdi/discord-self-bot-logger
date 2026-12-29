import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Loader2, LogOut } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { AppSidebar } from './AppSidebar';
import { BotStatusIndicator } from './BotStatusIndicator';
import { ThemeToggle } from './ThemeToggle';
import { TopSearchBar } from './TopSearchBar';

function getSidebarDefaultOpen(): boolean {
  try {
    const match = document.cookie.match(/sidebar_state=([^;]+)/);
    return match ? match[1] === 'true' : true;
  } catch {
    return true;
  }
}

export function Layout() {
  const location = useLocation();
  const page = getPageMeta(location.pathname);

  return (
    <SidebarProvider defaultOpen={getSidebarDefaultOpen()}>
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          <div className="flex min-w-0 flex-1 items-center gap-2 px-3 sm:px-4">
            <SidebarTrigger className="-ml-1 shrink-0" />
            <Separator orientation="vertical" className="mr-1 hidden h-4 sm:block" />
            <Breadcrumb className="min-w-0">
              <BreadcrumbList className="flex-nowrap">
                {page.parent ? (
                  <>
                    <BreadcrumbItem className="hidden md:block">
                      <BreadcrumbLink asChild>
                        <Link to={page.parent.to}>{page.parent.label}</Link>
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator className="hidden md:block" />
                  </>
                ) : null}
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className="truncate">{page.title}</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 px-2 sm:gap-2 sm:px-4">
            <BotStatusIndicator />
            <TopSearchBar />
            <HeaderAuthControls />
            <ThemeToggle />
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Outlet />
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

function HeaderAuthControls() {
  const { status, logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  if (!status.authEnabled || !status.authenticated) return null;
  const username = status.user?.username;

  const handleLogout = async () => {
    setBusy(true);
    try {
      await logout();
    } catch (err) {
      console.error(err);
    } finally {
      setBusy(false);
      navigate('/login', { replace: true });
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      {username ? (
        <span className="hidden max-w-[8rem] truncate text-xs text-muted-foreground lg:inline">
          @{username}
        </span>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="size-9 shrink-0"
        onClick={handleLogout}
        disabled={busy}
        title="Sign out"
        aria-label="Sign out"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <LogOut className="size-4" />}
      </Button>
    </div>
  );
}

function getPageMeta(pathname: string): {
  title: string;
  description: string;
  parent?: { label: string; to: string };
} {
  if (pathname === '/') {
    return {
      title: 'Overview',
      description: 'Monitor recent activity, ingestion health, and dashboard highlights.',
    };
  }

  if (pathname === '/setup') {
    return {
      title: 'Setup',
      description: 'Configure ingestion, storage paths, and runtime preferences.',
    };
  }

  if (pathname === '/search') {
    return {
      title: 'Search',
      description: 'Explore indexed messages, users, and attachments.',
      parent: { label: 'Overview', to: '/' },
    };
  }

  if (pathname === '/activity') {
    return {
      title: 'Activity',
      description: 'Inspect member, voice, presence, and audit activity.',
      parent: { label: 'Overview', to: '/' },
    };
  }

  if (pathname === '/stats') {
    return {
      title: 'Analytics',
      description: 'Review message trends and the most active channels and users.',
      parent: { label: 'Overview', to: '/' },
    };
  }

  if (pathname === '/settings') {
    return {
      title: 'Settings',
      description: 'Manage dashboard behavior and maintenance tools.',
    };
  }

  if (pathname.startsWith('/guilds/') && pathname.includes('/channels/')) {
    return {
      title: 'Channel Feed',
      description: 'Follow channel activity and recent message capture.',
      parent: { label: 'Guild', to: pathname.replace(/\/channels\/.*$/, '') },
    };
  }

  if (pathname.startsWith('/guilds/')) {
    return {
      title: 'Guild Workspace',
      description: 'Browse guild-specific channels, stats, and activity.',
      parent: { label: 'Overview', to: '/' },
    };
  }

  if (pathname.startsWith('/messages/')) {
    return {
      title: 'Message Detail',
      description: 'Inspect metadata, edits, and related author information.',
      parent: { label: 'Results', to: '/search' },
    };
  }

  if (pathname === '/users') {
    return {
      title: 'Users',
      description: 'Browse all tracked users and their message activity.',
      parent: { label: 'Overview', to: '/' },
    };
  }

  if (pathname.startsWith('/users/')) {
    return {
      title: 'User Profile',
      description: 'View message history and activity for a tracked user.',
      parent: { label: 'Users', to: '/users' },
    };
  }

  return {
    title: 'Dashboard',
    description: 'Navigate the Discord logger workspace.',
  };
}
